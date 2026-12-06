import AVFoundation
import Foundation
import MediaPlayer
import UIKit

/// Owns iOS AVAudioSession (.playback) on a dedicated background queue so we never block
/// the main thread (zero prepareToPlay / setActive hang warnings) and never reconfigure
/// the session mid-playback (which would interrupt WKWebView's AudioContext).
@MainActor
final class AudioSessionCoordinator {
    var onRequestPlay: (() -> Void)?
    var onRequestPause: (() -> Void)?
    var onRouteChanged: ((String) -> Void)?

    private static let mixWithOthersDefaultsKey = "sone.mixWithOtherAudio"

    private let sessionQueue = DispatchQueue(
        label: "dev.srob.sone.audio-session",
        qos: .userInitiated
    )

    private var isPlaying = false
    private var pausedByInterruption = false
    private var mixWithOthers: Bool = UserDefaults.standard.bool(
        forKey: AudioSessionCoordinator.mixWithOthersDefaultsKey
    )
    private var backgroundTaskID: UIBackgroundTaskIdentifier = .invalid
    private var observers: [NSObjectProtocol] = []
    private var mixKeepAlivePlayer: AVAudioPlayer?

    var isMixingWithOthers: Bool { mixWithOthers }

    init() {
        configureAndActivateOnce()
        installObservers()
    }

    func updatePlayback(isPlaying: Bool) {
        self.isPlaying = isPlaying
        if isPlaying {
            pausedByInterruption = false
        }
        syncMixKeepAlivePlayer()
    }

    /// Generates a tiny 1-second silent 8 kHz 8-bit PCM WAV buffer in memory.
    /// Playing this at volume 0 under `.playback + [.mixWithOthers]` keeps iOS background audio
    /// alive when switching to Spotify or locking the screen while WebKit runs in `'ambient'` mode.
    private static func makeSilentWavData() -> Data {
        let sampleRate: UInt32 = 8000
        let dataSize: UInt32 = sampleRate // 1 second of 8-bit mono silence
        let chunkSize: UInt32 = 36 + dataSize
        var data = Data(capacity: 44 + Int(dataSize))
        func appendLE<T: FixedWidthInteger>(_ val: T) {
            var le = val.littleEndian
            withUnsafeBytes(of: &le) { data.append(contentsOf: $0) }
        }
        data.append(contentsOf: [0x52, 0x49, 0x46, 0x46]) // RIFF
        appendLE(chunkSize)
        data.append(contentsOf: [0x57, 0x41, 0x56, 0x45]) // WAVE
        data.append(contentsOf: [0x66, 0x6D, 0x74, 0x20]) // fmt
        appendLE(UInt32(16))
        appendLE(UInt16(1)) // PCM
        appendLE(UInt16(1)) // mono
        appendLE(sampleRate)
        appendLE(sampleRate) // byteRate
        appendLE(UInt16(1)) // blockAlign
        appendLE(UInt16(8)) // bitsPerSample
        data.append(contentsOf: [0x64, 0x61, 0x74, 0x61]) // data
        appendLE(dataSize)
        data.append(Data(repeating: 0x80, count: Int(dataSize))) // exact digital silence
        return data
    }

    private func syncMixKeepAlivePlayer() {
        let shouldRun = isPlaying && mixWithOthers
        if shouldRun {
            if mixKeepAlivePlayer == nil {
                if let player = try? AVAudioPlayer(data: Self.makeSilentWavData()) {
                    player.numberOfLoops = -1
                    player.volume = 0.0
                    mixKeepAlivePlayer = player
                }
            }
            if let player = mixKeepAlivePlayer, !player.isPlaying {
                player.play()
            }
        } else if let player = mixKeepAlivePlayer, player.isPlaying {
            player.stop()
        }
    }

    /// Re-activates AVAudioSession cleanly (e.g. right before a Home Screen widget launches playback).
    func ensureActiveForPlayback(completion: @escaping @Sendable () -> Void) {
        let shouldMix = mixWithOthers
        sessionQueue.async {
            let session = AVAudioSession.sharedInstance()
            let options: AVAudioSession.CategoryOptions = shouldMix ? [.mixWithOthers] : []
            do {
                try session.setCategory(.playback, mode: .default, options: options)
                try session.setActive(true)
            } catch {
                NSLog("Sone AudioSession activate warning: %@", error.localizedDescription)
            }
            completion()
        }
    }

    func setMixWithOthers(_ enabled: Bool) {
        let changed = (enabled != mixWithOthers)
        mixWithOthers = enabled
        UserDefaults.standard.set(enabled, forKey: Self.mixWithOthersDefaultsKey)

        // Yield Lock Screen media controls to Spotify/podcasts while mixing underneath them
        let center = MPRemoteCommandCenter.shared()
        let enableRemote = !enabled
        center.playCommand.isEnabled = enableRemote
        center.pauseCommand.isEnabled = enableRemote
        center.togglePlayPauseCommand.isEnabled = enableRemote
        center.nextTrackCommand.isEnabled = enableRemote
        if enabled {
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
            MPNowPlayingInfoCenter.default().playbackState = .stopped
        }

        if changed {
            configureAndActivateOnce()
        }
        syncMixKeepAlivePlayer()
    }

    func currentOutputRouteKind() -> String {
        let outputs = AVAudioSession.sharedInstance().currentRoute.outputs
        for port in outputs {
            switch port.portType {
            case .headphones, .bluetoothA2DP, .bluetoothHFP, .bluetoothLE, .usbAudio:
                return "headphones"
            default:
                break
            }
        }
        return "speakers"
    }

    func shutdown() {
        mixKeepAlivePlayer?.stop()
        mixKeepAlivePlayer = nil
        endBackgroundTransitionTask()
        for token in observers {
            NotificationCenter.default.removeObserver(token)
        }
        observers.removeAll()
    }

    /// Configure `.playback` (Bluetooth A2DP & AirPlay are automatic for `.playback`;
    /// passing `.allowBluetoothA2DP`/`.allowAirPlay` throws OSStatus -50 on iOS!).
    private func configureAndActivateOnce() {
        let shouldMix = mixWithOthers
        sessionQueue.async {
            let session = AVAudioSession.sharedInstance()
            let options: AVAudioSession.CategoryOptions = shouldMix ? [.mixWithOthers] : []
            do {
                try session.setCategory(
                    .playback,
                    mode: .default,
                    options: options
                )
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
            if isPlaying && !mixWithOthers {
                pausedByInterruption = true
                onRequestPause?()
            }
        case .ended:
            let options = AVAudioSession.InterruptionOptions(rawValue: rawOptions)
            if mixWithOthers && isPlaying {
                reactivateAfterInterruption { }
            } else if pausedByInterruption && options.contains(.shouldResume) {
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
