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
      noise: { brown: 0.34, vinyl: 0.16 },
      warmth: 0.44,
      motion: 0.24,
    }),
    relax: buildModeConfig('relax', {
      music: {
        source: 'lofi',
        hybridBalance: 1,
        bpm: 66,
        brightness: 0.42,
        drumsEnabled: false,
        melodyEnabled: true,
        lofiTimbre: 'felt-piano',
        palette: 'hearth',
      },
      noise: { brown: 0.14, vinyl: 0.12 },
    }),
    focus: buildModeConfig('focus', {
      music: {
        source: 'lofi',
        hybridBalance: 1,
        bpm: 74,
        brightness: 0.56,
        drumsEnabled: true,
        melodyEnabled: true,
        lofiTimbre: 'felt-piano',
        lofiGroove: 'auto',
        palette: 'hearth',
      },
      noise: { brown: 0.14, rain: 0.14, vinyl: 0.08 },
    }),
    'adhd-beta': buildModeConfig('adhd-beta', {
      music: {
        source: 'lofi',
        hybridBalance: 1,
        bpm: 82,
        brightness: 0.68,
        drumsEnabled: true,
        melodyEnabled: true,
        lofiGroove: 'boom-bap',
        palette: 'hearth',
      },
      noise: { brown: 0.16, vinyl: 0.12 },
    }),
    'adhd-gamma': buildModeConfig('adhd-gamma', {
      music: {
        source: 'lofi',
        hybridBalance: 1,
        bpm: 88,
        brightness: 0.76,
        drumsEnabled: true,
        melodyEnabled: true,
        lofiGroove: 'minimal-pulse',
        palette: 'halo',
      },
      noise: { brown: 0.2, vinyl: 0.1 },
    }),
  };
}

function buildAmbientPack(): Record<MentalMode, AudioMixConfig> {
  return {
    pure: buildModeConfig('pure', {
      noise: { rain: 0.28, pink: 0.14 },
      warmth: 0.48,
      motion: 0.32,
    }),
    relax: buildModeConfig('relax', {
      music: {
        source: 'ambient',
        hybridBalance: 0,
        bpm: 64,
        brightness: 0.36,
        ambientChapter: 'deep-sub-ocean',
        palette: 'nocturne',
      },
      noise: { rain: 0.24, bowl: 0.12 },
    }),
    focus: buildModeConfig('focus', {
      music: {
        source: 'ambient',
        hybridBalance: 0,
        bpm: 70,
        brightness: 0.54,
        ambientChapter: 'warm-analog-cloud',
        palette: 'tide',
      },
      noise: { brown: 0.12, rain: 0.18 },
    }),
    'adhd-beta': buildModeConfig('adhd-beta', {
      music: {
        source: 'ambient',
        hybridBalance: 0,
        bpm: 78,
        brightness: 0.66,
        ambientChapter: 'fifths-shimmer',
        palette: 'halo',
      },
      noise: { pink: 0.14, rain: 0.12 },
    }),
    'adhd-gamma': buildModeConfig('adhd-gamma', {
      music: {
        source: 'ambient',
        hybridBalance: 0,
        bpm: 84,
        brightness: 0.78,
        ambientChapter: 'crystalline-pulse',
        palette: 'halo',
      },
      noise: { pink: 0.14, wind: 0.1 },
    }),
  };
}

