/**
 * Pure packing helpers for Sone's C++20 DSP core.
 *
 * Every enum table below mirrors `shared/SoneAudio/Sources/SoneDSP/include/sone_dsp.h`,
 * and every packed index mirrors `wasm_commit_packed_config()` /
 * `wasm_refresh_telemetry()` in `shared/SoneAudio/Sources/SoneDSP/src/sone_wasm_exports.cpp`.
 * Change them together.
 */
import {
  DEFAULT_NOISE_TONE,
  type AmbientChapterSetting,
  type AtmosphereKey,
  type AudioMixConfig,
  type AudioOutputRoute,
  type BinauralDeliveryMode,
  type BinauralToneStyle,
  type LofiGrooveSetting,
  type LofiTimbreSetting,
  type MentalMode,
  type SessionArcState,
  type SoundSourceMode,
  type UiFoleyKind,
} from '../types/audio';
import type { DspScopeBank } from './scopeAdapter';

// ---------------------------------------------------------------------------
// Enums (sone_dsp.h)
// ---------------------------------------------------------------------------

/** SoneMode */
export const SONE_MODE: Readonly<Record<MentalMode, number>> = {
  pure: 0,
  relax: 1,
  focus: 2,
  'adhd-beta': 3,
  'adhd-gamma': 4,
};

/** SoneSoundSource */
export const SONE_SOURCE: Readonly<Record<SoundSourceMode, number>> = {
  ambient: 0,
  lofi: 1,
  hybrid: 2,
};

/** SoneOutputRoute */
export const SONE_ROUTE: Readonly<Record<AudioOutputRoute, number>> = {
  auto: 0,
  headphones: 1,
  laptop: 2,
  phone: 3,
  external: 4,
  speakers: 5,
};

/** SoneToneStyle. Note: velvet = 0, pure = 1. */
export const SONE_TONE: Readonly<Record<BinauralToneStyle, number>> = {
  velvet: 0,
  pure: 1,
};

/** SoneDeliveryMode */
export const SONE_DELIVERY: Readonly<Record<BinauralDeliveryMode, number>> = {
  auto: 0,
  binaural: 1,
  isochronic: 2,
};

/** SoneLofiGroove */
export const SONE_GROOVE: Readonly<Record<LofiGrooveSetting, number>> = {
  auto: 0,
  'boom-bap': 1,
  'halftime-rim': 2,
  'minimal-pulse': 3,
  'broken-neosoul': 4,
};

/** SoneLofiTimbre */
export const SONE_TIMBRE: Readonly<Record<LofiTimbreSetting, number>> = {
  auto: 0,
  'felt-piano': 1,
  'layered-keys': 2,
  'dusty-rhodes': 3,
};

/** SoneAmbientChapter */
export const SONE_CHAPTER: Readonly<Record<AmbientChapterSetting, number>> = {
  auto: 0,
  'warm-analog-cloud': 1,
  'fifths-shimmer': 2,
  'deep-sub-ocean': 3,
  'crystalline-pulse': 4,
  'felt-piano': 5,
};

export type CircadianPhase = 'dawn' | 'day' | 'golden' | 'moonlit';

/** SoneCircadianPhase */
export const SONE_CIRCADIAN: Readonly<Record<CircadianPhase, number>> = {
  dawn: 0,
  day: 1,
  golden: 2,
  moonlit: 3,
};

/** SoneAtmosphereIndex */
export const SONE_ATMOS: Readonly<Record<AtmosphereKey, number>> = {
  brown: 0,
  pink: 1,
  white: 2,
  rain: 3,
  vinyl: 4,
  fire: 5,
  wind: 6,
  waves: 7,
  thunder: 8,
  bowl: 9,
};

