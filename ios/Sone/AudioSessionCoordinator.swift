import AVFoundation
import Foundation

/// Owns iOS AVAudioSession (.playback) for rock-solid overnight background audio,
/// silent hardware-switch bypass, phone call / Siri interruption recovery,
/// and polite auto-pause when headphones or AirPods disconnect.
@MainActor
final class AudioSessionCoordinator {
    var onRequestPlay: (() -> Void)?
    var onRequestPause: (() -> Void)?

    private var isPlaying = false
    private var pausedByInterruption = false
    private var silentAnchorPlayer: AVAudioPlayer?
    private var observers: [NSObjectProtocol] = []

    init() {
        configureAudioSession()
        installObservers()
    }

    func updatePlayback(isPlaying: Bool) {
        self.isPlaying = isPlaying
        if isPlaying {
            pausedByInterruption = false
            activateSessionAndAnchor()
        } else {
            stopSilentAnchor()
        }
    }

    func shutdown() {
        stopSilentAnchor()
        for token in observers {
            NotificationCenter.default.removeObserver(token)
        }
        observers.removeAll()
    }

    private func configureAudioSession() {
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(
                .playback,
                mode: .default,
                options: [.allowAirPlay, .allowBluetoothA2DP]
            )
        } catch {
            // Non-fatal: simulator or transient audio route setup
        }
    }

    private func activateSessionAndAnchor() {
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(
                .playback,
                mode: .default,
                options: [.allowAirPlay, .allowBluetoothA2DP]
            )
            try session.setActive(true)
        } catch {
            // Ignore transient activation errors
        }

        // Keep an ultra-quiet in-memory silent PCM loop active ONLY while playing so iOS
        // holds the background audio assertion and never suspends WKWebView's AudioContext overnight.
        // Because MPNowPlayingInfoCenter is driven directly by NowPlayingBridge (with IsLiveStream = true),
        // the Lock Screen stays cleanly LIVE without exposing this anchor's duration.
        if silentAnchorPlayer == nil {
            silentAnchorPlayer = makeSilentAnchorPlayer()
        }
        if let player = silentAnchorPlayer, !player.isPlaying {
            player.play()
        }
    }

    private func stopSilentAnchor() {
        silentAnchorPlayer?.pause()
    }

    private func makeSilentAnchorPlayer() -> AVAudioPlayer? {
        let wavData = Self.makeSilentWavData(seconds: 2, sampleRate: 8000)
        guard let player = try? AVAudioPlayer(data: wavData, fileTypeHint: AVFileType.wav.rawValue) else {
            return nil
        }
        player.numberOfLoops = -1
        player.volume = 0.0001
        player.prepareToPlay()
        return player
    }

    private static func makeSilentWavData(seconds: Int, sampleRate: Int) -> Data {
        let numSamples = sampleRate * seconds
        let dataSize = UInt32(numSamples)
        let chunkSize = UInt32(36) + dataSize
        var data = Data(capacity: 44 + numSamples)

        func appendASCII(_ str: String) {
            data.append(contentsOf: str.utf8)
        }
        func appendLE16(_ value: UInt16) {
            var v = value.littleEndian
            withUnsafeBytes(of: &v) { data.append(contentsOf: $0) }
        }
        func appendLE32(_ value: UInt32) {
            var v = value.littleEndian
            withUnsafeBytes(of: &v) { data.append(contentsOf: $0) }
        }

        appendASCII("RIFF")
        appendLE32(chunkSize)
        appendASCII("WAVE")
        appendASCII("fmt ")
        appendLE32(16)
        appendLE16(1) // PCM
        appendLE16(1) // Mono
        appendLE32(UInt32(sampleRate))
        appendLE32(UInt32(sampleRate))
        appendLE16(1)
        appendLE16(8) // 8-bit unsigned PCM
        appendASCII("data")
        appendLE32(dataSize)
        data.append(Data(repeating: 0x80, count: numSamples))
        return data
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
                guard let self else { return }
                self.silentAnchorPlayer = nil
                self.configureAudioSession()
                if self.isPlaying {
                    self.activateSessionAndAnchor()
                }
            }
        }

        observers = [interruptionObserver, routeObserver, resetObserver]
    }

    private func handleInterruption(rawType: UInt?, rawOptions: UInt) {
        guard let rawType, let type = AVAudioSession.InterruptionType(rawValue: rawType) else {
            return
        }
        switch type {
        case .began:
            if isPlaying {
                pausedByInterruption = true
                stopSilentAnchor()
                onRequestPause?()
            }
        case .ended:
            let options = AVAudioSession.InterruptionOptions(rawValue: rawOptions)
            if pausedByInterruption && options.contains(.shouldResume) {
                pausedByInterruption = false
                activateSessionAndAnchor()
                onRequestPlay?()
            } else {
                pausedByInterruption = false
            }
        @unknown default:
            break
        }
    }

    private func handleRouteChange(rawReason: UInt?) {
        guard let rawReason, let reason = AVAudioSession.RouteChangeReason(rawValue: rawReason) else {
            return
        }
        if reason == .oldDeviceUnavailable && isPlaying {
            pausedByInterruption = false
            stopSilentAnchor()
            onRequestPause?()
        }
    }
}
