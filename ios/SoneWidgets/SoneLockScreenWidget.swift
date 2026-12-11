import SwiftUI
import WidgetKit

struct SoneWidgetEntry: TimelineEntry {
    let date: Date
    let snapshot: SoneWidgetSnapshot
}

struct SoneWidgetProvider: TimelineProvider {
    func placeholder(in context: Context) -> SoneWidgetEntry {
        SoneWidgetEntry(date: Date(), snapshot: .defaultSnapshot)
    }

    func getSnapshot(in context: Context, completion: @escaping (SoneWidgetEntry) -> Void) {
        completion(SoneWidgetEntry(date: Date(), snapshot: SoneWidgetStore.load()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<SoneWidgetEntry>) -> Void) {
        let now = Date()
        let cal = Calendar.current
        let liveSnapshot = SoneWidgetStore.load()

        var entries: [SoneWidgetEntry] = [SoneWidgetEntry(date: now, snapshot: liveSnapshot)]

        // If a timed countdown is actively running, schedule an automatic widget refresh right when it ends
        if let endDate = liveSnapshot.activeCountdownTarget {
            var settled = liveSnapshot
            settled.timerRunning = false
            settled.timerEndDate = nil
            entries.append(SoneWidgetEntry(date: endDate.addingTimeInterval(1.0), snapshot: settled))
        }

        // Schedule exact circadian phase boundary transitions (5:00 Dawn, 8:00 Daylight, 17:00 Golden, 20:00 Moonlit)
        let boundaryHours = [5, 8, 17, 20]
        var boundaryDates: [Date] = []
        for dayOffset in 0...1 {
            guard let baseDay = cal.date(byAdding: .day, value: dayOffset, to: cal.startOfDay(for: now)) else { continue }
            for hour in boundaryHours {
                if let boundary = cal.date(bySettingHour: hour, minute: 0, second: 0, of: baseDay),
                   boundary > now.addingTimeInterval(60),
                   boundary <= now.addingTimeInterval(24 * 3600) {
                    boundaryDates.append(boundary)
                }
            }
        }

        for future in boundaryDates {
            var futureSnap = liveSnapshot
            // Clear stale app-pushed sky override once a new solar boundary arrives
            futureSnap.paperBase = nil
            futureSnap.skyPhase = nil
            futureSnap.isDarkSky = nil
            if let endDate = liveSnapshot.activeCountdownTarget, future >= endDate {
                futureSnap.timerRunning = false
                futureSnap.timerEndDate = nil
            }
            entries.append(SoneWidgetEntry(date: future, snapshot: futureSnap))
        }

        entries.sort { $0.date < $1.date }
        completion(Timeline(entries: entries, policy: .atEnd))
    }
}

struct SoneLockScreenWidget: Widget {
    let kind: String = SoneWidgetStore.widgetKind

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: SoneWidgetProvider()) { entry in
            SoneWidgetEntryView(date: entry.date, snapshot: entry.snapshot)
        }
        .configurationDisplayName("Sone Sanctuary")
        .description("Live-synced Archival Slip for Pure, Drift, Steady, Pulse, Lucid, and your current timer.")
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

    static func resolve(date: Date, snapshot: SoneWidgetSnapshot) -> SoneCircadianPalette {
        let base = forDate(date)
        // Prefer the app's live solar sky if synced recently (within 45 minutes)
        if let paperHex = snapshot.paperBase,
           let skyPhase = snapshot.skyPhase,
           !paperHex.isEmpty,
           abs(date.timeIntervalSince(snapshot.updatedAt)) < 45 * 60 {
            let dark = snapshot.isDarkSky ?? base.isDark
            let ref = dark ? moonlit : base
            return SoneCircadianPalette(
                label: skyPhase,
                isDark: dark,
                paper: Color(soneHex: paperHex),
                ink: snapshot.inkHex.map { Color(soneHex: $0) } ?? ref.ink,
                accent: snapshot.accentHex.map { Color(soneHex: $0) } ?? ref.accent,
                rust: snapshot.rustHex.map { Color(soneHex: $0) } ?? ref.rust,
                beamLight: ref.beamLight,
                beamShade: ref.beamShade,
                fiberDark: ref.fiberDark,
                fiberLight: ref.fiberLight
            )
        }
        return base
    }

