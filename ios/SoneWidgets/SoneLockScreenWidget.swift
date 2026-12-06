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
        let cal = Calendar.current
        // Schedule circadian palette transitions every 2 hours across the next 16 hours
        var entries: [SoneWidgetEntry] = [SoneWidgetEntry(date: now)]
        for step in 1...8 {
            if let future = cal.date(byAdding: .hour, value: step * 2, to: now) {
                entries.append(SoneWidgetEntry(date: future))
            }
        }
        completion(Timeline(entries: entries, policy: .atEnd))
    }
}

struct SoneLockScreenWidget: Widget {
    let kind: String = "SoneLockScreenWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: SoneWidgetProvider()) { entry in
            SoneWidgetEntryView(date: entry.date)
        }
        .configurationDisplayName("Sone Sanctuary")
        .description("Launch Pure, Drift, Steady, Pulse, or a 25m Pomodoro in one tap from your Home Screen or Lock Screen.")
        .supportedFamilies([.accessoryCircular, .accessoryRectangular, .systemSmall, .systemMedium])
    }
}

private struct SoneCircadianPalette {
    let label: String
    let paper: Color
    let paperDeep: Color
    let ink: Color
    let accent: Color
    let rust: Color

    static func forDate(_ date: Date) -> SoneCircadianPalette {
        let hour = Calendar.current.component(.hour, from: date)
        if hour >= 20 || hour < 5 {
            // Moonlit slate-blue cotton paper
            return SoneCircadianPalette(
                label: "Moonlit",
                paper: Color(red: 0.549, green: 0.588, blue: 0.651),
                paperDeep: Color(red: 0.494, green: 0.533, blue: 0.596),
                ink: Color(red: 0.086, green: 0.094, blue: 0.114),
                accent: Color(red: 0.094, green: 0.227, blue: 0.173),
                rust: Color(red: 0.490, green: 0.188, blue: 0.102)
            )
        } else if hour >= 5 && hour < 8 {
            // Dawn warm parchment
            return SoneCircadianPalette(
                label: "Dawn",
                paper: Color(red: 0.914, green: 0.847, blue: 0.745),
                paperDeep: Color(red: 0.875, green: 0.804, blue: 0.698),
                ink: Color(red: 0.149, green: 0.141, blue: 0.125),
                accent: Color(red: 0.165, green: 0.294, blue: 0.227),
                rust: Color(red: 0.620, green: 0.267, blue: 0.157)
            )
        } else if hour >= 17 && hour < 20 {
            // Golden afternoon cotton paper
            return SoneCircadianPalette(
                label: "Golden",
                paper: Color(red: 0.922, green: 0.855, blue: 0.757),
                paperDeep: Color(red: 0.882, green: 0.812, blue: 0.710),
                ink: Color(red: 0.149, green: 0.141, blue: 0.125),
                accent: Color(red: 0.165, green: 0.294, blue: 0.227),
                rust: Color(red: 0.620, green: 0.267, blue: 0.157)
            )
        } else {
            // Daylight archival cotton paper
            return SoneCircadianPalette(
                label: "Daylight",
                paper: Color(red: 0.945, green: 0.929, blue: 0.894),
                paperDeep: Color(red: 0.906, green: 0.886, blue: 0.843),
                ink: Color(red: 0.149, green: 0.141, blue: 0.125),
                accent: Color(red: 0.165, green: 0.294, blue: 0.227),
                rust: Color(red: 0.620, green: 0.267, blue: 0.157)
            )
        }
    }
}

private struct SoneModeTileSpec: Identifiable {
    let id: String
    let name: String
    let subtitle: String
    let cycles: Double
    let url: URL
}

private let HOME_MODE_TILES: [SoneModeTileSpec] = [
    SoneModeTileSpec(
        id: "pure",
        name: "Pure",
        subtitle: "Rest",
        cycles: 0.0,
        url: URL(string: "sone-action://play?mode=pure")!
    ),
    SoneModeTileSpec(
        id: "relax",
        name: "Drift",
        subtitle: "Calm",
        cycles: 1.0,
        url: URL(string: "sone-action://play?mode=relax")!
    ),
    SoneModeTileSpec(
        id: "focus",
        name: "Steady",
        subtitle: "14 Hz",
        cycles: 2.2,
        url: URL(string: "sone-action://play?mode=focus")!
    ),
    SoneModeTileSpec(
        id: "adhd-beta",
        name: "Pulse",
        subtitle: "18 Hz",
        cycles: 3.2,
        url: URL(string: "sone-action://play?mode=adhd-beta")!
    ),
]

private struct SoneWidgetEntryView: View {
    @Environment(\.widgetFamily) private var family
    let date: Date

