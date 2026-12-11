import Foundation
#if canImport(UIKit)
import UIKit
#endif

struct SoneStatePayload: Codable, Sendable {
    var isPlaying: Bool
    var mode: String
    var modeName: String
    var modeCue: String
    var masterVolume: Double
    var timerMode: String
    var timerPhase: String
    var timerRunning: Bool
    var timerHeld: Bool?
    var durationMinutes: Int?
    var breakMinutes: Int?
    var formattedTime: String
    var skyPhase: String
    var paperBase: String
    var inkHex: String
    var accentHex: String
    var rustHex: String
    var timerTotalSec: Double?
    var timerRemainingSec: Double?
    var isDarkSky: Bool?
    var liveActivitiesEnabled: Bool?
}

@MainActor
final class SoneState {
    var isPlaying: Bool = false
    var mode: String = "focus"
    var modeName: String = "Steady"
    var modeCue: String = "Deep sustained work"
    var masterVolume: Double = 0.78
    var timerMode: String = "infinite"
    var timerPhase: String = "work"
    var timerRunning: Bool = false
    var timerHeld = false
    var durationMinutes = 25
    var breakMinutes = 5
    private var timerUpdatedAt = Date()
    var formattedTime: String = ""
    var skyPhase: String = "Daylight"
    var paperBase: String = "#F1EDE4"
    var inkHex: String = "#262420"
    var accentHex: String = "#2A4B3A"
    var rustHex: String = "#9E4428"
    var timerTotalSec: Double = 0
    var isDarkSky: Bool = false
    var liveActivitiesEnabled: Bool = false
    private var remainingAtUpdate: Double = 0
    var timerRemainingSec: Double {
        get {
            guard timerRunning && isPlaying else { return remainingAtUpdate }
            return max(0, remainingAtUpdate - max(0, Date().timeIntervalSince(timerUpdatedAt)))
        }
        set {
            remainingAtUpdate = newValue
            timerUpdatedAt = Date()
        }
    }

    func setPlayback(_ playing: Bool) {
        guard playing != isPlaying else { return }
        // Freeze the elapsed portion even if the web process missed the pause.
        let remaining = timerRemainingSec
        isPlaying = playing
        timerRemainingSec = remaining
    }

    var isLiveStream: Bool {
        timerMode == "infinite" || timerTotalSec <= 0
    }

    var paletteCacheKey: String {
        "\(paperBase)|\(inkHex)|\(accentHex)|\(rustHex)"
    }

    // Web snapshots own the controls, but only the native transport can confirm
    // playback. During activation, retain the new mix and timer until confirmation.
    @discardableResult
    func apply(_ payload: SoneStatePayload, nativePlaying: Bool? = nil, starting: Bool = false) -> Bool {
        if let nativePlaying, !starting && payload.isPlaying != nativePlaying { return false }
        isPlaying = nativePlaying ?? payload.isPlaying
        mode = payload.mode
        modeName = payload.modeName
        modeCue = payload.modeCue
        masterVolume = min(1, max(0, payload.masterVolume))
        timerMode = payload.timerMode
        timerPhase = payload.timerPhase
        timerRunning = payload.timerRunning
        timerHeld = payload.timerHeld ?? false
        durationMinutes = payload.durationMinutes ?? 25
        breakMinutes = payload.breakMinutes ?? 5
        formattedTime = payload.formattedTime
        skyPhase = payload.skyPhase
        paperBase = payload.paperBase
        inkHex = payload.inkHex
        accentHex = payload.accentHex
        rustHex = payload.rustHex
        timerTotalSec = max(0, payload.timerTotalSec ?? 0)
        timerRemainingSec = max(0, payload.timerRemainingSec ?? 0)
        isDarkSky = payload.isDarkSky ?? false
        liveActivitiesEnabled = payload.liveActivitiesEnabled ?? false
        return true
    }
}

#if canImport(UIKit)
extension UIColor {
    convenience init(soneHex hex: String, fallback: UIColor = UIColor(red: 0.945, green: 0.929, blue: 0.894, alpha: 1)) {
        let cleaned = hex.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "#", with: "")
        guard cleaned.count == 6, let value = UInt64(cleaned, radix: 16) else {
            var r: CGFloat = 0
            var g: CGFloat = 0
            var b: CGFloat = 0
            var a: CGFloat = 1
            fallback.getRed(&r, green: &g, blue: &b, alpha: &a)
            self.init(red: r, green: g, blue: b, alpha: a)
            return
        }
        let r = CGFloat((value >> 16) & 0xFF) / 255.0
        let g = CGFloat((value >> 8) & 0xFF) / 255.0
        let b = CGFloat(value & 0xFF) / 255.0
        self.init(red: r, green: g, blue: b, alpha: 1.0)
    }
}
#endif
