import AppKit
import Observation

// 화면이 보는 상태. 판정과 규칙은 pbridged 와 pbridge 명령에 있고, 여기서는 받은 값을 모아 화면의 모양으로 바꾼다
@Observable
final class BridgeStore {
    enum Daemon: Equatable {
        case connecting
        case running(since: Date)
        case stopped
    }

    enum Tool {
        case searching
        case missing
        case found(Pbridge)
    }

    // 사용자에게 확인을 받을 일
    enum Confirmation {
        case stopDaemon
        case stopSession(Session, descendants: [Session])
        case remove(Computer)
    }

    private struct LastRows {
        var sessions: [Session]
        var seenAt: Date
    }

    private static let hostScanInterval = Duration.seconds(10)
    private static let firstRetry = Duration.seconds(1)
    private static let lastRetry = Duration.seconds(10)
    // 잠깐 끊겼다가 다시 연결되는 것은 아이콘에 내지 않는다
    static let lostAfter: TimeInterval = 10
    static let usageLifetime: TimeInterval = 5 * 60

    private(set) var daemon = Daemon.connecting
    private(set) var daemonVersion: String?
    private(set) var tool = Tool.searching
    private(set) var computers: [Computer] = []
    private(set) var approvals: [Approval] = []
    private(set) var sessions: [Session] = []
    private(set) var failures: [Session] = []
    private(set) var isLost = false
    private(set) var usage: UsageReport?
    private(set) var isReadingUsage = false
    private(set) var usageError: String?
    // 진행 중인 요청. 같은 버튼을 두 번 누르지 않게 한다
    private(set) var busy: Set<String> = []
    var problem: String?

    let computerName = SystemName.computer
    let connect: ConnectFlow

    private let preferences: Preferences
    private let notifier = Notifier()
    private var shell: ShellEnvironment?
    private var connection: BridgeConnection?
    private var refresher: Refresher?
    private var snapshot: Snapshot?
    // 사용자가 직접 연 세션. 창이나 패널이 열려 있을 때만 찾는다
    private var hostPeers: [Peer] = []
    private var remoteSnapshots: [String: Snapshot] = [:]
    private var lastRows: [String: LastRows] = [:]
    private var feeds: [String: RemoteFeed] = [:]
    private var lostSince: [String: Date] = [:]
    private var openViews = 0
    private var scan: Task<Void, Never>?
    private var retryWait: Task<Void, any Error>?

    init(preferences: Preferences) {
        self.preferences = preferences
        connect = ConnectFlow()
        Task { await start() }
        Task { await watchLostComputers() }
    }

    // MARK: 화면에 내는 값

    var pbridge: Pbridge? {
        if case let .found(pbridge) = tool { pbridge } else { nil }
    }

    var isRunning: Bool {
        if case .running = daemon { true } else { false }
    }

    // 이 앱에 필요한 것보다 낮은 판. 실행 중인 pbridged 의 판을 먼저 본다
    var outdatedVersion: String? {
        [isRunning ? daemonVersion : nil, pbridge?.version].compactMap(\.self).first { !Pbridge.isSupported($0) }
    }

    var waiting: [WaitingItem] {
        approvals.map(WaitingItem.approval) + sessions.filter { $0.status == .asked }.map(WaitingItem.question) + failures.map(WaitingItem.failure)
    }

    var trees: [SessionNode] { SessionNode.trees(of: sessions) }

    var iconState: BridgeIcon.State {
        if !isRunning { return .off }
        if !waiting.isEmpty { return .waiting(waiting.count) }
        return isLost ? .lost : .normal
    }

    func sessionCount(on computer: String?) -> Int {
        sessions.count { $0.computer == computer && $0.isKnown }
    }

    func isBusy(_ key: String) -> Bool { busy.contains(key) }

    // MARK: pbridge 와 연결

    private func start() async {
        shell = await ShellEnvironment.read()
        Task { await findPbridge() }
        await follow()
    }

    func findPbridge() async {
        guard let shell else { return }
        tool = .searching
        let found = await Pbridge.find(chosenPath: preferences.pbridgePath, shell: shell)
        tool = found.map(Tool.found) ?? .missing
        connect.pbridge = found
        await readStoppedCards()
    }

    // 셸의 환경 변수를 다시 읽는다. 앱을 연 뒤에 pbridge 를 설치했으면 PATH 가 달라졌을 수 있다
    func searchAgain() async {
        tool = .searching
        shell = await ShellEnvironment.read()
        await findPbridge()
    }

