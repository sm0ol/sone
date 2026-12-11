import AppIntents
import SwiftUI
import WidgetKit

/// Live playback state read from the shared App Group so Control Center reflects real play/pause state.
@available(iOS 18.0, *)
struct SoneControlState: Sendable {
    let isPlaying: Bool
    let modeName: String
}

@available(iOS 18.0, *)
struct SoneControlValueProvider: ControlValueProvider {
    var previewValue: SoneControlState {
        SoneControlState(isPlaying: true, modeName: "Steady")
    }

    func currentValue() async throws -> SoneControlState {
        let snap = SoneWidgetStore.load()
        return SoneControlState(isPlaying: snap.isPlaying, modeName: snap.modeName)
    }
}

/// Runs inside `SoneWidgets` extension when toggled from iOS Control Center or Lock Screen bottom corner.
/// Marked `isDiscoverable = false` so Shortcuts.app never lists duplicate actions alongside `SoneIntents.swift`.
@available(iOS 18.0, *)
struct ControlSetSonePlayingIntent: SetValueIntent {
    static var title: LocalizedStringResource = "Play or Pause Sone Control"
    static var isDiscoverable: Bool = false
    static var openAppWhenRun: Bool = true

    @Parameter(title: "Playing")
    var value: Bool

    func perform() async throws -> some IntentResult & OpensIntent {
        let target = value ? "sone-action://play" : "sone-action://pause"
        return .result(opensIntent: OpenURLIntent(URL(string: target)!))
    }
}

@available(iOS 18.0, *)
struct ControlPureSleepIntent: AppIntent {
    static var title: LocalizedStringResource = "Start Pure Sleep Control"
    static var isDiscoverable: Bool = false
    static var openAppWhenRun: Bool = true

    func perform() async throws -> some IntentResult & OpensIntent {
        return .result(opensIntent: OpenURLIntent(URL(string: "sone-action://play?mode=pure")!))
    }
}

@available(iOS 18.0, *)
struct SoneControlCenterToggle: ControlWidget {
    static let kind: String = "dev.srob.sone.control.toggle"

    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: Self.kind, provider: SoneControlValueProvider()) { state in
            ControlWidgetToggle(
                state.modeName,
                isOn: state.isPlaying,
                action: ControlSetSonePlayingIntent()
            ) { isOn in
                Label(isOn ? state.modeName : "Sone", systemImage: "waveform.path")
            }
        }
        .displayName("Sone Focus")
        .description("Play or pause Sone from Control Center or your Lock Screen.")
    }
}

@available(iOS 18.0, *)
struct SoneControlCenterPure: ControlWidget {
    static let kind: String = "dev.srob.sone.control.pure"

    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: Self.kind) {
            ControlWidgetButton(action: ControlPureSleepIntent()) {
                Label("Pure Sleep", systemImage: "moon.stars")
            }
        }
        .displayName("Sone Pure Sleep")
        .description("Launch Sone directly into Pure bedside atmosphere mode.")
    }
}
