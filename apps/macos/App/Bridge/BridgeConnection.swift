import Foundation
import Network

struct BridgeError: LocalizedError, Decodable {
    let code: String
    let message: String

    var errorDescription: String? { message }

    var isClosed: Bool { code == Self.closed.code }

    static let closed = BridgeError(code: "CLOSED", message: String(localized: "pbridged closed the connection."))
}

struct MonitorEvent: Decodable {
    let event: String
}

// broker.sock 연결 하나. 줄마다 JSON-RPC 2.0 메시지 하나이고, monitor.subscribe 를 부른 뒤에는 이벤트가 events 로 온다.
// 연결이 닫히면 events 가 끝나고 기다리던 요청은 모두 실패한다
final class BridgeConnection {
    private struct Head: Decodable {
        let id: Int?
        let method: String?
        let error: BridgeError?
    }

    private struct Response<Result: Decodable>: Decodable {
        let result: Result
    }

    private struct Notification: Decodable {
        let params: MonitorEvent
    }

    let events: AsyncStream<MonitorEvent>
    private let sendEvent: AsyncStream<MonitorEvent>.Continuation
    private let connection: NWConnection
    private var opening: CheckedContinuation<Void, any Error>?
    private var waiting: [Int: CheckedContinuation<Data, any Error>] = [:]
    private var lastId = 0
    private var received = Data()
    private var isClosed = false

    init(socketPath: String) {
        connection = NWConnection(to: .unix(path: socketPath), using: .tcp)
        (events, sendEvent) = AsyncStream.makeStream()
    }

    func open() async throws {
        connection.stateUpdateHandler = { [weak self] state in
            MainActor.assumeIsolated { self?.handle(state) }
        }
        try await withCheckedThrowingContinuation { continuation in
            opening = continuation
            connection.start(queue: .main)
        }
        receive()
    }

    func close() {
        finish(BridgeError.closed)
    }

    func call<Result: Decodable>(_ method: String, _ params: [String: Any] = [:], timeout: Duration = .seconds(30)) async throws -> Result {
        guard !isClosed else { throw BridgeError.closed }
        lastId += 1
        let id = lastId
        var line = try JSONSerialization.data(withJSONObject: ["jsonrpc": "2.0", "id": id, "method": method, "params": params])
        line.append(UInt8(ascii: "\n"))
        let limit = Task {
            try await Task.sleep(for: timeout)
            waiting.removeValue(forKey: id)?.resume(throwing: BridgeError(code: "TIMEOUT", message: String(localized: "pbridged did not answer in time.")))
        }
        defer { limit.cancel() }
        let response = try await withCheckedThrowingContinuation { continuation in
            waiting[id] = continuation
            connection.send(content: line, completion: .idempotent)
        }
        do {
            return try JSONDecoder.bridge().decode(Response<Result>.self, from: response).result
        } catch {
            throw BridgeError(code: "UNREADABLE", message: String(localized: "This app could not read the answer of pbridged to \(method): \(String(describing: error))"))
        }
    }

    // 등록한 컴퓨터(computer)의 pbridged 에서 실행한다. nil 이면 이 컴퓨터다
    func call<Result: Decodable>(on computer: String?, _ method: String, _ params: [String: Any] = [:], timeout: Duration = .seconds(30)) async throws -> Result {
        guard let computer else { return try await call(method, params, timeout: timeout) }
        let milliseconds = Int(timeout.components.seconds) * 1000
        return try await call("remote.call", ["remote": computer, "method": method, "params": params, "timeout_ms": milliseconds], timeout: timeout + .seconds(5))
    }

    private func handle(_ state: NWConnection.State) {
        switch state {
        case .ready:
            opening?.resume()
            opening = nil
        // 소켓 파일이 없거나 받는 프로세스가 없으면 NWConnection 은 waiting 으로 기다린다. 다시 시도하는 간격은 부르는 쪽이 정한다
        case let .waiting(error), let .failed(error):
            finish(error)
        default:
            break
        }
    }

    private func receive() {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 1 << 20) { [weak self] data, _, isComplete, error in
            MainActor.assumeIsolated {
                guard let self, !self.isClosed else { return }
                if let data { self.read(data) }
                if isComplete || error != nil { return self.finish(error ?? BridgeError.closed) }
                self.receive()
            }
        }
    }

    private func read(_ data: Data) {
        received.append(data)
        let lines = received.split(separator: UInt8(ascii: "\n"), omittingEmptySubsequences: false)
        guard lines.count > 1, let rest = lines.last else { return }
        for line in lines.dropLast() { route(Data(line)) }
        received = Data(rest)
    }

    private func route(_ line: Data) {
        guard let head = try? JSONDecoder.bridge().decode(Head.self, from: line) else { return }
        if let id = head.id, let continuation = waiting.removeValue(forKey: id) {
            if let error = head.error { return continuation.resume(throwing: error) }
            return continuation.resume(returning: line)
        }
        guard head.method == "channel.push", let notification = try? JSONDecoder.bridge().decode(Notification.self, from: line) else { return }
        sendEvent.yield(notification.params)
    }

    private func finish(_ error: any Error) {
        guard !isClosed else { return }
        isClosed = true
        connection.stateUpdateHandler = nil
        connection.cancel()
        opening?.resume(throwing: error)
        opening = nil
        let pending = waiting.values
        waiting = [:]
        for continuation in pending { continuation.resume(throwing: error) }
        sendEvent.finish()
    }
}
