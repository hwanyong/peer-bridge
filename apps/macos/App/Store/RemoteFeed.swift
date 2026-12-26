import Foundation

// 등록한 컴퓨터 하나의 세션 목록. 이벤트에는 어느 컴퓨터의 것인지가 없어 컴퓨터마다 연결을 따로 연다
final class RemoteFeed {
    // 상대가 요청을 받지 못했을 때 다시 구독하기까지의 시간
    private static let retryTime = Duration.seconds(5)

    private let computer: String
    private let socketPath: String
    private let onSnapshot: (Snapshot) -> Void
    private var task: Task<Void, Never>?
    private var connection: BridgeConnection?
    private var refresher: Refresher?

    init(computer: String, socketPath: String, onSnapshot: @escaping (Snapshot) -> Void) {
        self.computer = computer
        self.socketPath = socketPath
        self.onSnapshot = onSnapshot
        task = Task { [weak self] in
            while !Task.isCancelled {
                try? await self?.follow()
                try? await Task.sleep(for: Self.retryTime)
            }
        }
    }

    func stop() {
        task?.cancel()
        refresher?.stop()
        connection?.close()
    }

    func refresh() {
        refresher?.request()
    }

    private func follow() async throws {
        let connection = BridgeConnection(socketPath: socketPath)
        self.connection = connection
        defer { connection.close() }
        try await connection.open()
        let subscription: Subscription = try await connection.call(on: computer, "monitor.subscribe", SnapshotRequest.live)
        onSnapshot(subscription.snapshot)
        let refresher = Refresher { [weak self] in
            guard let self, let snapshot: Snapshot = try? await connection.call(on: computer, "monitor.snapshot", SnapshotRequest.live) else { return }
            onSnapshot(snapshot)
        }
        self.refresher = refresher
        for await _ in connection.events { refresher.request() }
    }
}

enum SnapshotRequest {
    // 카드와 pbridged 에 등록한 세션. 파일만 읽어 빠르다
    static var live: [String: Any] { ["include_host": false, "include_cards": true, "include_offline": false] }
    // 사용자가 직접 연 세션도 찾는다. 몇 초 걸릴 수 있다
    static var full: [String: Any] { ["include_host": true, "include_cards": true, "include_offline": false] }
}

// 0.3초 동안 온 요청을 모아 action 을 한 번 실행한다. 실행하는 동안 온 요청은 끝난 뒤 한 번 더 실행한다
final class Refresher {
    private static let gatherTime = Duration.milliseconds(300)

    private let action: () async -> Void
    private var task: Task<Void, Never>?
    private var isRequested = false

    init(action: @escaping () async -> Void) {
        self.action = action
    }

    func request() {
        isRequested = true
        guard task == nil else { return }
        task = Task {
            while isRequested, !Task.isCancelled {
                try? await Task.sleep(for: Self.gatherTime)
                isRequested = false
                await action()
            }
            task = nil
        }
    }

    func stop() {
        isRequested = false
        task?.cancel()
    }
}
