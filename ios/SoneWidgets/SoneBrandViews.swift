import SwiftUI

extension Color {
    init(soneHex hex: String, fallback: Color = Color(red: 0.945, green: 0.929, blue: 0.894)) {
        let cleaned = hex.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "#", with: "")
        guard cleaned.count == 6, let value = UInt64(cleaned, radix: 16) else {
            self = fallback
            return
        }
        let r = Double((value >> 16) & 0xFF) / 255.0
        let g = Double((value >> 8) & 0xFF) / 255.0
        let b = Double(value & 0xFF) / 255.0
        self = Color(red: r, green: g, blue: b)
    }
}

/// Organic asymmetric binaural capillary wave matching Sone's Sanctuary canvas.
struct SoneCapillaryWave: Shape {
    var cycles: Double = 2.2
    var impression: SoneMixPrint?
    var phase: Double = 0.0
    var harmonic2: Double = 0.26
    var echo = false

    func path(in rect: CGRect) -> Path {
        var path = Path()
        if let impression {
            for i in 0..<SoneMixPrint.points {
                let u = CGFloat(i) / CGFloat(SoneMixPrint.points - 1)
                let displacement = CGFloat(impression.offset(i, echo: echo))
                let p = CGPoint(x: rect.minX + u * rect.width, y: rect.midY + displacement * rect.height * 0.45)
                if i == 0 { path.move(to: p) } else { path.addLine(to: p) }
            }
            return path
        }
        let steps = 72
        let midY = rect.midY
        let amp = rect.height * 0.42

        for i in 0...steps {
            let u = Double(i) / Double(steps)
            let x = rect.minX + CGFloat(u) * rect.width
            let env = pow(sin(u * .pi), 1.35)
            let yOffset: Double
            if cycles <= 0.1 {
                yOffset = (sin(u * .pi * 2.0 + phase) * 0.18 + sin(u * .pi * 3.0) * 0.07) * env
            } else {
                let f1 = sin(u * .pi * cycles * 1.45 + phase)
                let f2 = sin(u * .pi * cycles * 2.15 - phase * 0.6 + 0.7) * harmonic2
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

/// Dual-strand Acoustic Print capillary ink wave with soft Gaussian ink-bleed soak halo
/// and intertwined secondary binaural ghost strand (for Lock Screen Live Activity & Widgets).
struct SoneDualCapillaryWaveView: View {
    var cycles: Double = 2.2
    var impression: SoneMixPrint?
    var isPlaying: Bool = true
    var primaryColor: Color
    var secondaryColor: Color
    var showBlurHalo: Bool = true

    var body: some View {
        ZStack {
            if showBlurHalo {
                // Soft capillary ink bleed halo (wider when paused, refined when playing)
                SoneCapillaryWave(cycles: cycles, impression: impression, phase: 0.35, harmonic2: 0.26)
                    .stroke(
                        primaryColor.opacity(isPlaying ? 0.24 : 0.30),
                        style: StrokeStyle(lineWidth: isPlaying ? 3.2 : 4.2, lineCap: .round, lineJoin: .round)
                    )
                    .blur(radius: isPlaying ? 1.5 : 2.6)
            }

            // Secondary intertwined binaural ghost strand
            SoneCapillaryWave(
                cycles: cycles <= 0.1 ? 0.8 : cycles * 0.78,
                impression: impression, phase: 1.65, harmonic2: 0.20, echo: true
            )
            .stroke(
                secondaryColor.opacity(isPlaying ? 0.26 : 0.18),
                style: StrokeStyle(lineWidth: 0.95, lineCap: .round, lineJoin: .round)
            )
            .scaleEffect(y: impression == nil ? 0.72 : 1)

            // Primary fountain-pen capillary ink strand
            SoneCapillaryWave(cycles: cycles, impression: impression, phase: 0.35, harmonic2: 0.26)
                .stroke(
                    primaryColor.opacity(isPlaying ? 0.88 : 0.54),
                    style: StrokeStyle(lineWidth: isPlaying ? 1.45 : 1.15, lineCap: .round, lineJoin: .round)
                )
        }
    }
}

func soneWaveCycles(for mode: String) -> Double {
    switch mode {
    case "pure": return 0.0
    case "relax": return 1.0
    case "focus": return 2.2
    case "adhd-beta": return 3.2
    case "adhd-gamma": return 4.6
    default: return 2.2
    }
}

/// Sone's circular timepiece-sine brand emblem (outer hairline ring + dotted inner ring +
/// vermilion 12-o'clock bead + dual capillary damped-sine wave).
struct SoneEmblemMark: View {
    var ink: Color = Color(red: 0.149, green: 0.141, blue: 0.125)
    var accent: Color = Color(red: 0.165, green: 0.294, blue: 0.227)
    var rust: Color = Color(red: 0.620, green: 0.267, blue: 0.157)
    var cycles: Double = 2.2
    var impression: SoneMixPrint?

    var body: some View {
        GeometryReader { geo in
            let s = min(geo.size.width, geo.size.height)
            ZStack {
                Circle()
                    .stroke(ink.opacity(0.28), lineWidth: max(0.8, s * 0.032))
                    .padding(s * 0.06)

                Circle()
                    .stroke(
                        accent.opacity(0.32),
                        style: StrokeStyle(
                            lineWidth: max(0.7, s * 0.025),
                            dash: [max(1.2, s * 0.05), max(2.2, s * 0.09)]
                        )
                    )
                    .padding(s * 0.14)

                // Vermilion 12-o'clock timepiece bead
                Circle()
                    .fill(rust)
                    .frame(width: max(2.4, s * 0.105), height: max(2.4, s * 0.105))
                    .offset(y: -s * 0.44)

                // Subtle ghost harmonic inside emblem
                SoneCapillaryWave(cycles: cycles <= 0.1 ? 0.8 : cycles * 0.78, impression: impression, phase: 1.6, harmonic2: 0.18, echo: true)
                    .stroke(accent.opacity(0.24), style: StrokeStyle(lineWidth: max(0.7, s * 0.036), lineCap: .round))
                    .padding(.horizontal, s * 0.18)
                    .padding(.vertical, s * 0.26)

                SoneCapillaryWave(cycles: cycles, impression: impression, phase: 0.3, harmonic2: 0.22)
                    .stroke(ink.opacity(0.92), style: StrokeStyle(lineWidth: max(1.1, s * 0.062), lineCap: .round))
                    .padding(.horizontal, s * 0.18)
                    .padding(.vertical, s * 0.22)
            }
            .frame(width: s, height: s)
            .position(x: geo.size.width / 2, y: geo.size.height / 2)
        }
        .aspectRatio(1, contentMode: .fit)
    }
}

/// Crisp Acoustic Print circadian glyph (Woodblock Dawn burst, 8-ray Noon sun, Golden dusk orb, or Crescent Moon).
struct SoneCircadianGlyph: View {
    var isDarkSky: Bool
    var skyPhase: String = ""
    var color: Color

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
                // Delicate tilted left crescent matching Sone's MoonGlyph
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
                // Woodblock Dawn: rising 5-ray morning burst above a crisp single horizon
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
                // Woodblock Golden Hour: serene rayless low orb resting on three tapered dusk bands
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
                // Crisp 8-ray circadian Sun matching Sone's SunGlyph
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

/// Deterministic procedural uncoated cotton rag paper + diagonal circadian window-light wash
/// rendered natively in SwiftUI Canvas for edge-to-edge WidgetKit containerBackgrounds.
struct SoneCottonPaperBackground: View {
    let baseColor: Color
    let beamLight: Color
    let beamShade: Color
    let fiberDark: Color
    let fiberLight: Color

    var body: some View {
        ZStack {
            baseColor

            // Soft circadian window-light glow from upper-left
            GeometryReader { geo in
                RadialGradient(
                    colors: [beamLight, .clear],
                    center: UnitPoint(x: 0.16, y: 0.10),
                    startRadius: 2,
                    endRadius: max(geo.size.width, geo.size.height) * 0.92
                )
            }

            // Gentle diagonal penumbra toward lower-right
            LinearGradient(
                stops: [
                    .init(color: .clear, location: 0.0),
                    .init(color: .clear, location: 0.58),
                    .init(color: beamShade, location: 1.0)
                ],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )

            // Procedural cotton rag fibers & fine paper tooth (deterministic seed, zero bitmap overhead)
            Canvas { ctx, size in
                var state: UInt64 = 0x517CC1B727220A95
                func nextUnit() -> Double {
                    state = state &* 6364136223846793005 &+ 1442695040888963407
                    return Double((state >> 33) & 0x7FFFFFFF) / Double(0x7FFFFFFF)
                }

                let area = Double(size.width * size.height)
                let fiberCount = min(420, max(110, Int(area / 190.0)))

                for i in 0..<fiberCount {
                    let x = nextUnit() * Double(size.width)
                    let y = nextUnit() * Double(size.height)
                    let len = 3.0 + nextUnit() * 10.5
                    let ang = (nextUnit() - 0.5) * Double.pi * 2.0
                    let cx = x + cos(ang + 0.35) * len * 0.5
                    let cy = y + sin(ang + 0.35) * len * 0.5
                    let ex = x + cos(ang) * len
                    let ey = y + sin(ang) * len

                    var fiber = Path()
                    fiber.move(to: CGPoint(x: x, y: y))
                    fiber.addQuadCurve(to: CGPoint(x: ex, y: ey), control: CGPoint(x: cx, y: cy))

                    let col = (i % 3 == 0) ? fiberLight : fiberDark
                    let width = 0.45 + nextUnit() * 0.45
                    ctx.stroke(fiber, with: .color(col), style: StrokeStyle(lineWidth: width, lineCap: .round))
                }

                let fleckCount = min(180, max(50, Int(area / 420.0)))
                for _ in 0..<fleckCount {
                    let x = nextUnit() * Double(size.width)
                    let y = nextUnit() * Double(size.height)
                    let r = 0.35 + nextUnit() * 0.45
                    let rect = CGRect(x: x - r, y: y - r, width: r * 2, height: r * 2)
                    ctx.fill(Path(ellipseIn: rect), with: .color(fiberDark))
                }
            }
        }
        .ignoresSafeArea()
    }
}

/// Edge-feathered dual-strand capillary wave matching Sanctuary & Mini-Slip aesthetics.
struct SoneFeatheredCapillaryWaveView: View {
    var cycles: Double = 2.2
    var impression: SoneMixPrint?
    var isPlaying: Bool = false
    var primaryColor: Color
    var secondaryColor: Color

    var body: some View {
        ZStack {
            // Soft capillary paper-soak halo (wider & gentler when paused, refined when playing)
            SoneCapillaryWave(cycles: cycles, impression: impression, phase: 0.35, harmonic2: 0.24)
                .stroke(
                    primaryColor.opacity(isPlaying ? 0.16 : 0.26),
                    style: StrokeStyle(lineWidth: isPlaying ? 3.8 : 5.4, lineCap: .round, lineJoin: .round)
                )
                .blur(radius: isPlaying ? 1.5 : 2.4)

            // Secondary intertwined harmonic ghost strand
            SoneCapillaryWave(
                cycles: cycles <= 0.1 ? 0.8 : cycles * 0.72,
                impression: impression, phase: 1.7, harmonic2: 0.18, echo: true
            )
            .stroke(
                secondaryColor.opacity(isPlaying ? 0.26 : 0.19),
                style: StrokeStyle(lineWidth: 0.95, lineCap: .round, lineJoin: .round)
            )
            .scaleEffect(y: impression == nil ? 0.56 : 1)

            // Crisp fountain-pen primary strand
            SoneCapillaryWave(cycles: cycles, impression: impression, phase: 0.35, harmonic2: 0.24)
                .stroke(
                    primaryColor.opacity(isPlaying ? 0.94 : 0.72),
                    style: StrokeStyle(lineWidth: isPlaying ? 1.45 : 1.25, lineCap: .round, lineJoin: .round)
                )
        }
        .mask(
            LinearGradient(
                stops: [
                    .init(color: .clear, location: 0.0),
                    .init(color: .black, location: 0.10),
                    .init(color: .black, location: 0.90),
                    .init(color: .clear, location: 1.0)
                ],
                startPoint: .leading,
                endPoint: .trailing
            )
        )
    }
}

enum SoneWidgetFont {
    static func serif(_ size: CGFloat, weight: Font.Weight = .regular) -> Font {
        Font.custom("EB Garamond", size: size).weight(weight)
    }

    static func mono(_ size: CGFloat, bold: Bool = false) -> Font {
        Font.custom(bold ? "CourierPrime-Bold" : "CourierPrime-Regular", size: size)
    }
}
