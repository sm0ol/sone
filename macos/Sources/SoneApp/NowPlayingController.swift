import Foundation
import MediaPlayer

/// Connects Sone directly to macOS Control Center Now Playing and hardware media keys
/// (`F8` Play/Pause, `F9` Next Variation, `F7` Previous Mode), even when minimized to the Menu Bar.
@MainActor
final class NowPlayingController {
    private weak var engine: SoneWebEngine?
    private weak var state: SoneState?
    private var lastMetadata: (String, String, Bool)?

    init(state: SoneState, engine: SoneWebEngine) {
        self.state = state
        self.engine = engine
        setupRemoteCommands()
    }

    private func setupRemoteCommands() {
        let center = MPRemoteCommandCenter.shared()

        center.playCommand.isEnabled = true
        center.playCommand.addTarget { [weak self] _ in
            Task { @MainActor in self?.engine?.play() }
            return .success
        }

        center.pauseCommand.isEnabled = true
        center.pauseCommand.addTarget { [weak self] _ in
            Task { @MainActor in self?.engine?.pause() }
            return .success
        }

        center.togglePlayPauseCommand.isEnabled = true
        center.togglePlayPauseCommand.addTarget { [weak self] _ in
            Task { @MainActor in self?.engine?.togglePlay() }
            return .success
        }

        center.nextTrackCommand.isEnabled = true
        center.nextTrackCommand.addTarget { [weak self] _ in
            Task { @MainActor in self?.engine?.nextVariation() }
            return .success
        }

        center.previousTrackCommand.isEnabled = true
        center.previousTrackCommand.addTarget { [weak self] _ in
            Task { @MainActor in
                guard let self, let state = self.state else { return }
                let all = SoneMode.allCases
                if let idx = all.firstIndex(of: state.mode) {
                    let prevIdx = (idx - 1 + all.count) % all.count
                    self.engine?.setMode(all[prevIdx])
                }
            }
            return .success
        }
    }

    func syncMetadata() {
        guard let state else { return }
        let title = state.isTimedActive ? "\(state.modeName) — \(state.formattedTime)" : state.modeName
        let albumTitle = state.mode == .pure ? "Atmosphere Only" : state.modeCue
        let metadata = (title, albumTitle, state.isPlaying)
        if let lastMetadata, metadata == lastMetadata { return }
        lastMetadata = metadata

        let center = MPNowPlayingInfoCenter.default()
        center.nowPlayingInfo = [
            MPMediaItemPropertyTitle: title,
            MPMediaItemPropertyArtist: "Sone",
            MPMediaItemPropertyAlbumTitle: albumTitle,
            MPNowPlayingInfoPropertyPlaybackRate: state.isPlaying ? 1.0 : 0.0,
        ]
        center.playbackState = state.isPlaying ? .playing : .paused
    }
}
