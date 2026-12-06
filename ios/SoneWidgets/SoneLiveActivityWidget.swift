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
            SoneActivityLockAndWatchView(state: context.state)
                .widgetURL(URL(string: "sone-action://tab?name=home"))
        } dynamicIsland: { context in
            let state = context.state
            let cycles = soneWaveCycles(for: state.mode)
            let isPomodoro = state.timerMode == "pomodoro"
            let highlightColor = isPomodoro
                ? Color(red: 0.87, green: 0.46, blue: 0.31)
                : Color(red: 0.48, green: 0.78, blue: 0.62)

            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    HStack(spacing: 8) {
                        SoneEmblemMark(
                            ink: Color(red: 0.95, green: 0.93, blue: 0.89),
                            accent: highlightColor,
                            rust: Color(red: 0.87, green: 0.46, blue: 0.31),
                            cycles: cycles
                        )
                        .frame(width: 26, height: 26)

                        HStack(spacing: 4) {
                            Text("Sone")
                                .font(.custom("Georgia-Bold", size: 14.5))
                                .foregroundStyle(Color(red: 0.95, green: 0.93, blue: 0.89))
                            Text("—")
                                .font(.custom("Georgia", size: 13))
                                .foregroundStyle(.secondary)
                            Text(state.modeName)
                                .font(.custom("Georgia", size: 14.5))
                                .foregroundStyle(highlightColor)
                        }
                        .lineLimit(1)
                    }
                    .padding(.leading, 2)
                }

                DynamicIslandExpandedRegion(.trailing) {
                    VStack(alignment: .trailing, spacing: 2) {
                        if !state.isLiveStream, let endDate = state.timerEndDate, state.isPlaying {
                            Text(timerInterval: Date()...endDate, countsDown: true)
                                .font(.system(size: 16.5, weight: .medium, design: .monospaced))
                                .monospacedDigit()
                                .foregroundStyle(Color(red: 0.95, green: 0.93, blue: 0.89))
                                .multilineTextAlignment(.trailing)
                            if isPomodoro {
                                Text(state.timerPhase == "break" ? "BREAK" : "WORK")
                                    .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                                    .tracking(1.0)
                                    .foregroundStyle(highlightColor)
                            }
                        } else if !state.isLiveStream && state.timerRemainingSec > 0 {
                            Text(formatCompactSeconds(state.timerRemainingSec))
                                .font(.system(size: 16.5, weight: .medium, design: .monospaced))
                                .monospacedDigit()
                                .foregroundStyle(.secondary)
                            if isPomodoro {
                                Text(state.timerPhase == "break" ? "BREAK" : "WORK")
                                    .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                                    .tracking(1.0)
                                    .foregroundStyle(highlightColor.opacity(0.7))
                            }
                        } else {
                            HStack(spacing: 5) {
                                SoneCircadianGlyph(
                                    isDarkSky: state.isDarkSky,
                                    color: Color(red: 0.95, green: 0.93, blue: 0.89).opacity(0.78)
                                )
                                .frame(width: 13, height: 13)
                                Text(state.skyPhase)
                                    .font(.system(size: 11, weight: .regular, design: .monospaced))
                                    .foregroundStyle(Color(red: 0.95, green: 0.93, blue: 0.89).opacity(0.78))
                                    .lineLimit(1)
                            }
                        }
                    }
                    .padding(.trailing, 2)
                }

                DynamicIslandExpandedRegion(.bottom) {
                    HStack(spacing: 10) {
                        if !state.isLiveStream,
                           let startDate = state.timerStartDate,
                           let endDate = state.timerEndDate,
                           state.isPlaying,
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
                                cycles: cycles,
                                isPlaying: state.isPlaying,
                                primaryColor: highlightColor,
                                secondaryColor: Color(red: 0.95, green: 0.93, blue: 0.89)
                            )
                            .frame(height: 18)
                        }

                        HStack(spacing: 8) {
                            if state.mode != "pure" {
                                Link(destination: URL(string: "sone-action://next")!) {
                                    Image(systemName: "forward.end.fill")
                                        .font(.system(size: 11, weight: .semibold))
                                        .foregroundStyle(Color(red: 0.95, green: 0.93, blue: 0.89))
                                        .frame(width: 28, height: 24)
                                        .background(Color.white.opacity(0.12), in: Capsule())
                                }
                            }

                            Link(destination: URL(string: "sone-action://toggle")!) {
                                Image(systemName: state.isPlaying ? "pause.fill" : "play.fill")
                                    .font(.system(size: 11, weight: .semibold))
                                    .foregroundStyle(Color(red: 0.12, green: 0.13, blue: 0.11))
                                    .frame(width: 32, height: 24)
                                    .background(Color(red: 0.945, green: 0.929, blue: 0.894), in: Capsule())
                            }
                        }
                    }
                    .padding(.top, 4)
                }
            } compactLeading: {
                SoneCapillaryWave(cycles: cycles)
                    .stroke(
                        state.isPlaying ? highlightColor : Color.secondary,
                        style: StrokeStyle(lineWidth: 1.6, lineCap: .round)
                    )
                    .frame(width: 20, height: 12)
                    .padding(.leading, 3)
            } compactTrailing: {
                if !state.isLiveStream, let endDate = state.timerEndDate, state.isPlaying {
                    Text(timerInterval: Date()...endDate, countsDown: true)
                        .font(.system(size: 12, weight: .medium, design: .monospaced))
                        .monospacedDigit()
                        .foregroundStyle(Color(red: 0.95, green: 0.93, blue: 0.89))
                        .frame(maxWidth: 46)
                } else {
                    Text(state.modeName)
                        .font(.custom("Georgia", size: 12))
                        .foregroundStyle(state.isPlaying ? Color(red: 0.95, green: 0.93, blue: 0.89) : .secondary)
                        .lineLimit(1)
                }
            } minimal: {
                SoneCapillaryWave(cycles: cycles)
                    .stroke(
                        state.isPlaying ? highlightColor : Color.secondary,
                        style: StrokeStyle(lineWidth: 1.5, lineCap: .round)
                    )
                    .frame(width: 16, height: 10)
            }
            .keylineTint(highlightColor)
        }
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

    var body: some View {
        if #available(iOS 18.0, *) {
            SoneAdaptiveActivityView(state: state)
        } else {
            SoneLockScreenLiveBanner(state: state)
        }
    }
}

