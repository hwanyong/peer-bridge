import SwiftUI

@main
struct PeerBridgeApp: App {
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
            Image(nsImage: BridgeIcon.image(store.iconState))
                .accessibilityLabel(BridgeIcon.label(store.iconState))
        }
        .menuBarExtraStyle(.window)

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
    static let sessions = "sessions"
    static let connect = "connect"
    static let log = "log"
}
