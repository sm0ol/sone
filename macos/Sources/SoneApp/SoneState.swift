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
        case .pure: return "Atmosphere only"
        case .relax: return "Unhurried calm"
        case .focus: return "Deep sustained work"
        case .adhdBeta: return "Kinetic drive"
        case .adhdGamma: return "Crisp clarity"
        }
    }
}

@MainActor
final class SoneState: ObservableObject {
    @Published var isBridgeReady: Bool = false
    @Published var isPlaying: Bool = false
    @Published var mode: SoneMode = .focus
    @Published var modeName: String = "Steady"
    @Published var modeCue: String = "Deep sustained work"
    @Published var masterVolume: Double = 0.78
    @Published var timerMode: String = "infinite"
    @Published var timerPhase: String = "work"
    @Published var timerRunning: Bool = false
    @Published var timerTotalSec: Double = 0
    @Published var timerRemainingSec: Double = 0
    @Published var formattedTime: String = "25:00"
    @Published var skyPhase: String = "Daylight"
    @Published var isDarkSky: Bool = false

    // Live Circadian Acoustic Print Palette (synced from web circadian engine)
    @Published var paperBase: String = "#F1EDE4"
    @Published var inkHex: String = "#262420"
    @Published var accentHex: String = "#2A4B3A"
    @Published var rustHex: String = "#9E4428"

    // Native Mac features
    @Published var isPopoverVisible: Bool = false
    @Published var pausedForCall: Bool = false
    @Published var autoPauseOnCalls: Bool {
        didSet {
            UserDefaults.standard.set(autoPauseOnCalls, forKey: "sone.autoPauseOnCalls")
        }
    }
    @Published var launchAtLogin: Bool = false

    init() {
        if UserDefaults.standard.object(forKey: "sone.autoPauseOnCalls") == nil {
            self.autoPauseOnCalls = true
        } else {
            self.autoPauseOnCalls = UserDefaults.standard.bool(forKey: "sone.autoPauseOnCalls")
        }
        self.refreshLaunchAtLoginStatus()
    }

    var isTimedActive: Bool {
        mode != .pure && timerMode != "infinite" && timerTotalSec > 0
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
        if let name = payload["modeName"] as? String, name != modeName {
            modeName = name
        }
        if let cue = payload["modeCue"] as? String, cue != modeCue {
            modeCue = cue
        }
        if let vol = payload["masterVolume"] as? Double {
            let clamped = max(0, min(1, vol))
            if clamped != masterVolume { masterVolume = clamped }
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
        if let sky = payload["skyPhase"] as? String, sky != skyPhase {
            skyPhase = sky
        }
        if let dark = payload["isDarkSky"] as? Bool, dark != isDarkSky {
            isDarkSky = dark
        }
        if let paper = payload["paperBase"] as? String, paper.hasPrefix("#"), paper != paperBase {
            paperBase = paper
        }
        if let ink = payload["inkHex"] as? String, ink.hasPrefix("#"), ink != inkHex {
            inkHex = ink
        }
        if let accent = payload["accentHex"] as? String, accent.hasPrefix("#"), accent != accentHex {
            accentHex = accent
        }
        if let rust = payload["rustHex"] as? String, rust.hasPrefix("#"), rust != rustHex {
            rustHex = rust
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