    func choosePbridge(path: String?) async {
        preferences.pbridgePath = path
        await findPbridge()
    }

    // pbridged 에 연결하고, 끊기면 1초부터 두 배씩 최대 10초 간격으로 다시 연결한다. pbridged 를 스스로 띄우지는 않는다
    private func follow() async {
        var retry = Self.firstRetry
        while !Task.isCancelled {
            do {
                if try await subscribe() { retry = Self.firstRetry }
            } catch let error as BridgeError where !error.isClosed {
                problem = error.localizedDescription
            } catch {
                // 소켓에 연결하지 못했다. pbridged 가 멈춰 있는 보통의 경우다
            }
            clear()
            await readStoppedCards()
            let wait = Task { [retry] in try await Task.sleep(for: retry) }
            retryWait = wait
            // 사용자가 pbridged 를 시작하면 기다리지 않고 연결한다(startDaemon)
            if case .failure = await wait.result { retry = Self.firstRetry } else { retry = min(retry * 2, Self.lastRetry) }
        }
    }

    // 연결했으면 참. 연결이 닫힐 때 반환한다
    private func subscribe() async throws -> Bool {
        guard let shell else { return false }
        let connection = BridgeConnection(socketPath: "\(shell.homeDirectory)/broker.sock")
        defer { connection.close() }
        try await connection.open()
        let ping: Ping = try await connection.call("daemon.ping")
        guard ping.protocolVersion == 1 else { return false }
        let status: DaemonStatus = try await connection.call("daemon.status")
        let subscription: Subscription = try await connection.call("monitor.subscribe", SnapshotRequest.live)
        self.connection = connection
        daemonVersion = status.version
        daemon = .running(since: status.startedAt.date ?? .now)
        snapshot = subscription.snapshot
        let refresher = Refresher { [weak self] in await self?.refresh(over: connection) }
        self.refresher = refresher
        refresher.request()
        scanHostSessions()
        for await _ in connection.events { refresher.request() }
        return true
    }

    private func refresh(over connection: BridgeConnection) async {
        do {
            let newSnapshot: Snapshot = try await connection.call("monitor.snapshot", SnapshotRequest.live)
            let list: ComputerList = try await connection.call("remote.list")
            guard connection === self.connection else { return }
            snapshot = newSnapshot
            computers = list.remotes
            updateFeeds()
            rebuild()
        } catch {
            // 연결이 끊긴 것은 follow 가 상태로 보여 준다. 그 밖에는 화면의 목록이 이전 것이라는 뜻이다
            if connection === self.connection, (error as? BridgeError)?.isClosed != true { problem = error.localizedDescription }
        }
    }

    private func updateFeeds() {
        guard let shell else { return }
        let connected = Set(computers.filter { $0.state == "connected" }.map(\.name))
        for (name, feed) in feeds where !connected.contains(name) {
            feed.stop()
            feeds[name] = nil
            remoteSnapshots[name] = nil
        }
        for name in connected where feeds[name] == nil {
            feeds[name] = RemoteFeed(computer: name, socketPath: "\(shell.homeDirectory)/broker.sock") { [weak self] snapshot in
                self?.remoteSnapshots[name] = snapshot
                self?.rebuild()
            }
        }
        let names = Set(computers.map(\.name))
        lastRows = lastRows.filter { names.contains($0.key) }
        let lost = computers.filter { ["disconnected", "rejected"].contains($0.state) }.map(\.name)
        lostSince = Dictionary(uniqueKeysWithValues: lost.map { ($0, lostSince[$0] ?? .now) })
            // 다시 시도하는 동안에는 connecting 이 된다. 연결되기 전까지는 계속 끊긴 것이다
            .merging(lostSince.filter { name, _ in computers.contains { $0.name == name && $0.state == "connecting" } }) { first, _ in first }
        updateLost()
    }

    private func updateLost() {
        isLost = lostSince.values.contains { Date.now.timeIntervalSince($0) > Self.lostAfter }
    }

    private func watchLostComputers() async {
        while !Task.isCancelled {
            try? await Task.sleep(for: .seconds(1))
            updateLost()
        }
    }

    private func clear() {
        connection = nil
        refresher?.stop()
        for feed in feeds.values { feed.stop() }
        feeds = [:]
        remoteSnapshots = [:]
        lastRows = [:]
        lostSince = [:]
        snapshot = nil
        hostPeers = []
        computers = []
        approvals = []
        failures = []
        sessions = []
        daemonVersion = nil
        isLost = false
        daemon = .stopped
    }

