import AppKit
import Foundation
import ServiceManagement
import SwiftUI

enum SoneMode: String, CaseIterable, Identifiable {
    case pure = "pure"
    case relax = "relax"
    case focus = "focus"
    case adhdBeta = "adhd-beta"
    case adhdGamma = "adhd-gamma"

    var id: String { rawValue }

    var displayName: String {
        switch self {
        case .pure: return "Pure"
        case .relax: return "Drift"
        case .focus: return "Steady"
        case .adhdBeta: return "Pulse"
        case .adhdGamma: return "Lucid"
        }
    }

    var shortCue: String {
        switch self {
        case .pure: return "Sound without music"
        case .relax: return "Slow down"
        case .focus: return "Settle into focus"
        case .adhdBeta: return "Find your rhythm"
        case .adhdGamma: return "Stay sharp"
        }
    }
}

@MainActor
final class SoneState: ObservableObject {
    @Published var isBridgeReady: Bool = false
    @Published var isPlaying: Bool = false
    @Published var mode: SoneMode = .focus
    @Published var mixPrint: String?
    @Published var modeName: String = "Steady"
    @Published var modeCue: String = "Settle into focus"
    @Published var masterVolume: Double = 0.78
    @Published var timerMode: String = "infinite"
    @Published var timerPhase: String = "work"
    @Published var timerRunning: Bool = false
    @Published var timerTotalSec: Double = 0
    @Published var timerRemainingSec: Double = 0
    @Published var formattedTime: String = "25:00"
    @Published var skyPhase: String = "Daylight"
    @Published var isDarkSky: Bool = false

    // Live Circadian Acoustic Print Palette (cached across launches to prevent Daylight boot flash)
    @Published var paperBase: String = "#F1EDE4"
    @Published var inkHex: String = "#262420"
    @Published var accentHex: String = "#2A4B3A"
    @Published var rustHex: String = "#9E4428"

    // Native Mac features
    @Published var isPopoverVisible: Bool = false
    @Published var pausedForCall: Bool = false
    @Published var isDraggingVolume: Bool = false
    @Published var autoPauseOnCalls: Bool {
        didSet {
            UserDefaults.standard.set(autoPauseOnCalls, forKey: "sone.autoPauseOnCalls")
        }
    }
    @Published var launchAtLogin: Bool = false

    init() {
        let defaults = UserDefaults.standard
        if defaults.object(forKey: "sone.autoPauseOnCalls") == nil {
            self.autoPauseOnCalls = true
        } else {
            self.autoPauseOnCalls = defaults.bool(forKey: "sone.autoPauseOnCalls")
        }

        // Seed initial circadian paper from local hour (or last cached palette) to prevent bright launch flash at night
        let hour = Calendar.current.component(.hour, from: Date())
        let isNightHour = hour < 6 || hour >= 20
        if isNightHour {
            self.paperBase = "#7E8898"
            self.inkHex = "#111318"
            self.accentHex = "#032016"
            self.rustHex = "#390E08"
            self.skyPhase = "Moonlit"
            self.isDarkSky = true
        } else if hour < 8 {
            self.paperBase = "#E8DFE2"
            self.inkHex = "#252226"
            self.accentHex = "#264B3E"
            self.rustHex = "#9E402E"
            self.skyPhase = "Dawn"
        } else if hour >= 17 {
            self.paperBase = "#E6CFA8"
            self.inkHex = "#28211A"
            self.accentHex = "#284A35"
            self.rustHex = "#8F351A"
            self.skyPhase = "Golden Hour"
        }

        if let cachedPaper = defaults.string(forKey: "sone.lastPaperBase"), cachedPaper.hasPrefix("#") {
            let cachedDark = defaults.bool(forKey: "sone.lastIsDarkSky")
            if cachedDark == isNightHour {
                self.paperBase = cachedPaper
                if let cachedInk = defaults.string(forKey: "sone.lastInkHex"), cachedInk.hasPrefix("#") {
                    self.inkHex = cachedInk
                }
                if let cachedAccent = defaults.string(forKey: "sone.lastAccentHex"), cachedAccent.hasPrefix("#") {
                    self.accentHex = cachedAccent
                }
                if let cachedRust = defaults.string(forKey: "sone.lastRustHex"), cachedRust.hasPrefix("#") {
                    self.rustHex = cachedRust
                }
                if let cachedSky = defaults.string(forKey: "sone.lastSkyPhase"), !cachedSky.isEmpty {
                    self.skyPhase = cachedSky
                }
                self.isDarkSky = cachedDark
            }
        }

        self.refreshLaunchAtLoginStatus()
    }

    var isTimedActive: Bool {
        timerMode != "infinite" && timerTotalSec > 0
    }

    var timerProgress: Double {
        guard timerTotalSec > 0 else { return 0 }
        return max(0, min(1, (timerTotalSec - timerRemainingSec) / timerTotalSec))
    }

    var paperColor: Color { Color(hex: paperBase) }
    var inkColor: Color { Color(hex: inkHex) }
    var accentColor: Color { Color(hex: accentHex) }
    var rustColor: Color { Color(hex: rustHex) }

