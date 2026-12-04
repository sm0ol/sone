export type MentalMode = 'focus' | 'adhd-beta' | 'adhd-gamma' | 'relax';

export type SoundSourceMode = 'ambient' | 'lofi' | 'hybrid';

export type TimerMode = 'countdown' | 'pomodoro' | 'infinite';

export type BinauralBand = 'delta' | 'theta' | 'alpha' | 'beta' | 'gamma';

export type BinauralToneStyle = 'pure' | 'velvet';

export type UiFoleyKind = 'mode' | 'toggle' | 'skip' | 'stamp';

export interface PressingTrack {
  id: string;
  title: string;
  edition?: string;
  mode: MentalMode;
  genre: 'ambient' | 'lofi';
  url: string;
  rootHz?: number;
  bpm?: number;
  license: string;
  attribution?: string;
}

export type SessionArcPhase = 'idle' | 'entry' | 'sustain' | 'landing';

export interface SessionArcState {
  active: boolean;
  phase: SessionArcPhase;
  phaseLabel: string;
  progress: number;
  currentBeatHz: number;
  targetBeatHz: number;
  entryBeatHz: number;
}

export interface ModeMeta {
  name: string;
  cue: string;
  shortCue: string;
}

export const MODE_META: Record<MentalMode, ModeMeta> = {
  focus: {
    name: 'Steady',
    cue: 'Deep sustained work',
    shortCue: 'Sustained focus',
  },
  'adhd-beta': {
    name: 'Pulse',
    cue: 'Rhythmic kinetic drive',
    shortCue: 'Kinetic drive',
  },
  'adhd-gamma': {
    name: 'Lucid',
    cue: 'Crisp high-clarity alertness',
    shortCue: 'Crisp clarity',
  },
  relax: {
    name: 'Drift',
    cue: 'Unhurried calm & reset',
    shortCue: 'Calm reset',
  },
};

export interface BinauralConfig {
  enabled: boolean;
  /** Beat difference in Hz between Left and Right ears (1 - 45 Hz) */
  beatHz: number;
  /** Center carrier frequency in Hz when harmonicLock is false (100 - 350 Hz) */
  carrierHz: number;
  /** Lock carrier frequency harmonically to the active music root note */
  harmonicLock: boolean;
  /** Binaural tone texture: 'velvet' adds soft sub-warmth & breathing, 'pure' is raw clinical sine */
  toneStyle: BinauralToneStyle;
  /** Binaural layer volume 0 - 1 */
  volume: number;
}

export interface NeuralDspConfig {
  enabled: boolean;
  /** Amplitude modulation frequency in Hz (1 - 40 Hz) */
  modRateHz: number;
  /** Neural Effect Level (NEL) depth 0 - 1 (0% to 100%) */
  depth: number;
  /** Subtle stereo phase offset / spatial drift */
  spatialMotion: boolean;
}

export interface NoiseMixerConfig {
  brown: number; // 0 - 1 (ADHD favorite warm noise floor)
  pink: number; // 0 - 1
  rain: number; // 0 - 1
  vinyl: number; // 0 - 1
}

export interface MusicConfig {
  source: SoundSourceMode;
  /** When source === 'hybrid', 0 = full Ambient, 1 = full Lo-Fi */
  hybridBalance: number;
  /** Music bus volume 0 - 1 */
  volume: number;
  /** Lo-Fi BPM (64 - 92) */
  bpm: number;
  /** Low-pass warmth filter 0 (dark/warm) - 1 (bright/open) */
  brightness: number;
  /** Musical key index (0 = C minor, 1 = D minor, 2 = F major, 3 = G minor) */
  keyIndex: number;
}

export interface AudioMixConfig {
  mode: MentalMode;
  masterVolume: number; // 0 - 1
  music: MusicConfig;
  binaural: BinauralConfig;
  neural: NeuralDspConfig;
  noise: NoiseMixerConfig;
}

export interface SavedPreset {
  id: string;
  name: string;
  favorite: boolean;
  createdAt: number;
  updatedAt: number;
  config: AudioMixConfig;
}

export interface FocusSessionRecord {
  id?: number;
  mode: MentalMode;
  source: SoundSourceMode;
  binauralHz: number;
  startedAt: number;
  endedAt: number;
  durationSec: number;
  completed: boolean;
  /** Unique 32-bit entropy seed for this session's organic ink stamp */
  stampSeed?: number;
  /** 24 normalized [-1, 1] wave samples captured at session completion */
  waveSignature?: number[];
  /** Timer mode active during this session */
  timerMode?: TimerMode;
  /** Ordinal completed session count assigned at completion */
  cycleNumber?: number;
}

