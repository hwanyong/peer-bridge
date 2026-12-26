import Foundation

enum SessionStatus {
    case working, idle, asked, approval, failed, stopped, unknown
}

// 화면의 세션 한 줄. 이 컴퓨터나 등록한 컴퓨터의 pbridged 가 낸 행 하나다
struct Session: Identifiable, Hashable {
    let peer: Peer
    // 세션이 실행되는 등록한 컴퓨터의 이름. nil 이면 이 컴퓨터
    let computer: String?
    // 연결이 끊겨 지금 상태를 알 수 없을 때, 마지막으로 확인한 시각
    var lastSeen: Date?
    var isKnown = true
    var isAwaitingApproval = false

    var id: String { "\(computer ?? "")/\(peer.id)" }
    var name: String { peer.name.visibleLine }
    // 조상 목록(parents)이 이 세션을 가리키는 id
    var keys: [String] { [peer.peerId, peer.sessionId, peer.card?.sessionId].compactMap(\.self) }

    var status: SessionStatus {
        if !isKnown { return .unknown }
        if isAwaitingApproval { return .approval }
        return lastStatus
    }

    // 연결이 끊겼어도 마지막으로 알던 상태
    var lastStatus: SessionStatus {
        switch peer.card?.remote == nil ? peer.displayState : peer.card?.remote?.lastState ?? "" {
        case "working": .working
        case "idle", "done": .idle
        case "needs_input": .asked
        case "error", "failed": .failed
        case "stopped": .stopped
        default: .unknown
        }
    }

    // 중지할 수 있는 세션은 pbridge 가 띄운 peer 와 카드뿐이다. 사용자가 직접 연 세션은 그 화면에서 끝낸다
    var canStop: Bool {
        guard isKnown else { return false }
        if let card = peer.card { return card.executor == "peer-bridge" && ["working", "idle", "unknown"].contains(card.state) }
        return peer.canClose == true
    }

    var logTarget: LogTarget? {
        guard isKnown else { return nil }
        if let card = peer.card, card.executor == "peer-bridge", let id = card.sessionId { return LogTarget(name: name, computer: computer, source: .card(id)) }
        return peer.peerId.map { LogTarget(name: name, computer: computer, source: .peer($0)) }
    }
}

struct SessionNode: Identifiable {
    let session: Session
    let depth: Int
    let children: [SessionNode]

    var id: String { session.id }
    var descendants: [Session] { children.flatMap { [$0.session] + $0.descendants } }

    // 조상 목록의 첫 항목이 띄운 세션이다. 그 세션이 목록에 없으면 맨 위 줄에 둔다(docs/05-menu-bar-app.md 2.2절)
    static func trees(of sessions: [Session]) -> [SessionNode] {
        let owners = Dictionary(sessions.flatMap { session in session.keys.map { ($0, session.id) } }, uniquingKeysWith: { first, _ in first })
        let parentOf = { (session: Session) in
            session.peer.parents?.first.flatMap { owners[$0.id] }.flatMap { $0 == session.id ? nil : $0 }
        }
        let children = Dictionary(grouping: sessions.filter { parentOf($0) != nil }) { parentOf($0) ?? "" }
        func node(_ session: Session, depth: Int) -> SessionNode {
            SessionNode(session: session, depth: depth, children: (children[session.id] ?? []).map { node($0, depth: depth + 1) })
        }
        return sessions.filter { parentOf($0) == nil }.map { node($0, depth: 0) }
    }

    // 접은 세션(collapsed)의 자손을 뺀, 위에서 아래로 그릴 줄
    static func rows(_ nodes: [SessionNode], collapsed: Set<String> = []) -> [SessionNode] {
        nodes.flatMap { [$0] + (collapsed.contains($0.id) ? [] : rows($0.children, collapsed: collapsed)) }
    }
}

// 사용자의 답을 기다리는 것 하나
enum WaitingItem: Identifiable {
    case approval(Approval)
    case question(Session)
    case failure(Session)

    var id: String {
        switch self {
        case let .approval(approval): "approval/\(approval.id)"
        case let .question(session): "question/\(session.id)"
        case let .failure(session): "failure/\(session.id)"
        }
    }
}

// 로그 창 하나가 보여 줄 것
struct LogTarget: Codable, Hashable {
    enum Source: Codable, Hashable {
        case card(String)
        case peer(String)
        case daemon
    }

    let name: String
    let computer: String?
    let source: Source
}