    // MARK: 세션 목록

    // 화면이 열려 있는 동안 불린다. 사용자가 직접 연 세션은 이벤트가 없어 다시 읽는다
    func viewDidOpen() {
        openViews += 1
        scanHostSessions()
    }

    func viewDidClose() {
        openViews -= 1
        guard openViews == 0 else { return }
        scan?.cancel()
        scan = nil
        hostPeers = []
        rebuild()
    }

    private func scanHostSessions() {
        guard openViews > 0, scan == nil else { return }
        scan = Task {
            while !Task.isCancelled {
                if let connection, let full: Snapshot = try? await connection.call("monitor.snapshot", SnapshotRequest.full), !Task.isCancelled {
                    hostPeers = full.peers.filter { $0.source != "broker" && $0.card == nil }
                    rebuild()
                } else if !isRunning {
                    await readStoppedCards()
                }
                try? await Task.sleep(for: Self.hostScanInterval)
            }
        }
    }

    private func rebuild() {
        guard let snapshot else { return }
        approvals = snapshot.approvals ?? []
        let connected = Set(feeds.keys)
        for (name, remote) in remoteSnapshots {
            // 상대의 목록에 있는, 상대가 다른 컴퓨터에 띄운 카드는 그 컴퓨터의 목록에 있다
            lastRows[name] = LastRows(sessions: remote.peers.filter { $0.card?.remote == nil }.map { Session(peer: $0, computer: name) }, seenAt: .now)
        }
        let remoteRows = lastRows.flatMap { name, rows in
            rows.sessions.map { row in
                var session = row
                session.isKnown = remoteSnapshots[name] != nil
                session.lastSeen = session.isKnown ? nil : rows.seenAt
                return session
            }
        }
        let remoteKeys = Set(remoteRows.flatMap(\.keys))
        let localRows = snapshot.peers.compactMap { peer -> Session? in
            guard let remote = peer.card?.remote else { return Session(peer: peer, computer: nil) }
            // 등록한 컴퓨터에 띄운 카드. 그 컴퓨터의 목록에 있으면 그 줄이 지금 상태다
            if let id = peer.card?.sessionId, remoteKeys.contains(id) { return nil }
            return Session(peer: peer, computer: remote.name, lastSeen: remote.confirmedAt.map { Date(timeIntervalSince1970: $0 / 1000) }, isKnown: connected.contains(remote.name))
        }
        let liveKeys = Set(localRows.flatMap(\.keys))
        let hostRows = hostPeers.map { Session(peer: $0, computer: nil) }.filter { liveKeys.isDisjoint(with: $0.keys) }
        let callers = Set(approvals.map(\.caller))
        sessions = (localRows + hostRows + remoteRows)
            .map { row in
                var session = row
                session.isAwaitingApproval = callers.contains(session.computer.map { "\(session.peer.handle)@\($0)" } ?? session.peer.handle)
                return session
            }
            .sorted { ($0.name, $0.id) < ($1.name, $1.id) }
        failures = (snapshot.failedCards ?? []).map { Session(peer: $0, computer: $0.card?.remote?.name) }
            + connected.sorted().flatMap { name in (remoteSnapshots[name]?.failedCards ?? []).filter { $0.card?.remote == nil }.map { Session(peer: $0, computer: name) } }
        notifier.update(waiting, isEnabled: preferences.notifies)
    }

    // pbridged 가 멈춰 있어도 카드 세션은 계속 실행된다
    private func readStoppedCards() async {
        guard !isRunning, let pbridge, pbridge.isSupported else { return }
        // cards --json 의 키는 camelCase 다
        guard let entries: [CardEntry] = try? await pbridge.json(["cards", "--json"], decoder: JSONDecoder(), timeout: .seconds(20)), !isRunning else { return }
        sessions = entries.filter { ["working", "idle"].contains($0.state) }.map { Session(peer: Peer(card: $0), computer: nil) }
    }

    // MARK: 제어

    // 실패하면 problem 에 이유를 적는다
    func perform(_ key: String, _ action: @escaping () async throws -> Void) {
        guard busy.insert(key).inserted else { return }
        problem = nil
        Task {
            do {
                try await action()
            } catch {
                problem = error.localizedDescription
            }
            busy.remove(key)
            refresher?.request()
        }
    }

