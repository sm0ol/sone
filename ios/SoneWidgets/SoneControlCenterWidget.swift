import AppIntents
import SwiftUI
import WidgetKit

/// Runs inside `SoneWidgets` extension when tapped from iOS Control Center or Lock Screen bottom corner.
/// Opens the main Sone app cleanly via its shared `sone-action://` URL scheme to toggle playback immediately.
@available(iOS 18.0, *)
struct ControlToggleSoneIntent: AppIntent {
    static var title: LocalizedStringResource = "Play or Pause Sone"
    static var description = IntentDescription("Opens Sone and toggles playback.")
    static var openAppWhenRun: Bool = true

    func perform() async throws -> some IntentResult & OpensIntent {
        return .result(opensIntent: OpenURLIntent(URL(string: "sone-action://toggle")!))
    }
}

@available(iOS 18.0, *)
struct ControlPureSleepIntent: AppIntent {
    static var title: LocalizedStringResource = "Start Pure Sleep"
    static var description = IntentDescription("Opens Sone directly in Pure bedside atmosphere mode.")
    static var openAppWhenRun: Bool = true

    func perform() async throws -> some IntentResult & OpensIntent {
        return .result(opensIntent: OpenURLIntent(URL(string: "sone-action://play?mode=pure")!))
    }
}

@available(iOS 18.0, *)
struct SoneControlCenterToggle: ControlWidget {
    static let kind: String = "dev.srob.sone.control.toggle"

    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: Self.kind) {
            ControlWidgetButton(action: ControlToggleSoneIntent()) {
                Label("Sone", systemImage: "waveform.path")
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
