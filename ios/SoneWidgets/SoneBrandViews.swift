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

/// Damped capillary sine wave matching Sone's mode signature (Pure -> Lucid).
struct SoneCapillaryWave: Shape {
    var cycles: Double = 2.5

    func path(in rect: CGRect) -> Path {
        var path = Path()
        let steps = 48
        let midY = rect.midY
        let amp = rect.height * 0.42

        for i in 0...steps {
            let u = Double(i) / Double(steps)
            let x = rect.minX + CGFloat(u) * rect.width
            let env = sin(u * .pi)
            let y: CGFloat
            if cycles <= 0.1 {
                // Pure quiet horizon line
                y = midY
            } else {
                y = midY + CGFloat(sin(u * .pi * cycles) * env) * amp
            }
            if i == 0 {
                path.move(to: CGPoint(x: x, y: y))
            } else {
                path.addLine(to: CGPoint(x: x, y: y))
            }
        }
        return path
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
/// vermilion 12-o'clock bead + capillary damped-sine wave).
struct SoneEmblemMark: View {
    var ink: Color = Color(red: 0.149, green: 0.141, blue: 0.125)
    var accent: Color = Color(red: 0.165, green: 0.294, blue: 0.227)
    var rust: Color = Color(red: 0.620, green: 0.267, blue: 0.157)
    var cycles: Double = 2.6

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

                SoneCapillaryWave(cycles: cycles)
                    .stroke(ink.opacity(0.92), style: StrokeStyle(lineWidth: max(1.1, s * 0.065), lineCap: .round))
                    .padding(.horizontal, s * 0.18)
                    .padding(.vertical, s * 0.22)
            }
            .frame(width: s, height: s)
            .position(x: geo.size.width / 2, y: geo.size.height / 2)
        }
        .aspectRatio(1, contentMode: .fit)
    }
}
