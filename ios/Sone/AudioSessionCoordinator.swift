import AVFoundation
import Foundation
import UIKit

/// Owns iOS playback policy and serializes audio session changes off the main thread.
@MainActor
final class AudioSessionCoordinator {
    var onRequestPlay: (() -> Void)?
    var onRequestPause: (() -> Void)?
    var onRouteChanged: ((String) -> Void)?
    var onMixPolicyChanged: ((Bool) -> Void)?
    var onMediaServicesReset: (() -> Void)?
    var onHostVisibilityChanged: ((Bool) -> Void)?
    private(set) var mixWithOtherAudio = false

    private let sessionQueue = DispatchQueue(
        label: "dev.srob.sone.audio-session",
        qos: .userInitiated
    )

    private var isPlaying = false
    private var isInterrupted = false
    private var pausedByInterruption = false
    private var suspensionRevision = 0
    private var backgroundTaskID: UIBackgroundTaskIdentifier = .invalid
    private var deactivateWorkItem: DispatchWorkItem?
    private var observers: [NSObjectProtocol] = []

    init() {
        configureCategory()
        installObservers()
    }

    func updatePlayback(isPlaying: Bool) {
        self.isPlaying = isPlaying
        if isPlaying {
            deactivateWorkItem?.cancel()
            deactivateWorkItem = nil
            pausedByInterruption = false
        } else {
            endBackgroundTransitionTask()
        }
    }

