import {
  ATMOSPHERE_KEYS,
  DEFAULT_NOISE_TONE,
  MODE_PRESETS,
  limitMixSounds,
  type AtmosphereKey,
  type AudioMixConfig,
  type MentalMode,
  type NoiseMixerConfig,
} from '../types/audio';

export type ExploreStyleId = 'lofi' | 'ambient' | 'acoustic' | 'nature' | 'noise';

export interface ExploreChoice {
  id: string;
  name: string;
  cue: string;
  targetMode: MentalMode;
  waveHint: MentalMode;
  iconKey?: AtmosphereKey;
  /** Builds all 5 mode presets seeded from this choice, preserving each mode's energy. */
  buildPack: () => Record<MentalMode, AudioMixConfig>;
}

export interface ExploreStyle {
  id: ExploreStyleId;
  name: string;
  description: string;
  step2Prompt: string;
  choices: readonly ExploreChoice[];
}

const ZERO_NOISE: NoiseMixerConfig = {
  brown: 0,
  pink: 0,
  white: 0,
  rain: 0,
  vinyl: 0,
  fire: 0,
  wind: 0,
  waves: 0,
  thunder: 0,
  bowl: 0,
};

function makeNoise(levels: Partial<NoiseMixerConfig>): NoiseMixerConfig {
  return { ...ZERO_NOISE, ...levels };
}

function activeSoundOrder(noise: NoiseMixerConfig): AtmosphereKey[] {
  return ATMOSPHERE_KEYS.filter((k) => noise[k] > 0);
}

function buildModeConfig(
  mode: MentalMode,
  patch: {
    music?: Partial<AudioMixConfig['music']>;
    binaural?: Partial<AudioMixConfig['binaural']>;
    neural?: Partial<AudioMixConfig['neural']>;
    noise: Partial<NoiseMixerConfig>;
    warmth?: number;
    motion?: number;
  },
): AudioMixConfig {
  const base = MODE_PRESETS[mode];
  const noise = makeNoise(patch.noise);
  const soundOrder = activeSoundOrder(noise);
  return limitMixSounds({
    ...base,
    music: { ...base.music, ...(patch.music ?? {}) },
    binaural: { ...base.binaural, ...(patch.binaural ?? {}) },
    neural: { ...base.neural, ...(patch.neural ?? {}) },
    noise,
    mutedSounds: undefined,
    soundOrder,
    noiseTone: {
      warmth: patch.warmth ?? base.noiseTone?.warmth ?? DEFAULT_NOISE_TONE.warmth,
      motion: patch.motion ?? base.noiseTone?.motion ?? DEFAULT_NOISE_TONE.motion,
      meander: false,
      perSound: {},
    },
  });
}

