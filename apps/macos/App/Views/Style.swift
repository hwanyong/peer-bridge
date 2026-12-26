import SwiftUI

// 시안(docs/design/menu-bar-app.html)의 색. 밝은 모드와 어두운 모드의 글자는 배경과의 명암비가 4.5 이상이다
extension Color {
    static let good = dynamic(light: 0x17692F, dark: 0x5FD584)
    static let caution = dynamic(light: 0xA04F00, dark: 0xFFB454)
    static let bad = dynamic(light: 0xC0271D, dark: 0xFF9C94)
    static let muted = dynamic(light: 0x5F5F66, dark: 0xA0A0A8)
    static let action = dynamic(light: 0x0064D2, dark: 0x0A6FE0)

    private static func dynamic(light: Int, dark: Int) -> Color {
        Color(nsColor: NSColor(name: nil) { appearance in
            let hex = appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? dark : light
            return NSColor(srgbRed: Double(hex >> 16 & 0xFF) / 255, green: Double(hex >> 8 & 0xFF) / 255, blue: Double(hex & 0xFF) / 255, alpha: 1)
        })
    }
}

// 상태는 색만이 아니라 모양과 글자로도 구분한다
struct StatusLabel: View {
    let text: String
    let symbol: String
    let color: Color

    var body: some View {
        HStack(spacing: 4) {
            Image(systemName: symbol).imageScale(.small).accessibilityHidden(true)
            Text(text)
        }
        .font(.callout)
        .foregroundStyle(color)
        .fixedSize()
    }
}

extension SessionStatus {
    var label: StatusLabel {
        switch self {
        case .working: StatusLabel(text: String(localized: "Working"), symbol: "ellipsis.circle", color: .good)
        case .idle: StatusLabel(text: String(localized: "Idle"), symbol: "circle", color: .muted)
        case .asked: StatusLabel(text: String(localized: "Needs an answer"), symbol: "questionmark.circle", color: .caution)
        case .approval: StatusLabel(text: String(localized: "Needs approval"), symbol: "exclamationmark.triangle", color: .caution)
        case .failed: StatusLabel(text: String(localized: "Failed"), symbol: "xmark.circle", color: .bad)
        case .stopped: StatusLabel(text: String(localized: "Ended"), symbol: "circle", color: .muted)
        case .unknown: StatusLabel(text: String(localized: "Unknown"), symbol: "questionmark.circle", color: .muted)
        }
    }
}

enum AIName {
    static func of(_ runtime: String) -> String {
        switch runtime {
        case "cc": "Claude Code"
        case "agy": "Antigravity"
        case "codex": "Codex"
        default: runtime.visibleLine
        }
    }
}

struct SectionTitle: View {
    let text: LocalizedStringKey

    var body: some View {
        Text(text)
            .font(.callout.weight(.semibold))
            .foregroundStyle(Color.muted)
            .accessibilityAddTraits(.isHeader)
    }
}

// 명령 한 줄과 복사 버튼. 앱은 이 명령을 실행하지 않는다
struct CommandBox: View {
    let command: String
    @State private var isCopied = false

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(command.visible)
                .font(.callout.monospaced())
                .textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button(isCopied ? "Copied" : "Copy") {
                Pasteboard.copy(command)
                isCopied = true
            }
            .buttonStyle(.link)
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 7)
        .background(.quaternary.opacity(0.6), in: .rect(cornerRadius: 6))
    }
}

enum Pasteboard {
    static func copy(_ text: String) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
    }
}

// 비어 있거나 아직 쓸 수 없는 화면의 안내
struct EmptyNote<Actions: View>: View {
    let symbol: String
    let title: String
    let text: String
    @ViewBuilder let actions: Actions

    var body: some View {
        VStack(spacing: 7) {
            Image(systemName: symbol).font(.title2).foregroundStyle(Color.muted).accessibilityHidden(true)
            Text(title).font(.headline)
            Text(text).font(.callout).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
            actions
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 14)
        .padding(.horizontal, 8)
    }
}
