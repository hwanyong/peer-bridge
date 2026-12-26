import Foundation
import SystemConfiguration

enum SystemName {
    // 시스템 설정의 컴퓨터 이름
    static var computer: String {
        SCDynamicStoreCopyComputerName(nil, nil) as String? ?? ProcessInfo.processInfo.hostName
    }

    // attic.local 은 attic 이다. IP 주소는 그대로 둔다
    static func short(of host: String) -> String {
        guard host.contains(/[^\d.:]/) else { return host }
        return host.split(separator: ".").first.map(String.init) ?? host
    }

    // 등록 이름으로 쓸 수 있는 글자는 a-z · 0-9 · - 이고 32자까지다(docs/03-interface-spec.md 8.1절). 원본 규칙은 pbridge 가 확인한다
    static func remoteName(from host: String) -> String {
        let cleaned = short(of: host).lowercased().replacing(/[^a-z0-9]+/, with: "-")
        return String(cleaned.trimmingCharacters(in: CharacterSet(charactersIn: "-")).prefix(32))
    }

    static var local: String {
        remoteName(from: SCDynamicStoreCopyLocalHostName(nil) as String? ?? "mac")
    }
}
