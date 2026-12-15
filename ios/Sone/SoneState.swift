import Foundation
#if canImport(UIKit)
import UIKit
#endif

struct SoneStatePayload: Codable, Sendable {
    var isPlaying: Bool
    var mode: String
    var mixPrint: String?
    var modeName: String
    var modeCue: String
    var masterVolume: Double
    var timerMode: String
    var timerPhase: String
    var timerRunning: Bool
    var timerHeld: Bool?
    var durationMinutes: Int?
    var breakMinutes: Int?
    var completedCycles: Int?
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
    var mixPrint: String?
    var modeName: String = "Steady"
    var modeCue: String = "Settle into focus"
    var masterVolume: Double = 0.78
    var timerMode: String = "infinite"
    var timerPhase: String = "work"
    var timerRunning: Bool = false
    var timerHeld = false
    var durationMinutes = 25
    var breakMinutes = 5
    var completedCycles = 0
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

    static func initialLaunchPalette() -> (paper: String, ink: String, accent: String, rust: String, sky: String, dark: Bool) {
        let defaults = UserDefaults.standard
        let hour = Calendar.current.component(.hour, from: Date())
        let isNightHour = hour < 6 || hour >= 20

        var paper = "#F1EDE4"
        var ink = "#262420"
        var accent = "#2A4B3A"
        var rust = "#9E4428"
        var sky = "Daylight"
        var dark = false

        if isNightHour {
            paper = "#7E8898"
            ink = "#111318"
            accent = "#032016"
            rust = "#390E08"
            sky = "Moonlit"
            dark = true
        } else if hour < 8 {
            paper = "#E8DFE2"
            ink = "#252226"
            accent = "#264B3E"
            rust = "#9E402E"
            sky = "Dawn"
        } else if hour >= 17 {
            paper = "#E6CFA8"
            ink = "#28211A"
            accent = "#284A35"
            rust = "#8F351A"
            sky = "Golden Hour"
        }

        if let cachedPaper = defaults.string(forKey: "sone.lastPaperBase"), cachedPaper.hasPrefix("#") {
            let cachedDark = defaults.bool(forKey: "sone.lastIsDarkSky")
            if cachedDark == isNightHour {
                paper = cachedPaper
                if let cachedInk = defaults.string(forKey: "sone.lastInkHex"), cachedInk.hasPrefix("#") {
                    ink = cachedInk
                }
                if let cachedAccent = defaults.string(forKey: "sone.lastAccentHex"), cachedAccent.hasPrefix("#") {
                    accent = cachedAccent
                }
                if let cachedRust = defaults.string(forKey: "sone.lastRustHex"), cachedRust.hasPrefix("#") {
                    rust = cachedRust
                }
                if let cachedSky = defaults.string(forKey: "sone.lastSkyPhase"), !cachedSky.isEmpty {
                    sky = cachedSky
                }
                dark = cachedDark
            }
        }
        return (paper, ink, accent, rust, sky, dark)
    }

    init() {
        let initial = Self.initialLaunchPalette()
        self.paperBase = initial.paper
        self.inkHex = initial.ink
        self.accentHex = initial.accent
        self.rustHex = initial.rust
        self.skyPhase = initial.sky
        self.isDarkSky = initial.dark
    }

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

    var timerResumeSnapshot: [String: Any] {
        [
            "mode": timerMode, "phase": timerPhase,
            "durationMinutes": durationMinutes, "breakMinutes": breakMinutes,
            "completedCycles": completedCycles,
            "remainingSec": timerRemainingSec, "held": timerHeld,
            "running": isPlaying && timerRunning && !timerHeld
        ]
    }

    var isPomodoroActive: Bool {
        mode != "pure" && timerMode == "pomodoro"
    }

    var paletteCacheKey: String {
        "\(mode)|\(mixPrint ?? "")|\(paperBase)|\(inkHex)|\(accentHex)|\(rustHex)|\(isDarkSky ? 1 : 0)"
    }

    // Web snapshots own the controls, but only the native transport can confirm
    // playback. During activation, retain the new mix and timer until confirmation.
    @discardableResult
    func apply(_ payload: SoneStatePayload, nativePlaying: Bool? = nil, starting: Bool = false) -> Bool {
        if let nativePlaying, !starting && payload.isPlaying != nativePlaying { return false }
        isPlaying = nativePlaying ?? payload.isPlaying
        let prevPaper = paperBase
        let prevSky = skyPhase
        let prevDark = isDarkSky

        mode = payload.mode
        mixPrint = payload.mixPrint
        modeName = payload.modeName
        modeCue = payload.modeCue
        masterVolume = min(1, max(0, payload.masterVolume))
        timerMode = payload.timerMode
        timerPhase = payload.timerPhase
        timerRunning = payload.timerRunning
        timerHeld = payload.timerHeld ?? false
        durationMinutes = payload.durationMinutes ?? 25
        breakMinutes = payload.breakMinutes ?? 5
        completedCycles = payload.completedCycles ?? 0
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

        if paperBase != prevPaper || skyPhase != prevSky || isDarkSky != prevDark {
            let defaults = UserDefaults.standard
            defaults.set(paperBase, forKey: "sone.lastPaperBase")
            defaults.set(inkHex, forKey: "sone.lastInkHex")
            defaults.set(accentHex, forKey: "sone.lastAccentHex")
            defaults.set(rustHex, forKey: "sone.lastRustHex")
            defaults.set(skyPhase, forKey: "sone.lastSkyPhase")
            defaults.set(isDarkSky, forKey: "sone.lastIsDarkSky")
        }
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
