import ActivityKit
import Foundation

/// Manages Sone's real-time Dynamic Island & Lock Screen Live Activity via ActivityKit.
/// Uses native `timerInterval` dates so iOS ticks the countdown smoothly every second with zero wakeups.
@MainActor
final class SoneLiveActivityManager {
    private var currentActivity: Activity<SoneActivityAttributes>?
    private var lastSignature: String = ""
    private var lastSyncedEndDate: Date?

    func sync(with state: SoneState) {
        guard state.liveActivitiesEnabled else {
            if currentActivity != nil || !Activity<SoneActivityAttributes>.activities.isEmpty {
                endAll()
            }
            return
        }
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }

        // Only start a Live Activity once playback begins (or keep updating an already-running one)
        if !state.isPlaying && currentActivity == nil {
            return
        }

        let now = Date()
        let remaining = max(0, Int(state.timerRemainingSec.rounded()))
        let total = max(0, Int(state.timerTotalSec.rounded()))
        let isTimedActive = !state.isLiveStream && state.isPlaying && state.timerRunning && remaining > 0

        let endDate: Date?
        let startDate: Date?
        if isTimedActive {
            let computedEnd = now.addingTimeInterval(TimeInterval(remaining))
            // Avoid jittering endDate on 1-second JS ticks unless the user reset/changed duration (> 3s shift)
            if let prev = lastSyncedEndDate, abs(prev.timeIntervalSince(computedEnd)) < 3.0 {
                endDate = prev
            } else {
                endDate = computedEnd
                lastSyncedEndDate = computedEnd
            }
            let elapsed = max(0, total - remaining)
            startDate = now.addingTimeInterval(-TimeInterval(elapsed))
        } else {
            endDate = nil
            startDate = nil
            lastSyncedEndDate = nil
        }

        let signature = [
            state.isPlaying ? "1" : "0",
            state.mode,
            state.modeName,
            state.mixPrint ?? "",
            state.modeCue,
            state.skyPhase,
            state.isLiveStream ? "L" : "T",
            state.timerMode,
            state.timerPhase,
            state.timerRunning ? "R" : "H",
            "\(total)",
            isTimedActive ? "\(Int((endDate?.timeIntervalSince1970 ?? 0) / 4))" : "\(remaining)",
            state.paperBase,
            state.inkHex,
            state.accentHex,
            state.rustHex,
            state.isDarkSky ? "D" : "L",
        ].joined(separator: "|")

        if signature == lastSignature, currentActivity != nil {
            return
        }
        lastSignature = signature

        let contentState = SoneActivityAttributes.ContentState(
            isPlaying: state.isPlaying,
            mode: state.mode,
            modeName: state.modeName,
            mixPrint: state.mixPrint,
            modeCue: state.modeCue,
            skyPhase: state.skyPhase,
            isLiveStream: state.isLiveStream,
            timerMode: state.timerMode,
            timerPhase: state.timerPhase,
            timerEndDate: endDate,
            timerStartDate: startDate,
            timerRemainingSec: remaining,
            timerTotalSec: total,
            paperBase: state.paperBase,
            inkHex: state.inkHex,
            accentHex: state.accentHex,
            rustHex: state.rustHex,
            isDarkSky: state.isDarkSky
        )

        // Only a running timer has a known deadline. A quiet UI can accompany
        // uninterrupted native playback for the entire night.
        let staleDate = endDate?.addingTimeInterval(60)
        let content = ActivityContent(state: contentState, staleDate: staleDate)

        if let activity = currentActivity {
            Task {
                await activity.update(content)
            }
        } else if state.isPlaying {
            if let existing = Activity<SoneActivityAttributes>.activities.first {
                currentActivity = existing
                Task {
                    await existing.update(content)
                }
            } else {
                do {
                    let attributes = SoneActivityAttributes(sessionStartedAt: now)
                    currentActivity = try Activity.request(
                        attributes: attributes,
                        content: content,
                        pushType: nil
                    )
                } catch {
                    // Non-fatal: Live Activities disabled or device locked at request time
                }
            }
        }
    }

    func endAll() {
        lastSignature = ""
        lastSyncedEndDate = nil
        let activities = Activity<SoneActivityAttributes>.activities
        currentActivity = nil
        for activity in activities {
            Task {
                await activity.end(nil, dismissalPolicy: .immediate)
            }
        }
    }
}
