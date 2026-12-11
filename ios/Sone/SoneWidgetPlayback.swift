import Foundation
#if canImport(UIKit)
import WidgetKit
#endif

/// App-private copy of the five mixes, so playback does not depend on
/// IndexedDB, a visible WKWebView, or a connected scene.
struct SoneWidgetLibrary: Codable {
    struct Entry: Codable {
        let config: String
        let mixPrint: String
    }

    let modes: [String: Entry]
    var activeMode: String
    let masterVolume: Double
    let preferredNoise: String
    let masterWarmth: Double
    let mixWithOtherAudio: Bool
    let sleepFadeEnabled: Bool
    let liveActivitiesEnabled: Bool

    private static let storageKey = "sone.background-mixes.v1"
    static func load(from defaults: UserDefaults = .standard) -> Self? {
        guard let data = defaults.data(forKey: storageKey) else { return nil }
        return try? JSONDecoder().decode(Self.self, from: data)
    }

    func save(to defaults: UserDefaults = .standard) {
        if let data = try? JSONEncoder().encode(self) {
            defaults.set(data, forKey: Self.storageKey)
        }
    }

    fileprivate func config(for mode: String) -> [String: Any]? {
        guard let entry = modes[mode],
              let mix = try? JSONSerialization.jsonObject(with: Data(entry.config.utf8)) as? [String: Any],
              mix["mode"] as? String == mode else { return nil }
        return mix
    }
}

extension SoneWidgetMode {
    func playbackConfig(
        library: SoneWidgetLibrary?, current: [String: Any]?, volume: Double, selectingMode: Bool
    ) -> [String: Any] {
        // A fresh install may not have opened the editor yet. Empty groups
        // select the mode defaults in both SoneConfigBridge and the web app.
        var mix = library?.config(for: id) ?? [
            "mode": id, "music": [:], "binaural": [:], "neural": [:], "noise": [:]
        ]
        if let current, current["mode"] as? String == id { mix = current }
        mix["masterVolume"] = volume
        if selectingMode, id == "pure", var noise = mix["noise"] as? [String: Double],
           !noise.values.contains(where: { $0 > 0.005 }) {
            noise[library?.preferredNoise ?? "brown"] = 0.42
            mix["noise"] = noise
        }
        return mix
    }
}

extension SoneState {
    // A native resume can happen while WebKit is suspended. Keep this in
    // sync with sleepEnvelope.ts, including a timer held partway into a fade.
    func widgetResumeFade(enabled: Bool) -> (gain: Float, seconds: Float, window: Float) {
        if !isLiveStream {
            if timerRemainingSec <= 0 { timerRemainingSec = timerTotalSec }
            timerRunning = !timerHeld
        }
        guard enabled, timerMode == "countdown", timerTotalSec > 0 else { return (1, 0, 0) }
        let window = min(180, max(20, (timerTotalSec / 4).rounded()))
        let remaining = timerRemainingSec
        let gain = pow(0.5 - 0.5 * cos(.pi * min(1, remaining / window)), 1.45)
        return (Float(gain), Float(remaining), timerHeld ? 0 : Float(window))
    }
}

#if canImport(UIKit)
/// Publishes from the native player, including when there is no tab bar.
@MainActor
final class SoneWidgetPublisher {
    private var lastSyncedWidgetSnapshot: SoneWidgetSnapshot?
    private var lastControlCenterKey = ""

    func syncWidgetSnapshot(with state: SoneState, refreshing: Bool = false) {
        let now = Date()
        let mins: Int
        if state.timerTotalSec >= 60 {
            mins = max(1, Int((state.timerTotalSec / 60.0).rounded()))
        } else {
            mins = max(1, lastSyncedWidgetSnapshot?.timerMinutes ?? 25)
        }

        let isActivelyCounting =
            state.isPlaying &&
            state.timerRunning &&
            state.timerMode != "infinite" &&
            state.timerRemainingSec > 0

        let endDate: Date?
        if isActivelyCounting {
            let computed = now.addingTimeInterval(state.timerRemainingSec)
            if let prev = lastSyncedWidgetSnapshot?.timerEndDate,
               abs(prev.timeIntervalSince(computed)) <= 3.0 {
                endDate = prev
            } else {
                endDate = computed
            }
        } else {
            endDate = nil
        }

        let next = SoneWidgetSnapshot(
            mode: state.mode,
            modeName: state.modeName,
            mixPrint: state.mixPrint,
            isPlaying: state.isPlaying,
            timerMode: state.timerMode,
            timerMinutes: mins,
            timerRunning: state.timerRunning,
            timerEndDate: endDate,
            updatedAt: now,
            paperBase: state.paperBase,
            inkHex: state.inkHex,
            accentHex: state.accentHex,
            rustHex: state.rustHex,
            skyPhase: state.skyPhase,
            isDarkSky: state.isDarkSky
        )

        if let prev = lastSyncedWidgetSnapshot, !next.isMeaningfullyDifferent(from: prev) {
            guard refreshing && next.needsRefresh(comparedTo: SoneWidgetStore.load()) else { return }
        }
        lastSyncedWidgetSnapshot = next
        SoneWidgetStore.save(next)
        WidgetCenter.shared.reloadTimelines(ofKind: SoneWidgetStore.widgetKind)

        let controlKey = "\(state.isPlaying)|\(state.mode)"
        if refreshing || controlKey != lastControlCenterKey {
            lastControlCenterKey = controlKey
            if #available(iOS 18.0, *) {
                ControlCenter.shared.reloadAllControls()
            }
        }
    }

    func markWidgetPausedOnTerminate() {
        var snap = lastSyncedWidgetSnapshot ?? SoneWidgetStore.load()
        guard snap.isPlaying || snap.timerRunning || snap.timerEndDate != nil else { return }
        snap.isPlaying = false
        snap.timerRunning = false
        snap.timerEndDate = nil
        snap.updatedAt = Date()
        lastSyncedWidgetSnapshot = snap
        SoneWidgetStore.save(snap)
        WidgetCenter.shared.reloadTimelines(ofKind: SoneWidgetStore.widgetKind)
        if #available(iOS 18.0, *) {
            ControlCenter.shared.reloadAllControls()
        }
    }
}
#endif
