import SwiftUI

/// Refined, slimmed-down Acoustic Print Menu Bar Remote.
/// Mirrors Sone's exact Sanctuary craft: subtle cotton-paper fibers, tapered hairline rules,
/// wordless 5 micro-waves, sculptural Play Seal, custom letterpress volume fader,
/// and a clean Open escape hatch — zero system white toggles or settings clutter.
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

    @State private var hoveredMode: SoneMode?

    private var captionMode: SoneMode {
        hoveredMode ?? state.mode
    }

    var body: some View {
        ZStack {
            // Tactile circadian cotton rag paper + delicate ink-speck fibers
            CottonPaperBackdrop(paper: state.paperColor, ink: state.inkColor)

            VStack(spacing: 13) {
                // 1. Quiet Editorial Header: Brand + Clean Open Escape Hatch
                HStack(alignment: .center) {
                    HStack(spacing: 7) {
                        SoneMiniMark(
                            playing: state.isPlaying,
                            accent: state.accentColor,
                            ink: state.inkColor,
                            rust: state.rustColor
                        )
                        .frame(width: 24, height: 24)

                        Text("Sone")
                            .font(.custom("Georgia", size: 17.5))
                            .foregroundColor(state.inkColor)
                    }

                    Spacer()

                    Button(action: onOpenWindow) {
                        HStack(spacing: 4) {
                            Text("Open")
                                .font(.system(size: 11, design: .monospaced))
                            Image(systemName: "arrow.up.right")
                                .font(.system(size: 9.5, weight: .regular))
                        }
                        .foregroundColor(state.inkColor.opacity(0.76))
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3.5)
                        .overlay(
                            RoundedRectangle(cornerRadius: 2)
                                .stroke(state.inkColor.opacity(0.22), lineWidth: 0.9)
                        )
                    }
                    .buttonStyle(.plain)
                    .help("Open Sone window")
                }

                taperedRule

                // Optional live call-pause status whisper
                if state.pausedForCall {
                    HStack(spacing: 6) {
                        Circle()
                            .fill(state.rustColor)
                            .frame(width: 5, height: 5)
                        Text("Paused for active call")
                            .font(.system(size: 10, design: .monospaced))
                            .foregroundColor(state.rustColor)
                        Spacer()
                    }
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4)
                    .overlay(
                        RoundedRectangle(cornerRadius: 2)
                            .stroke(state.rustColor.opacity(0.35), lineWidth: 0.85)
                    )
                }

                // 2. Wordless 5 Micro-Waves (Zero boxes, zero sub-labels — pure Acoustic Print)
                VStack(spacing: 6) {
                    HStack(spacing: 8) {
                        ForEach(SoneMode.allCases) { mode in
                            let selected = state.mode == mode
                            let hovered = hoveredMode == mode
                            Button(action: { onSelectMode(mode) }) {
                                ZStack {
                                    // Subtle capillary ink soak halo on active wave
                                    if selected {
                                        ModeMicroWave(mode: mode)
                                            .stroke(
                                                state.accentColor.opacity(0.18),
                                                style: StrokeStyle(lineWidth: 3.4, lineCap: .round, lineJoin: .round)
                                            )
                                            .frame(width: 38, height: 18)
                                    }

                                    ModeMicroWave(mode: mode)
                                        .stroke(
                                            selected
                                                ? state.accentColor
                                                : state.inkColor.opacity(hovered ? 0.78 : 0.36),
                                            style: StrokeStyle(
                                                lineWidth: selected ? 1.55 : 1.15,
                                                lineCap: .round,
                                                lineJoin: .round
                                            )
                                        )
                                        .frame(width: 38, height: 18)
                                }
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 5)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .onHover { inside in
                                hoveredMode = inside ? mode : (hoveredMode == mode ? nil : hoveredMode)
                            }
                            .help("\(mode.displayName) — \(mode.shortCue)")
                        }
                    }

                    // Single quiet editorial caption
                    HStack(spacing: 5) {
                        Text(captionMode.displayName)
                            .font(.custom("Georgia", size: 13))
                            .foregroundColor(hoveredMode != nil && hoveredMode != state.mode ? state.inkColor : state.accentColor)
                        Text("—")
                            .font(.custom("Georgia", size: 11.5))
                            .foregroundColor(state.inkColor.opacity(0.38))
                        Text(captionMode.shortCue)
                            .font(.custom("Georgia-Italic", size: 12))
                            .foregroundColor(state.inkColor.opacity(0.62))
                    }
                    .lineLimit(1)
                }

                // 3. Sculptural Center Play Seal + Quiet Flanking Actions
                HStack(spacing: 16) {
                    // Left slot: minimal Pomodoro toggle / live readout (hidden in Pure)
                    Group {
                        if state.mode != .pure {
                            Button(action: onTogglePomodoro) {
                                HStack(spacing: 5) {
                                    Circle()
                                        .fill(state.timerMode == "pomodoro" ? state.rustColor : Color.clear)
                                        .overlay(
                                            Circle().stroke(
                                                state.timerMode == "pomodoro" ? state.rustColor : state.inkColor.opacity(0.4),
                                                lineWidth: 1
                                            )
                                        )
                                        .frame(width: 5.5, height: 5.5)
                                    Text(state.isTimedActive ? state.formattedTime : "25m")
                                        .font(.system(size: 11, weight: state.timerMode == "pomodoro" ? .bold : .regular, design: .monospaced))
                                        .foregroundColor(
                                            state.timerMode == "pomodoro"
                                                ? state.rustColor
                                                : state.inkColor.opacity(0.58)
                                        )
                                }
                                .frame(width: 64, alignment: .trailing)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .help(state.timerMode == "pomodoro" ? "Stop Pomodoro" : "Start 25m Pomodoro")
                        } else {
                            Color.clear.frame(width: 64, height: 22)
                        }
                    }

                    // Center Closed Woodblock Play Seal + Dotted Halo
                    Button(action: onTogglePlay) {
                        ZStack {
                            if state.isTimedActive {
                                Circle()
                                    .stroke(
                                        (state.timerMode == "pomodoro" && state.timerPhase == "work"
                                            ? state.rustColor
                                            : state.accentColor).opacity(0.55),
                                        lineWidth: 1.15
                                    )
                                    .frame(width: 62, height: 62)
                            } else {
                                Circle()
                                    .stroke(
                                        state.inkColor.opacity(0.22),
                                        style: StrokeStyle(lineWidth: 0.85, dash: [1.8, 3.8])
                                    )
                                    .frame(width: 58, height: 58)
                            }

                            Circle()
                                .stroke(
                                    (state.isPlaying ? state.accentColor : state.inkColor).opacity(state.isPlaying ? 0.14 : 0.08),
                                    lineWidth: 4
                                )
                                .frame(width: 48, height: 48)

                            Circle()
                                .stroke(
                                    (state.isPlaying ? state.accentColor : state.inkColor).opacity(state.isPlaying ? 0.92 : 0.68),
                                    lineWidth: 1.4
                                )
                                .frame(width: 48, height: 48)

                            Circle()
                                .stroke(
                                    (state.isPlaying ? state.accentColor : state.inkColor).opacity(0.22),
                                    style: StrokeStyle(lineWidth: 0.8, dash: [1.6, 2.8])
                                )
                                .frame(width: 39, height: 39)

                            if state.isPlaying {
                                HStack(spacing: 4) {
                                    RoundedRectangle(cornerRadius: 0.8)
                                        .fill(state.accentColor.opacity(0.92))
                                        .frame(width: 3.4, height: 13.5)
                                    RoundedRectangle(cornerRadius: 0.8)
                                        .fill(state.accentColor.opacity(0.92))
                                        .frame(width: 3.4, height: 13.5)
                                }
                            } else {
                                PlayTriangle()
                                    .fill(state.inkColor.opacity(0.9))
                                    .frame(width: 12, height: 14)
                                    .offset(x: 1.4)
                            }
                        }
                        .frame(width: 64, height: 64)
                        .contentShape(Circle())
                    }
                    .buttonStyle(.plain)
                    .help("Play / Pause (⌥⌘Space)")

                    // Right slot: delicate hand-inked >> skip (only when playing & not Pure)
                    Group {
                        if state.mode != .pure && state.isPlaying {
                            Button(action: onNextVariation) {
                                SkipDoubleChevron()
                                    .fill(state.accentColor.opacity(0.76))
                                    .frame(width: 17, height: 13)
                                    .frame(width: 64, alignment: .leading)
                                    .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .help("Next variation")
                        } else {
                            Color.clear.frame(width: 64, height: 22)
                        }
                    }
                }
                .padding(.vertical, 2)

                // 4. Custom Acoustic Print Hairline Volume Fader (zero native white knob, zero %)
                AcousticVolumeFader(
                    value: Binding(
                        get: { state.masterVolume },
                        set: { next in
                            state.masterVolume = next
                            onVolumeChange(next)
                        }
                    ),
                    paper: state.paperColor,
                    ink: state.inkColor
                )
                .padding(.horizontal, 4)

                taperedRule

                // 5. Whisper-Quiet Footer: The Lab + Quit (preferences live cleanly in right-click menu)
                HStack {
                    Button(action: onOpenLab) {
                        HStack(spacing: 5) {
                            Image(systemName: "flask")
                                .font(.system(size: 10.5, weight: .regular))
                            Text("The Lab")
                                .font(.system(size: 10.5, design: .monospaced))
                        }
                        .foregroundColor(state.inkColor.opacity(0.62))
                    }
                    .buttonStyle(.plain)

                    Spacer()

                    Button(action: onQuit) {
                        Text("Quit")
                            .font(.system(size: 10.5, design: .monospaced))
                            .foregroundColor(state.inkColor.opacity(0.48))
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 15)
        }
        .frame(width: 288)
        .fixedSize(horizontal: false, vertical: true)
    }

    private var taperedRule: some View {
        Rectangle()
            .fill(
                LinearGradient(
                    colors: [
                        state.inkColor.opacity(0),
                        state.inkColor.opacity(0.18),
                        state.inkColor.opacity(0.18),
                        state.inkColor.opacity(0),
                    ],
                    startPoint: .leading,
                    endPoint: .trailing
                )
            )
            .frame(height: 1)
    }
}

/// Subtle procedural cotton rag grain painted behind the popover so it feels like real Sone paper.
private struct CottonPaperBackdrop: View {
    let paper: Color
    let ink: Color

    var body: some View {
        ZStack {
            paper
            Canvas { ctx, size in
                var seed: UInt64 = 133742
                func nextRand() -> Double {
                    seed = seed &* 6364136223846793005 &+ 1442695040888963407
                    return Double((seed >> 33) & 0xFFFFFFFF) / Double(0xFFFFFFFF)
                }

                // Soft mineral grain specks
                for _ in 0..<240 {
                    let x = nextRand() * size.width
                    let y = nextRand() * size.height
                    let rect = CGRect(x: x, y: y, width: 1.1, height: 1.1)
                    ctx.fill(Path(rect), with: .color(ink.opacity(0.032)))
                }

                // Delicate cotton fibers
                for _ in 0..<46 {
                    let x0 = nextRand() * size.width
                    let y0 = nextRand() * size.height
                    let len = 5.0 + nextRand() * 9.0
                    let ang = nextRand() * Double.pi * 2.0
                    let x1 = x0 + cos(ang) * len
                    let y1 = y0 + sin(ang) * len
                    var p = Path()
                    p.move(to: CGPoint(x: x0, y: y0))
                    p.addQuadCurve(
                        to: CGPoint(x: x1, y: y1),
                        control: CGPoint(
                            x: (x0 + x1) * 0.5 + (nextRand() - 0.5) * 4.0,
                            y: (y0 + y1) * 0.5 + (nextRand() - 0.5) * 4.0
                        )
                    )
                    ctx.stroke(p, with: .color(ink.opacity(0.055)), lineWidth: 0.6)
                }
            }
            .allowsHitTesting(false)
        }
    }
}

/// Custom Acoustic Print horizontal letterpress volume fader (zero white macOS thumb, zero %).
private struct AcousticVolumeFader: View {
    @Binding var value: Double
    let paper: Color
    let ink: Color

    var body: some View {
        HStack(spacing: 10) {
            Text("VOL")
                .font(.system(size: 9.5, design: .monospaced))
                .tracking(1.4)
                .foregroundColor(ink.opacity(0.5))

            GeometryReader { geo in
                let width = max(1, geo.size.width)
                let clamped = max(0, min(1, value))
                let knobX = clamped * width

                ZStack(alignment: .leading) {
                    // 9 graduated letterpress tick marks
                    HStack(spacing: 0) {
                        ForEach(0..<9, id: \.self) { idx in
                            Rectangle()
                                .fill(ink.opacity(idx % 4 == 0 ? 0.30 : 0.16))
                                .frame(width: 0.85, height: idx % 4 == 0 ? 10 : 6)
                            if idx < 8 { Spacer(minLength: 0) }
                        }
                    }

                    // 1px hairline track
                    Rectangle()
                        .fill(ink.opacity(0.22))
                        .frame(height: 1)

                    // Capillary ink fill from left
                    if clamped > 0.005 {
                        Rectangle()
                            .fill(ink.opacity(0.14))
                            .frame(width: knobX, height: 4)
                        Rectangle()
                            .fill(ink.opacity(0.8))
                            .frame(width: knobX, height: 1.6)
                    }

                    // Letterpress rectangular cotton-paper fader shoe with center notch
                    ZStack {
                        RoundedRectangle(cornerRadius: 1.5)
                            .fill(paper)
                        RoundedRectangle(cornerRadius: 1.5)
                            .stroke(ink.opacity(clamped > 0.005 ? 0.88 : 0.45), lineWidth: 1.15)
                        Rectangle()
                            .fill(ink.opacity(0.65))
                            .frame(width: 1, height: 7)
                    }
                    .frame(width: 8, height: 15)
                    .position(x: max(4, min(width - 4, knobX)), y: geo.size.height * 0.5)
                }
                .contentShape(Rectangle())
                .gesture(
                    DragGesture(minimumDistance: 0)
                        .onChanged { drag in
                            let raw = drag.location.x / width
                            let next = raw < 0.02 ? 0.0 : max(0.0, min(1.0, raw))
                            value = next
                        }
                )
            }
            .frame(height: 22)
        }
    }
}

private struct SoneMiniMark: View {
    let playing: Bool
    let accent: Color
    let ink: Color
    let rust: Color

    var body: some View {
        let waveColor = playing ? accent : ink
        ZStack {
            // Outer faint timepiece circle
            Circle()
                .stroke(ink.opacity(playing ? 0.28 : 0.20), lineWidth: 0.75)
                .frame(width: 20, height: 20)

            // Inner dotted seal ring
            Circle()
                .stroke(
                    waveColor.opacity(playing ? 0.34 : 0.22),
                    style: StrokeStyle(lineWidth: 0.65, dash: [1.0, 2.0])
                )
                .frame(width: 16.5, height: 16.5)

            // Vermilion 12-o'clock bead
            Circle()
                .fill(rust.opacity(playing ? 0.92 : 0.78))
                .frame(width: 2.2, height: 2.2)
                .offset(y: -10)

            // Secondary harmonic ghost wave
            Path { path in
                path.move(to: CGPoint(x: 2.6, y: 12))
                path.addCurve(
                    to: CGPoint(x: 12, y: 12),
                    control1: CGPoint(x: 5.8, y: 9.2),
                    control2: CGPoint(x: 8.8, y: 9.2)
                )
                path.addCurve(
                    to: CGPoint(x: 21.4, y: 12),
                    control1: CGPoint(x: 15.2, y: 14.8),
                    control2: CGPoint(x: 18.2, y: 14.8)
                )
            }
            .stroke(waveColor.opacity(playing ? 0.28 : 0.20), style: StrokeStyle(lineWidth: 0.65, lineCap: .round))

            // Primary damped capillary sine wave
            Path { path in
                path.move(to: CGPoint(x: 2.2, y: 12))
                path.addCurve(
                    to: CGPoint(x: 7.4, y: 12),
                    control1: CGPoint(x: 3.7, y: 6.8),
                    control2: CGPoint(x: 5.6, y: 6.8)
                )
                path.addCurve(
                    to: CGPoint(x: 12.6, y: 12),
                    control1: CGPoint(x: 9.2, y: 17.0),
                    control2: CGPoint(x: 10.9, y: 17.0)
                )
                path.addCurve(
                    to: CGPoint(x: 17.6, y: 12),
                    control1: CGPoint(x: 14.3, y: 7.8),
                    control2: CGPoint(x: 16.0, y: 7.8)
                )
                path.addCurve(
                    to: CGPoint(x: 21.8, y: 12),
                    control1: CGPoint(x: 19.0, y: 14.8),
                    control2: CGPoint(x: 20.4, y: 14.4)
                )
            }
            .stroke(waveColor.opacity(playing ? 0.94 : 0.78), style: StrokeStyle(lineWidth: 1.2, lineCap: .round))
        }
    }
}

private struct PlayTriangle: Shape {
    func path(in rect: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: rect.minX, y: rect.minY))
        p.addLine(to: CGPoint(x: rect.maxX, y: rect.midY))
        p.addLine(to: CGPoint(x: rect.minX, y: rect.maxY))
        p.closeSubpath()
        return p
    }
}

private struct SkipDoubleChevron: Shape {
    func path(in rect: CGRect) -> Path {
        var p = Path()
        let midX = rect.width * 0.48
        p.move(to: CGPoint(x: 0, y: rect.height * 0.1))
        p.addLine(to: CGPoint(x: midX, y: rect.midY))
        p.addLine(to: CGPoint(x: 0, y: rect.height * 0.9))
        p.closeSubpath()

        p.move(to: CGPoint(x: midX, y: rect.height * 0.1))
        p.addLine(to: CGPoint(x: rect.width, y: rect.midY))
        p.addLine(to: CGPoint(x: midX, y: rect.height * 0.9))
        p.closeSubpath()
        return p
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
