import SwiftUI

/// Native SwiftUI Menu Bar Popover styled in Sone's live Circadian Acoustic Print palette.
struct SonePopoverView: View {
    @ObservedObject var state: SoneState

    let onTogglePlay: () -> Void
    let onSelectMode: (SoneMode) -> Void
    let onNextVariation: () -> Void
    let onVolumeChange: (Double) -> Void
    let onTogglePomodoro: () -> Void
    let onOpenWindow: () -> Void
    let onOpenLab: () -> Void
    let onQuit: () -> Void

    var body: some View {
        VStack(spacing: 14) {
            // 1. Header: Brand + Live Sky + Open Window
            HStack(alignment: .center) {
                HStack(spacing: 7) {
                    Text("Sone")
                        .font(.custom("Georgia", size: 20))
                        .foregroundColor(state.inkColor)
                    Text(state.skyPhase)
                        .font(.system(size: 10.5, design: .monospaced))
                        .foregroundColor(state.inkColor.opacity(0.55))
                        .padding(.top, 2)
                }

                Spacer()

                HStack(spacing: 8) {
                    Button(action: onOpenLab) {
                        Image(systemName: "flask")
                            .font(.system(size: 12, weight: .regular))
                            .foregroundColor(state.inkColor.opacity(0.75))
                            .frame(width: 24, height: 24)
                    }
                    .buttonStyle(.plain)
                    .help("Open The Lab")

                    Button(action: onOpenWindow) {
                        Text("Open")
                            .font(.system(size: 11, design: .monospaced))
                            .foregroundColor(state.inkColor)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 4)
                            .overlay(
                                RoundedRectangle(cornerRadius: 2)
                                    .stroke(state.inkColor.opacity(0.26), lineWidth: 1)
                            )
                    }
                    .buttonStyle(.plain)
                }
            }

            hairline

            // 2. Call Auto-Pause Live Banner (only when active)
            if state.pausedForCall {
                HStack(spacing: 6) {
                    Circle()
                        .fill(state.rustColor)
                        .frame(width: 6, height: 6)
                    Text("Paused while microphone is active")
                        .font(.system(size: 10.5, design: .monospaced))
                        .foregroundColor(state.rustColor)
                    Spacer()
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .overlay(
                    RoundedRectangle(cornerRadius: 2)
                        .stroke(state.rustColor.opacity(0.4), lineWidth: 1)
                )
            }

            // 3. 5 Frequency-Ordered Micro-Wave Mode Selector
            VStack(spacing: 6) {
                HStack(spacing: 6) {
                    ForEach(SoneMode.allCases) { mode in
                        let selected = state.mode == mode
                        Button(action: { onSelectMode(mode) }) {
                            VStack(spacing: 4) {
                                ModeMicroWave(mode: mode)
                                    .stroke(
                                        selected ? state.accentColor : state.inkColor.opacity(0.45),
                                        style: StrokeStyle(
                                            lineWidth: selected ? 1.65 : 1.15,
                                            lineCap: .round,
                                            lineJoin: .round
                                        )
                                    )
                                    .frame(width: 40, height: 18)

                                Text(mode.displayName)
                                    .font(.system(size: 9.5, weight: selected ? .bold : .regular, design: .monospaced))
                                    .foregroundColor(selected ? state.accentColor : state.inkColor.opacity(0.58))
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 6)
                            .background(
                                RoundedRectangle(cornerRadius: 2)
                                    .fill(selected ? state.accentColor.opacity(0.09) : Color.clear)
                            )
                            .overlay(
                                RoundedRectangle(cornerRadius: 2)
                                    .stroke(selected ? state.accentColor.opacity(0.42) : Color.clear, lineWidth: 1)
                            )
                        }
                        .buttonStyle(.plain)
                    }
                }

                Text("\(state.modeName) — \(state.modeCue)")
                    .font(.custom("Georgia-Italic", size: 12.5))
                    .foregroundColor(state.inkColor.opacity(0.68))
            }

            // 4. Sculptural Concentric Play Seal + Skip + Pomodoro Quick Toggle
            HStack(spacing: 22) {
                // Left balance slot: Pomodoro toggle (hidden in Pure mode)
                Group {
                    if state.mode != .pure {
                        Button(action: onTogglePomodoro) {
                            VStack(spacing: 3) {
                                HStack(spacing: 4) {
                                    Circle()
                                        .fill(state.timerMode == "pomodoro" ? state.rustColor : Color.clear)
                                        .overlay(
                                            Circle().stroke(
                                                state.timerMode == "pomodoro" ? state.rustColor : state.inkColor.opacity(0.45),
                                                lineWidth: 1
                                            )
                                        )
                                        .frame(width: 6, height: 6)
                                    Text(state.isTimedActive ? state.formattedTime : "25m")
                                        .font(.system(size: 11, weight: state.timerMode == "pomodoro" ? .bold : .regular, design: .monospaced))
                                        .foregroundColor(state.timerMode == "pomodoro" ? state.rustColor : state.inkColor.opacity(0.65))
                                }
                                Text(state.timerMode == "pomodoro" ? state.timerPhase.uppercased() : "POMO")
                                    .font(.system(size: 8.5, design: .monospaced))
                                    .foregroundColor(state.inkColor.opacity(0.48))
                            }
                            .frame(width: 62)
                        }
                        .buttonStyle(.plain)
                        .help("Toggle Pomodoro timer")
                    } else {
                        Color.clear.frame(width: 62, height: 24)
                    }
                }

                // Center Play Seal
                Button(action: onTogglePlay) {
                    ZStack {
                        Circle()
                            .stroke(
                                state.isPlaying ? state.accentColor.opacity(0.24) : state.inkColor.opacity(0.18),
                                style: StrokeStyle(lineWidth: 0.9, dash: [2, 3.5])
                            )
                            .frame(width: 58, height: 58)

                        Circle()
                            .stroke(
                                state.isPlaying ? state.accentColor : state.inkColor.opacity(0.72),
                                lineWidth: 1.5
                            )
                            .frame(width: 48, height: 48)

                        Image(systemName: state.isPlaying ? "pause.fill" : "play.fill")
                            .font(.system(size: 16, weight: .medium))
                            .foregroundColor(state.isPlaying ? state.accentColor : state.inkColor)
                            .offset(x: state.isPlaying ? 0 : 1.5)
                    }
                }
                .buttonStyle(.plain)
                .help("Play / Pause (⌥⌘Space)")

                // Right slot: Next Variation (hidden in Pure or when paused)
                Group {
                    if state.mode != .pure && state.isPlaying {
                        Button(action: onNextVariation) {
                            VStack(spacing: 3) {
                                Image(systemName: "forward.fill")
                                    .font(.system(size: 12))
                                    .foregroundColor(state.accentColor.opacity(0.85))
                                Text("SKIP")
                                    .font(.system(size: 8.5, design: .monospaced))
                                    .foregroundColor(state.inkColor.opacity(0.48))
                            }
                            .frame(width: 62)
                        }
                        .buttonStyle(.plain)
                        .help("Next musical variation")
                    } else {
                        Color.clear.frame(width: 62, height: 24)
                    }
                }
            }
            .padding(.vertical, 2)

            // 5. Master Volume Hairline Control
            VStack(spacing: 5) {
                HStack {
                    Text("VOLUME")
                        .font(.system(size: 9.5, design: .monospaced))
                        .tracking(1.4)
                        .foregroundColor(state.inkColor.opacity(0.55))
                    Spacer()
                    Text("\(Int(round(state.masterVolume * 100)))%")
                        .font(.system(size: 10.5, design: .monospaced))
                        .foregroundColor(state.inkColor.opacity(0.75))
                }
                Slider(
                    value: Binding(
                        get: { state.masterVolume },
                        set: { newVal in
                            state.masterVolume = newVal
                            onVolumeChange(newVal)
                        }
                    ),
                    in: 0...1
                )
                .tint(state.accentColor)
                .controlSize(.small)
            }

            hairline

            // 6. Native Mac Preferences & Quit
            VStack(spacing: 8) {
                HStack {
                    Text("Auto-pause on calls")
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundColor(state.inkColor.opacity(0.82))
                    Spacer()
                    Toggle("", isOn: $state.autoPauseOnCalls)
                        .labelsHidden()
                        .toggleStyle(.switch)
                        .controlSize(.mini)
                        .tint(state.accentColor)
                }

                HStack {
                    Text("Launch at login")
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundColor(state.inkColor.opacity(0.82))
                    Spacer()
                    Toggle(
                        "",
                        isOn: Binding(
                            get: { state.launchAtLogin },
                            set: { state.setLaunchAtLogin($0) }
                        )
                    )
                    .labelsHidden()
                    .toggleStyle(.switch)
                    .controlSize(.mini)
                    .tint(state.accentColor)
                }

                HStack {
                    Text("Global toggle  ⌥⌘Space")
                        .font(.system(size: 10, design: .monospaced))
                        .foregroundColor(state.inkColor.opacity(0.48))
                    Spacer()
                    Button(action: onQuit) {
                        Text("Quit")
                            .font(.system(size: 10.5, design: .monospaced))
                            .foregroundColor(state.inkColor.opacity(0.62))
                    }
                    .buttonStyle(.plain)
                }
                .padding(.top, 2)
            }
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 16)
        .frame(width: 316)
        .background(state.paperColor)
    }