/** Atmosphere keys in SoneAtmosphereIndex order (0..9). */
export const SONE_ATMOS_ORDER: readonly AtmosphereKey[] = [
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

export type SoneSampleBankName =
  | 'piano'
  | 'rhodes'
  | 'bass'
  | 'shimmer'
  | 'cello'
  | 'guitar'
  | 'drums'
  | 'atmosphere';

/** SoneSampleBank. Note: cello = 4, guitar = 5. */
export const SONE_BANK: Readonly<Record<SoneSampleBankName, number>> = {
  piano: 0,
  rhodes: 1,
  bass: 2,
  shimmer: 3,
  cello: 4,
  guitar: 5,
  drums: 6,
  atmosphere: 7,
};

export type SoneDrumName = 'kick' | 'snare' | 'rim' | 'hatClosed' | 'hatOpen' | 'shaker';

/** SoneDrumKind (manifest drum keys). */
export const SONE_DRUM: Readonly<Record<SoneDrumName, number>> = {
  kick: 0,
  snare: 1,
  rim: 2,
  hatClosed: 3,
  hatOpen: 4,
  shaker: 5,
};

export type ChimeKind = 'focus-end' | 'break-end';

/** SoneChimeKind */
export const SONE_CHIME: Readonly<Record<ChimeKind, number>> = {
  'focus-end': 0,
  'break-end': 1,
};

/** SoneFoleyKind */
export const SONE_FOLEY: Readonly<Record<UiFoleyKind, number>> = {
  mode: 0,
  toggle: 1,
  skip: 2,
  stamp: 3,
};

export type EnsemblePalette =
  | 'auto'
  | 'tide'
  | 'felt'
  | 'hearth'
  | 'lattice'
  | 'ember'
  | 'halo'
  | 'nocturne';

/** SoneEnsemblePalette */
export const SONE_PALETTE: Readonly<Record<EnsemblePalette, number>> = {
  auto: 0,
  tide: 1,
  felt: 2,
  hearth: 3,
  lattice: 4,
  ember: 5,
  halo: 6,
  nocturne: 7,
};

/** SoneStatus */
export const SONE_STATUS = {
  ok: 0,
  invalid: 1,
  outOfMemory: 2,
  abiMismatch: 3,
} as const;

export const SONE_DSP_ABI_VERSION = 2;
export const SONE_DSP_SCOPE_FRAMES = 512;
export const SONE_DSP_MAX_BLOCK_FRAMES = 1024;

// ---------------------------------------------------------------------------
// Engine parameters shared by the WASM and native bridge backends
// ---------------------------------------------------------------------------

/**
 * Everything the DSP core needs for one `SoneEngineConfig`. The mix holds the
 * user's settings; the other fields hold playback and host state.
 */
export interface DspEngineParams {
  mix: AudioMixConfig;
  isPlaying: boolean;
  outputRoute: AudioOutputRoute;
  circadianPhase: CircadianPhase;
  /** -1 (Warm) .. 0 .. +1 (Crisp) */
  masterWarmth: number;
  /** 0..1 sleep fade multiplier. 1 = normal. */
  sleepFadeGain: number;
  sleepRemainingSec?: number;
  sleepWindowSec?: number;
  /** Continuous playback age in seconds. */
  sessionAgeSec: number;
  /** True when the user picked a key; false lets the engine roam all 12 keys. */
  userLockedKey?: boolean;
  /** True while an external pressing stream feeds the engine input. */
  pressingActive?: boolean;
  /** Root pitch of the active pressing in Hz, or 0. */
  pressingRootHz?: number;
  /** A/B live bypass of the neural AM stage. */
  neuralBypass?: boolean;
  /** Session arc beat override in Hz. null/0 = inactive. */
  arcBeatHz?: number | null;
  /** Session arc neural AM override in Hz. null/0 = inactive. */
  arcNeuralHz?: number | null;
  /** Session arc state for telemetry (used by the native host only). */
  sessionArc?: SessionArcState | null;
  palette?: EnsemblePalette;
  /** Snap neural AM rate to a tempo subdivision. */
  neuralRhythmLock?: boolean;
}

/** Telemetry decoded from the DSP core (WASM packed form or native JSON). */
export interface DspTelemetry {
  isPlaying: boolean;
  activeDeliveryMode: 'binaural' | 'isochronic';
  audioOutputRoute: AudioOutputRoute;
  leftEarHz: number;
  rightEarHz: number;
  activeCarrierHz: number;
  activeBeatHz: number;
  musicalRootHz: number;
  sampleKitLoaded: boolean;
  activeVoices: number;
  rmsLeft: number;
  rmsRight: number;
  peakLinear: number;
  gainReductionDb: number;
  faultCount: number;
  latencyFrames: number;
  chordName: string;
  keyLabel: string;
  modalFamily: string;
  macroPhaseLabel: string;
  /** Present only when the native host echoes the web session arc. */
  sessionArc?: SessionArcState;
}

// ---------------------------------------------------------------------------
// Packed config (indices 0..72)
// ---------------------------------------------------------------------------

export const PACKED_CONFIG_LENGTH = 73;

export const PACKED_CONFIG_INDEX = {
  mode: 0,
  isPlaying: 1,
  masterVolume: 2,
  sleepFadeGain: 3,
  masterWarmthTilt: 4,
  outputRoute: 5,
  circadianPhase: 6,
  sessionAgeSec: 7,
  musicSource: 8,
  hybridBalance: 9,
  musicVolume: 10,
  bpm: 11,
  brightness: 12,
  keyIndex: 13,
  userLockedKey: 14,
  drumsEnabled: 15,
  lofiGroove: 16,
  lofiTimbre: 17,
  melodyEnabled: 18,
  ambientChapter: 19,
  pressingActive: 20,
  pressingRootHz: 21,
  binauralEnabled: 22,
  binauralBeatHz: 23,
  binauralCarrierHz: 24,
  binauralHarmonicLock: 25,
  binauralToneStyle: 26,
  binauralDelivery: 27,
  binauralVolume: 28,
  neuralEnabled: 29,
  neuralModRateHz: 30,
  neuralDepth: 31,
  neuralSpatialMotion: 32,
  neuralBypass: 33,
  arcBeatOverrideHz: 34,
  arcNeuralOverrideHz: 35,
  /** atmos_level[0..9] at 36..45 */
  atmosLevel: 36,
  noiseWarmth: 46,
  noiseMotion: 47,
  noiseMeander: 48,
  /** atmos_tone[0..9] at 49..58 (< 0 = inherit noise_warmth) */
  atmosTone: 49,
  /** atmos_motion[0..9] at 59..68 (< 0 = inherit noise_motion) */
  atmosMotion: 59,
  palette: 69,
  neuralRhythmLock: 70,
  sleepRemainingSec: 71,
  sleepWindowSec: 72,
} as const;

function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function flag(value: unknown): number {
  return value ? 1 : 0;
}

function enumValue<K extends string>(
  table: Readonly<Record<K, number>>,
  key: K | undefined | null,
  fallback: number,
): number {
  if (key == null) return fallback;
  const v = (table as Record<string, number | undefined>)[key];
  return typeof v === 'number' ? v : fallback;
}

/** Positive finite override in Hz, else 0 (inactive). */
function override(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Packs the engine parameters into the 73-float layout that
 * `wasm_commit_packed_config()` reads. `wasm_commit_packed_config()` sets every
 * field, so this function writes every index (no stale values remain).
 *
 * Pass `out` to reuse an array and avoid an allocation.
 */
export function packEngineConfig(
  params: DspEngineParams,
  out: Float32Array = new Float32Array(PACKED_CONFIG_LENGTH),
): Float32Array {
  const I = PACKED_CONFIG_INDEX;
  const { mix } = params;
  const music = mix.music;
  const binaural = mix.binaural;
  const neural = mix.neural;
  const noise = mix.noise;
  const tone = mix.noiseTone ?? DEFAULT_NOISE_TONE;
  const perSound = tone.perSound ?? {};

  out[I.mode] = enumValue(SONE_MODE, mix.mode, SONE_MODE.focus);
  out[I.isPlaying] = flag(params.isPlaying);
  out[I.masterVolume] = num(mix.masterVolume, 0.78);
  out[I.sleepFadeGain] = num(params.sleepFadeGain, 1);
  out[I.sleepRemainingSec] = num(params.sleepRemainingSec, 0);
  out[I.sleepWindowSec] = num(params.sleepWindowSec, 0);
  out[I.masterWarmthTilt] = num(params.masterWarmth, 0);
  out[I.outputRoute] = enumValue(SONE_ROUTE, params.outputRoute, SONE_ROUTE.auto);
  out[I.circadianPhase] = enumValue(SONE_CIRCADIAN, params.circadianPhase, SONE_CIRCADIAN.day);
  out[I.sessionAgeSec] = Math.max(0, num(params.sessionAgeSec, 0));

  out[I.musicSource] = enumValue(SONE_SOURCE, music.source, SONE_SOURCE.hybrid);
  out[I.hybridBalance] = num(music.hybridBalance, 0.5);
  out[I.musicVolume] = num(music.volume, 0.72);
  out[I.bpm] = num(music.bpm, 74);
  out[I.brightness] = num(music.brightness, 0.5);
  out[I.keyIndex] = Math.trunc(num(music.keyIndex, 0));
  out[I.userLockedKey] = flag(params.userLockedKey);
  out[I.drumsEnabled] = flag(music.drumsEnabled);
  out[I.lofiGroove] = enumValue(SONE_GROOVE, music.lofiGroove, SONE_GROOVE.auto);
  out[I.lofiTimbre] = enumValue(SONE_TIMBRE, music.lofiTimbre, SONE_TIMBRE.auto);
  out[I.melodyEnabled] = flag(music.melodyEnabled);
  out[I.ambientChapter] = enumValue(SONE_CHAPTER, music.ambientChapter, SONE_CHAPTER.auto);
  out[I.pressingActive] = flag(params.pressingActive);
  out[I.pressingRootHz] = Math.max(0, num(params.pressingRootHz, 0));

  out[I.binauralEnabled] = flag(binaural.enabled);
  out[I.binauralBeatHz] = num(binaural.beatHz, 14);
  out[I.binauralCarrierHz] = num(binaural.carrierHz, 196);
  out[I.binauralHarmonicLock] = flag(binaural.harmonicLock);
  out[I.binauralToneStyle] = enumValue(SONE_TONE, binaural.toneStyle, SONE_TONE.velvet);
  out[I.binauralDelivery] = enumValue(SONE_DELIVERY, binaural.deliveryMode, SONE_DELIVERY.auto);
  out[I.binauralVolume] = num(binaural.volume, 0);

  out[I.neuralEnabled] = flag(neural.enabled);
  out[I.neuralModRateHz] = num(neural.modRateHz, 14);
  out[I.neuralDepth] = num(neural.depth, 0);
  out[I.neuralSpatialMotion] = flag(neural.spatialMotion);
  out[I.neuralBypass] = flag(params.neuralBypass);
  out[I.arcBeatOverrideHz] = override(params.arcBeatHz);
  out[I.arcNeuralOverrideHz] = override(params.arcNeuralHz);

  for (let i = 0; i < SONE_ATMOS_ORDER.length; i++) {
    const key = SONE_ATMOS_ORDER[i];
    const sculpt = perSound[key];
    out[I.atmosLevel + i] = Math.max(0, num(noise[key], 0));
    out[I.atmosTone + i] = num(sculpt?.tone, -1);
    out[I.atmosMotion + i] = num(sculpt?.motion, -1);
  }
  out[I.noiseWarmth] = num(tone.warmth, DEFAULT_NOISE_TONE.warmth);
  out[I.noiseMotion] = num(tone.motion, DEFAULT_NOISE_TONE.motion);
  out[I.noiseMeander] = flag(tone.meander);

  out[I.palette] = enumValue(SONE_PALETTE, params.palette ?? music.palette, SONE_PALETTE.auto);
  out[I.neuralRhythmLock] = flag(params.neuralRhythmLock ?? neural.rhythmLock);

  return out;
}

// ---------------------------------------------------------------------------
// Packed telemetry (scalars 0..15 + 112 string bytes)
// ---------------------------------------------------------------------------

export const PACKED_TELEMETRY_LENGTH = 16;
export const PACKED_TELEMETRY_STRING_BYTES = 112;

export const PACKED_TELEMETRY_INDEX = {
  isPlaying: 0,
  activeDeliveryMode: 1,
  outputRoute: 2,
  leftEarHz: 3,
  rightEarHz: 4,
  activeCarrierHz: 5,
  activeBeatHz: 6,
  musicalRootHz: 7,
  sampleKitLoaded: 8,
  activeVoices: 9,
  rmsLeft: 10,
  rmsRight: 11,
  peakLinear: 12,
  gainReductionDb: 13,
  faultCount: 14,
  latencyFrames: 15,
} as const;

/** [offset, length] of each null-terminated ASCII slice in the strings block. */
export const PACKED_TELEMETRY_STRINGS = {
  chordName: [0, 32],
  keyLabel: [32, 24],
  modalFamily: [56, 24],
  macroPhaseLabel: [80, 32],
} as const;

const ROUTE_BY_VALUE: readonly AudioOutputRoute[] = (() => {
  const list: AudioOutputRoute[] = [];
  for (const [route, value] of Object.entries(SONE_ROUTE) as [AudioOutputRoute, number][]) {
    list[value] = route;
  }
  return list;
})();

export function outputRouteFromValue(value: number): AudioOutputRoute {
  return ROUTE_BY_VALUE[Math.trunc(value)] ?? 'auto';
}

function decodeAscii(bytes: Uint8Array, offset: number, length: number): string {
  const end = Math.min(bytes.length, offset + length);
  let text = '';
  for (let i = offset; i < end; i++) {
    const c = bytes[i];
    if (c === 0) break;
    text += String.fromCharCode(c);
  }
  return text;
}

function scalar(scalars: Float32Array, index: number): number {
  const v = scalars[index];
  return Number.isFinite(v) ? v : 0;
}

/** Decodes the packed telemetry posted by the AudioWorklet. */
export function unpackTelemetry(scalars: Float32Array, strings: Uint8Array): DspTelemetry {
  const I = PACKED_TELEMETRY_INDEX;
  const S = PACKED_TELEMETRY_STRINGS;
  return {
    isPlaying: scalar(scalars, I.isPlaying) !== 0,
    activeDeliveryMode:
      Math.trunc(scalar(scalars, I.activeDeliveryMode)) === SONE_DELIVERY.isochronic
        ? 'isochronic'
        : 'binaural',
    audioOutputRoute: outputRouteFromValue(scalar(scalars, I.outputRoute)),
    leftEarHz: scalar(scalars, I.leftEarHz),
    rightEarHz: scalar(scalars, I.rightEarHz),
    activeCarrierHz: scalar(scalars, I.activeCarrierHz),
    activeBeatHz: scalar(scalars, I.activeBeatHz),
    musicalRootHz: scalar(scalars, I.musicalRootHz),
    sampleKitLoaded: scalar(scalars, I.sampleKitLoaded) !== 0,
    activeVoices: Math.trunc(scalar(scalars, I.activeVoices)),
    rmsLeft: scalar(scalars, I.rmsLeft),
    rmsRight: scalar(scalars, I.rmsRight),
    peakLinear: scalar(scalars, I.peakLinear),
    gainReductionDb: scalar(scalars, I.gainReductionDb),
    faultCount: Math.trunc(scalar(scalars, I.faultCount)),
    latencyFrames: Math.trunc(scalar(scalars, I.latencyFrames)),
    chordName: decodeAscii(strings, S.chordName[0], S.chordName[1]),
    keyLabel: decodeAscii(strings, S.keyLabel[0], S.keyLabel[1]),
    modalFamily: decodeAscii(strings, S.modalFamily[0], S.modalFamily[1]),
    macroPhaseLabel: decodeAscii(strings, S.macroPhaseLabel[0], S.macroPhaseLabel[1]),
  };
}

// ---------------------------------------------------------------------------
// Backend contract shared by WasmDspBackend and NativeBridgeBackend
// ---------------------------------------------------------------------------

export interface DspBackend {
  /** Visualizer scope readers (left, right, master) fed by the DSP scope ring. */
  readonly scope: DspScopeBank;
  start(params: DspEngineParams): Promise<void>;
  /** Merges the patch into the current params and sends the change. */
  updateConfig(patch: Partial<DspEngineParams>): void;
  nextVariation(): void;
  triggerChime(kind: ChimeKind): void;
  triggerFoley(kind: UiFoleyKind): void;
  resetSessionAge(): void;
  setScopeEnabled(enabled: boolean): void;
  subscribeTelemetry(cb: (t: DspTelemetry) => void): () => void;
  getTelemetry(): DspTelemetry | null;
  dispose(): void;
}
