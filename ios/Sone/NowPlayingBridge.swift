import MediaPlayer
import UIKit

/// Drives iOS Lock Screen, Control Center, Dynamic Island, and AirPods remote controls
/// via MPNowPlayingInfoCenter with true `MPNowPlayingInfoPropertyIsLiveStream = true`
/// when untimed (Infinite / Pure) and accurate countdown progress when timed.
@MainActor
final class NowPlayingBridge {
    var onPlay: (() -> Void)?
    var onPause: (() -> Void)?
    var onTogglePlay: (() -> Void)?
    var onNextVariation: (() -> Void)?

    private var isEnabled = true
    private var lastRemoteToggleAt: TimeInterval = 0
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
        commands.nextTrackCommand.isEnabled = enabled
        if !enabled { clear() }
    }

    func update(state: SoneState) {
        guard isEnabled else { return }
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: "Sone — \(state.modeName)",
            MPMediaItemPropertyArtist: artistLine(for: state),
            MPMediaItemPropertyAlbumTitle: state.skyPhase,
            MPNowPlayingInfoPropertyMediaType: MPNowPlayingInfoMediaType.audio.rawValue,
            MPNowPlayingInfoPropertyPlaybackRate: state.isPlaying && (state.isLiveStream || state.timerRunning) ? 1.0 : 0.0,
            MPNowPlayingInfoPropertyDefaultPlaybackRate: 1.0,
        ]

        if state.isLiveStream {
            // Native Apple LIVE badge — zero looping scrubber bar!
            info[MPNowPlayingInfoPropertyIsLiveStream] = true
        } else {
            let total = max(1, state.timerTotalSec)
            let elapsed = min(total, max(0, total - state.timerRemainingSec))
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

        let commands = MPRemoteCommandCenter.shared()
        commands.nextTrackCommand.isEnabled = state.mode != "pure"
    }

    func clear() {
        let center = MPNowPlayingInfoCenter.default()
        center.nowPlayingInfo = nil
        center.playbackState = .stopped
    }

    private func artistLine(for state: SoneState) -> String {
        if !state.isLiveStream && !state.formattedTime.isEmpty {
            let prefix = state.timerMode == "pomodoro"
                ? (state.timerPhase == "break" ? "Break" : "Pomodoro")
                : "Session"
            return "\(prefix)  \(state.formattedTime)  —  \(state.modeCue)"
        }
        return state.modeCue
    }

    private func registerRemoteCommands() {
        let center = MPRemoteCommandCenter.shared()

        center.playCommand.addTarget { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self, self.isEnabled else { return }
                self.onPlay?()
            }
            return .success
        }

        center.pauseCommand.addTarget { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self, self.isEnabled else { return }
                self.onPause?()
            }
            return .success
        }

        center.togglePlayPauseCommand.addTarget { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self, self.isEnabled else { return }
                let now = ProcessInfo.processInfo.systemUptime
                guard now - self.lastRemoteToggleAt > 0.3 else { return }
                self.lastRemoteToggleAt = now
                self.onTogglePlay?()
            }
            return .success
        }

        center.nextTrackCommand.addTarget { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self, self.isEnabled else { return }
                self.onNextVariation?()
            }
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

    /// Renders Sone's circular timepiece-sine emblem on the live circadian cotton paper tone
    /// so Lock Screen artwork adapts automatically from Morning through Moonlit night.
    private func renderCircadianEmblem(
        paper: UIColor,
        ink: UIColor,
        accent: UIColor,
        rust: UIColor
    ) -> UIImage {
        let size = CGSize(width: 600, height: 600)
        let renderer = UIGraphicsImageRenderer(size: size)
        return renderer.image { context in
            let cg = context.cgContext
            let rect = CGRect(origin: .zero, size: size)
            let center = CGPoint(x: size.width * 0.5, y: size.height * 0.5)

            // Cotton paper fill
            cg.setFillColor(paper.cgColor)
            cg.fill(rect)

            // Outer timepiece circle
            let outerR: CGFloat = 196
            cg.setStrokeColor(ink.withAlphaComponent(0.24).cgColor)
            cg.setLineWidth(3.0)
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
            cg.setLineWidth(2.4)
            cg.setLineDash(phase: 0, lengths: [4.5, 9.5])
            cg.strokeEllipse(in: CGRect(
                x: center.x - innerR,
                y: center.y - innerR,
                width: innerR * 2,
                height: innerR * 2
            ))
            cg.restoreGState()

            // Vermilion 12-o'clock timepiece bead
            let beadR: CGFloat = 9.5
            cg.setFillColor(rust.withAlphaComponent(0.92).cgColor)
            cg.fillEllipse(in: CGRect(
                x: center.x - beadR,
                y: center.y - outerR - beadR,
                width: beadR * 2,
                height: beadR * 2
            ))

            // Secondary capillary sine wave
            let waveHalfW: CGFloat = 190
            let secondary = CGMutablePath()
            for step in 0...160 {
                let u = CGFloat(step) / 160.0
                let x = center.x - waveHalfW + u * waveHalfW * 2
                let env = sin(u * .pi)
                let y = center.y + sin(u * .pi * 2.5 + 0.55) * 44 * env
                if step == 0 {
                    secondary.move(to: CGPoint(x: x, y: y))
                } else {
                    secondary.addLine(to: CGPoint(x: x, y: y))
                }
            }
            cg.setStrokeColor(accent.withAlphaComponent(0.22).cgColor)
            cg.setLineWidth(7.5)
            cg.setLineCap(.round)
            cg.addPath(secondary)
            cg.strokePath()

            // Primary signature damped-sine wave
            let primary = CGMutablePath()
            for step in 0...160 {
                let u = CGFloat(step) / 160.0
                let x = center.x - waveHalfW + u * waveHalfW * 2
                let env = sin(u * .pi)
                let y = center.y + sin(u * .pi * 3.0) * 86 * env
                if step == 0 {
                    primary.move(to: CGPoint(x: x, y: y))
                } else {
                    primary.addLine(to: CGPoint(x: x, y: y))
                }
            }
            cg.setStrokeColor(ink.withAlphaComponent(0.90).cgColor)
            cg.setLineWidth(11.5)
            cg.setLineCap(.round)
            cg.addPath(primary)
            cg.strokePath()
        }
    }
}
