import Foundation

// 단계 이름과, 원인 코드마다 화면에 낼 글. 표에 없는 코드는 pbridge 가 낸 영어 message 를 그대로 보여 준다
extension ConnectStep {
    var title: String {
        switch self {
        case .find: String(localized: "Find the computer")
        case .login: String(localized: "SSH login")
        case .pbridge: String(localized: "Install pbridge there")
        case .register: String(localized: "Register and test")
        case .ai: String(localized: "Check AI logins")
        }
    }

    func runningText(_ host: String) -> String {
        switch self {
        case .find: String(localized: "Looking for computers with SSH turned on in this network.")
        case .login: String(localized: "Checking the SSH login to \(host).")
        case .pbridge: String(localized: "Checking Node.js and pbridge on \(host). Installing can take a few minutes.")
        case .register: String(localized: "Registering the two computers and sending a test request to \(host).")
        case .ai: String(localized: "Checking the AI tools on \(host). This takes about 15 seconds.")
        }
    }
}

extension SetupReport {
    func text(for host: String) -> String {
        if state == "done", let text = doneText(for: host) { return text }
        return codeText(for: host) ?? message?.visible ?? ""
    }

    // 표에 없는 코드는 할 일도 pbridge 가 낸 글로 보여 준다
    func isExplained(for host: String) -> Bool { codeText(for: host) != nil }

    private func doneText(for host: String) -> String? {
        switch step {
        case .find:
            return String(localized: "Choose the computer to connect.")
        case .login:
            return changed == true
                ? String(localized: "Login works without a password. This Mac's public key was added to \(host).")
                : String(localized: "Login works without a password.")
        case .pbridge:
            guard let version = details?.pbridgeThere, let node = details?.nodeThere else { return nil }
            return "pbridge \(version.visibleLine), Node.js \(node.visibleLine)"
        case .register:
            guard let time = details?.roundTripMs else { return nil }
            return String(localized: "\(host) answered in \(Int(time)) ms. Sessions on the two computers can now start sessions and send messages to each other.")
        case .ai:
            let names = names(["ready", "limited"])
            return names.isEmpty ? nil : String(localized: "Ready to use: \(names)")
        case nil:
            return nil
        }
    }

    private func names(_ states: [String]) -> String {
        details?.ais?.filter { states.contains($0.state) }.map { $0.name.visibleLine }.joined(separator: ", ") ?? ""
    }

    private func codeText(for host: String) -> String? {
        switch code {
        case "NO_COMPUTERS": String(localized: "No computer with SSH turned on was found in this network. Turn on Remote Login on the other Mac, or enter its address.")
        case "HOST_KEY_UNKNOWN": String(localized: "Does \(host) show the same fingerprint?")
        case "LOGIN_REQUIRED": String(localized: "Login without a password is not set up yet. If you continue, ssh asks for the password of \(host) once.")
        case "HOST_KEY_CHANGED": String(localized: "The host key of \(host) is different from last time. Do not continue unless that computer was reinstalled. Another computer may be answering.")
        case "HOST_KEY_MISMATCH": String(localized: "The host key changed while you were comparing it. Nothing was saved. Another computer may be answering.")
        case "KEY_LOCKED": String(localized: "The SSH key on this Mac has a passphrase, so pbridged cannot use it by itself. Unlock it, then try again.")
        case "LOGIN_DENIED": String(localized: "\(host) refused the login. Check the account name and the password.")
        case "ADDRESS_NOT_FOUND": String(localized: "No computer has that address. Check the spelling.")
        case "SSH_OFF": String(localized: "\(host) answered, but Remote Login is off. It can only be turned on at that Mac.")
        case "UNREACHABLE": String(localized: "\(host) does not answer. It may be asleep, or Remote Login may be off. It can only be turned on at that Mac.")
        case "PBRIDGE_MISSING": String(localized: "pbridge is not installed on \(host).")
        case "VERSION_MISMATCH": String(localized: "The versions of pbridge on the two computers cannot connect to each other.")
        case "DAEMON_OUTDATED": String(localized: "An older pbridged is still running on \(host).")
        case "NODE_MISSING": String(localized: "Node.js is not installed on \(host). pbridge needs it.")
        case "NODE_TOO_OLD": String(localized: "Node.js on \(host) is too old for pbridge.")
        case "INSTALL_FAILED": String(localized: "The installation on \(host) failed.")
        case "NOT_REGISTERED": String(localized: "Choose the names the two computers use for each other.")
        case "CONNECTION_FAILED": String(localized: "The computers are registered, but the connection does not work. Continue to register them again.")
        case "REMOTE_NAME_TAKEN": String(localized: "That name is already used for another computer. Choose another name.")
        case "SAME_COMPUTER": String(localized: "That address is this Mac.")
        case "AI_LOGIN_REQUIRED": String(localized: "Not logged in on \(host): \(names(["login_required"])). Log in there, then try again.")
        case "AI_NOT_INSTALLED": String(localized: "No AI tool is installed on \(host). Install Claude Code, Antigravity or Codex there and log in.")
        default: nil
        }
    }

    // 원격 로그인을 켜는 차례를 함께 보여 줄 원인
    var needsRemoteLogin: Bool { ["SSH_OFF", "UNREACHABLE"].contains(code) }
    // 이름을 바꿔 다시 할 수 있는 원인
    var asksNames: Bool { step == .register && ["NOT_REGISTERED", "REMOTE_NAME_TAKEN"].contains(code) }

    var approveTitle: String {
        switch code {
        case "HOST_KEY_UNKNOWN": String(localized: "It Matches")
        case "LOGIN_REQUIRED": String(localized: "Add the Key")
        case "PBRIDGE_MISSING", "VERSION_MISMATCH": String(localized: "Install")
        case "NOT_REGISTERED": String(localized: "Register")
        default: String(localized: "Continue")
        }
    }
}
