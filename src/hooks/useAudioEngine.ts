import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type SetStateAction,
} from 'react';
import { audioEngine } from '../audio/engine';
import { cloneMixConfig } from '../storage/db';
import {
  getBinauralBand,
  MODE_META,
  MODE_PRESETS,
  type AudioMixConfig,
  type AudioTelemetry,
  type MentalMode,
  type SoundSourceMode,
} from '../types/audio';

const SOURCE_LABELS: Record<SoundSourceMode, string> = {
  ambient: 'Generative Ambient',
  lofi: 'Warm Lo-Fi',
  hybrid: 'Ambient + Lo-Fi Hybrid',
};

export interface UseAudioEngineResult {
  config: AudioMixConfig;
  telemetry: AudioTelemetry;
  isPlaying: boolean;
  neuralBypass: boolean;
  setNeuralBypass: (bypassed: boolean) => void;
  setSessionArcProgress: (
    progress: number | null,
    totalDurationSec: number,
  ) => void;
  setMediaArtwork: (dataUrl: string | null) => void;
  togglePlay: () => Promise<void>;
  start: () => Promise<void>;
  stop: () => void;
  setConfig: (next: SetStateAction<AudioMixConfig>) => void;
  applyMode: (mode: MentalMode) => void;
  nextVariation: () => void;
  triggerChime: (kind?: 'focus-end' | 'break-end') => void;
}

