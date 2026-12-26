import Foundation

// 답을 기다리는 것의 제목과 내용. 패널과 알림이 같은 글을 쓴다
extension WaitingItem {
    var title: String {
        switch self {
        case let .approval(approval): approval.title
        case let .question(session): String(localized: "\(session.name) asked a question")
        case let .failure(session) where session.peer.card?.exitReason == "rate_limited": String(localized: "\(session.name) hit a usage limit")
        case let .failure(session): String(localized: "\(session.name) failed")
        }
    }

    var detail: String {
        switch self {
        case let .approval(approval): approval.content
        case let .question(session): session.peer.summary?.visible ?? ""
        case let .failure(session): session.peer.detail?.visible ?? session.peer.summary?.visible ?? ""
        }
    }
}

extension Approval {
    var callerName: String { caller.split(separator: ":", maxSplits: 1).last.map { String($0).visibleLine } ?? caller.visibleLine }

    var title: String {
        let place = computer?.visibleLine ?? String(localized: "this Mac")
        return switch capability {
        case "exec": String(localized: "\(callerName) wants to run a command on \(place)")
        case "run": String(localized: "\(callerName) wants to start a session on \(place)")
        case "stop": String(localized: "\(callerName) wants to stop a session on \(place)")
        default: String(localized: "\(callerName) wants to send a message on \(place)")
        }
    }

    // 승인하면 실행될 것 전부. 무엇을 하는지, 대상, 명령, 프롬프트의 차례다
    var content: String {
        let command = request.command?.visible
        let action = command == nil ? request.action?.visible : nil
        return [action, request.target?.visible, command, request.prompt?.visible].compactMap(\.self).filter { !$0.isEmpty }.joined(separator: "\n")
    }
}
