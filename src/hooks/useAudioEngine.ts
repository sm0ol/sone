import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type SetStateAction,
} from 'react';
import { audioEngine } from '../audio/engine';
import { cloneMixConfig, type ModeConfigMap } from '../storage/db';
import {
  MODE_META,
  MODE_PRESETS,
  limitMixSounds,
  type AudioMixConfig,
  type AudioOutputRoute,
  type AudioTelemetry,
  type MentalMode,
  type SoundSourceMode,
  type TimerMode,
} from '../types/audio';

const SOURCE_LABELS: Record<SoundSourceMode, string> = {
  ambient: 'Generative Ambient',
  lofi: 'Warm Lo-Fi',
  hybrid: 'Ambient + Lo-Fi Hybrid',
};

const MODE_CYCLE_ORDER: readonly MentalMode[] = [
  'pure',
  'relax',
  'focus',
  'adhd-beta',
  'adhd-gamma',
];

export interface MediaTimerSnapshot {
  mode: TimerMode;
  phase: 'work' | 'break';
  isRunning: boolean;
  totalSec: number;
  remainingSec: number;
}

export interface UseAudioEngineResult {
  config: AudioMixConfig;
  telemetry: AudioTelemetry;
  isPlaying: boolean;
  neuralBypass: boolean;
  setNeuralBypass: (bypassed: boolean) => void;
  setSessionArcProgress: (
    progress: number | null,
    totalDurationSec: number,
    sleepDescent?: boolean,
  ) => void;
  setSleepFadeGain: (multiplier: number, remainingSec: number, windowSec: number) => void;
  setMasterWarmth: (tilt: number) => void;
  setAudioOutputRoute: (route: AudioOutputRoute) => void;
  setMediaArtwork: (dataUrl: string | null) => void;
  setMediaTimerState: (snapshot: MediaTimerSnapshot | null) => void;
  togglePlay: () => Promise<void>;
  start: () => Promise<void>;
  stop: () => void;
  setConfig: (next: SetStateAction<AudioMixConfig>) => void;
  previewMix: (original: AudioMixConfig | null) => void;
  applyMode: (mode: MentalMode) => void;
  applyModePack: (
    configs: Record<MentalMode, AudioMixConfig>,
    activeMode: MentalMode,
  ) => void;
  resetMode: (mode: MentalMode) => void;
  nextVariation: () => void;
  triggerChime: (kind?: 'focus-end' | 'break-end') => void;
}

function sameMediaTimerSnapshot(
  a: MediaTimerSnapshot | null,
  b: MediaTimerSnapshot | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.mode === b.mode &&
    a.phase === b.phase &&
    a.isRunning === b.isRunning &&
    a.totalSec === b.totalSec &&
    a.remainingSec === b.remainingSec
  );
}

function syncMediaPositionState(
  snapshot: MediaTimerSnapshot | null,
  isPlaying: boolean,
): void {
  if (
    typeof navigator === 'undefined' ||
    !('mediaSession' in navigator) ||
    typeof navigator.mediaSession.setPositionState !== 'function'
  ) {
    return;
  }

  const mediaSession = navigator.mediaSession;
  const hasFiniteActiveTimer = Boolean(
    snapshot &&
      snapshot.isRunning &&
      snapshot.mode !== 'infinite' &&
      snapshot.totalSec > 0,
  );
  const hasPausedFiniteTimer = Boolean(
    !isPlaying &&
      snapshot &&
      snapshot.mode !== 'infinite' &&
      snapshot.totalSec > 0 &&
      snapshot.remainingSec < snapshot.totalSec,
  );

  if (snapshot && (hasFiniteActiveTimer || hasPausedFiniteTimer)) {
    const duration = snapshot.totalSec;
    const position = Math.min(
      duration,
      Math.max(0, duration - snapshot.remainingSec),
    );
    try {
      mediaSession.setPositionState({
        duration,
        playbackRate: isPlaying && hasFiniteActiveTimer ? 1 : 0,
        position,
      });
    } catch {
      // Ignore browser-specific MediaSession position errors
    }
    return;
  }

  // Infinite / Pure / held / paused stream: assert LIVE (`duration: Infinity`) so iOS Lock Screen
  // & Dynamic Island never fall back to the underlying silent keep-alive WAV clip duration.
  try {
    mediaSession.setPositionState({
      duration: Infinity,
      playbackRate: isPlaying ? 1 : 0,
      position: 0,
    });
  } catch {
    try {
      mediaSession.setPositionState();
    } catch {
      // Ignore browser-specific MediaSession clear errors
    }
  }
}

