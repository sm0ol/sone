import AppIntents

/// Both targets need the intent declarations. AudioPlaybackIntent runs in
/// Sone's process, even when the app has no connected scene.
@MainActor
private func performPlaybackAction(_ action: String) async throws {
    #if !SONE_WIDGET
    try await SoneWebViewController.shared.performWidgetAction(action)
    #endif
}

struct SoneWidgetPlaybackIntent: AudioPlaybackIntent {
    static var title: LocalizedStringResource = "Control Sone playback"
    static var isDiscoverable: Bool { false }
    static var openAppWhenRun: Bool { false }

    @Parameter(title: "Action")
    var action: String

    init() {}

    init(_ action: String) {
        self.action = action
    }

    func perform() async throws -> some IntentResult {
        try await performPlaybackAction(action)
        return .result()
    }
}

// Keep the original intent names for controls already added to Control Center.
@available(iOS 18.0, *)
struct ControlSetSonePlayingIntent: SetValueIntent, AudioPlaybackIntent {
    static var title: LocalizedStringResource = "Play or Pause Sone Control"
    static var isDiscoverable: Bool { false }
    static var openAppWhenRun: Bool { false }

    @Parameter(title: "Playing")
    var value: Bool

    func perform() async throws -> some IntentResult {
        try await performPlaybackAction(value ? "play" : "pause")
        return .result()
    }
}

@available(iOS 18.0, *)
struct ControlPureSleepIntent: AudioPlaybackIntent {
    static var title: LocalizedStringResource = "Start Pure Sleep Control"
    static var isDiscoverable: Bool { false }
    static var openAppWhenRun: Bool { false }

    func perform() async throws -> some IntentResult {
        try await performPlaybackAction("pure")
        return .result()
    }
}
