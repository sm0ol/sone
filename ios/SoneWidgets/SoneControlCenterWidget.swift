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
        .description("Play your Pure mix without opening Sone.")
    }
}
