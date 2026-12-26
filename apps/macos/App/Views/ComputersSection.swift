import SwiftUI

struct ComputersSection: View {
    @Environment(BridgeStore.self) private var store
    @Environment(\.openWindow) private var openWindow
    @Binding var confirmation: BridgeStore.Confirmation?
    @State private var isExpanded = false
    @State private var selected: String?

    // 기다리는 것이 있고 모두 연결되어 있으면 한 줄로 줄인다
    private var isCompact: Bool {
        !isExpanded && !store.waiting.isEmpty && !store.computers.isEmpty && store.computers.allSatisfy { $0.state == "connected" }
    }

    var body: some View {
        if isCompact {
            Button { isExpanded = true } label: {
                HStack {
                    Image(systemName: "desktopcomputer").accessibilityHidden(true)
                    Text(store.computers.map(\.name).formatted(.list(type: .and, width: .narrow))).lineLimit(1)
                    Spacer()
                    StatusLabel(text: String(localized: "Connected"), symbol: "checkmark.circle", color: .good)
                }
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
        } else {
            VStack(alignment: .leading, spacing: 4) {
                SectionTitle(text: "Computers").padding(.horizontal, 14)
                if store.computers.isEmpty {
                    EmptyNote(symbol: "desktopcomputer", title: String(localized: "No connected computers"), text: String(localized: "Connect a computer to run and watch its AI sessions from here.")) {
                        Button("Connect a Computer…") {
                            NSApp.activate(ignoringOtherApps: true)
                            openWindow(id: WindowID.connect)
                        }
                        .buttonStyle(.borderedProminent)
                        .disabled(store.pbridge == nil)
                    }
                } else {
                    ownRow
                    ForEach(store.computers) { computer in
                        ComputerRow(computer: computer, isSelected: selected == computer.name, confirmation: $confirmation) {
                            selected = selected == computer.name ? nil : computer.name
                        }
                    }
                }
            }
            .padding(.vertical, 10)
        }
    }

    private var ownRow: some View {
        HStack {
            ComputerLine(name: store.computerName.visibleLine, detail: "macOS")
            StatusLabel(text: String(localized: "This Mac"), symbol: "circle", color: .muted)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 4)
    }
}

private struct ComputerLine: View {
    let name: String
    let detail: String

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "desktopcomputer").imageScale(.small).foregroundStyle(Color.muted).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) {
                Text(name).lineLimit(1)
                Text(detail).font(.callout).foregroundStyle(Color.muted).lineLimit(2).fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
    }
}

private struct ComputerRow: View {
    @Environment(BridgeStore.self) private var store
    let computer: Computer
    let isSelected: Bool
    @Binding var confirmation: BridgeStore.Confirmation?
    let onSelect: () -> Void

    // 끊긴 컴퓨터는 고르지 않아도 할 일을 보여 준다
    private var isOpen: Bool { isSelected || ["disconnected", "connecting"].contains(computer.state) && computer.lastError != nil }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            // status 에는 「연결」 버튼이 있을 수 있어 행을 고르는 버튼 밖에 둔다. 안에 두면 VoiceOver 가 찾지 못한다
            HStack {
                Button(action: onSelect) {
                    TimelineView(.periodic(from: .now, by: 1)) { context in
                        ComputerLine(name: computer.name, detail: detail(at: context.date))
                    }
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(isSelected ? .isSelected : [])
                status
            }
            if isSelected, computer.state != "connected", let error = computer.lastError {
                Text(error.visible).font(.callout).foregroundStyle(Color.muted).textSelection(.enabled).lineLimit(6).padding(.leading, 26)
            }
            if isOpen { actions.padding(.leading, 26) }
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .background(isOpen ? Color.action.opacity(0.12) : .clear, in: .rect(cornerRadius: 6))
        .padding(.horizontal, 6)
    }

    @ViewBuilder private var status: some View {
        switch computer.state {
        case "connected": StatusLabel(text: String(localized: "Connected"), symbol: "checkmark.circle", color: .good)
        case "connecting": StatusLabel(text: String(localized: "Connecting"), symbol: "ellipsis.circle", color: .muted)
        case "paused": Button("Connect") { store.connect(computer) }.disabled(store.isBusy(computer.id))
        case "stopped" where computer.canDial: Button("Connect") { store.connect(computer) }.disabled(store.isBusy(computer.id))
        case "rejected": StatusLabel(text: String(localized: "Removed there"), symbol: "xmark.circle", color: .bad)
        default: StatusLabel(text: String(localized: "Disconnected"), symbol: "xmark.circle", color: .bad)
        }
    }

    private var actions: some View {
        HStack {
            switch computer.state {
            case "connected":
                Button("Disconnect") { store.disconnect(computer) }
            case "disconnected", "connecting":
                if computer.canDial { Button("Try Now") { store.connect(computer) }.disabled(computer.state == "connecting") }
                Button("Stop Trying") { store.disconnect(computer) }
            default:
                EmptyView()
            }
            if isSelected {
                Button("Remove…", role: .destructive) { confirmation = .remove(computer) }.foregroundStyle(Color.bad)
            }
        }
        .disabled(store.isBusy(computer.id))
    }

    private func detail(at now: Date) -> String {
        let last = computer.lastConnectedAt?.date?.formatted(date: .omitted, time: .shortened)
        switch computer.state {
        case "connected":
            return "\(platform) · \(String(localized: "\(store.sessionCount(on: computer.name)) sessions"))"
        case "paused":
            return String(localized: "You disconnected it")
        case "stopped":
            return String(localized: "pbridged is stopped there")
        case "rejected":
            return String(localized: "That computer removed this Mac")
        default:
            let until = last.map { String(localized: "Last connected at \($0).") }
            let seconds = computer.nextRetryAt?.date.map { max(0, Int($0.timeIntervalSince(now).rounded(.up))) }
            let retry = seconds.map { String(localized: "Trying again in \($0) s") }
            let waits = computer.canDial ? nil : String(localized: "Waiting for it to connect to this Mac")
            return [until, retry ?? waits].compactMap(\.self).joined(separator: " ")
        }
    }

    private var platform: String {
        switch computer.platform {
        case "darwin": "macOS"
        case "win32": "Windows"
        case "linux": "Linux"
        default: computer.platform?.visibleLine ?? "-"
        }
    }
}