    func applySnapshot(_ payload: [String: Any]) {
        if let playing = payload["isPlaying"] as? Bool, playing != isPlaying {
            isPlaying = playing
        }
        if let rawMode = payload["mode"] as? String, let parsed = SoneMode(rawValue: rawMode), parsed != mode {
            mode = parsed
        }
        let printCode = payload["mixPrint"] as? String
        if printCode != mixPrint { mixPrint = printCode }
        if let name = payload["modeName"] as? String, name != modeName {
            modeName = name
        }
        if let cue = payload["modeCue"] as? String, cue != modeCue {
            modeCue = cue
        }
        if !isDraggingVolume, let vol = payload["masterVolume"] as? Double {
            let clamped = max(0, min(1, vol))
            if abs(clamped - masterVolume) > 0.002 { masterVolume = clamped }
        }
        if let tMode = payload["timerMode"] as? String, tMode != timerMode {
            timerMode = tMode
        }
        if let tPhase = payload["timerPhase"] as? String, tPhase != timerPhase {
            timerPhase = tPhase
        }
        if let tRunning = payload["timerRunning"] as? Bool, tRunning != timerRunning {
            timerRunning = tRunning
        }
        if let total = payload["timerTotalSec"] as? Double {
            let clamped = max(0, total)
            if clamped != timerTotalSec { timerTotalSec = clamped }
        }
        if let rem = payload["timerRemainingSec"] as? Double {
            let clamped = max(0, rem)
            if clamped != timerRemainingSec { timerRemainingSec = clamped }
        }
        if let formatted = payload["formattedTime"] as? String, formatted != formattedTime {
            formattedTime = formatted
        }
        var paletteChanged = false
        if let sky = payload["skyPhase"] as? String, sky != skyPhase {
            skyPhase = sky
            paletteChanged = true
        }
        if let dark = payload["isDarkSky"] as? Bool, dark != isDarkSky {
            isDarkSky = dark
            paletteChanged = true
        }
        if let paper = payload["paperBase"] as? String, paper.hasPrefix("#"), paper != paperBase {
            paperBase = paper
            paletteChanged = true
        }
        if let ink = payload["inkHex"] as? String, ink.hasPrefix("#"), ink != inkHex {
            inkHex = ink
            paletteChanged = true
        }
        if let accent = payload["accentHex"] as? String, accent.hasPrefix("#"), accent != accentHex {
            accentHex = accent
            paletteChanged = true
        }
        if let rust = payload["rustHex"] as? String, rust.hasPrefix("#"), rust != rustHex {
            rustHex = rust
            paletteChanged = true
        }
        if paletteChanged {
            let defaults = UserDefaults.standard
            defaults.set(paperBase, forKey: "sone.lastPaperBase")
            defaults.set(inkHex, forKey: "sone.lastInkHex")
            defaults.set(accentHex, forKey: "sone.lastAccentHex")
            defaults.set(rustHex, forKey: "sone.lastRustHex")
            defaults.set(skyPhase, forKey: "sone.lastSkyPhase")
            defaults.set(isDarkSky, forKey: "sone.lastIsDarkSky")
        }
    }

    func refreshLaunchAtLoginStatus() {
        launchAtLogin = (SMAppService.mainApp.status == .enabled)
    }

    func setLaunchAtLogin(_ enabled: Bool) {
        do {
            if enabled {
                try SMAppService.mainApp.register()
            } else {
                try SMAppService.mainApp.unregister()
            }
        } catch {
            // Ad-hoc unsigned builds outside /Applications may throw; reflect real status gracefully.
        }
        refreshLaunchAtLoginStatus()
    }
}

extension Color {
    init(hex: String) {
        let cleaned = hex.trimmingCharacters(in: CharacterSet.alphanumerics.inverted)
        var int: UInt64 = 0
        Scanner(string: cleaned).scanHexInt64(&int)
        let r, g, b: Double
        switch cleaned.count {
        case 6:
            r = Double((int >> 16) & 0xFF) / 255.0
            g = Double((int >> 8) & 0xFF) / 255.0
            b = Double(int & 0xFF) / 255.0
        default:
            r = 0.945; g = 0.929; b = 0.894
        }
        self.init(.sRGB, red: r, green: g, blue: b, opacity: 1.0)
    }
}

extension NSColor {
    convenience init(hex: String) {
        let cleaned = hex.trimmingCharacters(in: CharacterSet.alphanumerics.inverted)
        var int: UInt64 = 0
        Scanner(string: cleaned).scanHexInt64(&int)
        if cleaned.count == 6 {
            let r = CGFloat((int >> 16) & 0xFF) / 255.0
            let g = CGFloat((int >> 8) & 0xFF) / 255.0
            let b = CGFloat(int & 0xFF) / 255.0
            self.init(srgbRed: r, green: g, blue: b, alpha: 1.0)
        } else {
            self.init(srgbRed: 0.945, green: 0.929, blue: 0.894, alpha: 1.0)
        }
    }
}
