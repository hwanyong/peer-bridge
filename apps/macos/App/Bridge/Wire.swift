import Foundation

// pbridged 가 내는 JSON 의 모양(docs/03-interface-spec.md 의 6절 「모니터링 RPC」 와 8절). 앱이 쓰는 항목만 적는다.
// 이전 판의 pbridged 나 다른 컴퓨터가 내지 않을 수 있는 항목은 옵셔널이다

struct Ancestor: Decodable, Hashable {
    let id: String
    let name: String
}

struct CardInfo: Decodable, Hashable {
    // 이 컴퓨터가 등록한 다른 컴퓨터에 띄운 카드
    struct Remote: Decodable, Hashable {
        let name: String
        let lastState: String?
        let confirmedAt: Double?
    }

    let executor: String
    let shortId: String
    let sessionId: String?
    let state: String
    let exitReason: String?
    let remote: Remote?
}

struct Peer: Decodable, Hashable {
    let id: String
    let peerId: String?
    let handle: String
    let runtime: String
    let name: String
    let sessionId: String?
    let cwd: String?
    let displayState: String
    let canClose: Bool?
    let hasWorker: Bool?
    let summary: String?
    let source: String?
    let openCommand: String?
    let isOpenCommandRegistered: Bool?
    let card: CardInfo?
    let parents: [Ancestor]?
    let allow: [String]?
    let ask: [String]?
    let updatedMs: Double?
    // failed_cards 에만 있다
    let canResume: Bool?
    let detail: String?
}

struct Approval: Decodable, Hashable, Identifiable {
    struct Request: Decodable, Hashable {
        let action: String
        let target: String?
    }

    let id: String
    let capability: String
    let caller: String
    // Session.keys 의 하나와 같다
    let callerId: String
    let startedBy: String?
    let computer: String?
    let request: Request
    // 승인하면 실행될 것 전부를 pbridged 가 적은 글
    let requestText: String
    let expiresAt: String
}

struct Snapshot: Decodable {
    let peers: [Peer]
    let failedCards: [Peer]?
    let approvals: [Approval]?
}

struct Subscription: Decodable {
    let snapshot: Snapshot
}

struct Computer: Decodable, Hashable, Identifiable {
    let name: String
    let state: String
    let platform: String?
    let lastConnectedAt: String?
    let lastError: String?
    let nextRetryAt: String?
    let canDial: Bool

    var id: String { name }
}

struct ComputerList: Decodable {
    let remotes: [Computer]
}

struct DaemonStatus: Decodable {
    let version: String?
    let startedAt: String
    let sockPath: String
}

struct Ping: Decodable {
    let protocolVersion: Int
}

struct LogPage: Decodable {
    let data: String
    let next: Int
    let isRunning: Bool
}

struct MessageLog: Decodable {
    struct Entry: Decodable {
        let createdAt: String
        let fromRuntime: String?
        let fromName: String?
        let toRaw: String?
        let body: String?
    }

    let entries: [Entry]
}

// 결과를 쓰지 않는 요청
struct Ignored: Decodable {
    init(from decoder: any Decoder) {}
}

struct UsageReport: Decodable {
    struct Limit: Decodable, Hashable {
        let name: String?
        let windowMinutes: Int?
        let usedPercent: Double?
        let resetsAt: String?
        let resetsText: String?
    }

    struct Item: Decodable, Hashable {
        let runtime: String
        let status: String
        let summary: String?
        let limits: [Limit]
    }

    let generatedAt: String
    let usage: [Item]
}

// pbridge cards --json 의 항목. pbridged 가 멈춰 있을 때만 읽는다
struct CardEntry: Decodable {
    let service: String
    let sessionId: String
    let name: String
    let cwd: String?
    let state: String
}

extension JSONDecoder {
    static func bridge() -> JSONDecoder {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return decoder
    }
}

extension String {
    var date: Date? {
        try? Date(self, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))
    }

    // 이름과 출력은 다른 컴퓨터나 AI 가 정한다. 제어 문자와 글의 방향을 바꾸는 문자를 \u{1b} 같은 글자로 바꿔, 화면에 보이는 글이 실제 값과
    // 달라 보이지 않게 한다
    var visible: String {
        let isShown = { (scalar: Unicode.Scalar) in
            scalar == "\n" || scalar == "\t" || scalar == "\u{200D}" || ![.control, .format, .lineSeparator, .paragraphSeparator].contains(scalar.properties.generalCategory)
        }
        return unicodeScalars.reduce(into: "") { text, scalar in
            if isShown(scalar) {
                text.unicodeScalars.append(scalar)
            } else {
                text += "\\u{\(String(scalar.value, radix: 16))}"
            }
        }
    }

    // 한 줄에 내는 이름
    var visibleLine: String {
        visible.replacing("\n", with: " ")
    }
}
