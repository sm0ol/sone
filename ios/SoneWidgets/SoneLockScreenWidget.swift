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
        .contentMarginsDisabled()
    }
}

private struct SoneCircadianPalette {
    let label: String
    let isDark: Bool
    let paper: Color
    let ink: Color
    let accent: Color
    let rust: Color
    let beamLight: Color
    let beamShade: Color
    let fiberDark: Color
    let fiberLight: Color

    static func forDate(_ date: Date) -> SoneCircadianPalette {
        let hour = Calendar.current.component(.hour, from: date)
        if hour >= 20 || hour < 5 {
            // Moonlit slate-blue cotton paper
            return SoneCircadianPalette(
                label: "Moonlit",
                isDark: true,
                paper: Color(red: 0.549, green: 0.588, blue: 0.651),
                ink: Color(red: 0.086, green: 0.094, blue: 0.114),
                accent: Color(red: 0.094, green: 0.227, blue: 0.173),
                rust: Color(red: 0.490, green: 0.188, blue: 0.102),
                beamLight: Color(red: 0.839, green: 0.894, blue: 0.973).opacity(0.36),
                beamShade: Color(red: 0.173, green: 0.212, blue: 0.282).opacity(0.28),
                fiberDark: Color(red: 0.078, green: 0.102, blue: 0.141).opacity(0.065),
                fiberLight: Color(red: 0.886, green: 0.925, blue: 0.980).opacity(0.16)
            )
        } else if hour >= 5 && hour < 8 {
            // Dawn warm parchment
            return SoneCircadianPalette(
                label: "Dawn",
                isDark: false,
                paper: Color(red: 0.914, green: 0.847, blue: 0.745),
                ink: Color(red: 0.149, green: 0.141, blue: 0.125),
                accent: Color(red: 0.165, green: 0.294, blue: 0.227),
                rust: Color(red: 0.620, green: 0.267, blue: 0.157),
                beamLight: Color(red: 1.0, green: 0.839, blue: 0.682).opacity(0.42),
                beamShade: Color(red: 0.690, green: 0.525, blue: 0.400).opacity(0.20),
                fiberDark: Color(red: 0.361, green: 0.267, blue: 0.188).opacity(0.06),
                fiberLight: Color(red: 1.0, green: 0.949, blue: 0.878).opacity(0.22)
            )
        } else if hour >= 17 && hour < 20 {
            // Golden afternoon cotton paper
            return SoneCircadianPalette(
                label: "Golden",
                isDark: false,
                paper: Color(red: 0.922, green: 0.855, blue: 0.757),
                ink: Color(red: 0.149, green: 0.141, blue: 0.125),
                accent: Color(red: 0.165, green: 0.294, blue: 0.227),
                rust: Color(red: 0.620, green: 0.267, blue: 0.157),
                beamLight: Color(red: 1.0, green: 0.871, blue: 0.635).opacity(0.46),
                beamShade: Color(red: 0.643, green: 0.494, blue: 0.322).opacity(0.22),
                fiberDark: Color(red: 0.361, green: 0.275, blue: 0.173).opacity(0.06),
                fiberLight: Color(red: 1.0, green: 0.957, blue: 0.863).opacity(0.22)
            )
        } else {
            // Daylight archival cotton paper
            return SoneCircadianPalette(
                label: "Daylight",
                isDark: false,
                paper: Color(red: 0.945, green: 0.929, blue: 0.894),
                ink: Color(red: 0.149, green: 0.141, blue: 0.125),
                accent: Color(red: 0.165, green: 0.294, blue: 0.227),
                rust: Color(red: 0.620, green: 0.267, blue: 0.157),
                beamLight: Color(red: 1.0, green: 0.973, blue: 0.910).opacity(0.50),
                beamShade: Color(red: 0.855, green: 0.808, blue: 0.722).opacity(0.22),
                fiberDark: Color(red: 0.329, green: 0.282, blue: 0.220).opacity(0.055),
                fiberLight: Color(red: 1.0, green: 0.988, blue: 0.961).opacity(0.22)
            )
        }
    }
}