function buildLofiPack(): Record<MentalMode, AudioMixConfig> {
  return {
    pure: buildModeConfig('pure', {
      noise: { brown: 0.56, vinyl: 0.34 },
      warmth: 0.44,
      motion: 0.24,
    }),
    relax: buildModeConfig('relax', {
      music: {
        source: 'lofi',
        hybridBalance: 1,
        volume: 0.84,
        bpm: 70,
        brightness: 0.44,
        drumsEnabled: true,
        melodyEnabled: true,
        lofiTimbre: 'felt-piano',
        lofiGroove: 'halftime-rim',
        palette: 'nocturne',
      },
      binaural: { volume: 0.18 },
      neural: { depth: 0.22, spatialMotion: false },
      noise: { rain: 0.2, vinyl: 0.2, brown: 0.06 },
    }),
    focus: buildModeConfig('focus', {
      music: {
        source: 'lofi',
        hybridBalance: 1,
        volume: 0.84,
        bpm: 74,
        brightness: 0.46,
        drumsEnabled: true,
        melodyEnabled: true,
        lofiTimbre: 'dusty-rhodes',
        lofiGroove: 'boom-bap',
        palette: 'ember',
      },
      binaural: { volume: 0.18 },
      neural: { depth: 0.28, spatialMotion: false },
      noise: { vinyl: 0.22, rain: 0.08, brown: 0.08 },
    }),
    'adhd-beta': buildModeConfig('adhd-beta', {
      music: {
        source: 'lofi',
        hybridBalance: 1,
        volume: 0.84,
        bpm: 82,
        brightness: 0.58,
        drumsEnabled: true,
        melodyEnabled: true,
        lofiTimbre: 'layered-keys',
        lofiGroove: 'boom-bap',
        palette: 'hearth',
      },
      binaural: { volume: 0.18 },
      neural: { depth: 0.38, spatialMotion: false },
      noise: { vinyl: 0.18, brown: 0.08 },
    }),
    'adhd-gamma': buildModeConfig('adhd-gamma', {
      music: {
        source: 'lofi',
        hybridBalance: 1,
        volume: 0.84,
        bpm: 86,
        brightness: 0.64,
        drumsEnabled: true,
        melodyEnabled: true,
        lofiTimbre: 'layered-keys',
        lofiGroove: 'boom-bap',
        palette: 'hearth',
      },
      binaural: { volume: 0.2 },
      neural: { depth: 0.36, spatialMotion: false },
      noise: { vinyl: 0.16, brown: 0.1 },
    }),
  };
}

function buildAmbientPack(): Record<MentalMode, AudioMixConfig> {
  return {
    pure: buildModeConfig('pure', {
      noise: { rain: 0.62, pink: 0.28 },
      warmth: 0.48,
      motion: 0.32,
    }),
    relax: buildModeConfig('relax', {
      music: {
        source: 'ambient',
        hybridBalance: 0,
        volume: 0.88,
        bpm: 60,
        brightness: 0.34,
        ambientChapter: 'deep-sub-ocean',
        palette: 'tide',
      },
      binaural: { beatHz: 6, volume: 0.2 },
      neural: { depth: 0.16, spatialMotion: false },
      noise: { rain: 0.2, bowl: 0.08 },
    }),
    focus: buildModeConfig('focus', {
      music: {
        source: 'ambient',
        hybridBalance: 0,
        volume: 0.88,
        bpm: 66,
        brightness: 0.48,
        ambientChapter: 'warm-analog-cloud',
        palette: 'tide',
      },
      binaural: { beatHz: 12, volume: 0.18 },
      neural: { depth: 0.22, spatialMotion: false },
      noise: { rain: 0.16, brown: 0.08 },
    }),
    'adhd-beta': buildModeConfig('adhd-beta', {
      music: {
        source: 'ambient',
        hybridBalance: 0,
        volume: 0.88,
        bpm: 74,
        brightness: 0.6,
        ambientChapter: 'fifths-shimmer',
        palette: 'halo',
      },
      binaural: { beatHz: 16, volume: 0.18 },
      neural: { depth: 0.28, spatialMotion: false },
      noise: { rain: 0.12, pink: 0.08 },
    }),
    'adhd-gamma': buildModeConfig('adhd-gamma', {
      music: {
        source: 'ambient',
        hybridBalance: 0,
        volume: 0.88,
        bpm: 80,
        brightness: 0.72,
        ambientChapter: 'crystalline-pulse',
        palette: 'halo',
      },
      binaural: { volume: 0.2 },
      neural: { depth: 0.28, spatialMotion: false },
      noise: { wind: 0.1, pink: 0.08 },
    }),
  };
}

