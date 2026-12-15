import SoneAudioHost
import SwiftUI

private enum SonePopoverFont {
    static func serif(_ size: CGFloat, weight: Font.Weight = .regular) -> Font {
        Font.custom("EB Garamond", size: size).weight(weight)
    }

    static func mono(_ size: CGFloat, bold: Bool = false) -> Font {
        Font.custom(bold ? "CourierPrime-Bold" : "CourierPrime-Regular", size: size)
    }
}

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

    @State private var hoveredMode: SoneMode?

    private var captionMode: SoneMode {
        hoveredMode ?? state.mode
    }

    private var isPomodoro: Bool {
        state.mode != .pure && state.timerMode == "pomodoro"
    }

    /// Pine accent for active state across all skies; vermilion reserved strictly for Pomodoro.
    private var activeTint: Color {
        isPomodoro ? state.rustColor : state.accentColor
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
                            .font(SonePopoverFont.serif(16.5, weight: .semibold))
                            .foregroundColor(state.inkColor)
                        Text("—")
                            .font(SonePopoverFont.serif(14.5))
                            .foregroundColor(state.inkColor.opacity(0.40))
                        Text(captionMode.displayName)
                            .font(SonePopoverFont.serif(16, weight: .medium))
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
                                    .font(SonePopoverFont.mono(16.5))
                                    .foregroundColor(state.isPlaying ? state.inkColor : state.inkColor.opacity(0.62))
                                if isPomodoro {
                                    Text(state.timerPhase == "break" ? "BREAK" : "WORK")
                                        .font(SonePopoverFont.mono(9, bold: true))
                                        .tracking(0.9)
                                        .foregroundColor(activeTint)
                                }
                            }
                            .contentShape(Rectangle())
                        } else {
                            HStack(spacing: 5) {
                                SoneCircadianGlyph(
                                    isDarkSky: state.isDarkSky,
                                    skyPhase: state.skyPhase,
                                    color: state.inkColor.opacity(0.68)
                                )
                                .frame(width: 13.5, height: 13.5)
                                Text(state.skyPhase)
                                    .font(SonePopoverFont.mono(11.5))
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
                            .font(SonePopoverFont.mono(10))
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
                        .frame(height: 25)
                    } else {
                        ZStack {
                            LivingCapillaryWaveView(
                                impression: SoneMixPrint(state.mixPrint),
                                mode: state.mode,
                                playing: state.isPlaying,
                                visible: state.isPopoverVisible,
                                primaryColor: activeTint,
                                secondaryColor: state.inkColor
                            )
                            .frame(height: 44)
                        }
                        .frame(height: 25)
                        .clipped()
                        .allowsHitTesting(false)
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
                    .help("Play / Pause (\(GlobalHotkeyManager.shortcutDisplay))")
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
                    isDragging: $state.isDraggingVolume,
                    paper: state.paperColor,
                    ink: state.inkColor
                )

                taperedRule

                // 5. Quiet Companion Footer: Lab + Pomodoro on left, Next Variation + Open on right
                HStack(spacing: 12) {
                    Button(action: onOpenLab) {
                        HStack(spacing: 4.5) {
                            Image(systemName: "flask")
                                .font(.system(size: 10, weight: .regular))
                            Text("Lab")
                                .font(SonePopoverFont.mono(10.5))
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
                                    .font(SonePopoverFont.mono(10.5, bold: isPomodoro))
                                    .foregroundColor(isPomodoro ? state.rustColor : state.inkColor.opacity(0.58))
                            }
                        }
                        .buttonStyle(.plain)
                        .help(isPomodoro ? "Stop Pomodoro" : "Start 25m Pomodoro")
                    }

                    Spacer()

                    if state.mode != .pure {
                        Button(action: onNextVariation) {
                            HStack(spacing: 3.5) {
                                Text("Next")
                                    .font(SonePopoverFont.mono(10.5))
                                Image(systemName: "forward.end")
                                    .font(.system(size: 9, weight: .medium))
                            }
                            .foregroundColor(state.inkColor.opacity(state.isPlaying ? 0.68 : 0.34))
                        }
                        .buttonStyle(.plain)
                        .disabled(!state.isPlaying)
                        .help("Next music variation (⌘])")
                    }

                    Button(action: onOpenWindow) {
                        HStack(spacing: 3.5) {
                            Text("Open")
                                .font(SonePopoverFont.mono(10.5))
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

/// Stateful 1:1 capillary wave simulation matching BinauralVisualizer.tsx:
/// - Flows left -> right (`- phase`) with exact binaural beat envelope & harmonic ghost strand.
/// - Holds the current phase as a static ink impression on pause.
/// - Wicks cleanly back into a razor-sharp 1px living wave over ~440ms on Play right from the frozen phase.
/// - Smoothly morphs wave density when switching modes.
@MainActor
private final class PopoverWaveController: ObservableObject {
    static let sampleCount = SoneMixPrint.points

    var phase: Double = 1.15
    var linearSoak: Double = 1.0
    var currentCycles: Double = 2.2
    var currentBeatCycles: Double = 2.0
    var currentPureBlend: Double = 0.0
    var bleedMod: [Double] = []
    var driftY: [Double] = []
    private var lastFrameTime: TimeInterval?

    init() {
        regeneratePaperGrain()
    }

    func regeneratePaperGrain() {
        // Fresh harmonic cotton-tooth fiber profile on each pause (1:1 with BinauralVisualizer.tsx)
        let p1 = Double.random(in: 0..<(Double.pi * 2))
        let p2 = Double.random(in: 0..<(Double.pi * 2))
        let p3 = Double.random(in: 0..<(Double.pi * 2))
        let p4 = Double.random(in: 0..<(Double.pi * 2))
        let d1 = Double.random(in: 0..<(Double.pi * 2))
        let d2 = Double.random(in: 0..<(Double.pi * 2))
        let d3 = Double.random(in: 0..<(Double.pi * 2))

        var mods = [Double]()
        var drifts = [Double]()
        mods.reserveCapacity(Self.sampleCount)
        drifts.reserveCapacity(Self.sampleCount)

        for i in 0..<Self.sampleCount {
            let u = Double(i) / Double(Self.sampleCount - 1)
            let grain =
                0.24 * sin(u * .pi * 2 * 3 + p1)
                + 0.18 * sin(u * .pi * 2 * 7 + p2)
                + 0.12 * sin(u * .pi * 2 * 13 + p3)
                + 0.08 * sin(u * .pi * 2 * 21 + p4)
            mods.append(min(1.6, max(0.5, 1.0 + grain)))

            let drift =
                0.50 * sin(u * .pi * 2 * 2.5 + d1)
                + 0.32 * sin(u * .pi * 2 * 6.5 + d2)
                + 0.18 * sin(u * .pi * 2 * 11.5 + d3)
            drifts.append(drift * 1.45)
        }
        bleedMod = mods
        driftY = drifts
    }

    func step(now: TimeInterval, mode: SoneMode, playing: Bool) {
        guard playing else {
            currentCycles = Self.targetCycles(for: mode)
            currentBeatCycles = Self.targetBeatCycles(for: mode)
            currentPureBlend = mode == .pure ? 1.0 : 0.0
            linearSoak = 1.0
            lastFrameTime = nil
            return
        }
        let dt: Double
        if let prev = lastFrameTime {
            dt = min(0.05, max(0.001, now - prev))
        } else {
            dt = 1.0 / 30.0
        }
        lastFrameTime = now

        phase += dt * Self.targetSpeed(for: mode)
        let lerpAlpha = 1.0 - pow(0.0015, dt)
        let tgtCycles = Self.targetCycles(for: mode)
        let tgtBeat = Self.targetBeatCycles(for: mode)
        let tgtPure = mode == .pure ? 1.0 : 0.0
        currentCycles += (tgtCycles - currentCycles) * lerpAlpha
        currentBeatCycles += (tgtBeat - currentBeatCycles) * lerpAlpha
        currentPureBlend += (tgtPure - currentPureBlend) * lerpAlpha

        linearSoak = max(0.0, linearSoak - dt / 0.44)
    }

    static func targetCycles(for mode: SoneMode) -> Double {
        switch mode {
        case .pure: return 1.2
        case .relax: return 1.8
        case .focus: return 2.8
        case .adhdBeta: return 3.8
        case .adhdGamma: return 5.0
        }
    }

    static func targetBeatCycles(for mode: SoneMode) -> Double {
        switch mode {
        case .pure: return 1.0
        case .relax: return 1.4
        case .focus: return 2.0
        case .adhdBeta: return 2.8
        case .adhdGamma: return 3.6
        }
    }

    static func targetSpeed(for mode: SoneMode) -> Double {
        switch mode {
        case .pure: return 0.75
        case .relax: return 1.15
        case .focus: return 1.45
        case .adhdBeta: return 1.85
        case .adhdGamma: return 2.35
        }
    }
}

/// Animates the capillary wave only while the popover is visible and playback is active.
private struct LivingCapillaryWaveView: View {
    let impression: SoneMixPrint?
    let mode: SoneMode
    let playing: Bool
    let visible: Bool
    let primaryColor: Color
    let secondaryColor: Color

    @StateObject private var controller = PopoverWaveController()

    private static let horizontalFeather = Gradient(stops: [
        .init(color: .clear, location: 0.00),
        .init(color: .clear, location: 0.02),
        .init(color: .black.opacity(0.06), location: 0.05),
        .init(color: .black.opacity(0.24), location: 0.09),
        .init(color: .black.opacity(0.58), location: 0.14),
        .init(color: .black.opacity(0.90), location: 0.19),
        .init(color: .black, location: 0.23),
        .init(color: .black, location: 0.77),
        .init(color: .black.opacity(0.90), location: 0.81),
        .init(color: .black.opacity(0.58), location: 0.86),
        .init(color: .black.opacity(0.24), location: 0.91),
        .init(color: .black.opacity(0.06), location: 0.95),
        .init(color: .clear, location: 0.98),
        .init(color: .clear, location: 1.00),
    ])

    private static let verticalFeather = Gradient(stops: [
        .init(color: .clear, location: 0.00),
        .init(color: .black, location: 0.12),
        .init(color: .black, location: 0.88),
        .init(color: .clear, location: 1.00),
    ])

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 30.0, paused: !playing || !visible)) { timeline in
            Canvas { ctx, size in
                guard visible else { return }
                controller.step(now: timeline.date.timeIntervalSinceReferenceDate, mode: mode, playing: playing)

                let w = size.width
                let h = size.height
                let midY = h * 0.5
                let amp: CGFloat = min(h * 0.16, 8.6)
                let count = PopoverWaveController.sampleCount

                let soakLinear = controller.linearSoak
                let soak: Double = playing
                    ? (soakLinear < 0.5
                        ? 4 * soakLinear * soakLinear * soakLinear
                        : 1 - pow(-2 * soakLinear + 2, 3) / 2)
                    : (1 - pow(1 - soakLinear, 3))

                var primaryY = samplePrimaryY(
                    count: count,
                    midY: midY,
                    amp: amp,
                    cycles: controller.currentCycles,
                    beatCycles: controller.currentBeatCycles,
                    pureBlend: controller.currentPureBlend,
                    phase: controller.phase
                )
                var secondaryY = sampleSecondaryY(
                    count: count,
                    midY: midY,
                    amp: amp,
                    cycles: controller.currentCycles,
                    pureBlend: controller.currentPureBlend,
                    phase: controller.phase
                )

                if let impression {
                    // Keep the printed contour recognizable as the live carrier moves through it.
                    let motion: CGFloat = playing ? 0.28 : 0
                    for i in 0..<count {
                        primaryY[i] = midY + CGFloat(impression.offset(i)) * 10 + (primaryY[i] - midY) * motion
                        secondaryY[i] = midY + CGFloat(impression.offset(i, echo: true)) * 10 + (secondaryY[i] - midY) * motion
                    }
                }
                let primaryPath = buildStrokePath(width: w, yCoords: primaryY)
                let secondaryPath = buildStrokePath(width: w, yCoords: secondaryY)

                // Composite wave + organic capillary bleed inside an isolated transparency layer,
                // then feather all 4 edges via .destinationIn so zero bleed or strand ever clips
                // AND the underlying cotton paper background is never affected.
                ctx.drawLayer { waveCtx in
                    if soak <= 0.005 {
                        // Settled live state: razor-sharp 1px forest sine + delicate secondary harmonic (matches Sanctuary!)
                        waveCtx.stroke(
                            secondaryPath,
                            with: .color(primaryColor.opacity(0.22)),
                            style: StrokeStyle(lineWidth: 0.85, lineCap: .round, lineJoin: .round)
                        )
                        waveCtx.stroke(
                            primaryPath,
                            with: .color(primaryColor.opacity(0.94)),
                            style: StrokeStyle(lineWidth: 1.1, lineCap: .round, lineJoin: .round)
                        )
                    } else {
                        // Multi-layer organic cotton-tooth capillary bleed (1:1 with BinauralVisualizer.tsx)
                        let mods = controller.bleedMod
                        let drifts = controller.driftY

                        // Layer 4: Deep Paper Soak Halo (airy watercolor wash, zero heavy shadow)
                        let l4Alpha = 0.052 * soak
                        if l4Alpha > 0.002 {
                            let ribbon = buildOrganicBleedRibbon(
                                width: w,
                                yCoords: primaryY,
                                bleedMod: mods,
                                driftY: drifts,
                                baseWidth: CGFloat(1.0 + 9.5 * soak),
                                modStrength: 0.72 * soak,
                                driftScale: CGFloat(0.85 * soak)
                            )
                            waveCtx.drawLayer { layer in
                                layer.addFilter(.blur(radius: CGFloat(4.2 * soak)))
                                layer.fill(ribbon, with: .color(primaryColor.opacity(l4Alpha)))
                            }
                        }

                        // Layer 3: Mid Capillary Bleed
                        let l3Alpha = 0.082 * soak
                        if l3Alpha > 0.002 {
                            let ribbon = buildOrganicBleedRibbon(
                                width: w,
                                yCoords: primaryY,
                                bleedMod: mods,
                                driftY: drifts,
                                baseWidth: CGFloat(1.0 + 5.6 * soak),
                                modStrength: 0.65 * soak,
                                driftScale: CGFloat(0.50 * soak)
                            )
                            waveCtx.drawLayer { layer in
                                layer.addFilter(.blur(radius: CGFloat(2.4 * soak)))
                                layer.fill(ribbon, with: .color(primaryColor.opacity(l3Alpha)))
                            }
                        }

                        // Secondary Harmonic Wave: gently wicks into paper
                        let secAlpha = 0.20 - 0.125 * soak
                        if secAlpha > 0.002 {
                            let secRibbon = buildOrganicBleedRibbon(
                                width: w,
                                yCoords: secondaryY,
                                bleedMod: mods,
                                driftY: drifts,
                                baseWidth: CGFloat(0.85 + 2.2 * soak),
                                modStrength: 0.45 * soak,
                                driftScale: CGFloat(0.30 * soak)
                            )
                            waveCtx.drawLayer { layer in
                                layer.addFilter(.blur(radius: CGFloat(1.2 * soak)))
                                layer.fill(secRibbon, with: .color(secondaryColor.opacity(secAlpha)))
                            }
                        }

                        // Layer 2: Inner Paper-Tooth Wick
                        let l2Alpha = soak < 0.45
                            ? (soak / 0.45) * 0.13
                            : 0.13 - ((soak - 0.45) / 0.55) * 0.04
                        if l2Alpha > 0.002 {
                            let ribbon = buildOrganicBleedRibbon(
                                width: w,
                                yCoords: primaryY,
                                bleedMod: mods,
                                driftY: drifts,
                                baseWidth: CGFloat(1.0 + 2.8 * soak),
                                modStrength: 0.55 * soak,
                                driftScale: CGFloat(0.22 * soak)
                            )
                            waveCtx.drawLayer { layer in
                                layer.addFilter(.blur(radius: CGFloat(1.2 * soak)))
                                layer.fill(ribbon, with: .color(primaryColor.opacity(l2Alpha)))
                            }
                        }

                        // Layer 1: Core Soaked Strand (crisp 1.1pt @ 0.94 -> softly absorbed 1.55pt @ 0.30)
                        let coreAlpha = 0.94 - 0.64 * pow(soak, 0.85)
                        let coreWidth = CGFloat(1.1 + 0.45 * soak)
                        waveCtx.drawLayer { layer in
                            if soak > 0.10 {
                                layer.addFilter(.blur(radius: CGFloat(0.75 * soak)))
                            }
                            layer.stroke(
                                primaryPath,
                                with: .color(primaryColor.opacity(coreAlpha)),
                                style: StrokeStyle(lineWidth: coreWidth, lineCap: .round, lineJoin: .round)
                            )
                        }
                    }

                    // Smooth 4-edge alpha feather directly on the isolated wave layer
                    let fullRect = Path(CGRect(origin: .zero, size: size))
                    waveCtx.blendMode = .destinationIn
                    waveCtx.fill(
                        fullRect,
                        with: .linearGradient(
                            Self.horizontalFeather,
                            startPoint: .zero,
                            endPoint: CGPoint(x: w, y: 0)
                        )
                    )
                    waveCtx.fill(
                        fullRect,
                        with: .linearGradient(
                            Self.verticalFeather,
                            startPoint: .zero,
                            endPoint: CGPoint(x: 0, y: h)
                        )
                    )
                }
            }
        }
        .onChange(of: playing) { _, playing in
            if !playing { controller.regeneratePaperGrain() }
        }
    }

    private func samplePrimaryY(
        count: Int,
        midY: CGFloat,
        amp: CGFloat,
        cycles: Double,
        beatCycles: Double,
        pureBlend: Double,
        phase: Double
    ) -> [CGFloat] {
        var ys = [CGFloat]()
        ys.reserveCapacity(count)
        for i in 0..<count {
            let u = Double(i) / Double(count - 1)
            let taper = pow(sin(u * .pi), 0.78)

            // Pure bedside horizon swell (flows left -> right via `- phase`)
            let pureSwell = (
                0.52 * sin(u * .pi * 2.0 - phase * 0.55)
                + 0.28 * sin(u * .pi) * cos(phase * 0.35)
                + 0.16 * sin(u * .pi * 5.0 - phase * 0.85)
            ) * 0.36 * taper

            // Musical binaural beat-modulated carrier (1:1 with BinauralVisualizer.tsx, left -> right!)
            let beatEnv = 0.55 + 0.45 * cos(u * beatCycles * .pi - phase * 0.14)
            let tonalVal = sin(u * cycles * .pi * 2.0 - phase) * beatEnv * taper

            let yNorm = tonalVal * (1.0 - pureBlend) + pureSwell * pureBlend
            ys.append(midY - CGFloat(yNorm) * amp)
        }
        return ys
    }

    private func sampleSecondaryY(
        count: Int,
        midY: CGFloat,
        amp: CGFloat,
        cycles: Double,
        pureBlend: Double,
        phase: Double
    ) -> [CGFloat] {
        var ys = [CGFloat]()
        ys.reserveCapacity(count)
        for i in 0..<count {
            let u = Double(i) / Double(count - 1)
            let taper = pow(sin(u * .pi), 0.90)

            let pureMist = (sin(u * .pi * 1.6 - phase * 0.32 + 0.9) * 0.22 - 0.08) * taper
            let tonalGhost = sin(u * (cycles * 0.5) * .pi * 2.0 - phase * 0.58) * 0.38 * taper

            let yNorm = tonalGhost * (1.0 - pureBlend) + pureMist * pureBlend
            ys.append(midY - CGFloat(yNorm) * amp)
        }
        return ys
    }

    private func buildStrokePath(width: CGFloat, yCoords: [CGFloat]) -> Path {
        var path = Path()
        let n = yCoords.count
        guard n > 1 else { return path }
        for i in 0..<n {
            let x = width * CGFloat(i) / CGFloat(n - 1)
            let pt = CGPoint(x: x, y: yCoords[i])
            if i == 0 { path.move(to: pt) } else { path.addLine(to: pt) }
        }
        return path
    }

    private func buildOrganicBleedRibbon(
        width: CGFloat,
        yCoords: [CGFloat],
        bleedMod: [Double],
        driftY: [Double],
        baseWidth: CGFloat,
        modStrength: Double,
        driftScale: CGFloat
    ) -> Path {
        var path = Path()
        let n = yCoords.count
        guard n > 1 else { return path }
        let baseHalf = Double(baseWidth) * 0.5

        for i in 0..<n {
            let u = Double(i) / Double(n - 1)
            let x = width * CGFloat(u)
            let edgeTaper = pow(sin(u * .pi), 0.72)
            let mod = i < bleedMod.count ? bleedMod[i] : 1.0
            let drift = i < driftY.count ? driftY[i] : 0.0
            let halfW = max(0.18, baseHalf * (1.0 + (mod - 1.0) * modStrength) * (0.04 + 0.96 * edgeTaper))
            let y = yCoords[i] + CGFloat(drift) * driftScale - CGFloat(halfW)
            if i == 0 { path.move(to: CGPoint(x: x, y: y)) } else { path.addLine(to: CGPoint(x: x, y: y)) }
        }
        for i in stride(from: n - 1, through: 0, by: -1) {
            let u = Double(i) / Double(n - 1)
            let x = width * CGFloat(u)
            let edgeTaper = pow(sin(u * .pi), 0.72)
            let mod = i < bleedMod.count ? bleedMod[i] : 1.0
            let drift = i < driftY.count ? driftY[i] : 0.0
            let halfW = max(0.18, baseHalf * (1.0 + (mod - 1.0) * modStrength) * (0.04 + 0.96 * edgeTaper))
            let y = yCoords[i] + CGFloat(drift) * driftScale + CGFloat(halfW)
            path.addLine(to: CGPoint(x: x, y: y))
        }
        path.closeSubpath()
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
    let skyPhase: String
    let color: Color

    private var isDawnPhase: Bool {
        skyPhase.lowercased().contains("dawn")
    }

    private var isGoldenPhase: Bool {
        let lower = skyPhase.lowercased()
        return lower.contains("golden") || lower.contains("dusk")
    }

    var body: some View {
        Canvas { ctx, size in
            let s = min(size.width, size.height)
            let cx = size.width * 0.5
            let cy = size.height * 0.5
            let strokeStyle = StrokeStyle(lineWidth: max(0.9, s * 0.078), lineCap: .round, lineJoin: .round)
            let horizonStyle = StrokeStyle(lineWidth: max(1.0, s * 0.084), lineCap: .round, lineJoin: .round)
            func pt(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
                CGPoint(x: cx + ((x - 8.0) / 16.0) * s, y: cy + ((y - 8.0) / 16.0) * s)
            }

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
            } else if isDawnPhase {
                var horizon = Path()
                horizon.move(to: pt(1.5, 12.1))
                horizon.addLine(to: pt(14.5, 12.1))
                ctx.stroke(horizon, with: .color(color), style: horizonStyle)

                var dome = Path()
                dome.addArc(
                    center: pt(8.0, 12.1),
                    radius: (3.1 / 16.0) * s,
                    startAngle: .degrees(180),
                    endAngle: .degrees(0),
                    clockwise: false
                )
                ctx.stroke(dome, with: .color(color), style: strokeStyle)

                let rays: [(CGFloat, CGFloat, CGFloat, CGFloat)] = [
                    (8.0, 7.0, 8.0, 3.9),
                    (5.0, 8.1, 3.3, 5.8),
                    (11.0, 8.1, 12.7, 5.8),
                    (3.3, 10.2, 1.7, 9.4),
                    (12.7, 10.2, 14.3, 9.4),
                ]
                for (x1, y1, x2, y2) in rays {
                    var ray = Path()
                    ray.move(to: pt(x1, y1))
                    ray.addLine(to: pt(x2, y2))
                    ctx.stroke(ray, with: .color(color), style: strokeStyle)
                }
            } else if isGoldenPhase {
                var orb = Path()
                orb.addArc(
                    center: pt(8.0, 8.15),
                    radius: (4.0 / 16.0) * s,
                    startAngle: .degrees(161.8),
                    endAngle: .degrees(18.2),
                    clockwise: false
                )
                ctx.stroke(orb, with: .color(color), style: strokeStyle)

                var band1 = Path()
                band1.move(to: pt(1.5, 9.4))
                band1.addLine(to: pt(14.5, 9.4))
                ctx.stroke(band1, with: .color(color), style: horizonStyle)

                var band2 = Path()
                band2.move(to: pt(3.1, 11.8))
                band2.addLine(to: pt(12.9, 11.8))
                ctx.stroke(band2, with: .color(color.opacity(0.82)), style: strokeStyle)

                var band3 = Path()
                band3.move(to: pt(5.0, 14.1))
                band3.addLine(to: pt(11.0, 14.1))
                ctx.stroke(band3, with: .color(color.opacity(0.58)), style: strokeStyle)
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
    @Binding var isDragging: Bool
    let paper: Color
    let ink: Color

    @State private var lastNonZeroVolume: Double = 0.85

    var body: some View {
        HStack(spacing: 10) {
            Button(action: {
                if value > 0.01 {
                    lastNonZeroVolume = value
                    value = 0.0
                } else {
                    value = max(0.15, lastNonZeroVolume)
                }
            }) {
                Text("VOL")
                    .font(SonePopoverFont.mono(9.5))
                    .tracking(1.4)
                    .foregroundColor(ink.opacity(value <= 0.01 ? 0.30 : 0.54))
                    .strikethrough(value <= 0.01, color: ink.opacity(0.45))
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help(value <= 0.01 ? "Unmute volume" : "Mute volume")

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
                            if !isDragging { isDragging = true }
                            let raw = drag.location.x / width
                            let next = raw < 0.02 ? 0.0 : max(0.0, min(1.0, raw))
                            if next > 0.01 { lastNonZeroVolume = next }
                            value = next
                        }
                        .onEnded { _ in
                            isDragging = false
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
