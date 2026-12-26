import SwiftUI

struct SessionsSection: View {
    @Environment(BridgeStore.self) private var store
    @Environment(\.openWindow) private var openWindow
    @Binding var confirmation: BridgeStore.Confirmation?
    @State private var collapsed: Set<String> = []
    @State private var selected: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack {
                SectionTitle(text: store.isRunning ? "Sessions" : "Running without pbridged")
                Spacer()
                if store.isRunning, !store.sessions.isEmpty {
                    Button("Show All") {
                        NSApp.activate(ignoringOtherApps: true)
                        openWindow(id: WindowID.sessions)
                    }
                    .buttonStyle(.link)
                }
            }
            .padding(.horizontal, 14)
            if store.sessions.isEmpty {
                NoSessionsNote()
            } else {
                ForEach(SessionNode.rows(store.trees, collapsed: collapsed)) { node in
                    SessionRow(node: node, isCollapsed: collapsed.contains(node.id), isSelected: selected == node.id, confirmation: $confirmation) {
                        selected = selected == node.id ? nil : node.id
                    } onToggle: {
                        collapsed.formSymmetricDifference([node.id])
                    }
                }
            }
        }
        .padding(.vertical, 10)
    }
}

struct NoSessionsNote: View {
    var body: some View {
        EmptyNote(symbol: "terminal", title: String(localized: "No running sessions"), text: String(localized: "Sessions appear here when you open an AI tool or an AI starts another session.")) { EmptyView() }
    }
}

private struct SessionRow: View {
    @Environment(BridgeStore.self) private var store
    let node: SessionNode
    let isCollapsed: Bool
    let isSelected: Bool
    @Binding var confirmation: BridgeStore.Confirmation?
    let onSelect: () -> Void
    let onToggle: () -> Void

    private var session: Session { node.session }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 4) {
                Button(isCollapsed ? "Expand" : "Collapse", systemImage: isCollapsed ? "chevron.right" : "chevron.down", action: onToggle)
                    .buttonStyle(.plain)
                    .labelStyle(.iconOnly)
                    .imageScale(.small)
                    .foregroundStyle(Color.muted)
                    .frame(width: 16)
                    .opacity(node.children.isEmpty ? 0 : 1)
                    .disabled(node.children.isEmpty)
                    .accessibilityHidden(node.children.isEmpty)
                Button(action: onSelect) {
                    HStack {
                        VStack(alignment: .leading, spacing: 1) {
                            Text(session.name).lineLimit(1)
                            Text(session.place(ownName: store.computerName)).font(.callout).foregroundStyle(Color.muted).lineLimit(1)
                        }
                        Spacer()
                        session.status.label
                    }
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(isSelected ? .isSelected : [])
            }
            if isSelected {
                SessionActions(session: session) { confirmation = .stopSession(session, descendants: node.descendants) }.padding(.leading, 20)
            }
        }
        .padding(.leading, Double(node.depth) * 18)
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .background(isSelected ? Color.action.opacity(0.12) : .clear, in: .rect(cornerRadius: 6))
        .padding(.horizontal, 6)
    }
}

extension Session {
    // 이름 아래의 한 줄: AI, 컴퓨터, 연결이 끊겼으면 마지막으로 알던 상태
    func place(ownName: String) -> String {
        let last = lastSeen.map { "\($0.formatted(date: .omitted, time: .shortened)) \(lastStatus.label.text)" }
        return [AIName.of(peer.runtime), computer ?? ownName.visibleLine, isKnown ? nil : last].compactMap(\.self).joined(separator: " · ")
    }
}

// 세션 하나의 버튼. 패널과 세션 창이 같이 쓴다
struct SessionActions: View {
    @Environment(BridgeStore.self) private var store
    @Environment(\.openWindow) private var openWindow
    let session: Session
    let onStop: () -> Void

    var body: some View {
        HStack {
            if let target = session.logTarget, store.isRunning {
                Button("Show Log") {
                    NSApp.activate(ignoringOtherApps: true)
                    openWindow(id: WindowID.log, value: target)
                }
            }
            OpenInTerminalButton(session: session)
            if session.canStop {
                Button("Stop…", role: .destructive, action: onStop).foregroundStyle(Color.bad).disabled(store.isBusy(session.id))
            }
        }
    }
}