function buildAcousticPack(): Record<MentalMode, AudioMixConfig> {
  return {
    pure: buildModeConfig('pure', {
      noise: { fire: 0.64, rain: 0.34 },
      warmth: 0.44,
      motion: 0.3,
    }),
    relax: buildModeConfig('relax', {
      music: {
        source: 'ambient',
        hybridBalance: 0,
        volume: 0.86,
        bpm: 62,
        brightness: 0.44,
        drumsEnabled: false,
        ambientChapter: 'felt-piano',
        palette: 'felt',
      },
      binaural: { volume: 0.16 },
      neural: { depth: 0.16, spatialMotion: false },
      noise: { rain: 0.16, fire: 0.14 },
    }),
    focus: buildModeConfig('focus', {
      music: {
        source: 'hybrid',
        hybridBalance: 0.38,
        volume: 0.86,
        bpm: 70,
        brightness: 0.56,
        drumsEnabled: false,
        palette: 'felt',
      },
      binaural: { volume: 0.16 },
      neural: { depth: 0.24, spatialMotion: false },
      noise: { rain: 0.12, fire: 0.12 },
    }),
    'adhd-beta': buildModeConfig('adhd-beta', {
      music: {
        source: 'hybrid',
        hybridBalance: 0.65,
        volume: 0.86,
        bpm: 78,
        brightness: 0.6,
        drumsEnabled: true,
        palette: 'felt',
      },
      binaural: { volume: 0.16 },
      neural: { depth: 0.26, spatialMotion: false },
      noise: { fire: 0.14, vinyl: 0.08 },
    }),
    'adhd-gamma': buildModeConfig('adhd-gamma', {
      music: {
        source: 'hybrid',
        hybridBalance: 0.6,
        volume: 0.86,
        bpm: 84,
        brightness: 0.78,
        drumsEnabled: true,
        palette: 'lattice',
      },
      binaural: { volume: 0.18 },
      neural: { depth: 0.26, spatialMotion: false },
      noise: { rain: 0.1, brown: 0.08 },
    }),
  };
}

function buildTextureAnchoredPack(
  pureNoise: Partial<NoiseMixerConfig>,
  layeredNoise: Partial<NoiseMixerConfig>,
  warmth = 0.48,
  motion = 0.32,
): Record<MentalMode, AudioMixConfig> {
  return {
    pure: buildModeConfig('pure', {
      noise: pureNoise,
      warmth,
      motion,
    }),
    relax: buildModeConfig('relax', {
      music: {
        source: 'ambient',
        hybridBalance: 0,
        volume: 0.82,
        bpm: 62,
        brightness: 0.36,
        ambientChapter: 'deep-sub-ocean',
        palette: 'tide',
      },
      binaural: { volume: 0.18 },
      neural: { depth: 0.16, spatialMotion: false },
      noise: layeredNoise,
      warmth,
      motion,
    }),
    focus: buildModeConfig('focus', {
      music: {
        source: 'hybrid',
        hybridBalance: 0.38,
        volume: 0.82,
        bpm: 70,
        brightness: 0.56,
        drumsEnabled: false,
        palette: 'felt',
      },
      binaural: { volume: 0.18 },
      neural: { depth: 0.24, spatialMotion: false },
      noise: layeredNoise,
      warmth,
      motion,
    }),
    'adhd-beta': buildModeConfig('adhd-beta', {
      music: {
        source: 'lofi',
        hybridBalance: 1,
        volume: 0.82,
        bpm: 74,
        brightness: 0.46,
        drumsEnabled: true,
        melodyEnabled: true,
        lofiTimbre: 'dusty-rhodes',
        lofiGroove: 'boom-bap',
        palette: 'ember',
      },
      binaural: { volume: 0.18 },
      neural: { depth: 0.28, spatialMotion: false },
      noise: layeredNoise,
      warmth,
      motion,
    }),
    'adhd-gamma': buildModeConfig('adhd-gamma', {
      music: {
        source: 'ambient',
        hybridBalance: 0,
        volume: 0.84,
        bpm: 80,
        brightness: 0.72,
        ambientChapter: 'crystalline-pulse',
        palette: 'halo',
      },
      binaural: { volume: 0.2 },
      neural: { depth: 0.28, spatialMotion: false },
      noise: layeredNoise,
      warmth,
      motion,
    }),
  };
}