    private func needPbridge() throws -> Pbridge {
        guard let pbridge else { throw BridgeError(code: "PBRIDGE_MISSING", message: String(localized: "pbridge was not found")) }
        return pbridge
    }

    private func needConnection() throws -> BridgeConnection {
        guard let connection else { throw BridgeError.closed }
        return connection
    }

    func startDaemon() {
        perform("daemon") { [self] in
            try await needPbridge().run(["daemon", "start"], timeout: .seconds(30))
            retryWait?.cancel()
        }
    }

    func stopDaemon() {
        perform("daemon") { [self] in
            try await needPbridge().run(["daemon", "stop"], timeout: .seconds(30))
        }
    }

    func answer(_ approval: Approval, isApproved: Bool) {
        perform(approval.id) { [self] in
            let _: Ignored = try await needConnection().call("approval.answer", ["id": approval.id, "approve": isApproved])
        }
    }

    // 카드를 멈추는 데는 최대 15초가 걸리고, 다른 컴퓨터의 것은 연결하는 시간이 더해진다
    func stop(_ targets: [Session]) {
        for session in targets where session.canStop {
            perform(session.id) { [self] in
                let connection = try needConnection()
                if let id = session.peer.card?.sessionId {
                    let _: Ignored = try await connection.call(on: session.computer, "card.stop", ["sessionId": id], timeout: .seconds(60))
                } else if let id = session.peer.peerId {
                    let _: Ignored = try await connection.call(on: session.computer, "peer.close", ["peer_id": id], timeout: .seconds(60))
                }
                feeds[session.computer ?? ""]?.refresh()
            }
        }
    }

    // 실패한 카드를 같은 이름 · 같은 폴더로 이어서 실행한다
    func resume(_ session: Session) {
        guard let card = session.peer.card, let cwd = session.peer.cwd else { return }
        perform(session.id) { [self] in
            try await needPbridge().run(["card", "launch", "--resume", card.shortId, "--name", session.peer.name, "--cwd", cwd], timeout: .seconds(60))
        }
    }

    // 실패한 카드를 목록에서 뺀다. 기록은 지우지 않는다
    func dismiss(_ session: Session) {
        guard let card = session.peer.card else { return }
        perform(session.id) { [self] in
            try await needPbridge().run(["card", "archive", card.shortId], timeout: .seconds(20))
        }
    }

    func connect(_ computer: Computer) {
        request("remote.connect", computer)
    }

    func disconnect(_ computer: Computer) {
        request("remote.disconnect", computer)
    }

    func remove(_ computer: Computer) {
        request("remote.remove", computer)
    }

    private func request(_ method: String, _ computer: Computer) {
        perform(computer.id) { [self] in
            let _: Ignored = try await needConnection().call(method, ["name": computer.name], timeout: .seconds(45))
        }
    }

    // 확인한 지 5분이 지났거나 사용자가 요청했을 때만 읽는다. AI 의 명령을 실행하므로 몇 초 걸린다
    func readUsage(isForced: Bool = false) async {
        let age = usage?.generatedAt.date.map { Date.now.timeIntervalSince($0) } ?? .infinity
        guard isForced || age > Self.usageLifetime, !isReadingUsage, let pbridge, pbridge.isSupported else { return }
        isReadingUsage = true
        defer { isReadingUsage = false }
        do {
            usage = try await pbridge.json(["usage", "--json"], timeout: .seconds(90))
            usageError = nil
        } catch {
            usageError = error.localizedDescription
        }
    }

    // MARK: 로그

    var daemonLogURL: URL? {
        shell.map { URL(filePath: $0.homeDirectory).appending(path: "pbridged.log") }
    }

    func cardLog(_ id: String, on computer: String?, from offset: Int) async throws -> LogPage {
        try await needConnection().call(on: computer, "card.log", ["sessionId": id, "offset": offset])
    }

    func messages(of peerId: String, on computer: String?) async throws -> MessageLog {
        try await needConnection().call(on: computer, "logs.tail", ["peer_id": peerId, "limit": 200])
    }
}

private extension Peer {
    init(card: CardEntry) {
        self.init(
            id: "card:\(card.sessionId)", peerId: nil, handle: "\(card.service):\(card.name)", runtime: card.service, name: card.name,
            sessionId: nil, cwd: card.cwd, displayState: card.state, canClose: false, hasWorker: false, summary: nil, source: "card",
            openCommand: nil, isOpenCommandRegistered: false, card: nil, parents: nil, allow: nil, ask: nil, updatedMs: nil, canResume: nil, detail: nil)
    }
}
