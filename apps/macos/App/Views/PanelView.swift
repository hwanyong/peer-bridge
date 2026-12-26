import SwiftUI

// 메뉴 막대 아이콘을 누르면 나오는 패널(시안 A)
struct PanelView: View {
    static let width = 372.0

    @Environment(BridgeStore.self) private var store
    @State private var confirmation: BridgeStore.Confirmation?
    @State private var contentHeight = 0.0

    // 화면에서 메뉴 막대와 패널의 머리 · 꼬리를 뺀 높이
    private var maxContentHeight: Double { (NSScreen.main?.visibleFrame.height ?? 900) - 160 }

    var body: some View {
        VStack(spacing: 0) {
            if let confirmation {
                ConfirmationView(confirmation: confirmation) { self.confirmation = nil }
            } else {
                content
            }
        }
        .frame(width: Self.width)
        // 메뉴 막대 창의 기본 배경은 뒤가 비쳐, 어두운 배경 위의 밝은 화면에서 보조 글자를 읽을 수 없다
        .background(Color(nsColor: .windowBackgroundColor))
        .onAppear { store.viewDidOpen() }
        .onDisappear {
            store.viewDidClose()
            confirmation = nil
        }
        .task { await store.readUsage() }
    }

    @ViewBuilder private var content: some View {
        if let version = store.outdatedVersion {
            OutdatedNote(version: version)
        } else if case .missing = store.tool, !store.isRunning {
            MissingNote()
        } else {
            DaemonHeader(confirmation: $confirmation)
            Divider()
            if case .missing = store.tool { MissingRow() }
            if let problem = store.problem { ProblemRow(text: problem) }
            ScrollView {
                VStack(spacing: 0) { sections }
                    .onGeometryChange(for: Double.self) { $0.size.height } action: { contentHeight = $0 }
            }
            .frame(height: min(contentHeight, maxContentHeight))
            .scrollBounceBehavior(.basedOnSize)
        }
        Divider()
        PanelFooter()
    }

    @ViewBuilder private var sections: some View {
        if store.isRunning {
            if !store.waiting.isEmpty {
                WaitingSection()
                Divider()
            }
            ComputersSection(confirmation: $confirmation)
            Divider()
        }
        if store.isRunning || !store.sessions.isEmpty {
            SessionsSection(confirmation: $confirmation)
            Divider()
        }
        UsageSection()
    }
}

private struct DaemonHeader: View {
    @Environment(BridgeStore.self) private var store
    @Binding var confirmation: BridgeStore.Confirmation?

    var body: some View {
        HStack(spacing: 10) {
            Image(nsImage: BridgeIcon.image(store.isRunning ? .normal : .off)).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) {
                switch store.daemon {
                case .connecting:
                    Text("Looking for pbridged").font(.headline)
                case let .running(since):
                    Text("pbridged is running").font(.headline)
                    TimelineView(.everyMinute) { _ in
                        Text("For \(Self.duration(since: since))").font(.callout).foregroundStyle(Color.muted)
                    }
                case .stopped:
                    Text("pbridged is stopped").font(.headline)
                    Text("Messages and connections are off").font(.callout).foregroundStyle(Color.muted)
                }
            }
            Spacer()
            if store.isRunning {
                Button("Stop…") { confirmation = .stopDaemon }.disabled(store.isBusy("daemon") || store.pbridge == nil)
            } else if store.daemon == .stopped {
                Button("Start pbridged") { store.startDaemon() }
                    .buttonStyle(.borderedProminent)
                    .disabled(store.isBusy("daemon") || store.pbridge == nil)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 11)
    }

    private static func duration(since date: Date) -> String {
        let minutes = max(0, Int(Date.now.timeIntervalSince(date) / 60))
        return Duration.seconds(minutes * 60).formatted(.units(allowed: [.days, .hours, .minutes], width: .wide, maximumUnitCount: 2))
    }
}

private struct ProblemRow: View {
    @Environment(BridgeStore.self) private var store
    let text: String

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            Image(systemName: "xmark.octagon").foregroundStyle(Color.bad).accessibilityHidden(true)
            Text(text.visible).font(.callout).textSelection(.enabled).lineLimit(6).frame(maxWidth: .infinity, alignment: .leading)
            Button("Close", systemImage: "xmark") { store.problem = nil }.buttonStyle(.plain).labelStyle(.iconOnly)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 9)
        Divider()
    }
}

