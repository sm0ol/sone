import AppIntents
import Foundation

/// Deep-link / AppIntent action types dispatched into the live Sone WKWebView engine.
enum SonePendingAction: Sendable {
    case togglePlay
    case play
    case pause
    case nextVariation
    case startMode(mode: String, enablePomodoro: Bool, timerMode: String? = nil, timerMinutes: Int? = nil)
    case openTab(String)

    static func parse(url: URL) -> SonePendingAction? {
        guard url.scheme == "sone-action" else { return nil }
        let host = (url.host ?? "").lowercased()
        let components = URLComponents(url: url, resolvingAgainstBaseURL: false)
        let query = Dictionary(
            uniqueKeysWithValues: (components?.queryItems ?? []).compactMap { item in
                item.value.map { (item.name.lowercased(), $0.lowercased()) }
            }
        )

        switch host {
        case "toggle":
            return .togglePlay
        case "play":
            if let mode = query["mode"] {
                let explicitTimer = query["timer"]
                let explicitMinutes = query["minutes"].flatMap { Int($0) }
                let enablePomodoro = query["pomodoro"] == "1" || explicitTimer == "pomodoro"
                return .startMode(
                    mode: mode,
                    enablePomodoro: enablePomodoro,
                    timerMode: explicitTimer,
                    timerMinutes: explicitMinutes
                )
            }
            return .play
        case "pause":
            return .pause
        case "next":
            return .nextVariation
        case "tab":
            return .openTab(query["name"] ?? "home")
        default:
            return nil
        }
    }
}

/// Bridges Action Button, Siri, Shortcuts, Control Center, and Lock Screen Widget launches
/// cleanly into `SoneRootTabBarController`, queuing actions if WKWebView is still warming up.
@MainActor
final class SoneActionBus {
    static let shared = SoneActionBus()

    private var handler: ((SonePendingAction) -> Void)?
    private var pendingAction: SonePendingAction?

    func register(handler: @escaping (SonePendingAction) -> Void) {
        self.handler = handler
        if let pending = pendingAction {
            pendingAction = nil
            handler(pending)
        }
    }

    func dispatch(_ action: SonePendingAction) {
        if let handler {
            handler(action)
        } else {
            pendingAction = action
        }
    }
}

// MARK: - App Intents (Action Button, Siri, Shortcuts, Control Center)

struct ToggleSoneIntent: AudioPlaybackIntent {
    static var title: LocalizedStringResource = "Play or Pause Sone"
    static var description = IntentDescription("Plays or pauses Sone audio.")
    static var openAppWhenRun: Bool = true

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        SoneActionBus.shared.dispatch(.togglePlay)
        return .result(dialog: "Toggled Sone playback.")
    }
}

struct NextSoneVariationIntent: AudioPlaybackIntent {
    static var title: LocalizedStringResource = "Next Sone Variation"
    static var description = IntentDescription("Advances Sone to a fresh musical variation.")
    static var openAppWhenRun: Bool = true

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        SoneActionBus.shared.dispatch(.nextVariation)
        return .result(dialog: "Advancing to a new Sone variation.")
    }
}

struct StartPureSleepIntent: AudioPlaybackIntent {
    static var title: LocalizedStringResource = "Start Pure Sleep"
    static var description = IntentDescription("Switches Sone to Pure bedside atmosphere mode and starts playing immediately.")
    static var openAppWhenRun: Bool = true

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        SoneActionBus.shared.dispatch(.startMode(mode: "pure", enablePomodoro: false))
        return .result(dialog: "Starting Pure atmosphere in Sone.")
    }
}

struct StartDriftRelaxIntent: AudioPlaybackIntent {
    static var title: LocalizedStringResource = "Start Drift Calm"
    static var description = IntentDescription("Starts Drift unhurried calm mode in Sone.")
    static var openAppWhenRun: Bool = true

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        SoneActionBus.shared.dispatch(.startMode(mode: "relax", enablePomodoro: false))
        return .result(dialog: "Starting Drift in Sone.")
    }
}

struct StartSteadyFocusIntent: AudioPlaybackIntent {
    static var title: LocalizedStringResource = "Start Steady Focus"
    static var description = IntentDescription("Starts a Steady deep-work session in Sone with Pomodoro enabled.")
    static var openAppWhenRun: Bool = true

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        SoneActionBus.shared.dispatch(.startMode(mode: "focus", enablePomodoro: true))
        return .result(dialog: "Starting Steady focus with a 25-minute Pomodoro in Sone.")
    }
}

struct StartPulseFocusIntent: AudioPlaybackIntent {
    static var title: LocalizedStringResource = "Start Pulse Drive"
    static var description = IntentDescription("Starts Pulse rhythmic kinetic drive mode in Sone.")
    static var openAppWhenRun: Bool = true

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        SoneActionBus.shared.dispatch(.startMode(mode: "adhd-beta", enablePomodoro: false))
        return .result(dialog: "Starting Pulse in Sone.")
    }
}

struct StartLucidFocusIntent: AudioPlaybackIntent {
    static var title: LocalizedStringResource = "Start Lucid Alertness"
    static var description = IntentDescription("Starts Lucid high-clarity focus mode in Sone.")
    static var openAppWhenRun: Bool = true

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        SoneActionBus.shared.dispatch(.startMode(mode: "adhd-gamma", enablePomodoro: false))
        return .result(dialog: "Starting Lucid in Sone.")
    }
}

struct SoneAppShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: ToggleSoneIntent(),
            phrases: [
                "Toggle \(.applicationName)",
                "Play \(.applicationName)",
                "Pause \(.applicationName)"
            ],
            shortTitle: "Play / Pause",
            systemImageName: "waveform.path"
        )
        AppShortcut(
            intent: StartPureSleepIntent(),
            phrases: [
                "Start Pure Sleep in \(.applicationName)",
                "Bedtime mode in \(.applicationName)"
            ],
            shortTitle: "Pure Sleep",
            systemImageName: "moon.stars"
        )
        AppShortcut(
            intent: StartDriftRelaxIntent(),
            phrases: [
                "Start Drift in \(.applicationName)",
                "Relax with \(.applicationName)"
            ],
            shortTitle: "Drift Calm",
            systemImageName: "wind"
        )
        AppShortcut(
            intent: StartSteadyFocusIntent(),
            phrases: [
                "Start Focus in \(.applicationName)",
                "Start Pomodoro in \(.applicationName)"
            ],
            shortTitle: "Steady Focus",
            systemImageName: "timer"
        )
        AppShortcut(
            intent: StartPulseFocusIntent(),
            phrases: [
                "Start Pulse in \(.applicationName)"
            ],
            shortTitle: "Pulse Drive",
            systemImageName: "metronome"
        )
        AppShortcut(
            intent: StartLucidFocusIntent(),
            phrases: [
                "Start Lucid in \(.applicationName)"
            ],
            shortTitle: "Lucid Focus",
            systemImageName: "sparkles"
        )
    }
}
