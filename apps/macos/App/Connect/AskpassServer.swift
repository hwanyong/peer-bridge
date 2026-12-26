import Foundation
import Network

// ssh 가 묻는 것 하나. answer 를 한 번만 부른다
final class PasswordPrompt: Identifiable {
    // ssh 가 낸 글. 상대 컴퓨터가 정할 수 있다
    let text: String
    // 같은 단계에서 이미 답했는데 다시 물었으면 앞의 비밀번호가 틀린 것이다
    let isRetry: Bool
    private var reply: ((String?) -> Void)?

    init(text: String, isRetry: Bool, reply: @escaping (String?) -> Void) {
        self.text = text
        self.isRetry = isRetry
        self.reply = reply
    }

    func answer(_ password: String?) {
        reply?(password)
        reply = nil
    }

    func cancel() {
        answer(nil)
    }
}

// ssh 는 SSH_ASKPASS 의 프로그램(Askpass/main.swift)을 실행해 비밀번호를 받는다. 그 프로그램은 이 소켓으로 묻는 글을 보내고 답을 받아
// ssh 에 넘긴다. 비밀번호는 파일에도 환경 변수에도 적지 않는다. 소켓은 이 사용자만 여는 폴더에 있고 단계가 끝나면 지운다
final class AskpassServer {
    private static let maxPromptLength = 4096

    let environment: [String: String]
    private let folder: URL
    private let listener: NWListener
    private var connections: [NWConnection] = []
    private var promptCount = 0

    init(onPrompt: @escaping @MainActor (PasswordPrompt) -> Void) throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "pb-\(UUID().uuidString.prefix(8))")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        let socketPath = folder.appending(path: "ask").path
        let helper = Bundle.main.url(forAuxiliaryExecutable: "peer-bridge-askpass")
        environment = [
            "SSH_ASKPASS": helper?.path ?? "",
            "SSH_ASKPASS_REQUIRE": "force",
            "PBRIDGE_ASKPASS_SOCKET": socketPath,
        ]
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .unix(path: socketPath)
        listener = try NWListener(using: parameters)
        listener.newConnectionHandler = { [weak self] connection in
            MainActor.assumeIsolated { self?.accept(connection, onPrompt) }
        }
        listener.start(queue: .main)
    }

    func close() {
        listener.cancel()
        for connection in connections { connection.cancel() }
        try? FileManager.default.removeItem(at: folder)
    }

    // 묻는 쪽은 글을 다 보내면 쓰기를 닫는다
    private func accept(_ connection: NWConnection, _ onPrompt: @escaping @MainActor (PasswordPrompt) -> Void) {
        connections.append(connection)
        connection.start(queue: .main)
        connection.receive(minimumIncompleteLength: Self.maxPromptLength, maximumLength: Self.maxPromptLength) { [weak self] data, _, _, _ in
            MainActor.assumeIsolated {
                guard let self, let data else { return connection.cancel() }
                self.promptCount += 1
                onPrompt(PasswordPrompt(text: String(decoding: data, as: UTF8.self), isRetry: self.promptCount > 1) { password in
                    guard let password else { return connection.cancel() }
                    connection.send(content: Data("\(password)\n".utf8), contentContext: .finalMessage, completion: .contentProcessed { _ in connection.cancel() })
                })
            }
        }
    }
}
