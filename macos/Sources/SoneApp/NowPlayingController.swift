import SoneAudioHost
import AppKit
import Foundation
import MediaPlayer

/// Connects Sone directly to macOS Control Center Now Playing and hardware media keys
/// (`F8` Play/Pause, `F9` Next Variation), even when minimized to the Menu Bar.
@MainActor
final class NowPlayingController {
    private weak var engine: SoneWebEngine?
    private weak var state: SoneState?

    private struct MetadataKey: Equatable {
        let mode: SoneMode
        let mixPrint: String?
        let isPlaying: Bool
        let timerRunning: Bool
        let skyPhase: String
        let isTimedActive: Bool
        let timerTotalSeconds: Int
        let paperBase: String
        let accentHex: String
        let rustHex: String
        let isDarkSky: Bool
    }

    private struct ArtworkKey: Equatable {
        let mode: SoneMode
        let mixPrint: String?
        let paperBase: String
        let accentHex: String
        let rustHex: String
        let isDarkSky: Bool
    }

    private var lastMetadata: MetadataKey?
    private var lastSyncDate = Date.distantPast
    private var lastSyncedElapsed = 0.0
    private var lastArtworkKey: ArtworkKey?
    private var cachedArtwork: MPMediaItemArtwork?

    init(state: SoneState, engine: SoneWebEngine) {
        self.state = state
        self.engine = engine
        setupRemoteCommands()
    }

    private func setupRemoteCommands() {
        let center = MPRemoteCommandCenter.shared()

        center.playCommand.isEnabled = true
        center.playCommand.addTarget { [weak self] _ in
            Task { @MainActor in self?.engine?.play(silent: true) }
            return .success
        }

        center.pauseCommand.isEnabled = true
        center.pauseCommand.addTarget { [weak self] _ in
            Task { @MainActor in self?.engine?.pause(silent: true) }
            return .success
        }

        center.togglePlayPauseCommand.isEnabled = true
        center.togglePlayPauseCommand.addTarget { [weak self] _ in
            Task { @MainActor in self?.engine?.togglePlay(silent: true) }
            return .success
        }

        center.nextTrackCommand.isEnabled = true
        center.nextTrackCommand.addTarget { [weak self] _ in
            guard let self else { return .commandFailed }
            if self.state?.mode == .pure { return .commandFailed }
            Task { @MainActor in self.engine?.nextVariation(silent: true) }
            return .success
        }

        // Disable Previous Track so hardware media keys never accidentally switch mental modes.
        center.previousTrackCommand.isEnabled = false
    }

    func syncMetadata() {
        guard let state else { return }

        let commandCenter = MPRemoteCommandCenter.shared()
        let nextEnabled = state.mode != .pure
        if commandCenter.nextTrackCommand.isEnabled != nextEnabled {
            commandCenter.nextTrackCommand.isEnabled = nextEnabled
        }

        let key = MetadataKey(
            mode: state.mode,
            mixPrint: state.mixPrint,
            isPlaying: state.isPlaying,
            timerRunning: state.timerRunning,
            skyPhase: state.skyPhase,
            isTimedActive: state.isTimedActive,
            timerTotalSeconds: Int(state.timerTotalSec.rounded()),
            paperBase: state.paperBase,
            accentHex: state.accentHex,
            rustHex: state.rustHex,
            isDarkSky: state.isDarkSky
        )

        let elapsed = max(0, state.timerTotalSec - state.timerRemainingSec)
        if lastMetadata == key {
            let advance = state.isPlaying && state.timerRunning ? Date().timeIntervalSince(lastSyncDate) : 0
            if !state.isTimedActive || abs(elapsed - lastSyncedElapsed - advance) < 2.5 { return }
        }
        lastMetadata = key
        lastSyncDate = Date()
        lastSyncedElapsed = elapsed

        let artKey = ArtworkKey(
            mode: state.mode,
            mixPrint: state.mixPrint,
            paperBase: state.paperBase,
            accentHex: state.accentHex,
            rustHex: state.rustHex,
            isDarkSky: state.isDarkSky
        )
        if lastArtworkKey != artKey || cachedArtwork == nil {
            lastArtworkKey = artKey
            cachedArtwork = renderCircadianArtwork(state: state)
        }

        let artist = state.mode == .pure ? "Atmosphere Only" : state.modeCue
        let albumTitle = "Sone — \(state.skyPhase)"

        var info: [String: Any] = [
            MPMediaItemPropertyTitle: state.modeName,
            MPMediaItemPropertyArtist: artist,
            MPMediaItemPropertyAlbumTitle: albumTitle,
            MPNowPlayingInfoPropertyPlaybackRate: state.isPlaying && (!state.isTimedActive || state.timerRunning) ? 1.0 : 0.0,
            MPNowPlayingInfoPropertyDefaultPlaybackRate: 1.0,
            MPNowPlayingInfoPropertyIsLiveStream: !state.isTimedActive,
        ]

        if state.isTimedActive && state.timerTotalSec > 0 {
            info[MPMediaItemPropertyPlaybackDuration] = state.timerTotalSec
            info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = elapsed
        }

        if let artwork = cachedArtwork {
            info[MPMediaItemPropertyArtwork] = artwork
        }

        let center = MPNowPlayingInfoCenter.default()
        center.nowPlayingInfo = info
        center.playbackState = state.isPlaying ? .playing : .paused
    }