export function useAudioEngine(
  initialConfig: AudioMixConfig,
  onConfigChange?: (config: AudioMixConfig) => void,
  artworkUrl?: string | null,
): UseAudioEngineResult {
  const [config, setConfigState] = useState<AudioMixConfig>(() =>
    cloneMixConfig(initialConfig),
  );
  const [telemetry, setTelemetry] = useState<AudioTelemetry>(() =>
    audioEngine.getTelemetry(),
  );
  const [neuralBypass, setNeuralBypassState] = useState<boolean>(false);
  const [manualArtworkUrl, setManualArtworkUrl] = useState<string | null>(null);

  const configRef = useRef<AudioMixConfig>(config);
  const onConfigChangeRef = useRef(onConfigChange);
  const lastInitialJsonRef = useRef<string>(JSON.stringify(initialConfig));
  const isPlayingRef = useRef<boolean>(telemetry.isPlaying);
  const neuralBypassRef = useRef<boolean>(false);
  const startingRef = useRef<boolean>(false);

  useEffect(() => {
    onConfigChangeRef.current = onConfigChange;
  }, [onConfigChange]);

  useEffect(() => {
    isPlayingRef.current = telemetry.isPlaying;
  }, [telemetry.isPlaying]);

  // Hydrate when initialConfig updates externally (e.g. async IndexedDB load)
  useEffect(() => {
    const incomingJson = JSON.stringify(initialConfig);
    if (incomingJson === lastInitialJsonRef.current) {
      return;
    }
    lastInitialJsonRef.current = incomingJson;

    const currentJson = JSON.stringify(configRef.current);
    if (incomingJson === currentJson) {
      return;
    }

    const cloned = cloneMixConfig(initialConfig);
    configRef.current = cloned;
    setConfigState(cloned);
    audioEngine.updateConfig(cloned);
  }, [initialConfig]);

  // Subscribe to live engine telemetry
  useEffect(() => {
    setTelemetry(audioEngine.getTelemetry());
    const unsubscribe = audioEngine.subscribeTelemetry(
      (nextTelemetry: AudioTelemetry) => {
        isPlayingRef.current = nextTelemetry.isPlaying;
        setTelemetry(nextTelemetry);
      },
    );
    return unsubscribe;
  }, []);

  // Sync engine configuration smoothly on every config change
  useEffect(() => {
    configRef.current = config;
    audioEngine.updateConfig(config);
  }, [config]);

  const setConfig = useCallback((next: SetStateAction<AudioMixConfig>) => {
    const resolved =
      typeof next === 'function' ? next(configRef.current) : next;
    const cloned = cloneMixConfig(resolved);
    configRef.current = cloned;
    lastInitialJsonRef.current = JSON.stringify(cloned);
    setConfigState(cloned);
    audioEngine.updateConfig(cloned);
    onConfigChangeRef.current?.(cloned);
  }, []);

  const applyMode = useCallback(
    (mode: MentalMode) => {
      const preset = cloneMixConfig(MODE_PRESETS[mode]);
      preset.masterVolume = configRef.current.masterVolume;
      setConfig(preset);
    },
    [setConfig],
  );

  const setNeuralBypass = useCallback((bypassed: boolean) => {
    neuralBypassRef.current = bypassed;
    setNeuralBypassState(bypassed);
    audioEngine.setNeuralBypass(bypassed);
  }, []);

  const setSessionArcProgress = useCallback(
    (progress: number | null, totalDurationSec: number) => {
      audioEngine.setSessionArcProgress(progress, totalDurationSec);
    },
    [],
  );

  const setMediaArtwork = useCallback((dataUrl: string | null) => {
    setManualArtworkUrl((prev) => (prev === dataUrl ? prev : dataUrl));
  }, []);

  const start = useCallback(async () => {
    if (startingRef.current || isPlayingRef.current) {
      return;
    }
    startingRef.current = true;
    try {
      await audioEngine.start(configRef.current);
      audioEngine.setNeuralBypass(neuralBypassRef.current);
      const latest = audioEngine.getTelemetry();
      isPlayingRef.current = latest.isPlaying;
      setTelemetry(latest);
    } finally {
      startingRef.current = false;
    }
  }, []);

  const stop = useCallback(() => {
    audioEngine.stop();
    const latest = audioEngine.getTelemetry();
    isPlayingRef.current = latest.isPlaying;
    setTelemetry(latest);
  }, []);

  const togglePlay = useCallback(async () => {
    if (isPlayingRef.current) {
      stop();
    } else {
      await start();
    }
  }, [start, stop]);

  const nextVariation = useCallback(() => {
    audioEngine.nextVariation();
  }, []);

  const triggerChime = useCallback((kind?: 'focus-end' | 'break-end') => {
    audioEngine.triggerChime(kind);
  }, []);

  // Wire OS media keys & Now Playing metadata (macOS/Windows/Mobile)
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
      return;
    }

    const mediaSession = navigator.mediaSession;
    const setHandlerSafe = (
      action: MediaSessionAction,
      handler: MediaSessionActionHandler | null,
    ) => {
      try {
        mediaSession.setActionHandler(action, handler);
      } catch {
        // Some browsers do not support all MediaSession actions.
      }
    };

    setHandlerSafe('play', () => {
      void start();
    });
    setHandlerSafe('pause', () => {
      stop();
    });
    setHandlerSafe('stop', () => {
      stop();
    });
    setHandlerSafe('nexttrack', () => {
      nextVariation();
    });

    return () => {
      setHandlerSafe('play', null);
      setHandlerSafe('pause', null);
      setHandlerSafe('stop', null);
      setHandlerSafe('nexttrack', null);
    };
  }, [start, stop, nextVariation]);

  const activeArtworkUrl = artworkUrl ?? manualArtworkUrl;

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
      return;
    }

    const mediaSession = navigator.mediaSession;
    mediaSession.playbackState = telemetry.isPlaying ? 'playing' : 'paused';

    if (typeof MediaMetadata !== 'undefined') {
      const modeLabel = MODE_META[config.mode].name;
      const sourceLabel = SOURCE_LABELS[config.music.source];
      const beatLabel = config.binaural.enabled
        ? `${config.binaural.beatHz} Hz ${getBinauralBand(config.binaural.beatHz).label}`
        : 'Pure Soundscape';
      const chordSuffix = telemetry.currentChordName
        ? ` — ${telemetry.currentChordName}`
        : '';

      mediaSession.metadata = new MediaMetadata({
        title: `${modeLabel} — ${beatLabel}`,
        artist: 'Sone',
        album: `${sourceLabel}${chordSuffix}`,
        artwork: activeArtworkUrl
          ? [{ src: activeArtworkUrl, sizes: '512x512', type: 'image/png' }]
          : [],
      });
    }
  }, [
    config.mode,
    config.music.source,
    config.binaural.enabled,
    config.binaural.beatHz,
    telemetry.isPlaying,
    telemetry.currentChordName,
    activeArtworkUrl,
  ]);

  return {
    config,
    telemetry,
    isPlaying: telemetry.isPlaying,
    neuralBypass,
    setNeuralBypass,
    setSessionArcProgress,
    setMediaArtwork,
    togglePlay,
    start,
    stop,
    setConfig,
    applyMode,
    nextVariation,
    triggerChime,
  };
}
