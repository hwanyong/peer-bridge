import Foundation

// 사용자의 셸에서 읽은 환경 변수와 그 셸이 찾는 pbridge. Finder 나 로그인 항목으로 연 앱은 터미널의 PATH 를 받지 않는다
struct ShellEnvironment {
    let values: [String: String]
    let pbridgePath: String?

    var homeDirectory: String {
        values["PBRIDGE_HOME"] ?? FileManager.default.homeDirectoryForCurrentUser.appending(path: ".peer-bridge").path
    }

    private static let marker = "pbridge-env-\(UUID().uuidString)"
    // 셸을 실행한 자리에만 해당하는 값
    private static let shellOnly = ["_", "SHLVL", "PWD", "OLDPWD"]

    // 셸 시작 파일이 입력을 기다리거나 끝나지 않을 수 있어 5초 뒤 끝낸다. 읽지 못하면 앱이 받은 환경 변수를 쓴다
    static func read() async -> ShellEnvironment {
        let own = ProcessInfo.processInfo.environment
        let fallback = ShellEnvironment(values: own, pbridgePath: nil)
        let shell = own["SHELL"] ?? "/bin/zsh"
        let script = "printf '%s\\0' '\(marker)'; command -v pbridge; printf '\\0'; /usr/bin/env -0; printf '%s' '\(marker)'"
        let command = Command(URL(filePath: shell), ["-ilc", script], environment: own)
        guard let output = try? await command.run(timeout: .seconds(5)) else { return fallback }
        let sections = output.stdout.components(separatedBy: marker)
        guard sections.count == 3 else { return fallback }
        let fields = sections[1].split(separator: "\0", omittingEmptySubsequences: false).dropFirst()
        let pairs = fields.dropFirst().compactMap { field -> (String, String)? in
            guard let equals = field.firstIndex(of: "=") else { return nil }
            return (String(field[..<equals]), String(field[field.index(after: equals)...]))
        }
        let values = Dictionary(pairs, uniquingKeysWith: { _, last in last }).filter { !shellOnly.contains($0.key) }
        return ShellEnvironment(values: values, pbridgePath: fields.first.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) })
    }
}

// 설치된 pbridge 명령. 앱은 셸을 거치지 않고 인자 배열로 실행한다
struct Pbridge {
    static let requiredVersion = "0.12.0"
    private static let knownPaths = ["/opt/homebrew/bin/pbridge", "/usr/local/bin/pbridge", "\(NSHomeDirectory())/.local/bin/pbridge"]

    let path: String
    let version: String
    let environment: [String: String]

    var isSupported: Bool { Self.isSupported(version) }

    static func isSupported(_ version: String) -> Bool {
        let release = version.prefix { $0 != "-" }
        return release.compare(requiredVersion, options: .numeric) != .orderedAscending
    }

    // chosenPath 는 사용자가 설정에서 고른 경로다. 있으면 그것만 본다. 없으면 사용자가 터미널에서 쓰는 것을 먼저 본다
    static func find(chosenPath: String?, shell: ShellEnvironment) async -> Pbridge? {
        let paths = chosenPath.map { [$0] } ?? [shell.pbridgePath].compactMap(\.self) + knownPaths
        for path in paths where path.hasPrefix("/") && FileManager.default.isExecutableFile(atPath: path) {
            // pbridge 의 첫 줄이 env node 라서, 같은 폴더의 node 를 찾게 한다
            let folder = URL(filePath: path).deletingLastPathComponent().path
            let environment = shell.values.merging(["PATH": "\(folder):\(shell.values["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin")"]) { _, new in new }
            let command = Command(URL(filePath: path), ["--version"], environment: environment)
            guard let output = try? await command.run(timeout: .seconds(15)), output.status == 0 else { continue }
            guard let version = output.stdout.firstMatch(of: /\d+\.\d+\.\d+\S*/) else { continue }
            return Pbridge(path: path, version: String(version.output), environment: environment)
        }
        return nil
    }

    func command(_ arguments: [String], extra: [String: String] = [:], onLine: @escaping (String) -> Void = { _ in }) -> Command {
        Command(URL(filePath: path), arguments, environment: environment.merging(extra) { _, new in new }, onLine: onLine)
    }

    // 종료 코드가 0 이 아니면 stderr 를 오류로 낸다
    @discardableResult
    func run(_ arguments: [String], timeout: Duration) async throws -> String {
        let output = try await command(arguments).run(timeout: timeout)
        guard output.status == 0 else {
            let message = output.stderr.trimmingCharacters(in: .whitespacesAndNewlines)
            throw BridgeError(code: "PBRIDGE_FAILED", message: message.isEmpty ? String(localized: "pbridge ended with exit code \(output.status).") : message)
        }
        return output.stdout
    }

    func json<Result: Decodable>(_ arguments: [String], decoder: JSONDecoder = .bridge(), timeout: Duration) async throws -> Result {
        try decoder.decode(Result.self, from: Data(try await run(arguments, timeout: timeout).utf8))
    }
}