private struct SoneModeLinkSpec: Identifiable {
    let id: String
    let name: String
    let url: URL
}

private let ARCHIVAL_MODE_LINKS: [SoneModeLinkSpec] = [
    SoneModeLinkSpec(id: "pure", name: "Pure", url: URL(string: "sone-action://play?mode=pure")!),
    SoneModeLinkSpec(id: "relax", name: "Drift", url: URL(string: "sone-action://play?mode=relax")!),
    SoneModeLinkSpec(id: "focus", name: "Steady", url: URL(string: "sone-action://play?mode=focus")!),
    SoneModeLinkSpec(id: "adhd-beta", name: "Pulse", url: URL(string: "sone-action://play?mode=adhd-beta")!),
]

private struct SonePlayCircleSeal: View {
    let size: CGFloat
    let fillColor: Color
    let glyphColor: Color

    var body: some View {
        ZStack {
            Circle()
                .fill(fillColor)
            Image(systemName: "play.fill")
                .font(.system(size: size * 0.36, weight: .semibold))
                .foregroundStyle(glyphColor)
                .offset(x: size * 0.03)
        }
        .frame(width: size, height: size)
    }
}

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
                        .font(SoneWidgetFont.serif(14, weight: .semibold))
                }
                SoneDualCapillaryWaveView(
                    cycles: 2.2,
                    isPlaying: true,
                    primaryColor: .primary,
                    secondaryColor: .primary
                )
                .frame(height: 14)
                Text("Tap to begin focus")
                    .font(SoneWidgetFont.mono(10))
                    .foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .widgetURL(URL(string: "sone-action://toggle"))
            .containerBackground(.clear, for: .widget)

        case .systemMedium:
            // Direction A — The Archival Slip (sibling of Mini-Slip & macOS Popover)
            VStack(spacing: 0) {
                // Quiet editorial masthead
                HStack(alignment: .center, spacing: 8) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text("Sone")
                            .font(SoneWidgetFont.serif(17.5, weight: .medium))
                            .foregroundStyle(palette.ink)

                        HStack(spacing: 4) {
                            SoneCircadianGlyph(
                                isDarkSky: palette.isDark,
                                color: palette.ink.opacity(0.56)
                            )
                            .frame(width: 11, height: 11)

                            Text(palette.label)
                                .font(SoneWidgetFont.mono(10))
                                .tracking(0.35)
                                .foregroundStyle(palette.ink.opacity(0.56))
                        }
                        .alignmentGuide(.firstTextBaseline) { d in d[.bottom] - 1.5 }
                    }

                    Spacer(minLength: 8)

                    // Bare hairline timer link (zero box)
                    Link(destination: URL(string: "sone-action://play?mode=focus&pomodoro=1")!) {
                        VStack(spacing: 2.5) {
                            HStack(spacing: 5) {
                                Circle()
                                    .fill(palette.rust)
                                    .frame(width: 4.5, height: 4.5)
                                Text("25m")
                                    .font(SoneWidgetFont.mono(10.5, bold: true))
                                    .foregroundStyle(palette.rust)
                            }
                            Rectangle()
                                .fill(palette.rust.opacity(0.40))
                                .frame(height: 0.85)
                        }
                        .fixedSize(horizontal: true, vertical: false)
                        .padding(.vertical, 2)
                    }
                }

                Spacer(minLength: 4)

                // Centerpiece: Tactile circular forest Play Seal + full-bleed capillary wave
                HStack(alignment: .center, spacing: 12) {
                    Link(destination: URL(string: "sone-action://toggle")!) {
                        SonePlayCircleSeal(
                            size: 38,
                            fillColor: palette.accent,
                            glyphColor: palette.paper
                        )
                    }

                    SoneFeatheredCapillaryWaveView(
                        cycles: 2.2,
                        primaryColor: palette.accent,
                        secondaryColor: palette.ink
                    )
                    .frame(height: 44)
                }

                Spacer(minLength: 4)

                // Bottom unboxed Sanctuary mode bar
                VStack(spacing: 8) {
                    Rectangle()
                        .fill(palette.ink.opacity(0.14))
                        .frame(height: 0.65)

                    HStack(spacing: 0) {
                        ForEach(ARCHIVAL_MODE_LINKS) { item in
                            let isPrimary = item.id == "focus"
                            Link(destination: item.url) {
                                VStack(spacing: 3) {
                                    Text(item.name)
                                        .font(SoneWidgetFont.serif(13.5, weight: isPrimary ? .semibold : .regular))
                                        .foregroundStyle(isPrimary ? palette.accent : palette.ink.opacity(0.58))
                                        .lineLimit(1)

                                    Rectangle()
                                        .fill(isPrimary ? palette.accent : .clear)
                                        .frame(width: 18, height: 1.25)
                                }
                                .frame(maxWidth: .infinity)
                                .contentShape(Rectangle())
                            }
                        }
                    }
                }
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 14)
            .widgetURL(URL(string: "sone-action://toggle"))
            .containerBackground(for: .widget) {
                SoneCottonPaperBackground(
                    baseColor: palette.paper,
                    beamLight: palette.beamLight,
                    beamShade: palette.beamShade,
                    fiberDark: palette.fiberDark,
                    fiberLight: palette.fiberLight
                )
            }

        default:
            // systemSmall — The Archival Slip (Compact)
            VStack(spacing: 0) {
                HStack(alignment: .center) {
                    Text("Sone")
                        .font(SoneWidgetFont.serif(16.5, weight: .medium))
                        .foregroundStyle(palette.ink)
                    Spacer()
                    SoneCircadianGlyph(
                        isDarkSky: palette.isDark,
                        color: palette.ink.opacity(0.56)
                    )
                    .frame(width: 12, height: 12)
                }

                Spacer(minLength: 4)

                // Signature capillary wave floating freely across cotton rag paper
                SoneFeatheredCapillaryWaveView(
                    cycles: 2.2,
                    primaryColor: palette.accent,
                    secondaryColor: palette.ink
                )
                .frame(height: 46)
                .padding(.horizontal, -4)

                Spacer(minLength: 4)

                // Hairline footer: Play Seal + Steady 25m | Pure link
                VStack(spacing: 8) {
                    Rectangle()
                        .fill(palette.ink.opacity(0.14))
                        .frame(height: 0.65)

                    HStack(alignment: .center, spacing: 6) {
                        Link(destination: URL(string: "sone-action://play?mode=focus&pomodoro=1")!) {
                            HStack(spacing: 7) {
                                SonePlayCircleSeal(
                                    size: 26,
                                    fillColor: palette.accent,
                                    glyphColor: palette.paper
                                )
                                VStack(alignment: .leading, spacing: 1) {
                                    Text("Steady")
                                        .font(SoneWidgetFont.serif(12.5, weight: .semibold))
                                        .foregroundStyle(palette.accent)
                                        .lineLimit(1)
                                    Text("25m")
                                        .font(SoneWidgetFont.mono(8.5))
                                        .foregroundStyle(palette.ink.opacity(0.56))
                                        .lineLimit(1)
                                }
                            }
                        }

                        Spacer(minLength: 4)

                        Link(destination: URL(string: "sone-action://play?mode=pure")!) {
                            VStack(spacing: 1.5) {
                                Text("Pure")
                                    .font(SoneWidgetFont.mono(9.5))
                                    .foregroundStyle(palette.ink.opacity(0.60))
                                    .lineLimit(1)
                                Rectangle()
                                    .fill(palette.ink.opacity(0.22))
                                    .frame(height: 0.75)
                            }
                            .fixedSize(horizontal: true, vertical: false)
                        }
                    }
                }
            }
            .padding(.horizontal, 15)
            .padding(.vertical, 13)
            .widgetURL(URL(string: "sone-action://toggle"))
            .containerBackground(for: .widget) {
                SoneCottonPaperBackground(
                    baseColor: palette.paper,
                    beamLight: palette.beamLight,
                    beamShade: palette.beamShade,
                    fiberDark: palette.fiberDark,
                    fiberLight: palette.fiberLight
                )
            }
        }
    }
}
