import AppIntents

/// WidgetKit renders this in the extension. AudioPlaybackIntent runs it
/// in Sone's process, even when the app has no connected scene.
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

    @MainActor
    func perform() async throws -> some IntentResult {
        #if !SONE_WIDGET
        try await SoneWebViewController.shared.performWidgetAction(action)
        #endif
        return .result()
    }
}
