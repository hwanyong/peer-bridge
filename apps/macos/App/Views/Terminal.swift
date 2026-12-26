import AppKit

// 세션을 여는 명령(open_command)을 사용자의 터미널 앱에서 실행한다. .command 파일을 열면 자동화 권한을 묻지 않는다
enum Terminal {
    static func open(_ command: String) throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "pb-open-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        let file = folder.appending(path: "peer-bridge.command")
        // 실행하면 자기 폴더를 지운다. 대화형 셸로 실행해 사용자의 PATH 를 쓴다
        let script = "#!/bin/sh\nrm -rf '\(folder.path)'\nexec \"${SHELL:-/bin/zsh}\" -ilc \(quoted(command))\n"
        try Data(script.utf8).write(to: file)
        try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: file.path)
        NSWorkspace.shared.open(file)
    }

    // src/runtime/shell-quote.mjs 의 quotePosix 와 같은 규칙이다. fish 는 작은 따옴표 안의 역슬래시도 이스케이프로 읽는다
    private static func quoted(_ text: String) -> String {
        "'" + text.replacing(/[\\']/) { "'\\\($0.output)'" } + "'"
    }
}
