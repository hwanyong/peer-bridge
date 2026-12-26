import ServiceManagement
import SwiftUI

struct SettingsView: View {
    @Environment(BridgeStore.self) private var store
    @Environment(Preferences.self) private var preferences
    @State private var opensAtLogin = SMAppService.mainApp.status == .enabled
    @State private var problem: String?

    var body: some View {
        @Bindable var preferences = preferences
        Form {
            LabeledContent("App") {
                Toggle("Open at login", isOn: Binding { opensAtLogin } set: { setLoginItem($0) })
            }
            LabeledContent("Notifications") {
                Toggle("When something waits for you", isOn: Binding { preferences.notifies } set: { setNotifications($0) })
            }
            LabeledContent("pbridge") {
                VStack(alignment: .leading) {
                    Text(verbatim: path).textSelection(.enabled)
                    HStack {
                        Button("Change…") { PbridgePicker.pick(for: store) }
                        if preferences.pbridgePath != nil { Button("Find Automatically") { Task { await store.choosePbridge(path: nil) } } }
                    }
                }
            }
            if let problem { Text(problem).font(.callout).foregroundStyle(Color.bad) }
        }
        .padding(20)
        .frame(width: 420)
    }

    private var path: String {
        switch store.tool {
        case let .found(pbridge): "\(pbridge.path) (\(pbridge.version))"
        case .searching: "…"
        case .missing: preferences.pbridgePath ?? String(localized: "pbridge was not found")
        }
    }

    private func setLoginItem(_ isOn: Bool) {
        do {
            try isOn ? SMAppService.mainApp.register() : SMAppService.mainApp.unregister()
            problem = nil
        } catch {
            problem = error.localizedDescription
        }
        opensAtLogin = SMAppService.mainApp.status == .enabled
    }

    private func setNotifications(_ isOn: Bool) {
        guard isOn else { return preferences.notifies = false }
        Task {
            preferences.notifies = await Notifier.requestPermission()
            problem = preferences.notifies ? nil : String(localized: "Notifications are turned off for this app in System Settings.")
        }
    }
}

enum PbridgePicker {
    static func pick(for store: BridgeStore) {
        NSApp.activate(ignoringOtherApps: true)
        let panel = NSOpenPanel()
        panel.message = String(localized: "Choose the pbridge command")
        // npm 이 만드는 bin/pbridge 는 심볼릭 링크다. 링크를 풀면 같은 폴더의 node 를 찾지 못한다
        panel.resolvesAliases = false
        panel.showsHiddenFiles = true
        guard panel.runModal() == .OK, let url = panel.url else { return }
        Task { await store.choosePbridge(path: url.path) }
    }
}