export function useAudioEngine(
  initialConfig: AudioMixConfig,
  onConfigChange?: (config: AudioMixConfig) => void,
  savedModeConfigs?: ModeConfigMap,
  artworkUrl?: string | null,
  suppressMediaSession = false,
): UseAudioEngineResult {
  const [config, setConfigState] = useState<AudioMixConfig>(() =>
    cloneMixConfig(limitMixSounds(initialConfig)),
  );
  const [telemetry, setTelemetry] = useState<AudioTelemetry>(() =>
    audioEngine.getTelemetry(),
  );
  const [neuralBypass, setNeuralBypassState] = useState<boolean>(false);
  const [manualArtworkUrl, setManualArtworkUrl] = useState<string | null>(null);
  // The timer snapshot lives in a ref so the 1 Hz tick does not re-render the app.
  // Only the Pomodoro phase is state, because MediaMetadata reads it.
  const [activePomodoroPhase, setActivePomodoroPhase] = useState<
    'work' | 'break' | null
  >(null);

  const configRef = useRef<AudioMixConfig>(config);
  const onConfigChangeRef = useRef(onConfigChange);
  const savedModeConfigsRef = useRef<ModeConfigMap | undefined>(
    savedModeConfigs,
  );
  const sessionModeCacheRef = useRef<ModeConfigMap>({});
  const resetModesRef = useRef<Set<MentalMode>>(new Set());
  const lastInitialJsonRef = useRef<string>(JSON.stringify(initialConfig));
  const isPlayingRef = useRef<boolean>(telemetry.isPlaying);
  const neuralBypassRef = useRef<boolean>(false);
  const startingRef = useRef<boolean>(false);
  const mediaTimerRef = useRef<MediaTimerSnapshot | null>(null);
  const pomodoroPhaseRef = useRef<'work' | 'break' | null>(null);
  const suppressMediaSessionRef = useRef<boolean>(suppressMediaSession);
  suppressMediaSessionRef.current = suppressMediaSession;
  const appliedConfigRef = useRef<AudioMixConfig | null>(null);

  const applyEngineConfig = useCallback((next: AudioMixConfig) => {
    appliedConfigRef.current = next;
    audioEngine.updateConfig(next);
  }, []);

  useEffect(() => {
    onConfigChangeRef.current = onConfigChange;
  }, [onConfigChange]);

  useEffect(() => {
    savedModeConfigsRef.current = savedModeConfigs;
    if (!savedModeConfigs) return;
    for (const mode of MODE_CYCLE_ORDER) {
      const hydrated = savedModeConfigs[mode];
      if (
        hydrated &&
        !sessionModeCacheRef.current[mode] &&
        !resetModesRef.current.has(mode)
      ) {
        sessionModeCacheRef.current[mode] = cloneMixConfig(hydrated);
      }
    }
  }, [savedModeConfigs]);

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

    const cloned = cloneMixConfig(limitMixSounds(initialConfig));
    configRef.current = cloned;
    sessionModeCacheRef.current[cloned.mode] = cloned;
    setConfigState(cloned);
    applyEngineConfig(cloned);
  }, [initialConfig, applyEngineConfig]);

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

  // Push any config the engine does not have yet (initial mount). `setConfig` and
  // hydration apply synchronously, so their commits are skipped here.
  useEffect(() => {
    configRef.current = config;
    if (appliedConfigRef.current === config) return;
    applyEngineConfig(config);
  }, [config, applyEngineConfig]);

  const setConfig = useCallback((next: SetStateAction<AudioMixConfig>) => {
    const resolved =
      typeof next === 'function' ? next(configRef.current) : next;
    const cloned = cloneMixConfig(limitMixSounds(resolved));
    configRef.current = cloned;
    resetModesRef.current.delete(cloned.mode);
    sessionModeCacheRef.current[cloned.mode] = cloned;
    lastInitialJsonRef.current = JSON.stringify(cloned);
    setConfigState(cloned);
    applyEngineConfig(cloned);
    onConfigChangeRef.current?.(cloned);
  }, [applyEngineConfig]);

  // Audition only. Keep persistence, mode memory, sharing and device volume
  // on the live edit, including when a session changes modes during a hold.
  const previewMix = useCallback((original: AudioMixConfig | null) => {
    const current = configRef.current;
    audioEngine.updateConfig(original && original.mode === current.mode
      ? { ...original, masterVolume: current.masterVolume }
      : current);
  }, []);

  const applyMode = useCallback(
    (mode: MentalMode) => {
      const prev = configRef.current;
      sessionModeCacheRef.current[prev.mode] = cloneMixConfig(prev);

      const remembered =
        sessionModeCacheRef.current[mode] ??
        (resetModesRef.current.has(mode)
          ? undefined
          : savedModeConfigsRef.current?.[mode]);

      const next = cloneMixConfig(remembered ?? MODE_PRESETS[mode]);
      next.masterVolume = prev.masterVolume;
      setConfig(next);
    },
    [setConfig],
  );

  const applyModePack = useCallback(
    (configs: Record<MentalMode, AudioMixConfig>, activeMode: MentalMode) => {
      const currentVol = configRef.current.masterVolume;
      const nextCache: Partial<Record<MentalMode, AudioMixConfig>> = {};
      for (const mode of MODE_CYCLE_ORDER) {
        const entry = configs[mode];
        if (entry) {
          const cloned = cloneMixConfig(limitMixSounds(entry));
          cloned.masterVolume = currentVol;
          nextCache[mode] = cloned;
        }
      }
      sessionModeCacheRef.current = nextCache;
      resetModesRef.current.clear();
      const target = nextCache[activeMode] ?? cloneMixConfig(MODE_PRESETS[activeMode]);
      target.masterVolume = currentVol;
      configRef.current = target;
      lastInitialJsonRef.current = JSON.stringify(target);
      setConfigState(target);
      applyEngineConfig(target);
    },
    [applyEngineConfig],
  );

  const resetMode = useCallback(
    (mode: MentalMode) => {
      delete sessionModeCacheRef.current[mode];
      resetModesRef.current.add(mode);
      if (mode === configRef.current.mode) {
        const next = cloneMixConfig(MODE_PRESETS[mode]);
        next.masterVolume = configRef.current.masterVolume;
        setConfig(next);
      }
    },
    [setConfig],
  );

  const setNeuralBypass = useCallback((bypassed: boolean) => {
    neuralBypassRef.current = bypassed;
    setNeuralBypassState(bypassed);
    audioEngine.setNeuralBypass(bypassed);
  }, []);

  const setSessionArcProgress = useCallback(
    (progress: number | null, totalDurationSec: number, sleepDescent = false) => {
      audioEngine.setSessionArcProgress(progress, totalDurationSec, sleepDescent);
    },
    [],
  );

  const setSleepFadeGain = useCallback((multiplier: number, remainingSec: number, windowSec: number) => {
    audioEngine.setSleepFadeGain(multiplier, remainingSec, windowSec);
  }, []);

  const setMasterWarmth = useCallback((tilt: number) => {
    audioEngine.setMasterWarmth(tilt);
  }, []);

  const setAudioOutputRoute = useCallback((route: AudioOutputRoute) => {
    audioEngine.setAudioOutputRoute(route);
  }, []);

  const setMediaArtwork = useCallback((dataUrl: string | null) => {
    setManualArtworkUrl((prev) => (prev === dataUrl ? prev : dataUrl));
  }, []);

  const setMediaTimerState = useCallback(
    (snapshot: MediaTimerSnapshot | null) => {
      if (sameMediaTimerSnapshot(mediaTimerRef.current, snapshot)) {
        return;
      }
      const next = snapshot ? { ...snapshot } : null;
      mediaTimerRef.current = next;
      const phase =
        next?.isRunning && next.mode === 'pomodoro' ? next.phase : null;
      if (phase !== pomodoroPhaseRef.current) {
        pomodoroPhaseRef.current = phase;
        setActivePomodoroPhase(phase);
      }
      if (!suppressMediaSessionRef.current) {
        syncMediaPositionState(next, isPlayingRef.current);
      }
    },
    [],
  );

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

  // Wire OS media keys & Lock Screen action handlers (suppressed when mixing under Spotify/other apps on iOS)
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

    if (suppressMediaSession) {
      setHandlerSafe('play', null);
      setHandlerSafe('pause', null);
      setHandlerSafe('stop', null);
      setHandlerSafe('nexttrack', null);
      setHandlerSafe('previoustrack', null);
      setHandlerSafe('seekto', null);
      setHandlerSafe('seekbackward', null);
      setHandlerSafe('seekforward', null);
      try {
        mediaSession.playbackState = 'none';
        mediaSession.metadata = null;
      } catch {
        // Ignore
      }
      return;
    }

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
    // Cycle modes on Lock Screen / Dynamic Island << or AirPods triple-tap
    setHandlerSafe('previoustrack', () => {
      const idx = MODE_CYCLE_ORDER.indexOf(configRef.current.mode);
      const nextMode =
        MODE_CYCLE_ORDER[(idx + 1) % MODE_CYCLE_ORDER.length] ?? 'focus';
      applyMode(nextMode);
    });
    // Prevent Lock Screen scrubbing from skipping or affecting live synthesis
    setHandlerSafe('seekto', () => {
      syncMediaPositionState(mediaTimerRef.current, isPlayingRef.current);
    });
    setHandlerSafe('seekbackward', null);
    setHandlerSafe('seekforward', null);

    return () => {
      setHandlerSafe('play', null);
      setHandlerSafe('pause', null);
      setHandlerSafe('stop', null);
      setHandlerSafe('nexttrack', null);
      setHandlerSafe('previoustrack', null);
      setHandlerSafe('seekto', null);
      setHandlerSafe('seekbackward', null);
      setHandlerSafe('seekforward', null);
    };
  }, [start, stop, nextVariation, applyMode, suppressMediaSession]);

  const activeArtworkUrl = artworkUrl ?? manualArtworkUrl;

  // Keep MediaMetadata calm & stable (skipped when mixing under other apps on iOS so Spotify stays in control)
  useEffect(() => {
    if (
      suppressMediaSession ||
      typeof navigator === 'undefined' ||
      !('mediaSession' in navigator)
    ) {
      return;
    }

    const mediaSession = navigator.mediaSession;
    mediaSession.playbackState = telemetry.isPlaying ? 'playing' : 'paused';

    if (typeof MediaMetadata !== 'undefined') {
      const modeLabel = MODE_META[config.mode].name;
      const sourceLabel =
        config.mode === 'pure'
          ? 'Atmosphere Only'
          : SOURCE_LABELS[config.music.source];
      const title =
        activePomodoroPhase === 'break'
          ? `${modeLabel} — Break`
          : activePomodoroPhase === 'work'
            ? `${modeLabel} — Work`
            : modeLabel;

      const artworkSrc = activeArtworkUrl || '/pwa-512.png';
      mediaSession.metadata = new MediaMetadata({
        title,
        artist: 'Sone',
        album: sourceLabel,
        artwork: [{ src: artworkSrc, sizes: '512x512', type: 'image/png' }],
      });
    }
  }, [
    suppressMediaSession,
    config.mode,
    config.music.source,
    telemetry.isPlaying,
    activePomodoroPhase,
    activeArtworkUrl,
  ]);

  // Sync Lock Screen timer scrubber / LIVE state right after playbackState & metadata updates
  useEffect(() => {
    if (suppressMediaSession) return;
    syncMediaPositionState(mediaTimerRef.current, telemetry.isPlaying);
  }, [
    suppressMediaSession,
    activePomodoroPhase,
    telemetry.isPlaying,
    config.mode,
  ]);

  // Re-assert LIVE / timer MediaSession position whenever keep-alive clip wraps or app returns to foreground
  useEffect(() => {
    if (suppressMediaSession) return;
    const resync = (): void => {
      syncMediaPositionState(mediaTimerRef.current, isPlayingRef.current);
    };
    const unsubscribeLoop = audioEngine.subscribeKeepAliveLoop(resync);
    const handleVisibility = (): void => {
      if (document.visibilityState === 'visible') {
        resync();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility);
    }
    return () => {
      unsubscribeLoop();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility);
      }
    };
  }, [suppressMediaSession]);

  return {
    config,
    telemetry,
    isPlaying: telemetry.isPlaying,
    neuralBypass,
    setNeuralBypass,
    setSessionArcProgress,
    setSleepFadeGain,
    setMasterWarmth,
    setAudioOutputRoute,
    setMediaArtwork,
    setMediaTimerState,
    togglePlay,
    start,
    stop,
    setConfig,
    previewMix,
    applyMode,
    applyModePack,
    resetMode,
    nextVariation,
    triggerChime,
  };
}