function buildAcousticPack(): Record<MentalMode, AudioMixConfig> {
  return {
    pure: buildModeConfig('pure', {
      noise: { fire: 0.28, rain: 0.16 },
      warmth: 0.44,
      motion: 0.3,
    }),
    relax: buildModeConfig('relax', {
      music: {
        source: 'ambient',
        hybridBalance: 0,
        bpm: 64,
        brightness: 0.44,
        ambientChapter: 'felt-piano',
        palette: 'felt',
      },
      noise: { rain: 0.2, fire: 0.14 },
    }),
    focus: buildModeConfig('focus', {
      music: {
        source: 'hybrid',
        hybridBalance: 0.38,
        bpm: 72,
        brightness: 0.58,
        drumsEnabled: false,
        palette: 'felt',
      },
      noise: { rain: 0.14, fire: 0.12 },
    }),
    'adhd-beta': buildModeConfig('adhd-beta', {
      music: {
        source: 'lofi',
        hybridBalance: 1,
        bpm: 78,
        brightness: 0.66,
        drumsEnabled: true,
        lofiGroove: 'halftime-rim',
        palette: 'ember',
      },
      noise: { fire: 0.16, vinyl: 0.08 },
    }),
    'adhd-gamma': buildModeConfig('adhd-gamma', {
      music: {
        source: 'hybrid',
        hybridBalance: 0.6,
        bpm: 84,
        brightness: 0.76,
        drumsEnabled: true,
        palette: 'lattice',
      },
      noise: { brown: 0.14, rain: 0.1 },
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
        hybridBalance: 0.08,
        brightness: 0.4,
        palette: 'tide',
      },
      noise: layeredNoise,
      warmth,
      motion,
    }),
    focus: buildModeConfig('focus', {
      music: {
        source: 'hybrid',
        hybridBalance: 0.5,
        brightness: 0.56,
        palette: 'felt',
      },
      noise: layeredNoise,
      warmth,
      motion,
    }),
    'adhd-beta': buildModeConfig('adhd-beta', {
      music: {
        source: 'lofi',
        hybridBalance: 0.85,
        brightness: 0.68,
        palette: 'hearth',
      },
      noise: layeredNoise,
      warmth,
      motion,
    }),
    'adhd-gamma': buildModeConfig('adhd-gamma', {
      music: {
        source: 'hybrid',
        hybridBalance: 0.4,
        brightness: 0.74,
        palette: 'halo',
      },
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
        cue: 'Slow, hazy chords to unwind',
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
        cue: 'Warm acoustic guitar with a light beat',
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
          buildTextureAnchoredPack({ rain: 0.44, brown: 0.12 }, { rain: 0.24, brown: 0.1 }, 0.48, 0.36),
      },
      {
        id: 'nature-fire',
        name: 'Fireplace',
        cue: 'Warm crackling embers and gentle hearth',
        targetMode: 'pure',
        waveHint: 'pure',
        iconKey: 'fire',
        buildPack: () =>
          buildTextureAnchoredPack({ fire: 0.44, wind: 0.12 }, { fire: 0.26, wind: 0.08 }, 0.42, 0.34),
      },
      {
        id: 'nature-waves',
        name: 'Ocean Waves',
        cue: 'Slow rolling surf on a quiet shore',
        targetMode: 'pure',
        waveHint: 'pure',
        iconKey: 'waves',
        buildPack: () =>
          buildTextureAnchoredPack({ waves: 0.46, wind: 0.1 }, { waves: 0.26, wind: 0.08 }, 0.5, 0.42),
      },
      {
        id: 'nature-storm',
        name: 'Thunderstorm',
        cue: 'Steady rain with distant rolling thunder',
        targetMode: 'pure',
        waveHint: 'pure',
        iconKey: 'thunder',
        buildPack: () =>
          buildTextureAnchoredPack({ rain: 0.34, thunder: 0.32 }, { rain: 0.22, thunder: 0.18 }, 0.44, 0.44),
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
          buildTextureAnchoredPack({ brown: 0.46 }, { brown: 0.22 }, 0.44, 0.22),
      },
      {
        id: 'noise-pink',
        name: 'Pink Noise',
        cue: 'Soft, steady rush like distant wind',
        targetMode: 'pure',
        waveHint: 'pure',
        iconKey: 'pink',
        buildPack: () =>
          buildTextureAnchoredPack({ pink: 0.42 }, { pink: 0.2 }, 0.5, 0.24),
      },
      {
        id: 'noise-white',
        name: 'White Noise',
        cue: 'Bright, even blanket to block chatter',
        targetMode: 'pure',
        waveHint: 'pure',
        iconKey: 'white',
        buildPack: () =>
          buildTextureAnchoredPack({ white: 0.34 }, { white: 0.14 }, 0.52, 0.2),
      },
      {
        id: 'noise-brown-rain',
        name: 'Brown & Rain',
        cue: 'Deep noise softened with light rainfall',
        targetMode: 'pure',
        waveHint: 'pure',
        iconKey: 'rain',
        buildPack: () =>
          buildTextureAnchoredPack({ brown: 0.34, rain: 0.22 }, { brown: 0.16, rain: 0.14 }, 0.46, 0.28),
      },
    ],
  },
];
