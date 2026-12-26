import SwiftUI
import UserNotifications

@main
struct PeerBridgeApp: App {
    @NSApplicationDelegateAdaptor private var delegate: AppDelegate
    @State private var preferences: Preferences
    @State private var store: BridgeStore

    init() {
        let preferences = Preferences()
        _preferences = State(initialValue: preferences)
        _store = State(initialValue: BridgeStore(preferences: preferences))
    }

    var body: some Scene {
        MenuBarExtra {
            PanelView().environment(store)
        } label: {
            StatusIcon(delegate: delegate).environment(store)
        }
        .menuBarExtraStyle(.window)

        // 코드로는 메뉴 막대의 패널을 열 수 없다. 알림을 누르거나 실행 중인 앱을 다시 열면 같은 내용을 이 창에 연다
        Window("peer-bridge", id: WindowID.panel) {
            PanelView().environment(store)
        }
        .windowResizability(.contentSize)

        Window("Sessions", id: WindowID.sessions) {
            SessionsWindow().environment(store)
        }
        .defaultSize(width: 860, height: 470)

        Window("Connect a Computer", id: WindowID.connect) {
            ConnectWindow().environment(store.connect)
        }
        .windowResizability(.contentSize)

        WindowGroup(id: WindowID.log, for: LogTarget.self) { $target in
            if let target { LogWindow(target: target).environment(store) }
        }
        .defaultSize(width: 560, height: 360)

        Settings {
            SettingsView().environment(store).environment(preferences)
        }
    }
}

enum WindowID {
    static let panel = "panel"
    static let sessions = "sessions"
    static let connect = "connect"
    static let log = "log"
}

// 메뉴 막대의 아이콘. 앱이 실행되는 동안 늘 있는 뷰라서 AppDelegate 가 받은 요청으로 창을 연다
private struct StatusIcon: View {
    @Environment(BridgeStore.self) private var store
    @Environment(\.openWindow) private var openWindow
    let delegate: AppDelegate

    var body: some View {
        Image(nsImage: BridgeIcon.image(store.iconState))
            .accessibilityLabel(BridgeIcon.label(store.iconState))
            .onChange(of: delegate.openRequests) {
                NSApp.activate(ignoringOtherApps: true)
                openWindow(id: WindowID.panel)
            }
    }
}

@Observable
final class AppDelegate: NSObject, NSApplicationDelegate, UNUserNotificationCenterDelegate {
    // 패널 창을 열라는 요청의 수
    private(set) var openRequests = 0

    func applicationDidFinishLaunching(_ notification: Foundation.Notification) {
        UNUserNotificationCenter.current().delegate = self
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        openRequests += 1
        return false
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        openRequests += 1
    }
}
