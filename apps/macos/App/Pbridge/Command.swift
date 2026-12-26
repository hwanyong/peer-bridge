import Foundation

// 프로그램 하나를 셸 없이 실행한다. stdin 은 /dev/null 이다
final class Command {
    struct Output {
        let status: Int32
        let stdout: String
        let stderr: String
    }

    // 프로그램이 끝난 뒤 그 자손이 출력을 쥐고 있어도 이만큼만 기다린다
    private static let drainTime = Duration.milliseconds(500)

    private let process = Process()
    private let onLine: (String) -> Void
    private var stdout = Data()
    private var stderr = Data()
    private var lineStart = 0
    private var openPipes = 2
    private var hasExited = false
    private var finished: CheckedContinuation<Void, Never>?

    // onLine 은 stdout 의 줄마다 불린다
    init(_ executable: URL, _ arguments: [String], environment: [String: String], onLine: @escaping (String) -> Void = { _ in }) {
        self.onLine = onLine
        process.executableURL = executable
        process.arguments = arguments
        process.environment = environment
        process.currentDirectoryURL = FileManager.default.homeDirectoryForCurrentUser
        process.standardInput = FileHandle.nullDevice
    }

    func run(timeout: Duration? = nil) async throws -> Output {
        process.standardOutput = pipe { [weak self] in self?.readStdout($0) }
        process.standardError = pipe { [weak self] in self?.stderr.append($0) }
        process.terminationHandler = { [weak self] _ in
            DispatchQueue.main.async { MainActor.assumeIsolated { self?.handleExit() } }
        }
        try process.run()
        let limit = Task {
            guard let timeout else { return }
            try await Task.sleep(for: timeout)
            kill()
        }
        await withCheckedContinuation { continuation in
            finished = continuation
            finishIfDone()
        }
        limit.cancel()
        return Output(status: process.terminationStatus, stdout: String(decoding: stdout, as: UTF8.self), stderr: String(decoding: stderr, as: UTF8.self))
    }

    func terminate() {
        if process.isRunning { process.terminate() }
    }

    // 대화형 셸은 SIGTERM 을 무시한다
    private func kill() {
        if process.isRunning { Darwin.kill(process.processIdentifier, SIGKILL) }
    }

    private func pipe(_ read: @escaping @MainActor (Data) -> Void) -> Pipe {
        let pipe = Pipe()
        pipe.fileHandleForReading.readabilityHandler = { handle in
            let data = handle.availableData
            if data.isEmpty { handle.readabilityHandler = nil }
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    if data.isEmpty { self.openPipes -= 1 } else { read(data) }
                    self.finishIfDone()
                }
            }
        }
        return pipe
    }

    private func readStdout(_ data: Data) {
        stdout.append(data)
        while let end = stdout[lineStart...].firstIndex(of: UInt8(ascii: "\n")) {
            onLine(String(decoding: stdout[lineStart ..< end], as: UTF8.self))
            lineStart = end + 1
        }
    }

    private func handleExit() {
        hasExited = true
        finishIfDone()
        Task {
            try? await Task.sleep(for: Self.drainTime)
            openPipes = 0
            finishIfDone()
        }
    }

    private func finishIfDone() {
        guard hasExited, openPipes <= 0 else { return }
        for case let pipe as Pipe in [process.standardOutput, process.standardError] { pipe.fileHandleForReading.readabilityHandler = nil }
        finished?.resume()
        finished = nil
    }
}