    /// Gracefully yields the audio session back to interrupted apps (Podcasts, Music) when paused.
    func scheduleDeactivateIfIdle(delay: TimeInterval = 0.65) {
        deactivateWorkItem?.cancel()
        guard !isPlaying, !isInterrupted, !mixWithOtherAudio else { return }
        let revision = suspensionRevision
        let item = DispatchWorkItem { [weak self] in
            guard let self, !self.isPlaying, !self.mixWithOtherAudio, self.suspensionRevision == revision else { return }
            self.sessionQueue.async {
                do {
                    try AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
                } catch {
                    // Non-fatal if system already deactivated session
                }
            }
        }
        deactivateWorkItem = item
        DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: item)
    }

    func setMixWithOtherAudio(_ enabled: Bool) {
        guard mixWithOtherAudio != enabled else { return }
        mixWithOtherAudio = enabled
        configureCategory()
        onMixPolicyChanged?(enabled)
    }

    func cancelInterruptionResume() {
        pausedByInterruption = false
    }

    func ensureActiveForPlayback(completion: @escaping @MainActor @Sendable (Bool) -> Void) {
        deactivateWorkItem?.cancel()
        deactivateWorkItem = nil
        guard !isInterrupted else {
            completion(false)
            return
        }
        let revision = suspensionRevision
        let mix = mixWithOtherAudio
        sessionQueue.async { [weak self] in
            let session = AVAudioSession.sharedInstance()
            let activated: Bool
            do {
                try Self.applyCategory(to: session, mix: mix)
                try session.setActive(true)
                activated = true
            } catch {
                NSLog("Sone AudioSession activate warning: %@", error.localizedDescription)
                activated = false
            }
            DispatchQueue.main.async { [weak self] in
                completion(activated && self?.suspensionRevision == revision)
            }
        }
    }

    func currentOutputRouteKind() -> String {
        let outputs = AVAudioSession.sharedInstance().currentRoute.outputs
        var hasExternalOutput = false
        var hasBuiltInOutput = false
        for port in outputs {
            switch port.portType {
            case .headphones, .bluetoothA2DP, .bluetoothHFP, .bluetoothLE, .usbAudio:
                return "headphones"
            case .airPlay, .HDMI, .lineOut, .carAudio:
                hasExternalOutput = true
            case .builtInSpeaker, .builtInReceiver:
                hasBuiltInOutput = true
            default:
                break
            }
        }
        if hasExternalOutput { return "external" }
        if hasBuiltInOutput && UIDevice.current.userInterfaceIdiom == .pad { return "laptop" }
        return "phone"
    }

    func shutdown() {
        suspensionRevision += 1
        deactivateWorkItem?.cancel()
        deactivateWorkItem = nil
        endBackgroundTransitionTask()
        for token in observers {
            NotificationCenter.default.removeObserver(token)
        }
        observers.removeAll()
    }

    private func configureCategory() {
        let mix = mixWithOtherAudio
        sessionQueue.async {
            do {
                try Self.applyCategory(to: AVAudioSession.sharedInstance(), mix: mix)
            } catch {
                NSLog("Sone AudioSession setCategory error: %@", error.localizedDescription)
            }
        }
    }

    private nonisolated static func applyCategory(to session: AVAudioSession, mix: Bool) throws {
        let options: AVAudioSession.CategoryOptions = mix ? [.mixWithOthers] : []
        let policy: AVAudioSession.RouteSharingPolicy = mix ? .default : .longFormAudio
        guard session.category != .playback
            || session.mode != .default
            || session.routeSharingPolicy != policy
            || session.categoryOptions != options else {
            return
        }
        try session.setCategory(.playback, mode: .default, policy: policy, options: options)
    }

    private func beginBackgroundTransitionTask() {
        guard isPlaying, backgroundTaskID == .invalid else { return }
        backgroundTaskID = UIApplication.shared.beginBackgroundTask(withName: "SoneAudioBackground") { [weak self] in
            Task { @MainActor [weak self] in
                self?.endBackgroundTransitionTask()
            }
        }
    }

    private func endBackgroundTransitionTask() {
        guard backgroundTaskID != .invalid else { return }
        UIApplication.shared.endBackgroundTask(backgroundTaskID)
        backgroundTaskID = .invalid
    }

    private func installObservers() {
        let center = NotificationCenter.default

        let interruptionObserver = center.addObserver(
            forName: AVAudioSession.interruptionNotification,
            object: AVAudioSession.sharedInstance(),
            queue: .main
        ) { [weak self] notification in
            let userInfo = notification.userInfo
            let rawType = userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
            let rawOptions = userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
            Task { @MainActor [weak self] in
                self?.handleInterruption(rawType: rawType, rawOptions: rawOptions)
            }
        }

        let routeObserver = center.addObserver(
            forName: AVAudioSession.routeChangeNotification,
            object: AVAudioSession.sharedInstance(),
            queue: .main
        ) { [weak self] notification in
            let rawReason = notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt
            MainActor.assumeIsolated {
                self?.handleRouteChange(rawReason: rawReason)
            }
        }

        let resetObserver = center.addObserver(
            forName: AVAudioSession.mediaServicesWereResetNotification,
            object: AVAudioSession.sharedInstance(),
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.handleMediaServicesReset()
            }
        }

        let bgObserver = center.addObserver(
            forName: UIApplication.didEnterBackgroundNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.beginBackgroundTransitionTask()
                self?.onHostVisibilityChanged?(false)
            }
        }

        let fgObserver = center.addObserver(
            forName: UIApplication.willEnterForegroundNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.endBackgroundTransitionTask()
                self?.onHostVisibilityChanged?(true)
            }
        }

        observers = [interruptionObserver, routeObserver, resetObserver, bgObserver, fgObserver]
    }

    private func handleInterruption(rawType: UInt?, rawOptions: UInt) {
        guard let rawType, let type = AVAudioSession.InterruptionType(rawValue: rawType) else {
            return
        }
        switch type {
        case .began:
            guard !isInterrupted else { return }
            isInterrupted = true
            suspensionRevision += 1
            pausedByInterruption = isPlaying
            onRequestPause?()
        case .ended:
            isInterrupted = false
            let options = AVAudioSession.InterruptionOptions(rawValue: rawOptions)
            let shouldResume = pausedByInterruption && options.contains(.shouldResume)
            pausedByInterruption = false
            if shouldResume { onRequestPlay?() }
        @unknown default:
            break
        }
    }

    private func handleRouteChange(rawReason: UInt?) {
        if rawReason == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue {
            suspensionRevision += 1
            pausedByInterruption = false
            onRequestPause?()
        }
        onRouteChanged?(currentOutputRouteKind())
    }

    private func handleMediaServicesReset() {
        suspensionRevision += 1
        isInterrupted = false
        pausedByInterruption = false
        configureCategory()
        onMediaServicesReset?()
        onRouteChanged?(currentOutputRouteKind())
    }
}
