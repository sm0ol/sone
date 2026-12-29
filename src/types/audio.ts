import type { ScopeReader } from '../audio/scopeAdapter';

export type MentalMode = 'pure' | 'relax' | 'focus' | 'adhd-beta' | 'adhd-gamma';

export type SoundSourceMode = 'ambient' | 'lofi' | 'hybrid';

export type TimerMode = 'countdown' | 'pomodoro' | 'infinite';

export type BinauralBand = 'delta' | 'theta' | 'alpha' | 'beta' | 'gamma';

export type BinauralToneStyle = 'pure' | 'velvet';

export type BinauralDeliveryMode = 'auto' | 'binaural' | 'isochronic';

export type AudioOutputRoute =
  | 'auto'
  | 'headphones'
  | 'laptop'
  | 'phone'
  | 'external'
  | 'speakers';

export type ResolvedNoiseRoute = 'auto' | 'headphones' | 'laptop' | 'phone' | 'external';

export function normalizeAudioOutputRoute(raw: string | null | undefined): ResolvedNoiseRoute {
  switch (raw) {
    case 'headphones':
      return 'headphones';
    case 'laptop':
      return 'laptop';
    case 'phone':
      return 'phone';
    case 'external':
      return 'external';
    case 'speakers':
      return 'laptop';
    default:
      return 'auto';
  }
}

export function isSpeakerOutputRoute(route: AudioOutputRoute): boolean {
  return route === 'speakers' || route === 'phone' || route === 'laptop';
}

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
  pure: {
    name: 'Pure',
    cue: 'Sound without music',
    shortCue: 'Sound without music',
  },
  focus: {
    name: 'Steady',
    cue: 'Settle into focus',
    shortCue: 'Settle into focus',
  },
  'adhd-beta': {
    name: 'Pulse',
    cue: 'Find your rhythm',
    shortCue: 'Find your rhythm',
  },
  'adhd-gamma': {
    name: 'Lucid',
    cue: 'Stay sharp',
    shortCue: 'Stay sharp',
  },
  relax: {
    name: 'Drift',
    cue: 'Slow down',
    shortCue: 'Slow down',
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
  /** Entrainment delivery: 'auto' uses binaural on headphones and velvety isochronic pulses on speakers */
  deliveryMode?: BinauralDeliveryMode;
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
  /** Snap neural AM rate cleanly to musical tempo subdivision when within ±12% */
  rhythmLock?: boolean;
}

export type AtmosphereKey =
  | 'brown'
  | 'pink'
  | 'white'
  | 'rain'
  | 'vinyl'
  | 'fire'
  | 'wind'
  | 'waves'
  | 'thunder'
  | 'bowl';

export const ATMOSPHERE_KEYS: readonly AtmosphereKey[] = [
  'brown',
  'pink',
  'white',
  'rain',
  'vinyl',
  'fire',
  'wind',
  'waves',
  'thunder',
  'bowl',
];

export const DEFAULT_PINNED_ATMOSPHERES: readonly [
  AtmosphereKey,
  AtmosphereKey,
  AtmosphereKey,
] = ['brown', 'rain', 'pink'];

export interface AtmosphereMeta {
  key: AtmosphereKey;
  label: string;
  shortLabel: string;
  cue: string;
  defaultLevel: number;
}

export const ATMOSPHERE_CATALOG: Record<AtmosphereKey, AtmosphereMeta> = {
  brown: {
    key: 'brown',
    label: 'Brown',
    shortLabel: 'Brown',
    cue: 'Deep warm rumble',
    defaultLevel: 0.24,
  },
  pink: {
    key: 'pink',
    label: 'Pink',
    shortLabel: 'Pink',
    cue: 'Soft, steady rush',
    defaultLevel: 0.22,
  },
  white: {
    key: 'white',
    label: 'White',
    shortLabel: 'White',
    cue: 'Bright, even hiss',
    defaultLevel: 0.18,
  },
  rain: {
    key: 'rain',
    label: 'Rain',
    shortLabel: 'Rain',
    cue: 'Rain against glass',
    defaultLevel: 0.24,
  },
  vinyl: {
    key: 'vinyl',
    label: 'Vinyl',
    shortLabel: 'Vinyl',
    cue: 'Soft record crackle',
    defaultLevel: 0.2,
  },
  fire: {
    key: 'fire',
    label: 'Fire',
    shortLabel: 'Fire',
    cue: 'Crackling embers',
    defaultLevel: 0.28,
  },
  wind: {
    key: 'wind',
    label: 'Wind',
    shortLabel: 'Wind',
    cue: 'Wind through pines',
    defaultLevel: 0.24,
  },
  waves: {
    key: 'waves',
    label: 'Waves',
    shortLabel: 'Waves',
    cue: 'Rolling surf',
    defaultLevel: 0.26,
  },
  thunder: {
    key: 'thunder',
    label: 'Thunder',
    shortLabel: 'Storm',
    cue: 'Distant low roll',
    defaultLevel: 0.26,
  },
  bowl: {
    key: 'bowl',
    label: 'Singing Bowl',
    shortLabel: 'Bowl',
    cue: 'A lingering ring',
    defaultLevel: 0.22,
  },
};

