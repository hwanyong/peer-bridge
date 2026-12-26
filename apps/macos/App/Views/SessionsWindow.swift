import SwiftUI

// 전체 세션을 표로 보는 창(시안 B 의 세션 페이지)
struct SessionsWindow: View {
    @Environment(BridgeStore.self) private var store
    @State private var selected: String?
    @State private var confirmation: BridgeStore.Confirmation?

    private var rows: [SessionNode] { SessionNode.rows(store.trees) }

    var body: some View {
        Group {
            if !store.isRunning {
                EmptyNote(symbol: "pause.circle", title: String(localized: "pbridged is stopped"), text: String(localized: "Messages and connections are off")) {
                    Button("Start pbridged") { store.startDaemon() }.buttonStyle(.borderedProminent).disabled(store.pbridge == nil || store.isBusy("daemon"))
                }
            } else if rows.isEmpty {
                NoSessionsNote()
            } else {
                HStack(spacing: 0) {
                    table
                    Divider()
                    detail.frame(width: 300).frame(maxHeight: .infinity, alignment: .top)
                }
            }
        }
        .frame(minWidth: 720, minHeight: 320)
        .onAppear { store.viewDidOpen() }
        .onDisappear { store.viewDidClose() }
        .sheet(isPresented: Binding { confirmation != nil } set: { if !$0 { confirmation = nil } }) {
            if let confirmation { ConfirmationView(confirmation: confirmation) { self.confirmation = nil } }
        }
    }

    private var table: some View {
        Table(rows, selection: $selected) {
            TableColumn("Session") { node in
                Text(node.session.name).padding(.leading, Double(node.depth) * 16)
            }
            .width(min: 140, ideal: 200)
            TableColumn("AI") { Text(AIName.of($0.session.peer.runtime)) }.width(min: 80, ideal: 100)
            TableColumn("Computer") { Text($0.session.computer ?? store.computerName.visibleLine) }.width(min: 80, ideal: 120)
            TableColumn("Status") { $0.session.status.label }.width(min: 90, ideal: 110)
        }
    }

    @ViewBuilder private var detail: some View {
        if let node = rows.first(where: { $0.id == selected }) {
            let session = node.session
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    Text(session.name).font(.headline)
                    if let problem = store.problem { Text(problem.visible).font(.callout).foregroundStyle(Color.bad) }
                    field("Started by", session.peer.parents?.first?.name.visibleLine ?? String(localized: "You"))
                    if !node.children.isEmpty { field("Started", node.children.map(\.session.name).formatted(.list(type: .and, width: .narrow))) }
                    field("Allowed", allowed(session.peer))
                    if let asked = session.peer.ask, !asked.isEmpty { field("After approval", asked.joined(separator: ", ")) }
                    if let folder = session.peer.cwd { field("Folder", folder.visibleLine) }
                    if let summary = session.peer.summary { field("Latest", summary.visible) }
                    VStack(alignment: .leading) {
                        SessionActions(session: session) { confirmation = .stopSession(session, descendants: node.descendants) }
                    }
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        } else {
            Text("Select a session").foregroundStyle(Color.muted).frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private func field(_ label: LocalizedStringKey, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(label).font(.callout).foregroundStyle(Color.muted)
            Text(value).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func allowed(_ peer: Peer) -> String {
        guard let allow = peer.allow else { return String(localized: "Everything") }
        return allow.isEmpty ? String(localized: "Only reports and questions") : allow.joined(separator: ", ")
    }
}
