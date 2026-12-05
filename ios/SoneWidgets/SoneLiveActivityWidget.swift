import ActivityKit
import SwiftUI
import WidgetKit

struct SoneLiveActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: SoneActivityAttributes.self) { context in
            SoneLockScreenLiveBanner(state: context.state)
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
                        .frame(width: 28, height: 28)

                        VStack(alignment: .leading, spacing: 1) {
                            Text(state.modeName)
                                .font(.custom("Georgia-Bold", size: 15))
                                .foregroundStyle(Color(red: 0.95, green: 0.93, blue: 0.89))
                                .lineLimit(1)
                            Text(state.skyPhase)
                                .font(.system(size: 10.5, weight: .regular, design: .monospaced))
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                        }
                    }
                    .padding(.leading, 2)
                }

                DynamicIslandExpandedRegion(.trailing) {
                    VStack(alignment: .trailing, spacing: 2) {
                        if !state.isLiveStream, let endDate = state.timerEndDate, state.isPlaying {
                            Text(timerInterval: Date()...endDate, countsDown: true)
                                .font(.system(size: 17, weight: .medium, design: .monospaced))
                                .monospacedDigit()
                                .foregroundStyle(Color(red: 0.95, green: 0.93, blue: 0.89))
                                .multilineTextAlignment(.trailing)
                        } else if !state.isLiveStream && state.timerRemainingSec > 0 {
                            Text(formatCompactSeconds(state.timerRemainingSec))
                                .font(.system(size: 17, weight: .medium, design: .monospaced))
                                .monospacedDigit()
                                .foregroundStyle(.secondary)
                        } else {
                            HStack(spacing: 4) {
                                Circle()
                                    .fill(state.isPlaying ? highlightColor : .secondary)
                                    .frame(width: 5, height: 5)
                                Text(state.isPlaying ? "LIVE" : "PAUSED")
                                    .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                                    .tracking(0.8)
                                    .foregroundStyle(state.isPlaying ? highlightColor : .secondary)
                            }
                        }

                        if isPomodoro && !state.isLiveStream {
                            Text(state.timerPhase == "break" ? "BREAK" : "WORK")
                                .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                                .tracking(1.0)
                                .foregroundStyle(highlightColor)
                        }
                    }
                    .padding(.trailing, 2)
                }

                DynamicIslandExpandedRegion(.bottom) {
                    VStack(spacing: 8) {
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

                        HStack {
                            Text(state.modeCue)
                                .font(.custom("Georgia-Italic", size: 12))
                                .foregroundStyle(.secondary)
                                .lineLimit(1)

                            Spacer()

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
                                    HStack(spacing: 4) {
                                        Image(systemName: state.isPlaying ? "pause.fill" : "play.fill")
                                            .font(.system(size: 10.5, weight: .semibold))
                                        Text(state.isPlaying ? "Pause" : "Resume")
                                            .font(.system(size: 11, weight: .medium, design: .monospaced))
                                    }
                                    .foregroundStyle(Color(red: 0.12, green: 0.13, blue: 0.11))
                                    .padding(.horizontal, 10)
                                    .frame(height: 24)
                                    .background(Color(red: 0.945, green: 0.929, blue: 0.894), in: Capsule())
                                }
                            }
                        }
                    }
                    .padding(.top, 2)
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
            HStack(spacing: 11) {
                SoneEmblemMark(ink: ink, accent: accent, rust: rust, cycles: cycles)
                    .frame(width: 34, height: 34)

                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text("Sone")
                            .font(.custom("Georgia-Bold", size: 15))
                            .foregroundStyle(ink)
                        Text("—")
                            .font(.custom("Georgia", size: 13))
                            .foregroundStyle(ink.opacity(0.42))
                        Text(state.modeName)
                            .font(.custom("Georgia", size: 14.5))
                            .foregroundStyle(activeTint)
                    }
                    Text(state.modeCue)
                        .font(.custom("Georgia-Italic", size: 12))
                        .foregroundStyle(ink.opacity(0.68))
                        .lineLimit(1)
                }

                Spacer(minLength: 6)

                VStack(alignment: .trailing, spacing: 2) {
                    if !state.isLiveStream, let endDate = state.timerEndDate, state.isPlaying {
                        Text(timerInterval: Date()...endDate, countsDown: true)
                            .font(.system(size: 18, weight: .medium, design: .monospaced))
                            .monospacedDigit()
                            .foregroundStyle(ink)
                            .multilineTextAlignment(.trailing)
                    } else if !state.isLiveStream && state.timerRemainingSec > 0 {
                        Text(formatCompactSeconds(state.timerRemainingSec))
                            .font(.system(size: 18, weight: .medium, design: .monospaced))
                            .monospacedDigit()
                            .foregroundStyle(ink.opacity(0.6))
                    } else {
                        HStack(spacing: 5) {
                            Circle()
                                .fill(state.isPlaying ? activeTint : ink.opacity(0.3))
                                .frame(width: 6, height: 6)
                            Text(state.isPlaying ? "LIVE" : "PAUSED")
                                .font(.system(size: 11, weight: .semibold, design: .monospaced))
                                .tracking(0.8)
                                .foregroundStyle(state.isPlaying ? activeTint : ink.opacity(0.55))
                        }
                    }

                    Text(isPomodoro && !state.isLiveStream
                         ? (state.timerPhase == "break" ? "BREAK" : "WORK")
                         : state.skyPhase.uppercased())
                        .font(.system(size: 9.5, weight: .medium, design: .monospaced))
                        .tracking(0.9)
                        .foregroundStyle(ink.opacity(0.52))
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