export interface NoiseMixerConfig {
  brown: number; // 0 - 1 (ADHD favorite warm noise floor)
  pink: number; // 0 - 1
  white: number; // 0 - 1 (softly shaped airy masking)
  rain: number; // 0 - 1
  vinyl: number; // 0 - 1
  fire: number; // 0 - 1 (hearth flame rumble & cedar crackle)
  wind: number; // 0 - 1 (stereo pine gusts)
  waves: number; // 0 - 1 (slow rolling ocean surf)
  thunder: number; // 0 - 1 (distant sub-bass storm roll)
  bowl: number; // 0 - 1 (harmonic bronze singing bowl shimmer)
}

export type LofiGrooveSetting =
  | 'auto'
  | 'boom-bap'
  | 'halftime-rim'
  | 'minimal-pulse'
  | 'broken-neosoul';

export type LofiTimbreSetting =
  | 'auto'
  | 'felt-piano'
  | 'layered-keys'
  | 'dusty-rhodes';

export type AmbientChapterSetting =
  | 'auto'
  | 'warm-analog-cloud'
  | 'fifths-shimmer'
  | 'deep-sub-ocean'
  | 'crystalline-pulse'
  | 'felt-piano';

export type EnsemblePalette =
  | 'auto'
  | 'tide'
  | 'felt'
  | 'hearth'
  | 'lattice'
  | 'ember'
  | 'halo'
  | 'nocturne';

export interface MusicConfig {
  source: SoundSourceMode;
  /** When source === 'hybrid', 0 = full Ambient, 1 = full Lo-Fi */
  hybridBalance: number;
  /** Music bus volume 0 - 1 */
  volume: number;
  /** Lo-Fi BPM (60 - 96) */
  bpm: number;
  /** Low-pass warmth filter 0 (dark/warm) - 1 (bright/open) */
  brightness: number;
  /** Musical key index (0 = C minor, 1 = D minor, 2 = F major, 3 = G minor) */
  keyIndex: number;
  /** Toggle Lo-Fi drums on/off (false = drumless Lo-Fi chords, bass & kalimba) */
  drumsEnabled: boolean;
  /** Lock Lo-Fi groove pocket or evolve organically ('auto') */
  lofiGroove: LofiGrooveSetting;
  /** Lock Lo-Fi keys timbre or evolve organically ('auto') */
  lofiTimbre: LofiTimbreSetting;
  /** Toggle generative lead melody motifs in Lo-Fi */
  melodyEnabled: boolean;
  /** Lock Ambient soundscape chapter or evolve organically ('auto') */
  ambientChapter: AmbientChapterSetting;
  /** Living generative ensemble palette ('auto' rotates across mode-matched ensembles) */
  palette?: EnsemblePalette;
}

export interface AtmosphereVoiceSculpt {
  /** Tone / Warmth in [0, 1]: 0 = ultra-deep warm, 0.5 = balanced, 1 = crisp bright */
  tone: number;
  /** Motion / Breath in [0, 1]: 0 = 100% still sleep blanket, 0.5 = gentle breath, 1 = expressive drift */
  motion: number;
}

export interface NoiseToneConfig {
  /** Master bedside Warmth dial (0 = Deep, 0.5 = Balanced, 1 = Bright) */
  warmth: number;
  /** Master bedside Motion dial (0 = Still, 0.5 = Balanced, 1 = Drift) */
  motion: number;
  /** Optional slow organic fader meander across active atmospheres */
  meander?: boolean;
  /** Per-sound optional fine-tuning baselines edited inside The Lab */
  perSound: Partial<Record<AtmosphereKey, Partial<AtmosphereVoiceSculpt>>>;
}

export const DEFAULT_NOISE_TONE: NoiseToneConfig = {
  warmth: 0.5,
  motion: 0.5,
  meander: false,
  perSound: {},
};

export interface AudioMixConfig {
  mode: MentalMode;
  masterVolume: number; // 0 - 1
  music: MusicConfig;
  binaural: BinauralConfig;
  neural: NeuralDspConfig;
  noise: NoiseMixerConfig;
  // Zero-volume sounds kept in the mix, with the level to restore on unmute.
  mutedSounds?: Partial<NoiseMixerConfig>;
  soundOrder?: AtmosphereKey[];
  noiseTone?: NoiseToneConfig;
}

