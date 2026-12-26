import SwiftUI

// AI 마다 남은 사용 한도. 읽지 못한 값은 0% 로 적지 않는다
struct UsageSection: View {
    @Environment(BridgeStore.self) private var store

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                SectionTitle(text: "AI usage left")
                Spacer()
                if let time = store.usage?.generatedAt.date {
                    Text("Checked at \(time.formatted(date: .omitted, time: .shortened))").font(.callout).foregroundStyle(Color.muted)
                }
                if store.isReadingUsage {
                    ProgressView().controlSize(.small)
                } else {
                    Button("Check Again", systemImage: "arrow.clockwise") { Task { await store.readUsage(isForced: true) } }
                        .buttonStyle(.plain)
                        .labelStyle(.iconOnly)
                        .imageScale(.small)
                        .disabled(store.pbridge == nil)
                }
            }
            if let error = store.usageError { Text(error.visible).font(.callout).foregroundStyle(Color.bad).lineLimit(4) }
            Grid(alignment: .leading, horizontalSpacing: 10, verticalSpacing: 6) {
                ForEach(items, id: \.runtime) { item in
                    if item.limits.isEmpty {
                        GridRow {
                            Text(AIName.of(item.runtime))
                            Text("Could not check").foregroundStyle(Color.muted).gridCellColumns(3).help(item.summary?.visible ?? "")
                        }
                    }
                    ForEach(Array(item.limits.enumerated()), id: \.offset) { index, limit in
                        LimitRow(ai: index == 0 ? AIName.of(item.runtime) : "", limit: limit)
                    }
                }
            }
            .font(.callout)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
    }

    private var items: [UsageReport.Item] {
        store.usage?.usage.filter { $0.status != "not_installed" } ?? []
    }
}

private struct LimitRow: View {
    let ai: String
    let limit: UsageReport.Limit

    private var left: Double? { limit.usedPercent.map { max(0, 100 - $0) } }

    var body: some View {
        GridRow(alignment: .firstTextBaseline) {
            Text(ai).fontWeight(.medium)
            VStack(alignment: .leading, spacing: 0) {
                Text(window)
                if let name = limit.name { Text(name.visibleLine).font(.caption).foregroundStyle(Color.muted).lineLimit(1) }
            }
            // 기본 ProgressView 는 0 일 때도 색이 남아 막대를 직접 그린다
            Capsule()
                .fill(left == 0 ? Color.bad.opacity(0.3) : Color.primary.opacity(0.1))
                .overlay(alignment: .leading) {
                    GeometryReader { Capsule().fill(Color.action).frame(width: $0.size.width * (left ?? 0) / 100) }
                }
                .frame(height: 5)
                .accessibilityHidden(true)
            Text(value).monospacedDigit().gridColumnAlignment(.trailing).help(limit.resetsText?.visible ?? limit.resetsAt?.date?.formatted() ?? "")
        }
    }

    private var window: String {
        guard let minutes = limit.windowMinutes else { return "-" }
        return Duration.seconds(minutes * 60).formatted(.units(allowed: [.weeks, .days, .hours], width: .wide, maximumUnitCount: 1))
    }

    // 하루 안에 초기화되면 시각, 그 밖은 날짜
    private var value: String {
        guard let left else { return String(localized: "Unknown") }
        let reset = limit.resetsAt?.date.map { $0.timeIntervalSinceNow < 86400 ? $0.formatted(date: .omitted, time: .shortened) : $0.formatted(.dateTime.month(.defaultDigits).day()) }
        return [left.formatted(.number.precision(.fractionLength(0))) + "%", reset].compactMap(\.self).joined(separator: " · ")
    }
}
