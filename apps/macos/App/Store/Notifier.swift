import UserNotifications

// 사용자의 답을 기다리는 것이 새로 생기면 알림을 한 번 낸다
final class Notifier {
    private var known: Set<String> = []

    // 권한을 묻는다. 이미 답했으면 그 답이다
    static func requestPermission() async -> Bool {
        (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])) ?? false
    }

    func update(_ waiting: [WaitingItem], isEnabled: Bool) {
        let added = waiting.filter { !known.contains($0.id) }
        known = Set(waiting.map(\.id))
        guard isEnabled else { return }
        for item in added {
            let content = UNMutableNotificationContent()
            content.title = item.title
            content.body = item.detail
            Task { try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: item.id, content: content, trigger: nil)) }
        }
    }
}
