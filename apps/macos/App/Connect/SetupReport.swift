import Foundation

// pbridge remote find · setup 의 --json 한 줄(docs/03-interface-spec.md 8.9절)
struct SetupReport: Decodable {
    enum Place: String, Decodable {
        case here, there
    }

    struct Next: Decodable, Hashable {
        struct Change: Decodable, Hashable {
            let `where`: Place
            let text: String
        }

        let kind: String
        let `where`: Place?
        let args: [String]?
        let changes: [Change]?
        let command: String?
        let text: String?
    }

    struct FoundComputer: Decodable, Hashable {
        let name: String
        let destination: String
    }

    struct Fingerprint: Decodable, Hashable {
        let fingerprint: String
        let type: String
    }

    struct AI: Decodable, Hashable {
        let runtime: String
        let name: String
        let state: String
        let summary: String?
    }

    // 원격 출력이 든 details 는 단계마다 항목이 다르다. 앱이 쓰는 것만 읽는다
    struct Details: Decodable, Hashable {
        var computers: [FoundComputer]?
        var fingerprints: [Fingerprint]?
        var user: String?
        var ais: [AI]?
        var roundTripMs: Double?
        var nodeThere: String?
        var pbridgeThere: String?
        var registeredName: String?
        var sshError: String?
        var output: String?
    }

    let type: String
    let step: ConnectStep?
    let state: String
    var code: String?
    var message: String?
    var changed: Bool?
    var details: Details?
    var next: [Next]?

    static func failure(_ step: ConnectStep, _ message: String) -> SetupReport {
        SetupReport(type: "step", step: step, state: "failed", code: nil, message: message)
    }

    var confirmation: Next? { next?.first { $0.kind == "confirm" } }
    var commands: [Next] { next?.filter { $0.kind == "command" } ?? [] }
    var instructions: [Next] { next?.filter { $0.kind == "instruction" } ?? [] }
}

// 화면의 차례. AI 확인은 등록 뒤에 한다(8.9절)
enum ConnectStep: String, Decodable, CaseIterable, Identifiable {
    case find, login, pbridge, register, ai

    var id: String { rawValue }
}
