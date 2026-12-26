import SwiftUI

// 되돌릴 수 없는 일의 확인. 패널에서는 패널 안에, 세션 창에서는 sheet 로 나온다. 따로 창을 띄우면 메뉴 막대의 패널이 닫힌다
struct ConfirmationView: View {
    @Environment(BridgeStore.self) private var store
    @State private var includesDescendants = false
    let confirmation: BridgeStore.Confirmation
    let onClose: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            Text(title).font(.headline)
            message.font(.callout).fixedSize(horizontal: false, vertical: true)
            HStack {
                Button(action: onClose) { Text("Cancel").frame(maxWidth: .infinity) }.keyboardShortcut(.cancelAction)
                Button(role: .destructive) {
                    confirm()
                    onClose()
                } label: {
                    Text(action).frame(maxWidth: .infinity).foregroundStyle(Color.bad)
                }
            }
            .controlSize(.large)
        }
        .padding(18)
        .frame(width: PanelView.width, alignment: .leading)
    }

    private var title: String {
        switch confirmation {
        case .stopDaemon: String(localized: "Stop pbridged?")
        case let .stopSession(session, _): String(localized: "Stop \(session.name)?")
        case let .remove(computer): String(localized: "Remove \(computer.name)?")
        }
    }

    private var action: LocalizedStringKey {
        if case .remove = confirmation { "Remove" } else { "Stop" }
    }

    @ViewBuilder private var message: some View {
        switch confirmation {
        case .stopDaemon:
            let ending = store.sessions.filter { $0.computer == nil && $0.peer.hasWorker == true }
            let staying = store.sessions.filter { !($0.computer == nil && $0.peer.hasWorker == true) }
            if !ending.isEmpty { Text("Sessions that end now: \(Self.names(ending))") }
            if !staying.isEmpty { Text("Sessions that keep running: \(Self.names(staying))") }
            Text("Messages and connections stay off until you start it again.")
        case let .stopSession(session, descendants):
            Text("It runs on \(session.computer ?? store.computerName.visibleLine). The answer it is writing now is lost.")
            let stoppable = descendants.filter(\.canStop)
            if !stoppable.isEmpty {
                Toggle("Also stop the sessions it started: \(Self.names(stoppable))", isOn: $includesDescendants)
            }
        case let .remove(computer):
            Text("The two computers forget each other. Sessions running on \(computer.name) keep running. To use it again, connect it again.")
        }
    }

    private static func names(_ sessions: [Session]) -> String {
        sessions.map(\.name).formatted(.list(type: .and, width: .narrow))
    }

    private func confirm() {
        switch confirmation {
        case .stopDaemon: store.stopDaemon()
        case let .stopSession(session, descendants): store.stop([session] + (includesDescendants ? descendants : []))
        case let .remove(computer): store.remove(computer)
        }
    }
}
