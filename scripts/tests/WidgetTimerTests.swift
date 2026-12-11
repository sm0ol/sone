import Foundation

@main
struct WidgetTimerTests {
    @MainActor static func main() {
        testWidgetPlayback()
        let deadline = Date().addingTimeInterval(3000)
        var snapshot = SoneWidgetSnapshot(
            mode: "pure", modeName: "Pure", isPlaying: true,
            timerMode: "countdown", timerMinutes: 50, timerRunning: true,
            timerEndDate: deadline, updatedAt: Date()
        )
        precondition(snapshot.staticTimerLabel == "50m")
        precondition(snapshot.activeCountdownTarget == deadline)
        precondition(snapshot.timerActionURL.absoluteString == "sone-action://play?mode=pure&timer=countdown&minutes=50")
        snapshot.timerRunning = false
        precondition(snapshot.activeCountdownTarget == nil)
        snapshot.timerMode = "infinite"
        precondition(snapshot.staticTimerLabel == "∞")
        precondition(snapshot.timerActionURL.absoluteString == "sone-action://play?mode=pure&timer=infinite")
        var old = snapshot
        old.updatedAt = Date().addingTimeInterval(-8 * 3600)
        precondition(snapshot.needsRefresh(comparedTo: old))
        precondition(old.playbackActionURL.host == "pause")
        precondition(old.isPlaying && old.activeCountdownTarget == nil)
        precondition(!snapshot.needsRefresh(comparedTo: snapshot))
        old.updatedAt = snapshot.updatedAt
        old.isPlaying = false
        precondition(old.playbackActionURL.host == "play")
        precondition(snapshot.playbackActionURL.host == "pause")
        precondition(snapshot.needsRefresh(comparedTo: old))

        var changed = snapshot
        var strokes = Data(repeating: 128, count: 322)
        strokes[1] = 1
        strokes[162] = 255
        let code = strokes.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
        changed.mixPrint = code
        precondition(changed.isMeaningfullyDifferent(from: snapshot))
        let decoded = try! JSONDecoder().decode(SoneWidgetSnapshot.self, from: JSONEncoder().encode(changed))
        precondition(decoded.mixPrint == code && !decoded.isMeaningfullyDifferent(from: changed))
        let art = SoneMixPrint(decoded.mixPrint)
        precondition(art?.offset(1) == -1 && art?.offset(1, echo: true) == 1)
        precondition(SoneMixPrint(nil) == nil && SoneMixPrint("bad") == nil)

        let state = SoneState()
        var page = SoneStatePayload(
            isPlaying: true, mode: "pure", modeName: "Pure", modeCue: "Brown noise",
            masterVolume: 0.37, timerMode: "countdown", timerPhase: "work",
            timerRunning: true, formattedTime: "12:00", skyPhase: "Moonlit",
            paperBase: "", inkHex: "", accentHex: "", rustHex: "",
            timerTotalSec: 3000, timerRemainingSec: 720
        )
        precondition(state.apply(page, nativePlaying: false, starting: true))
        precondition(!state.isPlaying)
        let oldKey = state.paletteCacheKey
        page.mixPrint = code
        precondition(state.apply(page, nativePlaying: false, starting: true))
        precondition(state.paletteCacheKey != oldKey)
        state.setPlayback(true)
        precondition(!state.isLiveStream)
        page.isPlaying = false
        page.mode = "focus"
        page.timerMode = "infinite"
        precondition(!state.apply(page, nativePlaying: true))
        precondition(state.isPlaying && state.mode == "pure" && state.masterVolume == 0.37)
        precondition(state.timerMode == "countdown" && state.timerRemainingSec > 719)
        state.setPlayback(false)
        page.isPlaying = true
        precondition(!state.apply(page, nativePlaying: false))
        precondition(!state.isPlaying && state.mode == "pure")

        page.mode = "focus"
        page.timerMode = "pomodoro"
        page.timerPhase = "break"
        page.breakMinutes = 5
        page.completedCycles = 4
        page.timerTotalSec = 900
        page.timerRemainingSec = 720
        precondition(state.apply(page, nativePlaying: true))
        let resume = state.timerResumeSnapshot
        precondition(JSONSerialization.isValidJSONObject(resume))
        precondition(resume["completedCycles"] as? Int == 4)
        precondition(resume["phase"] as? String == "break")
        precondition(resume["running"] as? Bool == true)
        precondition((resume["remainingSec"] as? Double ?? 0) > 719)
        state.setPlayback(false)
        precondition(state.timerResumeSnapshot["running"] as? Bool == false)
        print("Widget and native playback recovery checks passed")
    }

    @MainActor static func testWidgetPlayback() {
        let suite = "sone.widget-tests." + UUID().uuidString
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        precondition(SoneWidgetLibrary.load(from: defaults) == nil)
        let library = SoneWidgetLibrary(
            modes: [
                "pure": .init(config: #"{"mode":"pure","noise":{"brown":0}}"#, mixPrint: "a"),
                "relax": .init(config: #"{"mode":"relax","masterVolume":0.95,"music":{"bpm":64}}"#, mixPrint: "b"),
                "focus": .init(config: #"{"mode":"pure","noise":{"brown":1}}"#, mixPrint: "c")
            ], activeMode: "relax", masterVolume: 0.31, preferredNoise: "rain",
            masterWarmth: 0.28, mixWithOtherAudio: true, sleepFadeEnabled: true, liveActivitiesEnabled: false
        )
        library.save(to: defaults)
        let saved = SoneWidgetLibrary.load(from: defaults)!
        precondition(saved.activeMode == "relax" && saved.mixWithOtherAudio)
        for mode in SoneWidgetMode.all {
            let mix = mode.playbackConfig(library: saved, current: nil, volume: saved.masterVolume, selectingMode: true)
            precondition(mix["mode"] as? String == mode.id && mix["masterVolume"] as? Double == 0.31)
            precondition(JSONSerialization.isValidJSONObject(mix))
            if mode.id == "relax" { precondition((mix["music"] as? [String: Int])?["bpm"] == 64) }
            if mode.id == "pure" {
                precondition((mix["noise"] as? [String: Double])?["rain"] == 0.42)
                let live = ["mode": "pure", "noise": ["brown": 0.6]] as [String: Any]
                let resume = mode.playbackConfig(library: saved, current: live, volume: 0.4, selectingMode: false)
                precondition(resume["noise"] as? [String: Double] == ["brown": 0.6])
            }
        }
        let timer = SoneState()
        timer.timerMode = "countdown"
        timer.timerTotalSec = 600
        timer.timerRemainingSec = 75
        timer.timerHeld = true
        let held = timer.widgetResumeFade(enabled: true)
        precondition(!timer.timerRunning && held.window == 0 && held.gain > 0 && held.gain < 0.5)
        timer.timerHeld = false
        let resumed = timer.widgetResumeFade(enabled: true)
        precondition(timer.timerRunning && resumed.gain == held.gain && resumed.seconds == 75 && resumed.window == 150)
        timer.timerRemainingSec = 0
        let restart = timer.widgetResumeFade(enabled: true)
        precondition(restart.seconds == 600 && restart.gain == 1)
        precondition(timer.widgetResumeFade(enabled: false).window == 0)
    }
}
