import SwiftUI

// 카드 세션의 로그, peer 의 메시지, pbridged 의 로그. 창이 열려 있는 동안 1초마다 이어 읽는다
struct LogWindow: View {
    // 이보다 긴 로그는 끝부분만 둔다
    private static let maxBytes = 512 * 1024
    private static let interval = Duration.seconds(1)

    @Environment(BridgeStore.self) private var store
    @State private var text = ""
    @State private var problem: String?
    @State private var isEnded = false
    let target: LogTarget

    var body: some View {
        VStack(spacing: 0) {
            GeometryReader { area in
                ScrollView {
                    Text(text)
                        .font(.callout.monospaced())
                        .textSelection(.enabled)
                        .padding(14)
                        .frame(maxWidth: .infinity, minHeight: area.size.height, alignment: .topLeading)
                }
                .defaultScrollAnchor(.bottom)
            }
            .background(.background)
            Divider()
            HStack {
                Text(status).font(.callout).foregroundStyle(problem == nil ? Color.muted : Color.bad).lineLimit(2)
                Spacer()
                Button("Copy All") { Pasteboard.copy(text) }.disabled(text.isEmpty)
                if let session { OpenInTerminalButton(session: session) }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 9)
        }
        .frame(minWidth: 420, minHeight: 240)
        .navigationTitle("Log: \(target.name)")
        .task { await follow() }
    }

    private var session: Session? { store.sessions.first { $0.logTarget == target } }

    private var status: String {
        if let problem { return problem.visible }
        if isEnded { return String(localized: "The session ended") }
        guard let computer = target.computer else { return String(localized: "Showing new lines as they arrive") }
        return String(localized: "Showing new lines as they arrive. Read from \(computer)")
    }

    private func follow() async {
        var bytes = Data()
        var offset = 0
        while !Task.isCancelled, !isEnded {
            do {
                switch target.source {
                case let .card(id):
                    let page = try await store.cardLog(id, on: target.computer, from: offset)
                    offset = page.next
                    let added = Data(base64Encoded: page.data) ?? Data()
                    if !added.isEmpty { bytes = Data((bytes + added).suffix(Self.maxBytes)) }
                    show(bytes)
                    // 끝난 세션도 남은 로그를 다 읽은 뒤에 멈춘다
                    isEnded = !page.isRunning && added.isEmpty
                case let .peer(id):
                    let entries = try await store.messages(of: id, on: target.computer).entries
                    show(entries.map(Self.line).joined(separator: "\n\n"))
                case .daemon:
                    show(try readDaemonLog())
                }
                problem = nil
            } catch {
                problem = error.localizedDescription
            }
            try? await Task.sleep(for: Self.interval)
        }
    }

    private func readDaemonLog() throws -> Data {
        guard let url = store.daemonLogURL else { return Data() }
        let file = try FileHandle(forReadingFrom: url)
        defer { try? file.close() }
        let size = try file.seekToEnd()
        try file.seek(toOffset: size > UInt64(Self.maxBytes) ? size - UInt64(Self.maxBytes) : 0)
        return try file.readToEnd() ?? Data()
    }

    private func show(_ data: Data) {
        show(String(decoding: data, as: UTF8.self))
    }

    private func show(_ raw: String) {
        let shown = raw.replacing("\r\n", with: "\n").visible
        if shown != text { text = shown }
    }

    private static func line(_ entry: MessageLog.Entry) -> String {
        let time = entry.createdAt.date?.formatted(date: .omitted, time: .standard) ?? entry.createdAt
        let sender = [entry.fromRuntime, entry.fromName].compactMap(\.self).joined(separator: ":")
        return "\(time) \(sender) → \(entry.toRaw ?? "")\n\(entry.body ?? "")"
    }
}
