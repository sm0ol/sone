import SoneAudioHost
import MediaPlayer
import UIKit

/// Drives iOS Lock Screen, Control Center, Dynamic Island, and AirPods remote controls
/// via MPNowPlayingInfoCenter with true `MPNowPlayingInfoPropertyIsLiveStream = true`
/// when untimed and accurate countdown progress when timed.
@MainActor
final class NowPlayingBridge {
    var onPlay: (() -> Void)?
    var onPause: (() -> Void)?
    var onTogglePlay: (() -> Void)?
    var onNextVariation: (() -> Void)?

    private struct MetadataKey: Equatable {
        let mode: String
        let modeName: String
        let modeCue: String
        let skyPhase: String
        let isPlaying: Bool
        let timerRunning: Bool
        let isLiveStream: Bool
        let timerTotalSec: Int
        let timerPhase: String
        let paletteCacheKey: String
    }

    private var isEnabled = true
    private var currentMode = "focus"
    private var lastRemoteToggleAt: TimeInterval = 0
    private var lastMetadataKey: MetadataKey?
    private var lastSyncedElapsed: Double = -1
    private var lastSyncDate = Date.distantPast
    private var cachedArtworkKey: String?
    private var cachedArtwork: MPMediaItemArtwork?

    init() {
        registerRemoteCommands()
        setEnabled(true)
    }

    func setEnabled(_ enabled: Bool) {
        isEnabled = enabled
        let commands = MPRemoteCommandCenter.shared()
        commands.playCommand.isEnabled = enabled
        commands.pauseCommand.isEnabled = enabled
        commands.togglePlayPauseCommand.isEnabled = enabled
        commands.nextTrackCommand.isEnabled = enabled && currentMode != "pure"
        if !enabled { clear() }
    }

    func update(state: SoneState) {
        guard isEnabled else { return }
        currentMode = state.mode

        let commands = MPRemoteCommandCenter.shared()
        let nextEnabled = state.mode != "pure"
        if commands.nextTrackCommand.isEnabled != nextEnabled {
            commands.nextTrackCommand.isEnabled = nextEnabled
        }

        let totalSec = max(0, Int(state.timerTotalSec.rounded()))
        let elapsed = state.isLiveStream ? 0 : min(state.timerTotalSec, max(0, state.timerTotalSec - state.timerRemainingSec))

        let key = MetadataKey(
            mode: state.mode,
            modeName: state.modeName,
            modeCue: state.modeCue,
            skyPhase: state.skyPhase,
            isPlaying: state.isPlaying,
            timerRunning: state.timerRunning,
            isLiveStream: state.isLiveStream,
            timerTotalSec: totalSec,
            timerPhase: state.timerPhase,
            paletteCacheKey: state.paletteCacheKey
        )

        // Skip redundant 1 Hz writes when metadata didn't change and elapsed tracks naturally
        if lastMetadataKey == key {
            let advance = state.isPlaying && state.timerRunning ? Date().timeIntervalSince(lastSyncDate) : 0
            if state.isLiveStream || abs(elapsed - lastSyncedElapsed - advance) < 2.5 {
                return
            }
        }
        lastMetadataKey = key
        lastSyncedElapsed = elapsed
        lastSyncDate = Date()

        let artist = state.mode == "pure" ? "Atmosphere Only" : state.modeCue
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: state.modeName,
            MPMediaItemPropertyArtist: artist,
            MPMediaItemPropertyAlbumTitle: "Sone — \(state.skyPhase)",
            MPNowPlayingInfoPropertyMediaType: MPNowPlayingInfoMediaType.audio.rawValue,
            MPNowPlayingInfoPropertyPlaybackRate: state.isPlaying && (state.isLiveStream || state.timerRunning) ? 1.0 : 0.0,
            MPNowPlayingInfoPropertyDefaultPlaybackRate: 1.0,
        ]

        if state.isLiveStream {
            info[MPNowPlayingInfoPropertyIsLiveStream] = true
        } else {
            let total = max(1, state.timerTotalSec)
            info[MPNowPlayingInfoPropertyIsLiveStream] = false
            info[MPMediaItemPropertyPlaybackDuration] = total
            info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = elapsed
        }

        if let artwork = artwork(for: state) {
            info[MPMediaItemPropertyArtwork] = artwork
        }