private struct PanelFooter: View {
    @Environment(BridgeStore.self) private var store
    @Environment(\.openWindow) private var openWindow
    @Environment(\.openSettings) private var openSettings

    var body: some View {
        HStack {
            if store.isRunning, store.outdatedVersion == nil {
                Button("Connect a Computer…", systemImage: "plus") { open { openWindow(id: WindowID.connect) } }
                    .disabled(store.pbridge == nil)
            }
            Spacer()
            Menu("More", systemImage: "gearshape") {
                Button("Settings…") { open { openSettings() } }.keyboardShortcut(",")
                Button("Show the pbridged Log") {
                    open { openWindow(id: WindowID.log, value: LogTarget(name: "pbridged", computer: nil, source: .daemon)) }
                }
                Divider()
                Button("Quit (pbridged keeps running)") { NSApp.terminate(nil) }.keyboardShortcut("q")
            }
            .labelStyle(.iconOnly)
            .menuStyle(.borderlessButton)
            .menuIndicator(.hidden)
            .fixedSize()
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 9)
    }

    // Dock 에 없는 앱은 스스로 앞으로 나와야 창이 다른 앱 뒤에 열리지 않는다
    private func open(_ action: () -> Void) {
        NSApp.activate(ignoringOtherApps: true)
        action()
    }
}

private struct MissingNote: View {
    @Environment(BridgeStore.self) private var store

    var body: some View {
        EmptyNote(symbol: "terminal", title: String(localized: "pbridge was not found"), text: String(localized: "This app shows and controls pbridge. Install it in a terminal. It needs Node.js 22.13 or later.")) {
            CommandBox(command: "npm install -g peer-bridge")
            FindPbridgeButtons()
        }
        .padding(.horizontal, 8)
    }
}

// pbridged 는 실행 중인데 앱이 pbridge 명령을 찾지 못한 때. 소켓으로 하는 일은 되고 명령을 실행하는 일은 되지 않는다
private struct MissingRow: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("The pbridge command was not found, so this app cannot stop pbridged, connect a computer or read AI usage.")
                .fixedSize(horizontal: false, vertical: true)
            FindPbridgeButtons()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 14)
        .padding(.vertical, 9)
        Divider()
    }
}

private struct FindPbridgeButtons: View {
    @Environment(BridgeStore.self) private var store

    var body: some View {
        HStack {
            Button("Choose Its Location…") { PbridgePicker.pick(for: store) }
            Button("Search Again") { Task { await store.searchAgain() } }.buttonStyle(.borderedProminent)
        }
    }
}

private struct OutdatedNote: View {
    @Environment(BridgeStore.self) private var store
    let version: String

    // 명령은 새 판이고 실행 중인 pbridged 만 이전 판일 수 있다
    private var isOnlyDaemonOld: Bool { store.pbridge?.isSupported == true }

    var body: some View {
        EmptyNote(
            symbol: "arrow.clockwise",
            title: String(localized: "pbridge \(version.visibleLine) is an older version"),
            text: isOnlyDaemonOld
                ? String(localized: "The running pbridged is older than the installed pbridge. Restart it. Headless sessions of pbridged end.")
                : String(localized: "This app needs \(Pbridge.requiredVersion) or later. Update it, then restart pbridged.")
        ) {
            CommandBox(command: isOnlyDaemonOld ? "pbridge daemon stop && pbridge daemon start" : "npm install -g peer-bridge@latest")
            Button("Search Again") { Task { await store.searchAgain() } }.buttonStyle(.borderedProminent)
        }
        .padding(.horizontal, 8)
    }
}

// 승인 요청 · 질문 · 실패한 세션
private struct WaitingSection: View {
    @Environment(BridgeStore.self) private var store

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            SectionTitle(text: "Waiting for you")
            ForEach(store.waiting) { item in
                Group {
                    switch item {
                    case let .approval(approval): ApprovalCard(item: item, approval: approval)
                    case let .question(session): QuestionCard(item: item, session: session)
                    case let .failure(session): FailureCard(item: item, session: session)
                    }
                }
                .padding(11)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(.quaternary.opacity(0.4), in: .rect(cornerRadius: 8))
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
    }
}