    private var hairline: some View {
        Rectangle()
            .fill(state.inkColor.opacity(0.16))
            .frame(height: 1)
    }
}

/// Exact miniature vector curves matching Sone's 5 Sanctuary micro-waves.
private struct ModeMicroWave: Shape {
    let mode: SoneMode

    func path(in rect: CGRect) -> Path {
        var path = Path()
        let w = rect.width
        let h = rect.height
        let midY = h * 0.5

        switch mode {
        case .pure:
            path.move(to: CGPoint(x: w * 0.08, y: midY + 0.5))
            path.addCurve(
                to: CGPoint(x: w * 0.92, y: midY + 0.5),
                control1: CGPoint(x: w * 0.35, y: midY - 0.8),
                control2: CGPoint(x: w * 0.65, y: midY - 0.8)
            )
        case .relax:
            path.move(to: CGPoint(x: w * 0.08, y: h * 0.62))
            path.addCurve(
                to: CGPoint(x: w * 0.5, y: h * 0.28),
                control1: CGPoint(x: w * 0.28, y: h * 0.62),
                control2: CGPoint(x: w * 0.36, y: h * 0.28)
            )
            path.addCurve(
                to: CGPoint(x: w * 0.92, y: h * 0.62),
                control1: CGPoint(x: w * 0.64, y: h * 0.28),
                control2: CGPoint(x: w * 0.72, y: h * 0.62)
            )
        case .focus:
            path.move(to: CGPoint(x: w * 0.08, y: midY))
            path.addCurve(
                to: CGPoint(x: w * 0.36, y: midY),
                control1: CGPoint(x: w * 0.16, y: h * 0.18),
                control2: CGPoint(x: w * 0.28, y: h * 0.18)
            )
            path.addCurve(
                to: CGPoint(x: w * 0.64, y: midY),
                control1: CGPoint(x: w * 0.44, y: h * 0.82),
                control2: CGPoint(x: w * 0.56, y: h * 0.82)
            )
            path.addCurve(
                to: CGPoint(x: w * 0.92, y: midY),
                control1: CGPoint(x: w * 0.72, y: h * 0.22),
                control2: CGPoint(x: w * 0.84, y: h * 0.22)
            )
        case .adhdBeta:
            path.move(to: CGPoint(x: w * 0.08, y: midY))
            path.addCurve(
                to: CGPoint(x: w * 0.29, y: h * 0.2),
                control1: CGPoint(x: w * 0.16, y: midY),
                control2: CGPoint(x: w * 0.2, y: h * 0.2)
            )
            path.addCurve(
                to: CGPoint(x: w * 0.5, y: h * 0.82),
                control1: CGPoint(x: w * 0.38, y: h * 0.2),
                control2: CGPoint(x: w * 0.42, y: h * 0.82)
            )
            path.addCurve(
                to: CGPoint(x: w * 0.71, y: h * 0.2),
                control1: CGPoint(x: w * 0.58, y: h * 0.82),
                control2: CGPoint(x: w * 0.62, y: h * 0.2)
            )
            path.addCurve(
                to: CGPoint(x: w * 0.92, y: midY),
                control1: CGPoint(x: w * 0.8, y: h * 0.2),
                control2: CGPoint(x: w * 0.84, y: midY)
            )
        case .adhdGamma:
            let steps = 28
            for i in 0...steps {
                let u = Double(i) / Double(steps)
                let x = w * (0.08 + 0.84 * u)
                let env = sin(u * .pi)
                let y = midY - CGFloat(sin(u * 3.5 * .pi * 2.0) * env * Double(h * 0.36))
                if i == 0 {
                    path.move(to: CGPoint(x: x, y: y))
                } else {
                    path.addLine(to: CGPoint(x: x, y: y))
                }
            }
        }
        return path
    }
}