        let center = MPNowPlayingInfoCenter.default()
        center.nowPlayingInfo = info
        center.playbackState = state.isPlaying ? .playing : .paused
    }

    func clear() {
        lastMetadataKey = nil
        lastSyncedElapsed = -1
        let center = MPNowPlayingInfoCenter.default()
        center.nowPlayingInfo = nil
        center.playbackState = .stopped
    }

    private func registerRemoteCommands() {
        let center = MPRemoteCommandCenter.shared()

        center.playCommand.addTarget { [weak self] _ in
            guard let self, self.isEnabled else { return .commandFailed }
            Task { @MainActor [weak self] in self?.onPlay?() }
            return .success
        }

        center.pauseCommand.addTarget { [weak self] _ in
            guard let self, self.isEnabled else { return .commandFailed }
            Task { @MainActor [weak self] in self?.onPause?() }
            return .success
        }

        center.togglePlayPauseCommand.addTarget { [weak self] _ in
            guard let self, self.isEnabled else { return .commandFailed }
            let now = ProcessInfo.processInfo.systemUptime
            guard now - self.lastRemoteToggleAt > 0.3 else { return .success }
            self.lastRemoteToggleAt = now
            Task { @MainActor [weak self] in self?.onTogglePlay?() }
            return .success
        }

        center.nextTrackCommand.addTarget { [weak self] _ in
            guard let self, self.isEnabled, self.currentMode != "pure" else { return .commandFailed }
            Task { @MainActor [weak self] in self?.onNextVariation?() }
            return .success
        }

        center.previousTrackCommand.isEnabled = false
        center.changePlaybackPositionCommand.isEnabled = false
    }

    private func artwork(for state: SoneState) -> MPMediaItemArtwork? {
        let key = state.paletteCacheKey
        if key == cachedArtworkKey, let cachedArtwork {
            return cachedArtwork
        }
        let image = renderCircadianEmblem(
            mode: state.mode,
            impression: SoneMixPrint(state.mixPrint),
            isDarkSky: state.isDarkSky,
            paper: UIColor(soneHex: state.paperBase),
            ink: UIColor(soneHex: state.inkHex),
            accent: UIColor(soneHex: state.accentHex),
            rust: UIColor(soneHex: state.rustHex)
        )
        let artwork = MPMediaItemArtwork(boundsSize: image.size) { _ in image }
        cachedArtworkKey = key
        cachedArtwork = artwork
        return artwork
    }

    /// Renders a 600x600px (@1x — ~1.4 MB, never 1800x1800) circular timepiece-sine emblem
    /// on live circadian cotton rag paper with the current mix impression.
    private func renderCircadianEmblem(
        mode: String,
        impression: SoneMixPrint?,
        isDarkSky: Bool,
        paper: UIColor,
        ink: UIColor,
        accent: UIColor,
        rust: UIColor
    ) -> UIImage {
        let size = CGSize(width: 600, height: 600)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        let renderer = UIGraphicsImageRenderer(size: size, format: format)
        return renderer.image { context in
            let cg = context.cgContext
            let rect = CGRect(origin: .zero, size: size)
            let center = CGPoint(x: size.width * 0.5, y: size.height * 0.5)

            // Cotton paper fill
            cg.setFillColor(paper.cgColor)
            cg.fill(rect)

            // Gentle solar glow in upper-left corner
            let glowColor = isDarkSky
                ? UIColor(red: 0.82, green: 0.88, blue: 0.96, alpha: 0.16)
                : UIColor(red: 1.0, green: 0.96, blue: 0.86, alpha: 0.34)
            if let grad = CGGradient(
                colorsSpace: CGColorSpaceCreateDeviceRGB(),
                colors: [glowColor.cgColor, glowColor.withAlphaComponent(0).cgColor] as CFArray,
                locations: [0.0, 1.0]
            ) {
                cg.drawRadialGradient(
                    grad,
                    startCenter: CGPoint(x: size.width * 0.25, y: size.height * 0.22),
                    startRadius: 10,
                    endCenter: CGPoint(x: size.width * 0.30, y: size.height * 0.26),
                    endRadius: size.width * 0.78,
                    options: []
                )
            }

            // Subtle deterministic cotton mineral specks
            var seed: UInt64 = 90421
            func nextRand() -> Double {
                seed = seed &* 6364136223846793005 &+ 1442695040888963407
                return Double((seed >> 33) & 0xFFFFFFFF) / Double(0xFFFFFFFF)
            }
            cg.setFillColor(ink.withAlphaComponent(0.032).cgColor)
            for _ in 0..<1100 {
                let x = nextRand() * size.width
                let y = nextRand() * size.height
                cg.fill(CGRect(x: x, y: y, width: 1.5, height: 1.5))
            }

            // Outer timepiece circle
            let outerR: CGFloat = 196
            cg.setStrokeColor(ink.withAlphaComponent(0.22).cgColor)
            cg.setLineWidth(2.6)
            cg.strokeEllipse(in: CGRect(
                x: center.x - outerR,
                y: center.y - outerR,
                width: outerR * 2,
                height: outerR * 2
            ))

            // Inner dotted ring
            let innerR: CGFloat = 178
            cg.saveGState()
            cg.setStrokeColor(accent.withAlphaComponent(0.28).cgColor)
            cg.setLineWidth(2.2)
            cg.setLineDash(phase: 0, lengths: [4.5, 9.5])
            cg.strokeEllipse(in: CGRect(
                x: center.x - innerR,
                y: center.y - innerR,
                width: innerR * 2,
                height: innerR * 2
            ))
            cg.restoreGState()

            // Vermilion 12-o'clock timepiece bead
            let beadR: CGFloat = 8.5
            cg.setFillColor(rust.withAlphaComponent(0.92).cgColor)
            cg.fillEllipse(in: CGRect(
                x: center.x - beadR,
                y: center.y - outerR - beadR,
                width: beadR * 2,
                height: beadR * 2
            ))

            let cycles: CGFloat = switch mode {
            case "pure": 0.5
            case "relax": 1.2
            case "focus": 2.2
            case "adhd-beta": 3.2
            case "adhd-gamma": 4.5
            default: 2.2
            }
            let primaryAmp: CGFloat = mode == "pure" ? 24 : 96
            let waveHalfW: CGFloat = 190

            // Secondary harmonic ghost strand
            let secondary = CGMutablePath()
            for step in 0..<SoneMixPrint.points {
                let u = CGFloat(step) / CGFloat(SoneMixPrint.points - 1)
                let x = center.x - waveHalfW + u * waveHalfW * 2
                let env = sin(u * .pi)
                let fallback = sin(u * .pi * max(1.0, cycles * 0.72) * 2.0 + 0.55) * (primaryAmp * 0.45) * env
                let y = center.y + (impression.map { CGFloat($0.offset(step, echo: true)) * 104 } ?? fallback)
                if step == 0 {
                    secondary.move(to: CGPoint(x: x, y: y))
                } else {
                    secondary.addLine(to: CGPoint(x: x, y: y))
                }
            }
            cg.setStrokeColor(accent.withAlphaComponent(0.22).cgColor)
            cg.setLineWidth(6.0)
            cg.setLineCap(.round)
            cg.addPath(secondary)
            cg.strokePath()

            // Primary mode-specific damped-sine wave
            let primary = CGMutablePath()
            for step in 0..<SoneMixPrint.points {
                let u = CGFloat(step) / CGFloat(SoneMixPrint.points - 1)
                let x = center.x - waveHalfW + u * waveHalfW * 2
                let env = pow(sin(u * .pi), 0.78) * (mode == "pure" ? 1.0 : exp(-u * 0.65))
                let fallback = -sin(u * cycles * .pi * 2.0 - 0.15) * primaryAmp * env
                let y = center.y + (impression.map { CGFloat($0.offset(step)) * 104 } ?? fallback)
                if step == 0 {
                    primary.move(to: CGPoint(x: x, y: y))
                } else {
                    primary.addLine(to: CGPoint(x: x, y: y))
                }
            }
            cg.setStrokeColor(accent.withAlphaComponent(0.18).cgColor)
            cg.setLineWidth(16.0)
            cg.addPath(primary)
            cg.strokePath()

            cg.setStrokeColor(accent.withAlphaComponent(0.92).cgColor)
            cg.setLineWidth(8.5)
            cg.addPath(primary)
            cg.strokePath()
        }
    }
}
