import ActivityKit
import SwiftUI
import WidgetKit

struct SoneLiveActivityWidget: Widget {
    var body: some WidgetConfiguration {
        baseConfiguration
            .applyWatchSmartStackSupport()
    }

    private var baseConfiguration: some WidgetConfiguration {
        ActivityConfiguration(for: SoneActivityAttributes.self) { context in
            SoneActivityLockAndWatchView(state: context.state, isStale: context.isStale)
                .widgetURL(URL(string: "sone-action://tab?name=home"))
        } dynamicIsland: { context in
            let state = context.state
            let isStale = context.isStale
            let impression = SoneMixPrint(state.mixPrint)
            let cycles = soneWaveCycles(for: state.mode)
            let isPomodoro = state.mode != "pure" && state.timerMode == "pomodoro"
            let now = Date()
            let activeEndDate: Date? = (!state.isLiveStream && state.isPlaying && !isStale)
                ? state.timerEndDate.flatMap { $0 > now ? $0 : nil }
                : nil
            let paperCream = Color(red: 0.945, green: 0.929, blue: 0.894)
            let pineLight = Color(red: 0.56, green: 0.74, blue: 0.64)
            let vermilionLight = Color(red: 0.85, green: 0.44, blue: 0.29)
            let highlightColor = isPomodoro ? vermilionLight : pineLight

            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    HStack(spacing: 8) {
                        SoneEmblemMark(
                            ink: paperCream,
                            accent: highlightColor,
                            rust: vermilionLight,
                            cycles: cycles, impression: impression
                        )
                        .frame(width: 26, height: 26)

                        VStack(alignment: .leading, spacing: 1) {
                            HStack(spacing: 4) {
                                Text("Sone")
                                    .font(SoneWidgetFont.serif(15, weight: .semibold))
                                    .foregroundStyle(paperCream)
                                Text("—")
                                    .font(SoneWidgetFont.serif(13.5))
                                    .foregroundStyle(.secondary)
                                Text(state.modeName)
                                    .font(SoneWidgetFont.serif(15, weight: .medium))
                                    .foregroundStyle(highlightColor)
                            }
                            .lineLimit(1)

                            if !state.modeCue.isEmpty {
                                Text(state.isPlaying ? state.modeCue : "Session paused")
                                    .font(SoneWidgetFont.mono(9.5))
                                    .foregroundStyle(paperCream.opacity(0.60))
                                    .lineLimit(1)
                            }
                        }
                    }
                    .padding(.leading, 2)
                }

                DynamicIslandExpandedRegion(.trailing) {
                    VStack(alignment: .trailing, spacing: 2) {
                        if let endDate = activeEndDate {
                            Text(timerInterval: now...endDate, countsDown: true)
                                .font(SoneWidgetFont.mono(16, bold: true))
                                .monospacedDigit()
                                .foregroundStyle(paperCream)
                                .multilineTextAlignment(.trailing)
                            if isPomodoro {
                                Text(state.timerPhase == "break" ? "BREAK" : "WORK")
                                    .font(SoneWidgetFont.mono(9.5, bold: true))
                                    .tracking(1.0)
                                    .foregroundStyle(highlightColor)
                            }
                        } else if !state.isLiveStream && state.timerEndDate == nil && state.timerRemainingSec > 0 {
                            Text(formatCompactSeconds(state.timerRemainingSec))
                                .font(SoneWidgetFont.mono(16))
                                .monospacedDigit()
                                .foregroundStyle(.secondary)
                            if isPomodoro {
                                Text(state.timerPhase == "break" ? "BREAK" : "WORK")
                                    .font(SoneWidgetFont.mono(9.5, bold: true))
                                    .tracking(1.0)
                                    .foregroundStyle(highlightColor.opacity(0.7))
                            }
                        } else {
                            HStack(spacing: 5) {
                                SoneCircadianGlyph(
                                    isDarkSky: state.isDarkSky,
                                    skyPhase: state.skyPhase,
                                    color: paperCream.opacity(0.78)
                                )
                                .frame(width: 13, height: 13)
                                Text(state.skyPhase)
                                    .font(SoneWidgetFont.mono(11))
                                    .foregroundStyle(paperCream.opacity(0.78))
                                    .lineLimit(1)
                            }
                        }
                    }
                    .padding(.trailing, 2)
                }

                DynamicIslandExpandedRegion(.bottom) {
                    HStack(spacing: 10) {
                        if let endDate = activeEndDate,
                           let startDate = state.timerStartDate,
                           endDate > startDate {
                            ProgressView(timerInterval: startDate...endDate, countsDown: false) {
                                EmptyView()
                            } currentValueLabel: {
                                EmptyView()
                            }
                            .progressViewStyle(.linear)
                            .tint(highlightColor)
                        } else {
                            SoneDualCapillaryWaveView(
                                cycles: cycles, impression: impression,
                                isPlaying: state.isPlaying,
                                primaryColor: highlightColor,
                                secondaryColor: paperCream
                            )
                            .frame(height: 18)
                        }

                        HStack(spacing: 8) {
                            if state.mode != "pure" {
                                Link(destination: URL(string: "sone-action://next")!) {
                                    Image(systemName: "forward.end.fill")
                                        .font(.system(size: 11, weight: .semibold))
                                        .foregroundStyle(paperCream)
                                        .frame(width: 30, height: 26)
                                        .background(Color.white.opacity(0.14), in: Capsule())
                                }
                            }

                            Link(destination: SoneWidgetSnapshot.playbackActionURL(isPlaying: state.isPlaying)) {
                                Image(systemName: state.isPlaying ? "pause.fill" : "play.fill")
                                    .font(.system(size: 11, weight: .semibold))
                                    .foregroundStyle(Color(red: 0.12, green: 0.13, blue: 0.11))
                                    .frame(width: 34, height: 26)
                                    .background(paperCream, in: Capsule())
                            }
                        }
                    }
                    .padding(.top, 4)
                }
            } compactLeading: {
                SoneIslandMark(
                    mode: state.mode,
                    cycles: cycles, impression: impression,
                    tint: state.isPlaying ? highlightColor : Color.secondary,
                    size: CGSize(width: 20, height: 12)
                )
                .padding(.leading, 3)
            } compactTrailing: {
                if let endDate = activeEndDate {
                    Text(timerInterval: now...endDate, countsDown: true)
                        .font(SoneWidgetFont.mono(12, bold: true))
                        .monospacedDigit()
                        .foregroundStyle(paperCream)
                        .frame(maxWidth: 58, alignment: .trailing)
                } else {
                    Text(state.modeName)
                        .font(SoneWidgetFont.serif(12.5, weight: .medium))
                        .foregroundStyle(state.isPlaying ? paperCream : .secondary)
                        .lineLimit(1)
                }
            } minimal: {
                SoneIslandMark(
                    mode: state.mode,
                    cycles: cycles, impression: impression,
                    tint: state.isPlaying ? highlightColor : Color.secondary,
                    size: CGSize(width: 16, height: 10)
                )
            }
            .keylineTint(highlightColor)
        }
    }
}

