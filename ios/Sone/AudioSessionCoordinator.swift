import AVFoundation
import Foundation
import UIKit

/// Owns iOS AVAudioSession (.playback) on a dedicated background queue so we never block
/// the main thread (zero prepareToPlay / setActive hang warnings) and never reconfigure
/// the session mid-playback (which would interrupt WKWebView's AudioContext).
@MainActor
final class AudioSessionCoordinator {
    var onRequestPlay: (() -> Void)?
    var onRequestPause: (() -> Void)?
    var onRouteChanged: ((String) -> Void)?

    private let sessionQueue = DispatchQueue(
        label: "dev.srob.sone.audio-session",
        qos: .userInitiated
    )

    private var isPlaying = false
    private var pausedByInterruption = false
    private var backgroundTaskID: UIBackgroundTaskIdentifier = .invalid
    private var observers: [NSObjectProtocol] = []

    init() {
        configureAndActivateOnce()
        installObservers()
    }

    func updatePlayback(isPlaying: Bool) {
        self.isPlaying = isPlaying
        if isPlaying {
            pausedByInterruption = false
        }
    }

    /// Re-activates AVAudioSession cleanly (e.g. right before a Home Screen widget launches playback).
    func ensureActiveForPlayback(completion: @escaping @Sendable () -> Void) {
        sessionQueue.async {
            let session = AVAudioSession.sharedInstance()
            do {
                try session.setCategory(.playback, mode: .default, options: [])
                try session.setActive(true)
            } catch {
                NSLog("Sone AudioSession activate warning: %@", error.localizedDescription)
            }
            completion()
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
        endBackgroundTransitionTask()
        for token in observers {
            NotificationCenter.default.removeObserver(token)
        }
        observers.removeAll()
    }

    /// Configure `.playback` and activate ONCE at launch on a background queue,
    /// before WKWebView starts its AudioContext. (Bluetooth A2DP & AirPlay are automatic on `.playback`.)
    private func configureAndActivateOnce() {
        sessionQueue.async {
            let session = AVAudioSession.sharedInstance()
            do {
                try session.setCategory(.playback, mode: .default, options: [])
                try session.setActive(true)
            } catch {
                NSLog("Sone AudioSession setCategory error: %@", error.localizedDescription)
            }
        }
    }

    private func reactivateAfterInterruption(completion: @escaping @Sendable () -> Void) {
        sessionQueue.async {
            let session = AVAudioSession.sharedInstance()
            do {
                try session.setActive(true)
            } catch {
                // Ignore transient reactivation errors
            }
            completion()
        }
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
            Task { @MainActor [weak self] in
                self?.handleRouteChange(rawReason: rawReason)
            }
        }

        let resetObserver = center.addObserver(
            forName: AVAudioSession.mediaServicesWereResetNotification,
            object: AVAudioSession.sharedInstance(),
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.configureAndActivateOnce()
            }
        }

        let bgObserver = center.addObserver(
            forName: UIApplication.didEnterBackgroundNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.beginBackgroundTransitionTask()
            }
        }

        let fgObserver = center.addObserver(
            forName: UIApplication.willEnterForegroundNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.endBackgroundTransitionTask()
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
            if isPlaying {
                pausedByInterruption = true
                onRequestPause?()
            }
        case .ended:
            let options = AVAudioSession.InterruptionOptions(rawValue: rawOptions)
            if pausedByInterruption && options.contains(.shouldResume) {
                pausedByInterruption = false
                reactivateAfterInterruption { [weak self] in
                    Task { @MainActor [weak self] in
                        self?.onRequestPlay?()
                    }
                }
            } else {
                pausedByInterruption = false
            }
        @unknown default:
            break
        }
    }

    private func handleRouteChange(rawReason: UInt?) {
        onRouteChanged?(currentOutputRouteKind())
        guard let rawReason, let reason = AVAudioSession.RouteChangeReason(rawValue: rawReason) else {
            return
        }
        if reason == .oldDeviceUnavailable && isPlaying {
            pausedByInterruption = false
            onRequestPause?()
        }
    }
}