export const MAX_MIX_SOUNDS = 3;

// Existing Home preferences only influence order. Never hide an audible layer.
export function mixSounds(mix: AudioMixConfig, order: readonly AtmosphereKey[] = DEFAULT_PINNED_ATMOSPHERES) {
  return [...new Set([...(mix.soundOrder ?? []), ...order, ...ATMOSPHERE_KEYS])]
    .filter(key => mix.noise[key] > 0 || !!mix.mutedSounds?.[key]);
}

export function soundLevels(
  mix: AudioMixConfig,
  patch: Partial<NoiseMixerConfig>,
  atZero: 'mute' | 'remove' = 'mute',
) {
  const noise = { ...mix.noise, ...patch };
  const mutedSounds = { ...mix.mutedSounds };
  for (const key of ATMOSPHERE_KEYS) {
    if (patch[key] === undefined) continue;
    if (atZero === 'remove' || noise[key] > 0) delete mutedSounds[key];
    else if (mix.noise[key] > 0) mutedSounds[key] = mix.noise[key];
  }
  return { noise, mutedSounds: Object.keys(mutedSounds).length ? mutedSounds : undefined };
}

// Swap in place, including the restore level of a muted fader. Older mixes
// acquire a local order only when their sound selection is edited.
export function changeMixSound(
  mix: AudioMixConfig, selected: readonly AtmosphereKey[],
  outgoing: AtmosphereKey | null, incoming: AtmosphereKey | null,
): AudioMixConfig {
  if ((!outgoing && !incoming) || (outgoing && !selected.includes(outgoing)) ||
      (incoming && selected.includes(incoming)) || (!outgoing && selected.length >= MAX_MIX_SOUNDS)) return mix;
  const soundOrder = [...selected];
  const index = outgoing ? selected.indexOf(outgoing) : selected.length;
  soundOrder.splice(index, outgoing ? 1 : 0, ...(incoming ? [incoming] : []));
  const patch: Partial<NoiseMixerConfig> = {};
  if (outgoing) patch[outgoing] = 0;
  if (incoming) patch[incoming] = outgoing ? mix.noise[outgoing] : ATMOSPHERE_CATALOG[incoming].defaultLevel;
  const levels = soundLevels(mix, patch, 'remove');
  if (incoming && outgoing && mix.mutedSounds?.[outgoing]) {
    levels.mutedSounds = { ...levels.mutedSounds, [incoming]: mix.mutedSounds[outgoing] };
  }
  return { ...mix, ...levels, soundOrder };
}

// Apply the limit to the live mix only. Older presets and shared links retain
// their original layers. A muted slider occupies a slot after audible sounds.
export function limitMixSounds(mix: AudioMixConfig): AudioMixConfig {
  const selected = mixSounds(mix);
  if (selected.length <= MAX_MIX_SOUNDS) return mix;
  const removed: Partial<NoiseMixerConfig> = {};
  selected.sort((a, b) => mix.noise[b] - mix.noise[a]);
  for (const key of selected.slice(MAX_MIX_SOUNDS)) removed[key] = 0;
  return { ...mix, ...soundLevels(mix, removed, 'remove') };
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
  /** Versioned mix captured at seal time, independent of the preset library. */
  mixHash?: string;
  mixName?: string;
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
  activeDeliveryMode: 'binaural' | 'isochronic';
  audioOutputRoute: AudioOutputRoute;
  musicalRootHz: number;
  currentChordName: string;
  keyLabel?: string;
  modalFamily?: string;
  sampleKitLoaded: boolean;
  macroPhaseLabel: string;
  engineBackend?: 'wasm' | 'native' | 'legacy';
  sessionArc: SessionArcState;
  leftAnalyser: ScopeReader | null;
  rightAnalyser: ScopeReader | null;
  masterAnalyser: ScopeReader | null;
}

