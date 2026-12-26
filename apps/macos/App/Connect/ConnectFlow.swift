import Foundation
import Observation

// 컴퓨터 연결 창의 상태. 단계마다 pbridge remote setup --step 을 실행하고, 확인이 필요하면 사용자의 확인을 받아 next 의 args 를 붙여 다시
// 실행한다. 창을 닫아도 남아, 다시 열면 끝나지 않은 단계부터 이어 간다
@Observable
final class ConnectFlow {
    enum Progress {
        case waiting
        case running(String)
        case settled(SetupReport)
        // 사용자가 AI 확인의 실패를 두고 끝냄
        case skipped

        var isDone: Bool {
            switch self {
            case let .settled(report): report.state == "done"
            case .skipped: true
            default: false
            }
        }
    }

    private(set) var progress: [ConnectStep: Progress] = [:]
    private(set) var found: [SetupReport.FoundComputer] = []
    // 연결할 주소. nil 이면 아직 고르지 않았다
    private(set) var destination: String?
    private(set) var passwordPrompt: PasswordPrompt?
    // 상대를 부를 이름과, 상대가 이 Mac 을 부를 이름
    var remoteName = ""
    var ownName = SystemName.local
    var pbridge: Pbridge?

    private var command: Command?
    private var runId = 0

    // 화면에 내는 상대의 이름. 이름을 정하기 전에는 주소다
    var hostLabel: String {
        guard let destination else { return "" }
        return SystemName.short(of: destination.replacing(/^ssh:\/\//, with: "").replacing(/^[^@]*@/, with: "").replacing(/:\d+$/, with: "")).visibleLine
    }

    var isRunning: Bool { command != nil }
    var isFinished: Bool { progress[.ai]?.isDone == true }

    func progress(of step: ConnectStep) -> Progress { progress[step] ?? .waiting }

    // 창이 열릴 때 불린다. 진행하던 것이 있으면 그대로 둔다
    func open() async {
        if isFinished { reset() }
        if progress.isEmpty { await find() }
    }

    func reset() {
        cancel()
        progress = [:]
        destination = nil
        remoteName = ""
        ownName = SystemName.local
    }

    // 실행하던 단계를 멈춘다. 그 단계는 다시 시도할 수 있다
    func cancel() {
        runId += 1
        command?.terminate()
        command = nil
        passwordPrompt?.cancel()
        passwordPrompt = nil
        for (step, state) in progress {
            if case .running = state { progress[step] = .waiting }
        }
    }

    func find() async {
        reset()
        found = []
        let report = await run(.find, ["remote", "find", "--json"])
        found = report?.details?.computers ?? []
    }

    // 주소를 정하고 로그인부터 시작한다
    func choose(_ address: String, user: String) async {
        let user = user.trimmingCharacters(in: .whitespaces)
        let host = address.trimmingCharacters(in: .whitespaces)
        // 22번이 아닌 포트의 주소는 ssh://이름:포트 다
        let scheme = host.hasPrefix("ssh://") ? "ssh://" : ""
        destination = user.isEmpty || host.contains("@") ? host : "\(scheme)\(user)@\(host.dropFirst(scheme.count))"
        remoteName = SystemName.remoteName(from: hostLabel)
        await setUp(from: .login)
    }

    // step 부터 차례로 실행하고, 확인이 필요하거나 실패한 단계에서 멈춘다. arguments 는 처음 단계에만 붙인다
    func setUp(from step: ConnectStep, _ arguments: [String] = []) async {
        guard let destination, let first = ConnectStep.allCases.firstIndex(of: step) else { return }
        let steps = ConnectStep.allCases[first...]
        for step in steps { progress[step] = .waiting }
        for (index, step) in steps.enumerated() {
            let line = ["remote", "setup", remoteName, destination, "--as", ownName, "--step", step.rawValue] + (index == 0 ? arguments : []) + ["--json"]
            guard let report = await run(step, line), report.state == "done" else { return }
        }
    }

    // 단계가 요청한 확인을 사용자가 했다
    func approve(_ step: ConnectStep, _ report: SetupReport) async {
        await setUp(from: step, report.confirmation?.args ?? [])
    }

    func skipAI() {
        progress[.ai] = .skipped
    }

    func answerPassword(_ password: String?) {
        passwordPrompt?.answer(password)
        passwordPrompt = nil
    }

    // 단계의 결과. 멈췄으면 nil
    private func run(_ step: ConnectStep, _ arguments: [String]) async -> SetupReport? {
        guard let pbridge else {
            let report = SetupReport.failure(step, String(localized: "pbridge was not found"))
            progress[step] = .settled(report)
            return report
        }
        runId += 1
        let ownRun = runId
        progress[step] = .running("")
        // 비밀번호는 로그인 단계에서만 묻는다. 등록 단계는 pbridged 를 띄울 수 있고, 그 pbridged 가 이 환경 변수를 물려받으면 안 된다
        let server = step == .login ? try? AskpassServer { [weak self] prompt in
            if self?.runId == ownRun { self?.passwordPrompt = prompt } else { prompt.cancel() }
        } : nil
        defer { server?.close() }
        var last: SetupReport?
        let command = pbridge.command(arguments, extra: server?.environment ?? [:]) { [weak self] line in
            guard let self, runId == ownRun, let report = try? JSONDecoder.bridge().decode(SetupReport.self, from: Data(line.utf8)), report.type == "step" else { return }
            if report.state == "running" { progress[step] = .running(report.message ?? "") } else { last = report }
        }
        self.command = command
        let output = try? await command.run()
        guard runId == ownRun else { return nil }
        self.command = nil
        passwordPrompt = nil
        // 인자가 틀리면 단계 줄 없이 stderr 만 나온다
        let report = last ?? .failure(step, output?.stderr.trimmingCharacters(in: .whitespacesAndNewlines) ?? "")
        progress[step] = .settled(report)
        return report
    }
}