export const EXPLORE_STYLES: readonly ExploreStyle[] = [
  {
    id: 'lofi',
    name: 'Lo-Fi Beats',
    description: 'Warm study beats, soft keys, cozy vinyl',
    step2Prompt: 'Pick a pace to start',
    choices: [
      {
        id: 'lofi-pure',
        name: 'Pure',
        cue: 'Warm vinyl crackle and soft low noise, no music',
        targetMode: 'pure',
        waveHint: 'pure',
        buildPack: buildLofiPack,
      },
      {
        id: 'lofi-drift',
        name: 'Drift',
        cue: 'Slow, warm felt keys and a soft rainy beat',
        targetMode: 'relax',
        waveHint: 'relax',
        buildPack: buildLofiPack,
      },
      {
        id: 'lofi-steady',
        name: 'Steady',
        cue: 'Easygoing study beat with light rain',
        targetMode: 'focus',
        waveHint: 'focus',
        buildPack: buildLofiPack,
      },
      {
        id: 'lofi-pulse',
        name: 'Pulse',
        cue: 'Upbeat groove to keep you moving',
        targetMode: 'adhd-beta',
        waveHint: 'adhd-beta',
        buildPack: buildLofiPack,
      },
      {
        id: 'lofi-lucid',
        name: 'Lucid',
        cue: 'Fast, crisp beats for sharp focus',
        targetMode: 'adhd-gamma',
        waveHint: 'adhd-gamma',
        buildPack: buildLofiPack,
      },
    ],
  },
  {
    id: 'ambient',
    name: 'Ambient & Calm',
    description: 'Slow floating soundscapes, quiet space, no heavy beat',
    step2Prompt: 'Pick a pace to start',
    choices: [
      {
        id: 'ambient-pure',
        name: 'Pure',
        cue: 'Soft rain and quiet air, no music',
        targetMode: 'pure',
        waveHint: 'pure',
        buildPack: buildAmbientPack,
      },
      {
        id: 'ambient-drift',
        name: 'Drift',
        cue: 'Deep, slow floating sound for rest or sleep',
        targetMode: 'relax',
        waveHint: 'relax',
        buildPack: buildAmbientPack,
      },
      {
        id: 'ambient-steady',
        name: 'Steady',
        cue: 'Warm, even soundscape for calm reading',
        targetMode: 'focus',
        waveHint: 'focus',
        buildPack: buildAmbientPack,
      },
      {
        id: 'ambient-pulse',
        name: 'Pulse',
        cue: 'Gentle rolling shimmer with light movement',
        targetMode: 'adhd-beta',
        waveHint: 'adhd-beta',
        buildPack: buildAmbientPack,
      },
      {
        id: 'ambient-lucid',
        name: 'Lucid',
        cue: 'Bright, airy shimmer for clear thinking',
        targetMode: 'adhd-gamma',
        waveHint: 'adhd-gamma',
        buildPack: buildAmbientPack,
      },
    ],
  },
  {
    id: 'acoustic',
    name: 'Piano & Acoustic',
    description: 'Gentle piano, soft guitar, warm strings',
    step2Prompt: 'Pick a pace to start',
    choices: [
      {
        id: 'acoustic-pure',
        name: 'Pure',
        cue: 'Cozy fireplace and soft rain, no music',
        targetMode: 'pure',
        waveHint: 'pure',
        buildPack: buildAcousticPack,
      },
      {
        id: 'acoustic-drift',
        name: 'Drift',
        cue: 'Slow solo piano and gentle low strings',
        targetMode: 'relax',
        waveHint: 'relax',
        buildPack: buildAcousticPack,
      },
      {
        id: 'acoustic-steady',
        name: 'Steady',
        cue: 'Warm piano and soft strings for steady work',
        targetMode: 'focus',
        waveHint: 'focus',
        buildPack: buildAcousticPack,
      },
      {
        id: 'acoustic-pulse',
        name: 'Pulse',
        cue: 'Warm piano, strings, and strummed guitar with a light beat',
        targetMode: 'adhd-beta',
        waveHint: 'adhd-beta',
        buildPack: buildAcousticPack,
      },
      {
        id: 'acoustic-lucid',
        name: 'Lucid',
        cue: 'Crisp, lively chimes and bright piano',
        targetMode: 'adhd-gamma',
        waveHint: 'adhd-gamma',
        buildPack: buildAcousticPack,
      },
    ],
  },
  {
    id: 'nature',
    name: 'Rain & Nature',
    description: 'Rain on glass, fireplace, ocean waves, storm',
    step2Prompt: 'Pick a sound to play',
    choices: [
      {
        id: 'nature-rain',
        name: 'Rain',
        cue: 'Steady rainfall against a window',
        targetMode: 'pure',
        waveHint: 'pure',
        iconKey: 'rain',
        buildPack: () =>
          buildTextureAnchoredPack({ rain: 0.76, brown: 0.2 }, { rain: 0.24, brown: 0.1 }, 0.48, 0.36),
      },
      {
        id: 'nature-fire',
        name: 'Fireplace',
        cue: 'Warm crackling embers and gentle hearth',
        targetMode: 'pure',
        waveHint: 'pure',
        iconKey: 'fire',
        buildPack: () =>
          buildTextureAnchoredPack({ fire: 0.76, wind: 0.16 }, { fire: 0.26, wind: 0.08 }, 0.42, 0.34),
      },
      {
        id: 'nature-waves',
        name: 'Ocean Waves',
        cue: 'Slow rolling surf on a quiet shore',
        targetMode: 'pure',
        waveHint: 'pure',
        iconKey: 'waves',
        buildPack: () =>
          buildTextureAnchoredPack({ waves: 0.76, wind: 0.16 }, { waves: 0.26, wind: 0.08 }, 0.5, 0.42),
      },
      {
        id: 'nature-storm',
        name: 'Thunderstorm',
        cue: 'Steady rain with distant rolling thunder',
        targetMode: 'pure',
        waveHint: 'pure',
        iconKey: 'thunder',
        buildPack: () =>
          buildTextureAnchoredPack({ rain: 0.6, thunder: 0.64 }, { rain: 0.22, thunder: 0.18 }, 0.44, 0.44),
      },
    ],
  },
  {
    id: 'noise',
    name: 'White & Brown Noise',
    description: 'Steady sound to block distractions, no music',
    step2Prompt: 'Pick a sound to play',
    choices: [
      {
        id: 'noise-brown',
        name: 'Brown Noise',
        cue: 'Deep, warm rumble for focus and sleep',
        targetMode: 'pure',
        waveHint: 'pure',
        iconKey: 'brown',
        buildPack: () =>
          buildTextureAnchoredPack({ brown: 0.74 }, { brown: 0.22 }, 0.44, 0.22),
      },
      {
        id: 'noise-pink',
        name: 'Pink Noise',
        cue: 'Soft, steady rush like distant wind',
        targetMode: 'pure',
        waveHint: 'pure',
        iconKey: 'pink',
        buildPack: () =>
          buildTextureAnchoredPack({ pink: 0.72 }, { pink: 0.2 }, 0.5, 0.24),
      },
      {
        id: 'noise-white',
        name: 'White Noise',
        cue: 'Bright, even blanket to block chatter',
        targetMode: 'pure',
        waveHint: 'pure',
        iconKey: 'white',
        buildPack: () =>
          buildTextureAnchoredPack({ white: 0.64 }, { white: 0.14 }, 0.52, 0.2),
      },
      {
        id: 'noise-brown-rain',
        name: 'Brown & Rain',
        cue: 'Deep noise softened with light rainfall',
        targetMode: 'pure',
        waveHint: 'pure',
        iconKey: 'rain',
        buildPack: () =>
          buildTextureAnchoredPack({ brown: 0.56, rain: 0.42 }, { brown: 0.16, rain: 0.14 }, 0.46, 0.28),
      },
    ],
  },
];
