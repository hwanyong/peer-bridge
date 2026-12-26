import Observation
import Foundation

@Observable
final class Preferences {
    private enum Key {
        static let pbridgePath = "pbridgePath"
        static let notifies = "notifies"
    }

    // 사용자가 고른 pbridge 의 경로. nil 이면 앱이 찾는다
    var pbridgePath: String? {
        didSet { UserDefaults.standard.set(pbridgePath, forKey: Key.pbridgePath) }
    }

    // 사용자의 답을 기다리는 것이 생기면 알림을 낸다
    var notifies: Bool {
        didSet { UserDefaults.standard.set(notifies, forKey: Key.notifies) }
    }

    init() {
        pbridgePath = UserDefaults.standard.string(forKey: Key.pbridgePath)
        notifies = UserDefaults.standard.bool(forKey: Key.notifies)
    }
}
