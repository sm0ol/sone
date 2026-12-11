import Foundation

/// Compact, immutable artwork shared by the native hosts and the widget.
/// Same two 161-point strokes as printCodec.ts, positive down from center.
public struct SoneMixPrint: Sendable, Equatable {
    public static let points = 161
    private let samples: [UInt8]

    public init?(_ code: String?) {
        guard let code, code.utf8.count == 430,
              let data = Data(base64Encoded: code.replacingOccurrences(of: "-", with: "+")
                .replacingOccurrences(of: "_", with: "/") + "=="),
              data.count == 2 * Self.points else { return nil }
        samples = Array(data)
    }

    public func offset(_ index: Int, echo: Bool = false) -> Double {
        let sample = samples[(echo ? Self.points : 0) + index]
        return (Double(sample) - 128) / 127
    }
}