    private static let moonlit = SoneCircadianPalette(
        label: "Moonlit",
        isDark: true,
        paper: Color(soneHex: "#7E8898"),
        ink: Color(soneHex: "#111318"),
        accent: Color(soneHex: "#032016"),
        rust: Color(soneHex: "#390E08"),
        beamLight: Color(red: 0.839, green: 0.894, blue: 0.973).opacity(0.32),
        beamShade: Color(red: 0.145, green: 0.180, blue: 0.245).opacity(0.28),
        fiberDark: Color(red: 0.067, green: 0.086, blue: 0.122).opacity(0.065),
        fiberLight: Color(red: 0.886, green: 0.925, blue: 0.980).opacity(0.14)
    )

    static func forDate(_ date: Date) -> SoneCircadianPalette {
        let hour = Calendar.current.component(.hour, from: date)
        if hour >= 20 || hour < 5 {
            return moonlit
        } else if hour >= 5 && hour < 8 {
            return SoneCircadianPalette(
                label: "Dawn",
                isDark: false,
                paper: Color(soneHex: "#E9D8BE"),
                ink: Color(soneHex: "#262420"),
                accent: Color(soneHex: "#2A4B3A"),
                rust: Color(soneHex: "#9E4428"),
                beamLight: Color(red: 1.0, green: 0.839, blue: 0.682).opacity(0.42),
                beamShade: Color(red: 0.690, green: 0.525, blue: 0.400).opacity(0.20),
                fiberDark: Color(red: 0.361, green: 0.267, blue: 0.188).opacity(0.06),
                fiberLight: Color(red: 1.0, green: 0.949, blue: 0.878).opacity(0.22)
            )
        } else if hour >= 17 && hour < 20 {
            return SoneCircadianPalette(
                label: "Golden",
                isDark: false,
                paper: Color(soneHex: "#EBDAC1"),
                ink: Color(soneHex: "#262420"),
                accent: Color(soneHex: "#2A4B3A"),
                rust: Color(soneHex: "#9E4428"),
                beamLight: Color(red: 1.0, green: 0.871, blue: 0.635).opacity(0.46),
                beamShade: Color(red: 0.643, green: 0.494, blue: 0.322).opacity(0.22),
                fiberDark: Color(red: 0.361, green: 0.275, blue: 0.173).opacity(0.06),
                fiberLight: Color(red: 1.0, green: 0.957, blue: 0.863).opacity(0.22)
            )
        } else {
            return SoneCircadianPalette(
                label: "Daylight",
                isDark: false,
                paper: Color(soneHex: "#F1EDE4"),
                ink: Color(soneHex: "#262420"),
                accent: Color(soneHex: "#2A4B3A"),
                rust: Color(soneHex: "#9E4428"),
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
    SoneModeLinkSpec(id: "adhd-gamma", name: "Lucid", url: URL(string: "sone-action://play?mode=adhd-gamma")!),
]

private struct SonePlayCircleSeal: View {
    let size: CGFloat
    let isPlaying: Bool
    let fillColor: Color
    let glyphColor: Color

    var body: some View {
        ZStack {
            Circle()
                .fill(fillColor)
            Image(systemName: isPlaying ? "pause.fill" : "play.fill")
                .font(.system(size: size * 0.36, weight: .semibold))
                .foregroundStyle(glyphColor)
                .offset(x: isPlaying ? 0 : size * 0.03)
        }
        .frame(width: size, height: size)
    }
}

private struct SoneWidgetEntryView: View {
    @Environment(\.widgetFamily) private var family
    @Environment(\.widgetRenderingMode) private var renderingMode
    let date: Date
    let snapshot: SoneWidgetSnapshot

    var body: some View {
        let palette = SoneCircadianPalette.resolve(date: date, snapshot: snapshot)
        let impression = SoneMixPrint(snapshot.mixPrint)
        let activeCycles = soneWaveCycles(for: snapshot.mode)
        let now = Date()
        let countdownEnd = snapshot.activeCountdownTarget.flatMap { $0 > now ? $0 : nil }
        let isAccented = renderingMode == .accented

        switch family {
        case .accessoryCircular:
            ZStack {
                AccessoryWidgetBackground()
                SoneEmblemMark(ink: .primary, accent: .primary, rust: .primary, cycles: activeCycles, impression: impression)
                    .padding(5)
            }
            .widgetURL(snapshot.playbackActionURL)
            .containerBackground(.clear, for: .widget)

        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 5) {
                    Image(systemName: "waveform.path")
                        .font(.system(size: 10.5, weight: .semibold))
                    Text("Sone")
                        .font(SoneWidgetFont.serif(14, weight: .semibold))
                    Text(snapshot.modeName)
                        .font(SoneWidgetFont.mono(10))
                        .foregroundStyle(.secondary)
                }
                SoneDualCapillaryWaveView(
                    cycles: activeCycles, impression: impression,
                    isPlaying: snapshot.isPlaying,
                    primaryColor: .primary,
                    secondaryColor: .primary,
                    showBlurHalo: false
                )
                .frame(height: 14)
                if let endDate = countdownEnd {
                    Text(timerInterval: now...endDate, countsDown: true)
                        .font(SoneWidgetFont.mono(10.5, bold: true))
                        .monospacedDigit()
                        .foregroundStyle(.secondary)
                } else {
                    Text(snapshot.isPlaying ? "Playing \(snapshot.modeName)" : "Tap to resume \(snapshot.modeName)")
                        .font(SoneWidgetFont.mono(10))
                        .foregroundStyle(.secondary)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .widgetURL(snapshot.playbackActionURL)
            .containerBackground(.clear, for: .widget)

        case .systemMedium:
            // Direction A — The Archival Slip (live-synced via App Group)
            VStack(spacing: 0) {
                // Quiet editorial masthead
                HStack(alignment: .center, spacing: 8) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text("Sone")
                            .font(SoneWidgetFont.serif(17.5, weight: .medium))
                            .foregroundStyle(isAccented ? .primary : palette.ink)

                        HStack(spacing: 4) {
                            SoneCircadianGlyph(
                                isDarkSky: palette.isDark,
                                skyPhase: palette.label,
                                color: isAccented ? .secondary : palette.ink.opacity(0.56)
                            )
                            .frame(width: 11, height: 11)

                            Text(palette.label)
                                .font(SoneWidgetFont.mono(10))
                                .tracking(0.35)
                                .foregroundStyle(isAccented ? .secondary : palette.ink.opacity(0.56))
                        }
                        .alignmentGuide(.firstTextBaseline) { d in d[.bottom] - 1.5 }
                    }

                    Spacer(minLength: 8)

                    // Bare hairline synced timer link
                    Link(destination: snapshot.timerActionURL) {
                        VStack(spacing: 2.5) {
                            HStack(spacing: 5) {
                                Circle()
                                    .fill(countdownEnd != nil || snapshot.staticTimerLabel != "∞" ? palette.rust : palette.ink.opacity(0.45))
                                    .frame(width: 4.5, height: 4.5)
                                if let endDate = countdownEnd {
                                    Text(timerInterval: now...endDate, countsDown: true)
                                        .font(SoneWidgetFont.mono(10.5, bold: true))
                                        .monospacedDigit()
                                        .foregroundStyle(palette.rust)
                                        .multilineTextAlignment(.trailing)
                                } else {
                                    Text(snapshot.staticTimerLabel)
                                        .font(SoneWidgetFont.mono(10.5, bold: true))
                                        .foregroundStyle(snapshot.staticTimerLabel == "∞" ? palette.ink.opacity(0.62) : palette.rust)
                                }
                            }
                            Rectangle()
                                .fill((snapshot.staticTimerLabel == "∞" && countdownEnd == nil ? palette.ink : palette.rust).opacity(0.38))
                                .frame(height: 0.85)
                        }
                        .fixedSize(horizontal: true, vertical: false)
                        .padding(.vertical, 2)
                    }
                    .widgetAccentable()
                }

                Spacer(minLength: 4)

                // Centerpiece: Tactile circular Play/Pause Seal + full-bleed synced capillary wave
                HStack(alignment: .center, spacing: 12) {
                    Link(destination: snapshot.playbackActionURL) {
                        SonePlayCircleSeal(
                            size: 38,
                            isPlaying: snapshot.isPlaying,
                            fillColor: palette.accent,
                            glyphColor: palette.paper
                        )
                    }
                    .widgetAccentable()

                    SoneFeatheredCapillaryWaveView(
                        cycles: activeCycles, impression: impression,
                        isPlaying: snapshot.isPlaying,
                        primaryColor: palette.accent,
                        secondaryColor: isAccented ? .secondary : palette.ink
                    )
                    .frame(height: 44)
                    .widgetAccentable()
                }

                Spacer(minLength: 4)

                // Bottom unboxed 5-mode Sanctuary strip (always synced to active/last mode)
                VStack(spacing: 8) {
                    Rectangle()
                        .fill((isAccented ? Color.primary : palette.ink).opacity(0.14))
                        .frame(height: 0.65)

                    HStack(spacing: 0) {
                        ForEach(ARCHIVAL_MODE_LINKS) { item in
                            let isActive = item.id == snapshot.mode
                            Link(destination: item.url) {
                                VStack(spacing: 3) {
                                    Text(item.name)
                                        .font(SoneWidgetFont.serif(13, weight: isActive ? .semibold : .regular))
                                        .foregroundStyle(
                                            isActive
                                                ? (isAccented ? .primary : palette.accent)
                                                : (isAccented ? .secondary : palette.ink.opacity(0.58))
                                        )
                                        .lineLimit(1)
                                        .minimumScaleFactor(0.9)

                                    Rectangle()
                                        .fill(isActive ? palette.accent : .clear)
                                        .frame(width: 16, height: 1.25)
                                        .widgetAccentable()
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
            .widgetURL(snapshot.playbackActionURL)
            .containerBackground(for: .widget) {
                if isAccented {
                    Color.clear
                } else {
                    SoneCottonPaperBackground(
                        baseColor: palette.paper,
                        beamLight: palette.beamLight,
                        beamShade: palette.beamShade,
                        fiberDark: palette.fiberDark,
                        fiberLight: palette.fiberLight
                    )
                }
            }

        default:
            // systemSmall — Single cohesive Archival Slip (tapping anywhere requests the displayed action)
            VStack(spacing: 0) {
                HStack(alignment: .center) {
                    Text("Sone")
                        .font(SoneWidgetFont.serif(16.5, weight: .medium))
                        .foregroundStyle(isAccented ? .primary : palette.ink)
                    Spacer()
                    SoneCircadianGlyph(
                        isDarkSky: palette.isDark,
                        skyPhase: palette.label,
                        color: isAccented ? .secondary : palette.ink.opacity(0.56)
                    )
                    .frame(width: 12, height: 12)
                }

                Spacer(minLength: 4)

                // Signature capillary wave reflecting synced mode & play state
                SoneFeatheredCapillaryWaveView(
                    cycles: activeCycles, impression: impression,
                    isPlaying: snapshot.isPlaying,
                    primaryColor: palette.accent,
                    secondaryColor: isAccented ? .secondary : palette.ink
                )
                .frame(height: 46)
                .padding(.horizontal, -4)
                .widgetAccentable()

                Spacer(minLength: 4)

                // Hairline footer: Synced Play/Pause Seal + Active Mode & Countdown
                VStack(spacing: 8) {
                    Rectangle()
                        .fill((isAccented ? Color.primary : palette.ink).opacity(0.14))
                        .frame(height: 0.65)

                    HStack(alignment: .center, spacing: 8) {
                        SonePlayCircleSeal(
                            size: 26,
                            isPlaying: snapshot.isPlaying,
                            fillColor: palette.accent,
                            glyphColor: palette.paper
                        )
                        .widgetAccentable()

                        VStack(alignment: .leading, spacing: 1) {
                            Text(snapshot.modeName)
                                .font(SoneWidgetFont.serif(13.5, weight: .semibold))
                                .foregroundStyle(isAccented ? .primary : palette.accent)
                                .lineLimit(1)
                            if let endDate = countdownEnd {
                                Text(timerInterval: now...endDate, countsDown: true)
                                    .font(SoneWidgetFont.mono(9, bold: true))
                                    .monospacedDigit()
                                    .foregroundStyle(palette.rust)
                                    .lineLimit(1)
                            } else {
                                Text(snapshot.isPlaying ? "Playing  \(snapshot.staticTimerLabel)" : "Tap to play  \(snapshot.staticTimerLabel)")
                                    .font(SoneWidgetFont.mono(8.5))
                                    .foregroundStyle(isAccented ? .secondary : palette.ink.opacity(0.58))
                                    .lineLimit(1)
                            }
                        }

                        Spacer(minLength: 0)
                    }
                }
            }
            .padding(.horizontal, 15)
            .padding(.vertical, 13)
            .widgetURL(snapshot.playbackActionURL)
            .containerBackground(for: .widget) {
                if isAccented {
                    Color.clear
                } else {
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
}
