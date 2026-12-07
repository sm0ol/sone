import Foundation

/// Shared App Group snapshot persisted by the Sone iOS app and read by SoneWidgets
/// so Home Screen & Lock Screen widgets always mirror the user's active mode, timer, and playback state.
struct SoneWidgetSnapshot: Codable, Equatable, Sendable {
    var mode: String
    var modeName: String
    var isPlaying: Bool
    var timerMode: String
    var timerMinutes: Int
    var timerRunning: Bool
    var timerEndDate: Date?
    var updatedAt: Date

    static let defaultSnapshot = SoneWidgetSnapshot(
        mode: "focus",
        modeName: "Steady",
        isPlaying: false,
        timerMode: "pomodoro",
        timerMinutes: 25,
        timerRunning: false,
        timerEndDate: nil,
        updatedAt: .distantPast
    )

    /// Returns whether two snapshots differ meaningfully for WidgetKit timeline reload purposes
    /// (ignoring `updatedAt` and sub-3-second jitter on `timerEndDate`).
    func isMeaningfullyDifferent(from other: SoneWidgetSnapshot) -> Bool {
        if mode != other.mode ||
            modeName != other.modeName ||
            isPlaying != other.isPlaying ||
            timerMode != other.timerMode ||
            timerMinutes != other.timerMinutes ||
            timerRunning != other.timerRunning {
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

    /// Clean compact readout for paused/poised widget timer badge (e.g. "25m", "90m", "∞").
    var staticTimerLabel: String {
        if mode == "pure" || timerMode == "infinite" {
            return "∞"
        }
        let mins = max(1, timerMinutes)
        return "\(mins)m"
    }

    /// Non-nil when the widget should render a native live-ticking WidgetKit countdown.
    var activeCountdownTarget: Date? {
        guard isPlaying,
              timerRunning,
              mode != "pure",
              timerMode != "infinite",
              let end = timerEndDate,
              end > Date() else {
            return nil
        }
        return end
    }

    /// Deep-link URL matching the currently synced timer configuration.
    var timerActionURL: URL {
        let safeMode = (mode == "pure") ? "focus" : mode
        if timerMode == "countdown" {
            let mins = max(1, timerMinutes)
            return URL(string: "sone-action://play?mode=\(safeMode)&timer=countdown&minutes=\(mins)")!
        } else if timerMode == "pomodoro" {
            let mins = max(1, timerMinutes)
            return URL(string: "sone-action://play?mode=\(safeMode)&timer=pomodoro&minutes=\(mins)")!
        } else {
            return URL(string: "sone-action://play?mode=\(safeMode)&timer=infinite")!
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