/// Renders a crisp mode wave in the Dynamic Island — giving Pure mode a delicate horizon bead
/// so it remains immediately recognizable at 16x10pt.
private struct SoneIslandMark: View {
    let mode: String
    let cycles: Double
    let impression: SoneMixPrint?
    let tint: Color
    let size: CGSize

    var body: some View {
        ZStack {
            SoneCapillaryWave(cycles: cycles, impression: impression)
                .stroke(
                    tint,
                    style: StrokeStyle(lineWidth: 1.55, lineCap: .round)
                )
            if mode == "pure" && impression == nil {
                Circle()
                    .fill(tint)
                    .frame(width: 3.2, height: 3.2)
                    .offset(y: -2.2)
            }
        }
        .frame(width: size.width, height: size.height)
    }
}

private extension WidgetConfiguration {
    func applyWatchSmartStackSupport() -> some WidgetConfiguration {
        if #available(iOS 18.0, *) {
            return self.supplementalActivityFamilies([.small])
        } else {
            return self
        }
    }
}

private struct SoneActivityLockAndWatchView: View {
    let state: SoneActivityAttributes.ContentState
    let isStale: Bool

    var body: some View {
        if #available(iOS 18.0, *) {
            SoneAdaptiveActivityView(state: state, isStale: isStale)
        } else {
            SoneLockScreenLiveBanner(state: state, isStale: isStale)
        }
    }
}

