import Foundation

// ssh 가 SSH_ASKPASS 로 실행하는 프로그램. 첫 인자가 묻는 글이고, stdout 의 첫 줄이 답이다. 앱이 연 소켓(AskpassServer)으로 글을 보내고 받은
// 답을 그대로 낸다. 답을 받지 못하면 종료 코드 1 이고, ssh 는 로그인을 그만둔다

func connectToApp(_ path: String) -> Int32? {
    var address = sockaddr_un()
    address.sun_family = sa_family_t(AF_UNIX)
    let bytes = Array(path.utf8CString)
    guard bytes.count <= MemoryLayout.size(ofValue: address.sun_path) else { return nil }
    withUnsafeMutableBytes(of: &address.sun_path) { $0.copyBytes(from: bytes.map(UInt8.init(bitPattern:))) }
    let socket = socket(AF_UNIX, SOCK_STREAM, 0)
    let status = withUnsafePointer(to: &address) { pointer in
        pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(socket, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) }
    }
    return status == 0 ? socket : nil
}

guard let path = ProcessInfo.processInfo.environment["PBRIDGE_ASKPASS_SOCKET"], let socket = connectToApp(path) else { exit(1) }
let handle = FileHandle(fileDescriptor: socket)
let prompt = CommandLine.arguments.dropFirst().first ?? ""
try? handle.write(contentsOf: Data(prompt.utf8))
shutdown(socket, SHUT_WR)
guard let answer = try? handle.readToEnd(), !answer.isEmpty else { exit(1) }
try? FileHandle.standardOutput.write(contentsOf: answer)