@available(iOS 18.0, *)
private struct SoneAdaptiveActivityView: View {
    @Environment(\.activityFamily) private var activityFamily
    let state: SoneActivityAttributes.ContentState

    var body: some View {
        if activityFamily == .small {
            SoneWatchSmartStackBanner(state: state)
        } else {
            SoneLockScreenLiveBanner(state: state)
        }
    }
}

/// Bespoke Apple Watch Smart Stack & CarPlay Live Activity card (`activityFamily == .small`).
/// Replaces watchOS's plain black fallback box with Sone's circadian cotton-paper timepiece aesthetic.
private struct SoneWatchSmartStackBanner: View {
    let state: SoneActivityAttributes.ContentState

    var body: some View {
        let paper = Color(soneHex: state.paperBase)
        let ink = Color(soneHex: state.inkHex)
        let accent = Color(soneHex: state.accentHex)
        let rust = Color(soneHex: state.rustHex)
        let isPomodoro = state.timerMode == "pomodoro"
        let activeTint = (isPomodoro || state.isDarkSky) ? rust : accent
        let cycles = soneWaveCycles(for: state.mode)

        VStack(spacing: 8) {
            HStack(spacing: 7) {
                SoneEmblemMark(ink: ink, accent: accent, rust: rust, cycles: cycles)
                    .frame(width: 22, height: 22)

                HStack(spacing: 3.5) {
                    Text("Sone")
                        .font(.custom("Georgia-Bold", size: 13.5))
                        .foregroundStyle(ink)
                    Text("—")
                        .font(.custom("Georgia", size: 12))
                        .foregroundStyle(ink.opacity(0.42))
                    Text(state.modeName)
                        .font(.custom("Georgia", size: 13.5))
                        .foregroundStyle(activeTint)
                }
                .lineLimit(1)
                .minimumScaleFactor(0.82)

                Spacer(minLength: 4)

                if !state.isLiveStream, let endDate = state.timerEndDate, state.isPlaying {
                    Text(timerInterval: Date()...endDate, countsDown: true)
                        .font(.system(size: 13, weight: .semibold, design: .monospaced))
                        .monospacedDigit()
                        .foregroundStyle(ink)
                        .multilineTextAlignment(.trailing)
                } else if !state.isLiveStream && state.timerRemainingSec > 0 {
                    Text(formatCompactSeconds(state.timerRemainingSec))
                        .font(.system(size: 13, weight: .medium, design: .monospaced))
                        .monospacedDigit()
                        .foregroundStyle(ink.opacity(0.62))
                } else {
                    SoneCircadianGlyph(
                        isDarkSky: state.isDarkSky,
                        color: ink.opacity(0.70)
                    )
                    .frame(width: 12.5, height: 12.5)
                }
            }

            if !state.isLiveStream,
               let startDate = state.timerStartDate,
               let endDate = state.timerEndDate,
               state.isPlaying,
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
                            .font(.system(size: 8.5, weight: .semibold, design: .monospaced))
                            .tracking(0.6)
                            .foregroundStyle(activeTint)
                    }
                }
            } else {
                SoneDualCapillaryWaveView(
                    cycles: cycles,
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

    var body: some View {
        let paper = Color(soneHex: state.paperBase)
        let ink = Color(soneHex: state.inkHex)
        let accent = Color(soneHex: state.accentHex)
        let rust = Color(soneHex: state.rustHex)
        let isPomodoro = state.timerMode == "pomodoro"
        let activeTint = isPomodoro ? rust : accent
        let cycles = soneWaveCycles(for: state.mode)

        VStack(spacing: 10) {
            HStack(spacing: 10) {
                SoneEmblemMark(ink: ink, accent: accent, rust: rust, cycles: cycles)
                    .frame(width: 30, height: 30)

                HStack(spacing: 5) {
                    Text("Sone")
                        .font(.custom("Georgia-Bold", size: 15.5))
                        .foregroundStyle(ink)
                    Text("—")
                        .font(.custom("Georgia", size: 13.5))
                        .foregroundStyle(ink.opacity(0.42))
                    Text(state.modeName)
                        .font(.custom("Georgia", size: 15))
                        .foregroundStyle(activeTint)
                }
                .lineLimit(1)

                Spacer(minLength: 6)

                if !state.isLiveStream, let endDate = state.timerEndDate, state.isPlaying {
                    VStack(alignment: .trailing, spacing: 1) {
                        Text(timerInterval: Date()...endDate, countsDown: true)
                            .font(.system(size: 17, weight: .medium, design: .monospaced))
                            .monospacedDigit()
                            .foregroundStyle(ink)
                            .multilineTextAlignment(.trailing)
                        if isPomodoro {
                            Text(state.timerPhase == "break" ? "BREAK" : "WORK")
                                .font(.system(size: 9, weight: .semibold, design: .monospaced))
                                .tracking(0.9)
                                .foregroundStyle(activeTint)
                        }
                    }
                } else if !state.isLiveStream && state.timerRemainingSec > 0 {
                    VStack(alignment: .trailing, spacing: 1) {
                        Text(formatCompactSeconds(state.timerRemainingSec))
                            .font(.system(size: 17, weight: .medium, design: .monospaced))
                            .monospacedDigit()
                            .foregroundStyle(ink.opacity(0.62))
                        if isPomodoro {
                            Text(state.timerPhase == "break" ? "BREAK" : "WORK")
                                .font(.system(size: 9, weight: .semibold, design: .monospaced))
                                .tracking(0.9)
                                .foregroundStyle(activeTint.opacity(0.75))
                        }
                    }
                } else {
                    HStack(spacing: 5) {
                        SoneCircadianGlyph(
                            isDarkSky: state.isDarkSky,
                            color: ink.opacity(0.68)
                        )
                        .frame(width: 13.5, height: 13.5)
                        Text(state.skyPhase)
                            .font(.system(size: 11.5, weight: .regular, design: .monospaced))
                            .foregroundStyle(ink.opacity(0.68))
                            .lineLimit(1)
                    }
                }
            }

            HStack(spacing: 10) {
                if !state.isLiveStream,
                   let startDate = state.timerStartDate,
                   let endDate = state.timerEndDate,
                   state.isPlaying,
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
                        cycles: cycles,
                        isPlaying: state.isPlaying,
                        primaryColor: activeTint,
                        secondaryColor: ink
                    )
                    .frame(height: 18)
                }

                Link(destination: URL(string: "sone-action://toggle")!) {
                    Image(systemName: state.isPlaying ? "pause.fill" : "play.fill")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(paper)
                        .frame(width: 28, height: 24)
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