@available(iOS 18.0, *)
private struct SoneAdaptiveActivityView: View {
    @Environment(\.activityFamily) private var activityFamily
    let state: SoneActivityAttributes.ContentState
    let isStale: Bool

    var body: some View {
        if activityFamily == .small {
            SoneWatchSmartStackBanner(state: state, isStale: isStale)
        } else {
            SoneLockScreenLiveBanner(state: state, isStale: isStale)
        }
    }
}

/// Bespoke Apple Watch Smart Stack & CarPlay Live Activity card (`activityFamily == .small`).
private struct SoneWatchSmartStackBanner: View {
    let state: SoneActivityAttributes.ContentState
    let isStale: Bool

    var body: some View {
        let paper = Color(soneHex: state.paperBase)
        let ink = Color(soneHex: state.inkHex)
        let accent = Color(soneHex: state.accentHex)
        let rust = Color(soneHex: state.rustHex)
        let isPomodoro = state.mode != "pure" && state.timerMode == "pomodoro"
        let activeTint = isPomodoro ? rust : accent
        let impression = SoneMixPrint(state.mixPrint)
        let cycles = soneWaveCycles(for: state.mode)
        let now = Date()
        let activeEndDate: Date? = (!state.isLiveStream && state.isPlaying && !isStale)
            ? state.timerEndDate.flatMap { $0 > now ? $0 : nil }
            : nil

        VStack(spacing: 8) {
            HStack(spacing: 7) {
                SoneEmblemMark(ink: ink, accent: accent, rust: rust, cycles: cycles, impression: impression)
                    .frame(width: 22, height: 22)

                HStack(spacing: 3.5) {
                    Text("Sone")
                        .font(SoneWidgetFont.serif(14, weight: .semibold))
                        .foregroundStyle(ink)
                    Text("—")
                        .font(SoneWidgetFont.serif(12.5))
                        .foregroundStyle(ink.opacity(0.42))
                    Text(state.modeName)
                        .font(SoneWidgetFont.serif(14, weight: .medium))
                        .foregroundStyle(activeTint)
                }
                .lineLimit(1)
                .minimumScaleFactor(0.82)

                Spacer(minLength: 4)

                if let endDate = activeEndDate {
                    Text(timerInterval: now...endDate, countsDown: true)
                        .font(SoneWidgetFont.mono(13, bold: true))
                        .monospacedDigit()
                        .foregroundStyle(ink)
                        .multilineTextAlignment(.trailing)
                } else if !state.isLiveStream && state.timerEndDate == nil && state.timerRemainingSec > 0 {
                    Text(formatCompactSeconds(state.timerRemainingSec))
                        .font(SoneWidgetFont.mono(13))
                        .monospacedDigit()
                        .foregroundStyle(ink.opacity(0.62))
                } else {
                    SoneCircadianGlyph(
                        isDarkSky: state.isDarkSky,
                        skyPhase: state.skyPhase,
                        color: ink.opacity(0.70)
                    )
                    .frame(width: 12.5, height: 12.5)
                }
            }

            if let endDate = activeEndDate,
               let startDate = state.timerStartDate,
               endDate > startDate {
                HStack(spacing: 6) {
                    ProgressView(timerInterval: startDate...endDate, countsDown: false) {
                        EmptyView()
                    } currentValueLabel: {
                        EmptyView()
                    }
                    .progressViewStyle(.linear)
                    .tint(activeTint)

                    if isPomodoro {
                        Text(state.timerPhase == "break" ? "BREAK" : "WORK")
                            .font(SoneWidgetFont.mono(8.5, bold: true))
                            .tracking(0.6)
                            .foregroundStyle(activeTint)
                    }
                }
            } else {
                SoneDualCapillaryWaveView(
                    cycles: cycles, impression: impression,
                    isPlaying: state.isPlaying,
                    primaryColor: activeTint,
                    secondaryColor: ink
                )
                .frame(height: 16)
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .activityBackgroundTint(paper.opacity(0.96))
        .activitySystemActionForegroundColor(ink)
    }
}

private struct SoneLockScreenLiveBanner: View {
    let state: SoneActivityAttributes.ContentState
    let isStale: Bool

    var body: some View {
        let paper = Color(soneHex: state.paperBase)
        let ink = Color(soneHex: state.inkHex)
        let accent = Color(soneHex: state.accentHex)
        let rust = Color(soneHex: state.rustHex)
        let isPomodoro = state.mode != "pure" && state.timerMode == "pomodoro"
        let activeTint = isPomodoro ? rust : accent
        let impression = SoneMixPrint(state.mixPrint)
        let cycles = soneWaveCycles(for: state.mode)
        let now = Date()
        let activeEndDate: Date? = (!state.isLiveStream && state.isPlaying && !isStale)
            ? state.timerEndDate.flatMap { $0 > now ? $0 : nil }
            : nil

        VStack(spacing: 10) {
            HStack(spacing: 10) {
                SoneEmblemMark(ink: ink, accent: accent, rust: rust, cycles: cycles, impression: impression)
                    .frame(width: 30, height: 30)

                HStack(spacing: 5) {
                    Text("Sone")
                        .font(SoneWidgetFont.serif(16.5, weight: .semibold))
                        .foregroundStyle(ink)
                    Text("—")
                        .font(SoneWidgetFont.serif(14.5))
                        .foregroundStyle(ink.opacity(0.42))
                    Text(state.modeName)
                        .font(SoneWidgetFont.serif(16, weight: .medium))
                        .foregroundStyle(activeTint)
                }
                .lineLimit(1)

                Spacer(minLength: 6)

                if let endDate = activeEndDate {
                    VStack(alignment: .trailing, spacing: 1) {
                        Text(timerInterval: now...endDate, countsDown: true)
                            .font(SoneWidgetFont.mono(16.5, bold: true))
                            .monospacedDigit()
                            .foregroundStyle(ink)
                            .multilineTextAlignment(.trailing)
                        if isPomodoro {
                            Text(state.timerPhase == "break" ? "BREAK" : "WORK")
                                .font(SoneWidgetFont.mono(9, bold: true))
                                .tracking(0.9)
                                .foregroundStyle(activeTint)
                        }
                    }
                } else if !state.isLiveStream && state.timerEndDate == nil && state.timerRemainingSec > 0 {
                    VStack(alignment: .trailing, spacing: 1) {
                        Text(formatCompactSeconds(state.timerRemainingSec))
                            .font(SoneWidgetFont.mono(16.5))
                            .monospacedDigit()
                            .foregroundStyle(ink.opacity(0.62))
                        if isPomodoro {
                            Text(state.timerPhase == "break" ? "BREAK" : "WORK")
                                .font(SoneWidgetFont.mono(9, bold: true))
                                .tracking(0.9)
                                .foregroundStyle(activeTint.opacity(0.75))
                        }
                    }
                } else {
                    HStack(spacing: 5) {
                        SoneCircadianGlyph(
                            isDarkSky: state.isDarkSky,
                            skyPhase: state.skyPhase,
                            color: ink.opacity(0.68)
                        )
                        .frame(width: 13.5, height: 13.5)
                        Text(state.isPlaying ? state.skyPhase : "Paused")
                            .font(SoneWidgetFont.mono(11.5))
                            .foregroundStyle(ink.opacity(0.68))
                            .lineLimit(1)
                    }
                }
            }

            HStack(spacing: 10) {
                if let endDate = activeEndDate,
                   let startDate = state.timerStartDate,
                   endDate > startDate {
                    ProgressView(timerInterval: startDate...endDate, countsDown: false) {
                        EmptyView()
                    } currentValueLabel: {
                        EmptyView()
                    }
                    .progressViewStyle(.linear)
                    .tint(activeTint)
                } else {
                    SoneDualCapillaryWaveView(
                        cycles: cycles, impression: impression,
                        isPlaying: state.isPlaying,
                        primaryColor: activeTint,
                        secondaryColor: ink
                    )
                    .frame(height: 18)
                }

                Link(destination: SoneWidgetSnapshot.playbackActionURL(isPlaying: state.isPlaying)) {
                    Image(systemName: state.isPlaying ? "pause.fill" : "play.fill")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(paper)
                        .frame(width: 30, height: 25)
                        .background(ink.opacity(0.88), in: Capsule())
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 13)
        .activityBackgroundTint(paper.opacity(0.96))
        .activitySystemActionForegroundColor(ink)
    }
}

private func formatCompactSeconds(_ seconds: Int) -> String {
    let clamped = max(0, seconds)
    let mins = clamped / 60
    let secs = clamped % 60
    return String(format: "%d:%02d", mins, secs)
}
