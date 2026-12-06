import SwiftUI

/// Companion macOS Menu Bar Remote — designed as the exact visual twin of Sone's iOS Lock Screen Live Activity.
/// Glanceable Companion Surface: Live Activity == macOS Menu Bar == Widgets.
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

    private var isPomodoro: Bool {
        state.mode != .pure && state.timerMode == "pomodoro"
    }

    /// Forest pine in daylight, warm vermilion-rust in Pomodoro or Moonlit slate — matching iOS Live Activity & glass.
    private var activeTint: Color {
        (isPomodoro || state.isDarkSky) ? state.rustColor : state.accentColor
    }

    var body: some View {
        ZStack {
            // Tactile circadian cotton rag paper + delicate ink-speck fibers
            CottonPaperBackdrop(paper: state.paperColor, ink: state.inkColor)

            VStack(spacing: 12) {
                // 1. Live-Activity Companion Header: Circular Emblem + Sone — Mode + Circadian / Countdown
                HStack(alignment: .center, spacing: 10) {
                    SoneEmblemMark(
                        mode: captionMode,
                        playing: state.isPlaying,
                        ink: state.inkColor,
                        accent: state.accentColor,
                        rust: state.rustColor
                    )
                    .frame(width: 30, height: 30)

                    HStack(spacing: 5) {
                        Text("Sone")
                            .font(.custom("Georgia-Bold", size: 15.5))
                            .foregroundColor(state.inkColor)
                        Text("—")
                            .font(.custom("Georgia", size: 13.5))
                            .foregroundColor(state.inkColor.opacity(0.40))
                        Text(captionMode.displayName)
                            .font(.custom("Georgia", size: 15))
                            .foregroundColor(
                                hoveredMode != nil && hoveredMode != state.mode
                                    ? state.inkColor
                                    : activeTint
                            )
                    }
                    .lineLimit(1)

                    Spacer(minLength: 6)

                    // Right readout: Countdown + WORK/BREAK when timed, or Circadian Icon + Sky Phase
                    Button(action: {
                        if state.mode != .pure {
                            onTogglePomodoro()
                        }
                    }) {
                        if state.isTimedActive {
                            VStack(alignment: .trailing, spacing: 1) {
                                Text(state.formattedTime)
                                    .font(.system(size: 17, weight: .medium, design: .monospaced))
                                    .foregroundColor(state.isPlaying ? state.inkColor : state.inkColor.opacity(0.62))
                                if isPomodoro {
                                    Text(state.timerPhase == "break" ? "BREAK" : "WORK")
                                        .font(.system(size: 9, weight: .semibold, design: .monospaced))
                                        .tracking(0.9)
                                        .foregroundColor(activeTint)
                                }
                            }
                            .contentShape(Rectangle())
                        } else {
                            HStack(spacing: 5) {
                                SoneCircadianGlyph(
                                    isDarkSky: state.isDarkSky,
                                    color: state.inkColor.opacity(0.68)
                                )
                                .frame(width: 13.5, height: 13.5)
                                Text(state.skyPhase)
                                    .font(.system(size: 11.5, weight: .regular, design: .monospaced))
                                    .foregroundColor(state.inkColor.opacity(0.68))
                                    .lineLimit(1)
                            }
                            .contentShape(Rectangle())
                        }
                    }
                    .buttonStyle(.plain)
                    .help(state.mode == .pure ? state.skyPhase : (isPomodoro ? "Switch to infinite listening" : "Start 25m Pomodoro"))
                }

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

                // 2. Live-Activity Progress Thread / Capillary Wave + Tactile Capsule Transport
                HStack(spacing: 10) {
                    if state.isTimedActive {
                        GeometryReader { geo in
                            let w = max(1, geo.size.width)
                            ZStack(alignment: .leading) {
                                Capsule()
                                    .fill(state.inkColor.opacity(0.16))
                                    .frame(height: 2.5)
                                Capsule()
                                    .fill(activeTint.opacity(0.90))
                                    .frame(width: max(3, w * state.timerProgress), height: 2.5)
                            }
                            .frame(maxHeight: .infinity, alignment: .center)
                        }
                        .frame(height: 16)
                    } else {
                        LivingCapillaryWaveView(
                            mode: state.mode,
                            playing: state.isPlaying,
                            primaryColor: activeTint,
                            secondaryColor: state.inkColor
                        )
                        .frame(height: 22)
                    }

                    HStack(spacing: 7) {
                        if state.mode != .pure && state.isPlaying {
                            Button(action: onNextVariation) {
                                Image(systemName: "forward.end.fill")
                                    .font(.system(size: 10, weight: .semibold))
                                    .foregroundColor(state.inkColor.opacity(0.76))
                                    .frame(width: 28, height: 25)
                                    .overlay(
                                        Capsule()
                                            .stroke(state.inkColor.opacity(0.24), lineWidth: 0.9)
                                    )
                            }
                            .buttonStyle(.plain)
                            .help("Next musical variation")
                        }

                        Button(action: onTogglePlay) {
                            Image(systemName: state.isPlaying ? "pause.fill" : "play.fill")
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundColor(state.paperColor)
                                .offset(x: state.isPlaying ? 0 : 0.8)
                                .frame(width: 34, height: 25)
                                .background(
                                    Capsule()
                                        .fill(state.inkColor.opacity(0.90))
                                )
                        }
                        .buttonStyle(.plain)
                        .help("Play / Pause (⌥⌘Space)")
                    }
                }

                taperedRule

                // 3. Wordless 5 Micro-Waves (Pure -> Drift -> Steady -> Pulse -> Lucid)
                HStack(spacing: 6) {
                    ForEach(SoneMode.allCases) { mode in
                        let selected = state.mode == mode
                        let hovered = hoveredMode == mode
                        Button(action: { onSelectMode(mode) }) {
                            ZStack {
                                if selected {
                                    ModeMicroWave(mode: mode)
                                        .stroke(
                                            activeTint.opacity(0.18),
                                            style: StrokeStyle(lineWidth: 3.2, lineCap: .round, lineJoin: .round)
                                        )
                                        .frame(width: 38, height: 17)
                                }

                                ModeMicroWave(mode: mode)
                                    .stroke(
                                        selected
                                            ? activeTint
                                            : state.inkColor.opacity(hovered ? 0.80 : 0.36),
                                        style: StrokeStyle(
                                            lineWidth: selected ? 1.55 : 1.15,
                                            lineCap: .round,
                                            lineJoin: .round
                                        )
                                    )
                                    .frame(width: 38, height: 17)
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 4)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .onHover { inside in
                            hoveredMode = inside ? mode : (hoveredMode == mode ? nil : hoveredMode)
                        }
                        .help("\(mode.displayName) — \(mode.shortCue)")
                    }
                }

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

                taperedRule

                // 5. Quiet Companion Footer: Lab + Pomodoro on left, Open escape hatch + Quit on right
                HStack(spacing: 12) {
                    Button(action: onOpenLab) {
                        HStack(spacing: 4.5) {
                            Image(systemName: "flask")
                                .font(.system(size: 10, weight: .regular))
                            Text("Lab")
                                .font(.system(size: 10.5, design: .monospaced))
                        }
                        .foregroundColor(state.inkColor.opacity(0.64))
                    }
                    .buttonStyle(.plain)

                    if state.mode != .pure {
                        Button(action: onTogglePomodoro) {
                            HStack(spacing: 4.5) {
                                Circle()
                                    .fill(isPomodoro ? state.rustColor : Color.clear)
                                    .overlay(
                                        Circle().stroke(
                                            isPomodoro ? state.rustColor : state.inkColor.opacity(0.42),
                                            lineWidth: 0.95
                                        )
                                    )
                                    .frame(width: 5.5, height: 5.5)
                                Text("25m")
                                    .font(.system(size: 10.5, weight: isPomodoro ? .semibold : .regular, design: .monospaced))
                                    .foregroundColor(isPomodoro ? state.rustColor : state.inkColor.opacity(0.58))
                            }
                        }
                        .buttonStyle(.plain)
                        .help(isPomodoro ? "Stop Pomodoro" : "Start 25m Pomodoro")
                    }

                    Spacer()

                    Button(action: onOpenWindow) {
                        HStack(spacing: 3.5) {
                            Text("Open")
                                .font(.system(size: 10.5, design: .monospaced))
                            Image(systemName: "arrow.up.right")
                                .font(.system(size: 9, weight: .medium))
                        }
                        .foregroundColor(state.inkColor.opacity(0.80))
                        .padding(.horizontal, 7)
                        .padding(.vertical, 2.5)
                        .overlay(
                            RoundedRectangle(cornerRadius: 2)
                                .stroke(state.inkColor.opacity(0.22), lineWidth: 0.85)
                        )
                    }
                    .buttonStyle(.plain)
                    .help("Open Sone window")

                    Button(action: onQuit) {
                        Text("Quit")
                            .font(.system(size: 10.5, design: .monospaced))
                            .foregroundColor(state.inkColor.opacity(0.46))
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 14)
        }
        .frame(width: 320)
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

private func modeWaveCycles(_ mode: SoneMode) -> Double {
    switch mode {
    case .pure: return 0.0
    case .relax: return 1.0
    case .focus: return 2.2
    case .adhdBeta: return 3.2
    case .adhdGamma: return 4.6
    }
}

/// Living 60fps dual-strand capillary ink wave for the macOS Menu Bar popover.
/// Flows organically when playing (two phase-offset binaural strands + soft ink halo)
/// and settles into a soaked capillary ink bleed with 0 idle frames when paused.
private struct LivingCapillaryWaveView: View {
    let mode: SoneMode
    let playing: Bool
    let primaryColor: Color
    let secondaryColor: Color

    var body: some View {
        TimelineView(.animation(paused: !playing)) { timeline in
            let t = playing ? timeline.date.timeIntervalSinceReferenceDate : 0.0
            let speed = modeFlowSpeed(mode)
            let phase = t * speed

            Canvas { ctx, size in
                let w = size.width
                let h = size.height
                let midY = h * 0.5
                let amp = h * 0.36
                let cycles = modeWaveCycles(mode)

                let primaryPath = buildOrganicWave(
                    width: w,
                    midY: midY,
                    amp: amp,
                    cycles: cycles,
                    phase: phase,
                    harmonic2: mode == .pure ? 0.12 : 0.26,
                    phase2Offset: 0.7
                )

                let secondaryPath = buildOrganicWave(
                    width: w,
                    midY: midY,
                    amp: amp * (mode == .pure ? 0.55 : 0.68),
                    cycles: mode == .pure ? 0.8 : cycles * 0.78,
                    phase: -phase * 0.72 + 1.35,
                    harmonic2: 0.22,
                    phase2Offset: -0.45
                )

                // 1. Soft capillary ink-bleed soak halo (wider when paused, crisp when flowing)
                ctx.drawLayer { layer in
                    layer.addFilter(.blur(radius: playing ? 1.8 : 3.2))
                    layer.stroke(
                        primaryPath,
                        with: .color(primaryColor.opacity(playing ? 0.22 : 0.30)),
                        style: StrokeStyle(lineWidth: playing ? 3.2 : 4.4, lineCap: .round, lineJoin: .round)
                    )
                    layer.stroke(
                        secondaryPath,
                        with: .color(secondaryColor.opacity(playing ? 0.10 : 0.14)),
                        style: StrokeStyle(lineWidth: playing ? 2.4 : 3.4, lineCap: .round, lineJoin: .round)
                    )
                }

                // 2. Intertwined secondary binaural ghost strand
                ctx.stroke(
                    secondaryPath,
                    with: .color(secondaryColor.opacity(playing ? 0.24 : 0.16)),
                    style: StrokeStyle(lineWidth: 0.95, lineCap: .round, lineJoin: .round)
                )

                // 3. Primary fountain-pen ink strand
                ctx.stroke(
                    primaryPath,
                    with: .color(primaryColor.opacity(playing ? 0.88 : 0.52)),
                    style: StrokeStyle(lineWidth: playing ? 1.45 : 1.15, lineCap: .round, lineJoin: .round)
                )
            }
        }
    }

    private func modeFlowSpeed(_ mode: SoneMode) -> Double {
        switch mode {
        case .pure: return 0.55
        case .relax: return 0.95
        case .focus: return 1.45
        case .adhdBeta: return 2.05
        case .adhdGamma: return 2.65
        }
    }

    private func buildOrganicWave(
        width: CGFloat,
        midY: CGFloat,
        amp: CGFloat,
        cycles: Double,
        phase: Double,
        harmonic2: Double,
        phase2Offset: Double
    ) -> Path {
        var path = Path()
        let steps = 84
        for i in 0...steps {
            let u = Double(i) / Double(steps)
            let x = CGFloat(u) * width
            // Smooth Hanning^1.35 envelope for feathered acoustic endpoints
            let env = pow(sin(u * .pi), 1.35)
            let yOffset: Double
            if cycles <= 0.1 {
                // Pure: gentle breathing bedside horizon ripple
                yOffset = (sin(u * .pi * 2.0 + phase) * 0.20 + sin(u * .pi * 3.0 - phase * 0.6) * 0.08) * env
            } else {
                let f1 = sin(u * .pi * cycles * 2.0 + phase)
                let f2 = sin(u * .pi * (cycles * 1.45) * 2.0 - phase * 0.65 + phase2Offset) * harmonic2
                yOffset = (f1 + f2) / (1.0 + harmonic2) * env
            }
            let y = midY + CGFloat(yOffset) * amp
            if i == 0 {
                path.move(to: CGPoint(x: x, y: y))
            } else {
                path.addLine(to: CGPoint(x: x, y: y))
            }
        }
        return path
    }
}

/// Damped capillary sine wave shared visually with Sone's iOS Live Activity.
private struct SoneCapillaryWave: Shape {
    let cycles: Double

    func path(in rect: CGRect) -> Path {
        var path = Path()
        let steps = 56
        let midY = rect.midY
        let amp = rect.height * 0.42

        for i in 0...steps {
            let u = Double(i) / Double(steps)
            let x = rect.minX + CGFloat(u) * rect.width
            let env = sin(u * .pi)
            let y: CGFloat = cycles <= 0.1
                ? midY
                : midY + CGFloat(sin(u * .pi * cycles) * env) * amp
            if i == 0 {
                path.move(to: CGPoint(x: x, y: y))
            } else {
                path.addLine(to: CGPoint(x: x, y: y))
            }
        }
        return path
    }
}

/// Circular Sone timepiece-sine emblem matching the iOS Lock Screen Live Activity & Widgets.
private struct SoneEmblemMark: View {
    let mode: SoneMode
    let playing: Bool
    let ink: Color
    let accent: Color
    let rust: Color

    var body: some View {
        GeometryReader { geo in
            let s = min(geo.size.width, geo.size.height)
            ZStack {
                Circle()
                    .stroke(ink.opacity(playing ? 0.28 : 0.22), lineWidth: 0.95)
                    .padding(s * 0.06)

                Circle()
                    .stroke(
                        accent.opacity(playing ? 0.34 : 0.22),
                        style: StrokeStyle(lineWidth: 0.8, dash: [1.6, 3.0])
                    )
                    .padding(s * 0.15)

                // Vermilion 12-o'clock timepiece bead
                Circle()
                    .fill(rust.opacity(playing ? 0.94 : 0.80))
                    .frame(width: 3.6, height: 3.6)
                    .offset(y: -s * 0.44)

                SoneCapillaryWave(cycles: modeWaveCycles(mode))
                    .stroke(
                        ink.opacity(playing ? 0.92 : 0.78),
                        style: StrokeStyle(lineWidth: 1.75, lineCap: .round)
                    )
                    .padding(.horizontal, s * 0.18)
                    .padding(.vertical, s * 0.22)
            }
            .frame(width: s, height: s)
            .position(x: geo.size.width / 2, y: geo.size.height / 2)
        }
    }
}

/// Subtle procedural cotton rag grain painted behind the popover so it feels like real Sone paper.
private struct SoneCircadianGlyph: View {
    let isDarkSky: Bool
    let color: Color

    var body: some View {
        Canvas { ctx, size in
            let s = min(size.width, size.height)
            let cx = size.width * 0.5
            let cy = size.height * 0.5
            let strokeStyle = StrokeStyle(lineWidth: max(0.9, s * 0.078), lineCap: .round, lineJoin: .round)

            if isDarkSky {
                let r = s * 0.34
                var path = Path()
                path.addArc(
                    center: CGPoint(x: cx, y: cy),
                    radius: r,
                    startAngle: .degrees(-90),
                    endAngle: .degrees(90),
                    clockwise: true
                )
                path.addQuadCurve(
                    to: CGPoint(x: cx, y: cy - r),
                    control: CGPoint(x: cx - r * 0.58, y: cy)
                )
                let rotated = path.applying(
                    CGAffineTransform(translationX: cx, y: cy)
                        .rotated(by: -.pi / 10)
                        .translatedBy(x: -cx, y: -cy)
                )
                ctx.stroke(rotated, with: .color(color), style: strokeStyle)
            } else {
                let coreR = s * 0.18
                let coreRect = CGRect(x: cx - coreR, y: cy - coreR, width: coreR * 2, height: coreR * 2)
                ctx.stroke(Path(ellipseIn: coreRect), with: .color(color), style: strokeStyle)

                let rIn = s * 0.31
                let rOut = s * 0.43
                for idx in 0..<8 {
                    let ang = Double(idx) * (.pi / 4.0)
                    var ray = Path()
                    ray.move(to: CGPoint(x: cx + CGFloat(cos(ang)) * rIn, y: cy + CGFloat(sin(ang)) * rIn))
                    ray.addLine(to: CGPoint(x: cx + CGFloat(cos(ang)) * rOut, y: cy + CGFloat(sin(ang)) * rOut))
                    ctx.stroke(ray, with: .color(color), style: strokeStyle)
                }
            }
        }
        .aspectRatio(1, contentMode: .fit)
    }
}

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

                for _ in 0..<240 {
                    let x = nextRand() * size.width
                    let y = nextRand() * size.height
                    let rect = CGRect(x: x, y: y, width: 1.1, height: 1.1)
                    ctx.fill(Path(rect), with: .color(ink.opacity(0.032)))
                }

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
                    HStack(spacing: 0) {
                        ForEach(0..<9, id: \.self) { idx in
                            Rectangle()
                                .fill(ink.opacity(idx % 4 == 0 ? 0.30 : 0.16))
                                .frame(width: 0.85, height: idx % 4 == 0 ? 9 : 5.5)
                            if idx < 8 { Spacer(minLength: 0) }
                        }
                    }

                    Rectangle()
                        .fill(ink.opacity(0.22))
                        .frame(height: 1)

                    if clamped > 0.005 {
                        Rectangle()
                            .fill(ink.opacity(0.14))
                            .frame(width: knobX, height: 4)
                        Rectangle()
                            .fill(ink.opacity(0.8))
                            .frame(width: knobX, height: 1.6)
                    }

                    ZStack {
                        RoundedRectangle(cornerRadius: 1.5)
                            .fill(paper)
                        RoundedRectangle(cornerRadius: 1.5)
                            .stroke(ink.opacity(clamped > 0.005 ? 0.88 : 0.45), lineWidth: 1.15)
                        Rectangle()
                            .fill(ink.opacity(0.65))
                            .frame(width: 1, height: 6.5)
                    }
                    .frame(width: 8, height: 14)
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
            .frame(height: 20)
        }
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