export const MODE_PRESETS: Record<MentalMode, AudioMixConfig> = {
  pure: {
    mode: 'pure',
    masterVolume: 0.78,
    music: {
      source: 'ambient',
      hybridBalance: 0,
      volume: 0.72,
      bpm: 70,
      brightness: 0.5,
      keyIndex: 0,
      drumsEnabled: true,
      lofiGroove: 'auto',
      lofiTimbre: 'auto',
      melodyEnabled: true,
      ambientChapter: 'auto',
    },
    binaural: {
      enabled: false,
      beatHz: 8,
      carrierHz: 174,
      harmonicLock: true,
      toneStyle: 'velvet',
      volume: 0,
    },
    neural: {
      enabled: false,
      modRateHz: 6,
      depth: 0,
      spatialMotion: false,
    },
    noise: {
      brown: 0.42,
      pink: 0,
      white: 0,
      rain: 0,
      vinyl: 0,
      fire: 0,
      wind: 0,
      waves: 0,
      thunder: 0,
      bowl: 0,
    },
    noiseTone: {
      warmth: 0.46,
      motion: 0.22,
      perSound: {},
    },
  },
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
      drumsEnabled: true,
      lofiGroove: 'auto',
      lofiTimbre: 'auto',
      melodyEnabled: true,
      ambientChapter: 'auto',
    },
    binaural: {
      enabled: true,
      beatHz: 14,
      carrierHz: 196,
      harmonicLock: true,
      toneStyle: 'velvet',
      volume: 0.28,
    },
    neural: {
      enabled: true,
      modRateHz: 14,
      depth: 0.42,
      spatialMotion: false,
    },
    noise: {
      brown: 0.14,
      pink: 0.06,
      white: 0,
      rain: 0.14,
      vinyl: 0,
      fire: 0,
      wind: 0,
      waves: 0,
      thunder: 0,
      bowl: 0,
    },
  },
  'adhd-beta': {
    mode: 'adhd-beta',
    masterVolume: 0.8,
    music: {
      source: 'lofi',
      hybridBalance: 0.8,
      volume: 0.78,
      bpm: 80,
      brightness: 0.68,
      keyIndex: 1,
      drumsEnabled: true,
      lofiGroove: 'auto',
      lofiTimbre: 'auto',
      melodyEnabled: true,
      ambientChapter: 'auto',
    },
    binaural: {
      enabled: true,
      beatHz: 18,
      carrierHz: 220,
      harmonicLock: true,
      toneStyle: 'velvet',
      volume: 0.31,
    },
    neural: {
      enabled: true,
      modRateHz: 18,
      depth: 0.72,
      spatialMotion: false,
    },
    noise: {
      brown: 0.16,
      pink: 0,
      white: 0,
      rain: 0.06,
      vinyl: 0.12,
      fire: 0,
      wind: 0,
      waves: 0,
      thunder: 0,
      bowl: 0,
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
      drumsEnabled: true,
      lofiGroove: 'auto',
      lofiTimbre: 'auto',
      melodyEnabled: true,
      ambientChapter: 'auto',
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
      spatialMotion: false,
    },
    noise: {
      brown: 0.24,
      pink: 0.08,
      white: 0,
      rain: 0,
      vinyl: 0.1,
      fire: 0,
      wind: 0,
      waves: 0,
      thunder: 0,
      bowl: 0,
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
      drumsEnabled: true,
      lofiGroove: 'auto',
      lofiTimbre: 'auto',
      melodyEnabled: true,
      ambientChapter: 'auto',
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
      spatialMotion: false,
    },
    noise: {
      brown: 0.08,
      pink: 0.12,
      white: 0,
      rain: 0.26,
      vinyl: 0,
      fire: 0,
      wind: 0,
      waves: 0,
      thunder: 0,
      bowl: 0,
    },
  },
};

/**
 * Inverse piecewise-linear depth mapping so the 3 calibration anchors map
 * 1:1 to the Depth dial: Subtle (0.22/0.24) -> 0.0, Balanced (0.36/0.48) -> 0.5,
 * Strong (0.48/0.78) -> 1.0.
 */
export function getContinuousDepth(config: AudioMixConfig): number {
  const combined =
    (config.binaural.enabled ? config.binaural.volume : 0) * 0.45 +
    (config.neural.enabled ? config.neural.depth : 0) * 0.55;
  const cSubtle = 0.22 * 0.45 + 0.24 * 0.55; // 0.231
  const cBalanced = 0.36 * 0.45 + 0.48 * 0.55; // 0.426
  const cStrong = 0.48 * 0.45 + 0.78 * 0.55; // 0.645

  if (combined <= cBalanced) {
    return (
      Math.max(0, Math.min(1, (combined - cSubtle) / (cBalanced - cSubtle))) *
      0.5
    );
  }
  return (
    0.5 +
    Math.max(0, Math.min(1, (combined - cBalanced) / (cStrong - cBalanced))) *
      0.5
  );
}

// The Lab fader and the Home dial share the same endpoint detents.
export function soundscapePatch(balance: number): Pick<MusicConfig, 'source' | 'hybridBalance'> {
  if (balance <= 0.04) return { source: 'ambient', hybridBalance: 0 };
  if (balance >= 0.96) return { source: 'lofi', hybridBalance: 1 };
  return { source: 'hybrid', hybridBalance: balance };
}

export function getSoundscapeBalance(config: AudioMixConfig): number {
  if (config.music.source === 'ambient') return 0;
  if (config.music.source === 'lofi') return 1;
  return Math.max(0, Math.min(1, config.music.hybridBalance));
}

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
