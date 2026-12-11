import Foundation

struct SoneWidgetMode: Identifiable, Sendable {
    let id: String
    let name: String
    let cue: String

    static let all = [
        Self(id: "pure", name: "Pure", cue: "Sound without music"),
        Self(id: "relax", name: "Drift", cue: "Slow down"),
        Self(id: "focus", name: "Steady", cue: "Settle into focus"),
        Self(id: "adhd-beta", name: "Pulse", cue: "Find your rhythm"),
        Self(id: "adhd-gamma", name: "Lucid", cue: "Stay sharp"),
    ]
}

/// Shared App Group snapshot persisted by the Sone iOS app and read by SoneWidgets
/// so Home Screen, Lock Screen, and Control Center widgets always mirror the user's active mode, timer, and sky.
struct SoneWidgetSnapshot: Codable, Equatable, Sendable {
    var mode: String
    var modeName: String
    var mixPrint: String?
    var isPlaying: Bool
    var timerMode: String
    var timerMinutes: Int
    var timerRunning: Bool
    var timerEndDate: Date?
    var updatedAt: Date
    var paperBase: String?
    var inkHex: String?
    var accentHex: String?
    var rustHex: String?
    var skyPhase: String?
    var isDarkSky: Bool?

    static let defaultSnapshot = SoneWidgetSnapshot(
        mode: "focus",
        modeName: "Steady",
        isPlaying: false,
        timerMode: "pomodoro",
        timerMinutes: 25,
        timerRunning: false,
        timerEndDate: nil,
        updatedAt: .distantPast,
        paperBase: nil,
        inkHex: nil,
        accentHex: nil,
        rustHex: nil,
        skyPhase: nil,
        isDarkSky: nil
    )

    /// Returns whether two snapshots differ meaningfully for WidgetKit timeline reload purposes
    /// (ignoring `updatedAt` and sub-3-second jitter on `timerEndDate`).
    func isMeaningfullyDifferent(from other: SoneWidgetSnapshot) -> Bool {
        if mode != other.mode ||
            modeName != other.modeName ||
            mixPrint != other.mixPrint ||
            isPlaying != other.isPlaying ||
            timerMode != other.timerMode ||
            timerMinutes != other.timerMinutes ||
            timerRunning != other.timerRunning ||
            paperBase != other.paperBase ||
            skyPhase != other.skyPhase ||
            isDarkSky != other.isDarkSky {
            return true
        }
        switch (timerEndDate, other.timerEndDate) {
        case (nil, nil):
            return false
        case let (lhs?, rhs?):
            return abs(lhs.timeIntervalSince(rhs)) > 3.0
        default:
            return true
        }
    }

    /// Reissue a timeline after a long absence even when continuous playback
    /// has no timer ticks. Short foreground switches keep their existing timeline.
    func needsRefresh(comparedTo stored: SoneWidgetSnapshot) -> Bool {
        isMeaningfullyDifferent(from: stored) || updatedAt.timeIntervalSince(stored.updatedAt) >= 3600
    }

    /// Clean compact readout for paused/poised widget timer badge (e.g. "25m", "90m", "∞").
    var staticTimerLabel: String {
        if timerMode == "infinite" {
            return "∞"
        }
        let mins = max(1, timerMinutes)
        return "\(mins)m"
    }

    /// Non-nil when the widget should render a native live-ticking WidgetKit countdown.
    var activeCountdownTarget: Date? {
        guard isPlaying,
              timerRunning,
              timerMode != "infinite",
              let end = timerEndDate,
              end > Date() else {
            return nil
        }
        return end
    }

    // A stale Pause button must never start music that already stopped.
    var playbackActionURL: URL {
        Self.playbackActionURL(isPlaying: isPlaying)
    }

    static func playbackActionURL(isPlaying: Bool) -> URL {
        URL(string: isPlaying ? "sone-action://pause" : "sone-action://play")!
    }

    /// Deep-link URL matching the currently synced timer configuration.
    var timerActionURL: URL {
        if timerMode == "countdown" {
            let mins = max(1, timerMinutes)
            return URL(string: "sone-action://play?mode=\(mode)&timer=countdown&minutes=\(mins)")!
        } else if timerMode == "pomodoro" {
            let mins = max(1, timerMinutes)
            return URL(string: "sone-action://play?mode=\(mode)&timer=pomodoro&minutes=\(mins)")!
        } else {
            return URL(string: "sone-action://play?mode=\(mode)&timer=infinite")!
        }
    }
}

enum SoneWidgetStore {
    static let appGroupID = "group.dev.srob.sone"
    static let widgetKind = "SoneLockScreenWidget"
    private static let storageKey = "sone.widget.snapshot.v1"

    private static var sharedDefaults: UserDefaults? {
        UserDefaults(suiteName: appGroupID)
    }

    static func load() -> SoneWidgetSnapshot {
        guard let defaults = sharedDefaults,
              let data = defaults.data(forKey: storageKey),
              let decoded = try? JSONDecoder().decode(SoneWidgetSnapshot.self, from: data) else {
            return .defaultSnapshot
        }
        return decoded
    }

    static func save(_ snapshot: SoneWidgetSnapshot) {
        guard let defaults = sharedDefaults,
              let data = try? JSONEncoder().encode(snapshot) else {
            return
        }
        defaults.set(data, forKey: storageKey)
    }
}
