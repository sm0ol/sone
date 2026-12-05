import SwiftUI
import WidgetKit

struct SoneWidgetEntry: TimelineEntry {
    let date: Date
}

struct SoneWidgetProvider: TimelineProvider {
    func placeholder(in context: Context) -> SoneWidgetEntry {
        SoneWidgetEntry(date: Date())
    }

    func getSnapshot(in context: Context, completion: @escaping (SoneWidgetEntry) -> Void) {
        completion(SoneWidgetEntry(date: Date()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<SoneWidgetEntry>) -> Void) {
        let now = Date()
        let nextRefresh = Calendar.current.date(byAdding: .hour, value: 1, to: now) ?? now.addingTimeInterval(3600)
        completion(Timeline(entries: [SoneWidgetEntry(date: now)], policy: .after(nextRefresh)))
    }
}

struct SoneLockScreenWidget: Widget {
    let kind: String = "SoneLockScreenWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: SoneWidgetProvider()) { _ in
            SoneWidgetEntryView()
        }
        .configurationDisplayName("Sone Sanctuary")
        .description("Enter focus or bedside calm in one tap from your Lock Screen or Home Screen.")
        .supportedFamilies([.accessoryCircular, .accessoryRectangular, .systemSmall])
    }
}

private struct SoneWidgetEntryView: View {
    @Environment(\.widgetFamily) private var family

    private let cottonPaper = Color(red: 0.945, green: 0.929, blue: 0.894)
    private let carbonInk = Color(red: 0.149, green: 0.141, blue: 0.125)
    private let forestPine = Color(red: 0.165, green: 0.294, blue: 0.227)
    private let vermilion = Color(red: 0.620, green: 0.267, blue: 0.157)

    var body: some View {
        switch family {
        case .accessoryCircular:
            ZStack {
                AccessoryWidgetBackground()
                SoneEmblemMark(ink: .primary, accent: .primary, rust: .primary, cycles: 2.6)
                    .padding(5)
            }
            .widgetURL(URL(string: "sone-action://toggle"))
            .containerBackground(.clear, for: .widget)

        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 5) {
                    Image(systemName: "waveform.path")
                        .font(.system(size: 11, weight: .semibold))
                    Text("Sone")
                        .font(.custom("Georgia-Bold", size: 14))
                }
                SoneDualCapillaryWaveView(
                    cycles: 2.2,
                    isPlaying: true,
                    primaryColor: .primary,
                    secondaryColor: .primary
                )
                .frame(height: 14)
                Text("Tap to begin focus")
                    .font(.system(size: 10.5, weight: .regular, design: .monospaced))
                    .foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .widgetURL(URL(string: "sone-action://toggle"))
            .containerBackground(.clear, for: .widget)

        default:
            VStack(spacing: 10) {
                HStack {
                    Text("Sone")
                        .font(.custom("Georgia-Bold", size: 17))
                        .foregroundStyle(carbonInk)
                    Spacer()
                    Circle()
                        .fill(vermilion)
                        .frame(width: 6, height: 6)
                }

                Spacer(minLength: 0)

                SoneEmblemMark(ink: carbonInk, accent: forestPine, rust: vermilion, cycles: 2.6)
                    .frame(width: 62, height: 62)

                Spacer(minLength: 0)

                HStack(spacing: 8) {
                    Link(destination: URL(string: "sone-action://play?mode=pure")!) {
                        Text("Pure")
                            .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                            .foregroundStyle(carbonInk.opacity(0.82))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 5)
                            .overlay(
                                RoundedRectangle(cornerRadius: 6)
                                    .stroke(carbonInk.opacity(0.22), lineWidth: 0.8)
                            )
                    }

                    Link(destination: URL(string: "sone-action://play?mode=focus&pomodoro=1")!) {
                        Text("Focus")
                            .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                            .foregroundStyle(cottonPaper)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 5)
                            .background(forestPine, in: RoundedRectangle(cornerRadius: 6))
                    }
                }
            }
            .padding(14)
            .widgetURL(URL(string: "sone-action://toggle"))
            .containerBackground(cottonPaper, for: .widget)
        }
    }
}