    private func renderCircadianArtwork(state: SoneState) -> MPMediaItemArtwork {
        let size = NSSize(width: 600, height: 600)
        let image = makeCircadianImage(size: size, state: state)
        return MPMediaItemArtwork(boundsSize: size) { _ in image }
    }

    private func makeCircadianImage(size: NSSize, state: SoneState) -> NSImage {
        let width = Int(size.width)
        let height = Int(size.height)
        guard let ctx = CGContext(
            data: nil,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: 0,
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else {
            return NSImage(size: size)
        }

        let rect = CGRect(origin: .zero, size: size)
        let paper = NSColor(hex: state.paperBase)
        let ink = NSColor(hex: state.inkHex)
        let accent = NSColor(hex: state.accentHex)
        let rust = NSColor(hex: state.rustHex)

        // Base cotton paper
        ctx.setFillColor(paper.cgColor)
        ctx.fill(rect)

        // Subtle solar glow in upper-left
        let glowColor = state.isDarkSky
            ? NSColor(calibratedRed: 0.82, green: 0.88, blue: 0.96, alpha: 0.16)
            : NSColor(calibratedRed: 1.0, green: 0.96, blue: 0.86, alpha: 0.34)
        let clearGlow = glowColor.withAlphaComponent(0)
        if let grad = CGGradient(
            colorsSpace: CGColorSpaceCreateDeviceRGB(),
            colors: [glowColor.cgColor, clearGlow.cgColor] as CFArray,
            locations: [0.0, 1.0]
        ) {
            ctx.drawRadialGradient(
                grad,
                startCenter: CGPoint(x: size.width * 0.28, y: size.height * 0.78),
                startRadius: 10,
                endCenter: CGPoint(x: size.width * 0.32, y: size.height * 0.74),
                endRadius: size.width * 0.78,
                options: []
            )
        }

        // Tactile cotton mineral specks
        var seed: UInt64 = 90421
        func nextRand() -> Double {
            seed = seed &* 6364136223846793005 &+ 1442695040888963407
            return Double((seed >> 33) & 0xFFFFFFFF) / Double(0xFFFFFFFF)
        }
        ctx.setFillColor(ink.withAlphaComponent(0.032).cgColor)
        for _ in 0..<1100 {
            let x = nextRand() * size.width
            let y = nextRand() * size.height
            ctx.fill(CGRect(x: x, y: y, width: 1.5, height: 1.5))
        }

        let cx = size.width * 0.5
        let cy = size.height * 0.5

        // Outer alignment ring
        ctx.setStrokeColor(ink.withAlphaComponent(0.18).cgColor)
        ctx.setLineWidth(2.2)
        ctx.strokeEllipse(in: CGRect(x: cx - 196, y: cy - 196, width: 392, height: 392))

        // Inner dashed timepiece ring
        ctx.saveGState()
        ctx.setStrokeColor(accent.withAlphaComponent(0.28).cgColor)
        ctx.setLineWidth(1.8)
        ctx.setLineDash(phase: 0, lengths: [4, 8])
        ctx.strokeEllipse(in: CGRect(x: cx - 178, y: cy - 178, width: 356, height: 356))
        ctx.restoreGState()

        // Vermilion 12-o'clock chop bead
        ctx.setFillColor(rust.withAlphaComponent(0.92).cgColor)
        ctx.fillEllipse(in: CGRect(x: cx - 7, y: cy + 196 - 7, width: 14, height: 14))

        // Mode-specific capillary wave
        let cycles: Double = switch state.mode {
        case .pure: 0.5
        case .relax: 1.2
        case .focus: 2.2
        case .adhdBeta: 3.2
        case .adhdGamma: 4.5
        }
        let startX: CGFloat = 104
        let endX: CGFloat = size.width - 104
        let span = endX - startX
        let amp: CGFloat = state.mode == .pure ? 24 : 112

        let path = CGMutablePath()
        let echo = CGMutablePath()
        let impression = SoneMixPrint(state.mixPrint)
        let steps = SoneMixPrint.points - 1
        for i in 0...steps {
            let u = Double(i) / Double(steps)
            let x = startX + CGFloat(u) * span
            let env = pow(sin(u * .pi), 0.78) * (state.mode == .pure ? 1.0 : exp(-u * 0.75))
            // AppKit images have an upward Y axis.
            let fallback = CGFloat(sin(u * cycles * .pi * 2.0 - 0.15) * env) * amp
            let y = cy + (impression.map { -CGFloat($0.offset(i)) * 104 } ?? fallback)
            if let impression {
                let point = CGPoint(x: x, y: cy - CGFloat(impression.offset(i, echo: true)) * 104)
                if i == 0 { echo.move(to: point) } else { echo.addLine(to: point) }
            }
            if i == 0 {
                path.move(to: CGPoint(x: x, y: y))
            } else {
                path.addLine(to: CGPoint(x: x, y: y))
            }
        }

        ctx.setLineCap(.round)
        ctx.setLineJoin(.round)
        ctx.setStrokeColor(accent.withAlphaComponent(0.20).cgColor)
        ctx.setLineWidth(5)
        ctx.addPath(echo)
        ctx.strokePath()
        ctx.setLineWidth(15)
        ctx.addPath(path)
        ctx.strokePath()

        ctx.setStrokeColor(accent.withAlphaComponent(0.92).cgColor)
        ctx.setLineWidth(7.5)
        ctx.addPath(path)
        ctx.strokePath()

        guard let cgImage = ctx.makeImage() else { return NSImage(size: size) }
        return NSImage(cgImage: cgImage, size: size)
    }
}