private struct CardTitle: View {
    let text: String
    let symbol: String
    let color: Color

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Image(systemName: symbol).foregroundStyle(color).accessibilityHidden(true)
            Text(text).fontWeight(.semibold).fixedSize(horizontal: false, vertical: true)
        }
    }
}

private struct ApprovalCard: View {
    // 이보다 길면 처음에는 앞부분만 보인다. 끝까지 펼쳐야 승인할 수 있다
    private static let shortLength = 240
    private static let shortLines = 5

    @Environment(BridgeStore.self) private var store
    @State private var isExpanded = false
    let item: WaitingItem
    let approval: Approval

    private var isShort: Bool { item.detail.count <= Self.shortLength && item.detail.split(separator: "\n").count <= Self.shortLines }
    private var isAllShown: Bool { isShort || isExpanded }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            CardTitle(text: item.title, symbol: "exclamationmark.triangle", color: .caution)
            if !item.detail.isEmpty {
                Text(item.detail)
                    .font(.callout.monospaced())
                    .lineLimit(isAllShown ? nil : Self.shortLines)
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(8)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(.quaternary.opacity(0.6), in: .rect(cornerRadius: 6))
            }
            Group {
                if let starter = approval.startedBy { Text("Started by \(starter.visibleLine)") }
                if let end = approval.expiresAt.date {
                    TimelineView(.periodic(from: .now, by: 10)) { context in
                        Text("Denied automatically in \(max(0, Int((end.timeIntervalSince(context.date) / 60).rounded(.up)))) min")
                    }
                }
            }
            .font(.callout)
            .foregroundStyle(Color.muted)
            HStack {
                Spacer()
                Button("Deny") { store.answer(approval, isApproved: false) }
                if isAllShown {
                    Button("Approve") { store.answer(approval, isApproved: true) }.buttonStyle(.borderedProminent)
                } else {
                    Button("Show All") { isExpanded = true }
                }
            }
            .disabled(store.isBusy(approval.id))
        }
    }
}

private struct QuestionCard: View {
    let item: WaitingItem
    let session: Session

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            CardTitle(text: item.title, symbol: "questionmark.circle", color: .caution)
            if !item.detail.isEmpty { Text(item.detail).font(.callout).lineLimit(4) }
            HStack {
                Spacer()
                OpenInTerminalButton(session: session)
            }
        }
    }
}

private struct FailureCard: View {
    @Environment(BridgeStore.self) private var store
    let item: WaitingItem
    let session: Session

    // pbridge card 명령은 이 컴퓨터가 띄운 카드만 다룬다
    private var isOwn: Bool { session.computer == nil || session.peer.card?.remote != nil }

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            CardTitle(text: item.title, symbol: "xmark.circle", color: .bad)
            Text(verbatim: [AIName.of(session.peer.runtime), session.computer, item.detail].compactMap(\.self).joined(separator: " · "))
                .font(.callout).foregroundStyle(Color.muted).lineLimit(4).fixedSize(horizontal: false, vertical: true)
            HStack {
                Spacer()
                if isOwn {
                    Button("Hide") { store.dismiss(session) }
                    if session.peer.canResume == true { Button("Resume") { store.resume(session) } }
                } else {
                    OpenInTerminalButton(session: session)
                }
            }
            .disabled(store.isBusy(session.id))
        }
    }
}

struct OpenInTerminalButton: View {
    @Environment(BridgeStore.self) private var store
    let session: Session

    var body: some View {
        if let command = session.peer.openCommand, session.isKnown {
            Group {
                // 세션이 스스로 등록했거나 그런지 알 수 없는 명령은 실행하지 않는다. 사용자가 터미널에 붙여 넣어 보고 실행한다
                if session.peer.isOpenCommandRegistered == false {
                    Button("Open in Terminal") { open(command) }
                } else {
                    Button("Copy Its Command") { Pasteboard.copy(command) }
                }
            }
            .help(command.visible)
        }
    }

    private func open(_ command: String) {
        do {
            try Terminal.open(command)
        } catch {
            store.problem = error.localizedDescription
        }
    }
}