export interface AudioTelemetry {
  isPlaying: boolean;
  leftEarHz: number;
  rightEarHz: number;
  activeCarrierHz: number;
  activeBeatHz: number;
  musicalRootHz: number;
  currentChordName: string;
  sampleKitLoaded: boolean;
  macroPhaseLabel: string;
  sessionArc: SessionArcState;
  leftAnalyser: AnalyserNode | null;
  rightAnalyser: AnalyserNode | null;
  masterAnalyser: AnalyserNode | null;
}

export const MODE_PRESETS: Record<MentalMode, AudioMixConfig> = {
  focus: {
    mode: 'focus',
    masterVolume: 0.78,
    music: {
      source: 'hybrid',
      hybridBalance: 0.55,
      volume: 0.72,
      bpm: 74,
      brightness: 0.58,
      keyIndex: 0,
    },
    binaural: {
      enabled: true,
      beatHz: 14,
      carrierHz: 196,
      harmonicLock: true,
      toneStyle: 'velvet',
      volume: 0.34,
    },
    neural: {
      enabled: true,
      modRateHz: 14,
      depth: 0.42,
      spatialMotion: true,
    },
    noise: {
      brown: 0.12,
      pink: 0,
      rain: 0.14,
      vinyl: 0.18,
    },
  },
  'adhd-beta': {
    mode: 'adhd-beta',
    masterVolume: 0.8,
    music: {
      source: 'lofi',
      hybridBalance: 0.8,
      volume: 0.74,
      bpm: 80,
      brightness: 0.68,
      keyIndex: 1,
    },
    binaural: {
      enabled: true,
      beatHz: 18,
      carrierHz: 220,
      harmonicLock: true,
      toneStyle: 'velvet',
      volume: 0.42,
    },
    neural: {
      enabled: true,
      modRateHz: 18,
      depth: 0.72,
      spatialMotion: true,
    },
    noise: {
      brown: 0.28,
      pink: 0,
      rain: 0.08,
      vinyl: 0.2,
    },
  },
  'adhd-gamma': {
    mode: 'adhd-gamma',
    masterVolume: 0.8,
    music: {
      source: 'hybrid',
      hybridBalance: 0.35,
      volume: 0.68,
      bpm: 84,
      brightness: 0.72,
      keyIndex: 2,
    },
    binaural: {
      enabled: true,
      beatHz: 40,
      carrierHz: 200,
      harmonicLock: true,
      toneStyle: 'velvet',
      volume: 0.4,
    },
    neural: {
      enabled: true,
      modRateHz: 20,
      depth: 0.78,
      spatialMotion: true,
    },
    noise: {
      brown: 0.24,
      pink: 0.08,
      rain: 0,
      vinyl: 0.1,
    },
  },
  relax: {
    mode: 'relax',
    masterVolume: 0.72,
    music: {
      source: 'ambient',
      hybridBalance: 0.1,
      volume: 0.76,
      bpm: 66,
      brightness: 0.38,
      keyIndex: 3,
    },
    binaural: {
      enabled: true,
      beatHz: 8,
      carrierHz: 174,
      harmonicLock: true,
      toneStyle: 'velvet',
      volume: 0.32,
    },
    neural: {
      enabled: true,
      modRateHz: 6,
      depth: 0.28,
      spatialMotion: true,
    },
    noise: {
      brown: 0.08,
      pink: 0.12,
      rain: 0.26,
      vinyl: 0.06,
    },
  },
};

export function getBinauralBand(hz: number): {
  band: BinauralBand;
  label: string;
  description: string;
} {
  if (hz < 4) {
    return { band: 'delta', label: 'DELTA', description: 'Deep rest & recovery' };
  }
  if (hz < 8) {
    return { band: 'theta', label: 'THETA', description: 'Calm creative drift' };
  }
  if (hz < 12) {
    return { band: 'alpha', label: 'ALPHA', description: 'Relaxed flow state' };
  }
  if (hz < 30) {
    return { band: 'beta', label: 'BETA', description: 'Sustained focus & ADHD drive' };
  }
  return { band: 'gamma', label: 'GAMMA', description: 'Peak alertness & high-stim ADHD' };
}