    var body: some View {
        let palette = SoneCircadianPalette.forDate(date)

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

        case .systemMedium:
            VStack(spacing: 10) {
                // Top Masthead: Sone Emblem + Wordmark | Sky Phase + 1-Tap 25m Pomodoro
                HStack(alignment: .center, spacing: 8) {
                    HStack(spacing: 7) {
                        SoneEmblemMark(
                            ink: palette.ink,
                            accent: palette.accent,
                            rust: palette.rust,
                            cycles: 2.4
                        )
                        .frame(width: 22, height: 22)

                        Text("Sone")
                            .font(.custom("Georgia-Bold", size: 16))
                            .foregroundStyle(palette.ink)

                        Text(palette.label)
                            .font(.system(size: 10, weight: .regular, design: .monospaced))
                            .foregroundStyle(palette.ink.opacity(0.55))
                    }

                    Spacer(minLength: 4)

                    Link(destination: URL(string: "sone-action://play?mode=focus&pomodoro=1")!) {
                        HStack(spacing: 4.5) {
                            Circle()
                                .fill(palette.rust)
                                .frame(width: 5, height: 5)
                            Text("25m Pomo")
                                .font(.system(size: 10, weight: .semibold, design: .monospaced))
                                .foregroundStyle(palette.rust)
                        }
                        .padding(.horizontal, 8)
                        .padding(.vertical, 4)
                        .overlay(
                            RoundedRectangle(cornerRadius: 4)
                                .stroke(palette.rust.opacity(0.45), lineWidth: 0.85)
                        )
                    }
                }

                // Hairline divider
                Rectangle()
                    .fill(palette.ink.opacity(0.15))
                    .frame(height: 0.75)

                // 4 Tactile 1-Tap Mode Tiles (Pure, Drift, Steady, Pulse)
                HStack(spacing: 8) {
                    ForEach(HOME_MODE_TILES) { tile in
                        let isPrimary = tile.id == "focus"
                        Link(destination: tile.url) {
                            VStack(spacing: 6) {
                                SoneCapillaryWave(cycles: tile.cycles, phase: 0.35, harmonic2: 0.24)
                                    .stroke(
                                        isPrimary ? palette.accent : palette.ink.opacity(0.75),
                                        style: StrokeStyle(lineWidth: 1.3, lineCap: .round, lineJoin: .round)
                                    )
                                    .frame(height: 18)
                                    .padding(.horizontal, 4)

                                VStack(spacing: 1.5) {
                                    Text(tile.name)
                                        .font(.custom("Georgia", size: 12.5))
                                        .fontWeight(isPrimary ? .semibold : .regular)
                                        .foregroundStyle(isPrimary ? palette.accent : palette.ink)
                                        .lineLimit(1)

                                    Text(tile.subtitle)
                                        .font(.system(size: 9, weight: .regular, design: .monospaced))
                                        .foregroundStyle(palette.ink.opacity(0.52))
                                        .lineLimit(1)
                                }
                            }
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                            .padding(.vertical, 8)
                            .padding(.horizontal, 4)
                            .background(
                                RoundedRectangle(cornerRadius: 6)
                                    .fill(isPrimary ? palette.accent.opacity(0.09) : palette.paperDeep.opacity(0.45))
                            )
                            .overlay(
                                RoundedRectangle(cornerRadius: 6)
                                    .stroke(
                                        isPrimary ? palette.accent.opacity(0.55) : palette.ink.opacity(0.16),
                                        lineWidth: 0.8
                                    )
                            )
                        }
                    }
                }
            }
            .padding(14)
            .widgetURL(URL(string: "sone-action://toggle"))
            .containerBackground(palette.paper, for: .widget)

        default:
            // systemSmall: Circadian Cotton Paper Emblem + Pure / Steady 1-Tap Launch
            VStack(spacing: 9) {
                HStack(alignment: .firstTextBaseline) {
                    Text("Sone")
                        .font(.custom("Georgia-Bold", size: 17))
                        .foregroundStyle(palette.ink)
                    Spacer()
                    Text(palette.label)
                        .font(.system(size: 9.5, weight: .regular, design: .monospaced))
                        .foregroundStyle(palette.ink.opacity(0.52))
                }

                Spacer(minLength: 0)

                SoneEmblemMark(
                    ink: palette.ink,
                    accent: palette.accent,
                    rust: palette.rust,
                    cycles: 2.6
                )
                .frame(width: 58, height: 58)

                Spacer(minLength: 0)

                HStack(spacing: 7) {
                    Link(destination: URL(string: "sone-action://play?mode=pure")!) {
                        Text("Pure")
                            .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                            .foregroundStyle(palette.ink.opacity(0.84))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 5)
                            .overlay(
                                RoundedRectangle(cornerRadius: 5)
                                    .stroke(palette.ink.opacity(0.24), lineWidth: 0.8)
                            )
                    }

                    Link(destination: URL(string: "sone-action://play?mode=focus&pomodoro=1")!) {
                        Text("Steady")
                            .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                            .foregroundStyle(palette.paper)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 5)
                            .background(palette.accent, in: RoundedRectangle(cornerRadius: 5))
                    }
                }
            }
            .padding(14)
            .widgetURL(URL(string: "sone-action://toggle"))
            .containerBackground(palette.paper, for: .widget)
        }
    }
}
