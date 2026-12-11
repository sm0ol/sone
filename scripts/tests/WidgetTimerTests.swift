import Foundation

@main
struct WidgetTimerTests {
    @MainActor static func main() {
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
}
