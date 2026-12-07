import {
  ATMOSPHERE_KEYS,
  DEFAULT_NOISE_TONE,
  normalizeAudioOutputRoute,
  type AtmosphereKey,
  type AudioOutputRoute,
  type NoiseMixerConfig,
  type NoiseToneConfig,
  type ResolvedNoiseRoute,
} from '../types/audio';
import {
  computeMasterTiltDb,
  computeNoiseChannelGain,
  createSpectralNoiseParams,
  resolveSpectralWarmth,
  SpectralNoiseGenerator,
  SPECTRAL_NOISE_COLORS,
  type NoiseGainResult,
  type SpectralNoiseColor,
  type StereoNoiseData,
} from './spectralNoise';
import {
  BUTTERWORTH_Q_DB,
  clamp,
  createSeamlessStereoBuffer,
  createStereoPannerPool,
  smoothParam,
  FadeRetirement,
  ScheduledVoices,
  startSine,
  stopSource,
  type StereoPannerPool,
} from './utils';

/** Pool of exact-spectrum circular IFFT buffers per color. */
const SPECTRAL_POOL_SIZE = 3;
/** One fresh buffer replaces the oldest pool slot this often while playing (seconds). */
const SPECTRAL_REFRESH_SEC = 60;
/** Equal-power crossfade when the output route changes (seconds). */
const SPECTRAL_ROUTE_XFADE_SEC = 1.2;

interface SpectralVoice {
  src: AudioBufferSourceNode;
  gain: GainNode;
  startTime: number;
  startOffset: number;
  /** Context time after which the voice is silent and can be disconnected. */
  releaseAt: number;
}

interface SpectralNoiseChannel {
  key: SpectralNoiseColor;
  /** Fader x 3-cap gain x meander x stack trim. */
  gain: GainNode;
  /** Live Warmth: ONE highshelf + ONE Butterworth lowpass (Q = -3.0103 dB). */
  shelf: BiquadFilterNode;
  lp: BiquadFilterNode;
  /** Swell LFO stage (max multiplier is exactly 1.0). */
  swellGain: GainNode;
  swellDepths: GainNode[];
  swellWeights: number[];
  lfoRates: number[];
  swellMid: number;
  swellMax: number;
  lfos: OscillatorNode[] | null;
  pool: AudioBuffer[];
  poolRoute: ResolvedNoiseRoute | null;
  poolCursor: number;
  /** Increments to drop stale generator replies (route change, retire, dispose). */
  epoch: number;
  pendingFills: number;
  refreshPending: boolean;
  active: SpectralVoice | null;
  retiring: SpectralVoice[];
  fadeEndTime: number;
  nextHopTime: number;
  nextRefreshTime: number;
  cap: NoiseGainResult | null;
  /** Previous route cap kept while a route crossfade runs (min of both is used). */
  prevCapGain: number;
  capBlendUntil: number;
}

interface BufferNoiseChannel {
  key: SampledAtmosphereKey;
  sourceA: AudioBufferSourceNode | null;
  sourceB: AudioBufferSourceNode | null;
  layerAGain: GainNode | null;
  layerBGain: GainNode | null;
  layerTargetA: AudioNode;
  layerTargetB: AudioNode;
  lfos?: OscillatorNode[];
  gain: GainNode;
  bufferA: AudioBuffer | null;
  bufferB: AudioBuffer | null;
  buildBuffers: () => [AudioBuffer, AudioBuffer];
  rateB: number;
  rateJitter: number;
  trim: number;
  activeLayer: 'A' | 'B';
  nextHopTime: number;
  fadeEndTime: number;
  startLfos?: (now: number) => OscillatorNode[];
}

// Precomputed 256-point equal-power crossfade curves (cos² + sin² === 1.000 at every point)
const EQUAL_POWER_IN = (() => {
  const arr = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    arr[i] = Math.sin((i / 255) * Math.PI * 0.5);
  }
  arr[0] = 0;
  arr[255] = 1;
  return arr;
})();

const EQUAL_POWER_OUT = (() => {
  const arr = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    arr[i] = Math.cos((i / 255) * Math.PI * 0.5);
  }
  arr[0] = 1;
  arr[255] = 0;
  return arr;
})();

interface BowlOscVoice {
  osc: OscillatorNode;
  gain: GainNode;
  panner: StereoPannerNode;
}

type SampledAtmosphereKey = 'fire' | 'rain' | 'waves' | 'vinyl' | 'wind' | 'thunder';
type AtmosphereSampleState = 'idle' | 'loading' | 'loaded' | 'failed';

const ATMOSPHERE_SAMPLE_PATHS: Record<SampledAtmosphereKey, string> = {
  fire: '/samples/atmosphere/fire.mp3',
  rain: '/samples/atmosphere/rain.mp3',
  waves: '/samples/atmosphere/waves.mp3',
  vinyl: '/samples/atmosphere/vinyl.mp3',
  wind: '/samples/atmosphere/wind.mp3',
  thunder: '/samples/atmosphere/thunder.mp3',
};

/**
 * Per-atmosphere asymmetric dual-layer loop ratios & subtle micro-pitch offsets.
 * Pairing full trimmed loop A with a stereo-mirrored, offset, mutually-prime sub-loop B
 * eliminates 30–36s landmark repetition and extends effective cycle period past 30–60+ minutes.
 */
const SAMPLED_DUAL_SPECS: Record<
  SampledAtmosphereKey,
  { lenRatioB: number; startOffsetFrac: number; rateB: number; xfadeSec: number }
> = {
  rain: { lenRatioB: 0.713, startOffsetFrac: 0.37, rateB: 0.968, xfadeSec: 1.4 },
  fire: { lenRatioB: 0.683, startOffsetFrac: 0.43, rateB: 0.962, xfadeSec: 1.3 },
  waves: { lenRatioB: 0.727, startOffsetFrac: 0.41, rateB: 0.958, xfadeSec: 1.8 },
  wind: { lenRatioB: 0.691, startOffsetFrac: 0.31, rateB: 0.965, xfadeSec: 1.5 },
  vinyl: { lenRatioB: 0.733, startOffsetFrac: 0.47, rateB: 0.985, xfadeSec: 1.1 },
  thunder: { lenRatioB: 0.677, startOffsetFrac: 0.53, rateB: 0.94, xfadeSec: 1.6 },
};

function isSampledAtmosphere(key: AtmosphereKey): key is SampledAtmosphereKey {
  return (
    key === 'fire' ||
    key === 'rain' ||
    key === 'waves' ||
    key === 'vinyl' ||
    key === 'wind' ||
    key === 'thunder'
  );
}

function isSpectralNoiseKey(key: AtmosphereKey): key is SpectralNoiseColor {
  return key === 'brown' || key === 'pink' || key === 'white';
}

function resolveAtmosphereUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const meta = import.meta as ImportMeta & { env?: { BASE_URL?: string } };
  const base = meta.env?.BASE_URL ?? '/';
  const normalizedBase = base.endsWith('/') ? base.slice(0, -1) : base;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${normalizedBase}${normalizedPath}`;
}

/**
 * Trims MP3 encoder priming/padding silence and builds TWO uncorrelated seamless stereo loops:
 * - Buffer A: full trimmed recording with equal-power loop crossfade.
 * - Buffer B: offset, mutually-prime length sub-window with swapped L/R channels so stereo
 *   landmarks never align with Layer A (eliminating 30s loop perception with zero extra download).
 */
function createDualSeamlessLoopsFromDecoded(
  ctx: AudioContext,
  decoded: AudioBuffer,
  spec: { lenRatioB: number; startOffsetFrac: number; xfadeSec: number },
  trimSec = 0.08
): [AudioBuffer, AudioBuffer] {
  const sampleRate = decoded.sampleRate;
  const srcLen = decoded.length;
  const trimSamples = Math.min(
    Math.floor(sampleRate * trimSec),
    Math.floor(srcLen * 0.08)
  );
  const usableLen = Math.max(512, srcLen - trimSamples * 2);
  const srcChannels = decoded.numberOfChannels;

  const buildWindow = (
    startOffsetSamples: number,
    windowTotalSamples: number,
    xfadeSec: number,
    swapStereo: boolean
  ): AudioBuffer => {
    const safeTotal = Math.min(usableLen, Math.max(512, windowTotalSamples));
    const xfadeSamples = Math.min(
      Math.floor(sampleRate * xfadeSec),
      Math.floor(safeTotal * 0.25)
    );
    const loopLen = Math.max(256, safeTotal - xfadeSamples);
    const out = ctx.createBuffer(2, loopLen, sampleRate);

    const readCircular = (chData: Float32Array, relIdx: number): number => {
      const wrapped = ((startOffsetSamples + relIdx) % usableLen + usableLen) % usableLen;
      return chData[trimSamples + wrapped];
    };

    for (let ch = 0; ch < 2; ch++) {
      const srcChIdx = swapStereo ? 1 - ch : ch;
      const src = decoded.getChannelData(Math.min(srcChIdx, srcChannels - 1));
      const dst = out.getChannelData(ch);

      for (let i = 0; i < loopLen; i++) {
        if (i < xfadeSamples) {
          const u = i / xfadeSamples;
          const fadeIn = Math.sin(u * Math.PI * 0.5);
          const fadeOut = Math.cos(u * Math.PI * 0.5);
          dst[i] =
            readCircular(src, i) * fadeIn +
            readCircular(src, loopLen + i) * fadeOut;
        } else {
          dst[i] = readCircular(src, i);
        }
      }
    }

    return out;
  };

  const bufA = buildWindow(0, usableLen, spec.xfadeSec, false);
  const offsetB = Math.floor(usableLen * spec.startOffsetFrac);
  const lenB = Math.floor(usableLen * spec.lenRatioB);
  const bufB = buildWindow(offsetB, lenB, spec.xfadeSec, true);

  return [bufA, bufB];
}

const DEFAULT_NOISE_CONFIG: NoiseMixerConfig = {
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

function sanitizeNoiseConfig(config: Partial<NoiseMixerConfig>): NoiseMixerConfig {
  return {
    brown: clamp(config.brown ?? 0, 0, 1),
    pink: clamp(config.pink ?? 0, 0, 1),
    white: clamp(config.white ?? 0, 0, 1),
    rain: clamp(config.rain ?? 0, 0, 1),
    vinyl: clamp(config.vinyl ?? 0, 0, 1),
    fire: clamp(config.fire ?? 0, 0, 1),
    wind: clamp(config.wind ?? 0, 0, 1),
    waves: clamp(config.waves ?? 0, 0, 1),
    thunder: clamp(config.thunder ?? 0, 0, 1),
    bowl: clamp(config.bowl ?? 0, 0, 1),
  };
}

function sanitizeNoiseTone(raw?: NoiseToneConfig): NoiseToneConfig {
  if (!raw) {
    return {
      warmth: DEFAULT_NOISE_TONE.warmth,
      motion: DEFAULT_NOISE_TONE.motion,
      meander: false,
      perSound: {},
    };
  }
  const perSound: NoiseToneConfig['perSound'] = {};
  if (raw.perSound) {
    for (const key of ATMOSPHERE_KEYS) {
      const entry = raw.perSound[key];
      if (!entry) continue;
      const clean: { tone?: number; motion?: number } = {};
      if (typeof entry.tone === 'number' && Number.isFinite(entry.tone)) {
        clean.tone = clamp(entry.tone, 0, 1);
      }
      if (typeof entry.motion === 'number' && Number.isFinite(entry.motion)) {
        clean.motion = clamp(entry.motion, 0, 1);
      }
      if (clean.tone !== undefined || clean.motion !== undefined) {
        perSound[key] = clean;
      }
    }
  }
  return {
    warmth: clamp(raw.warmth ?? DEFAULT_NOISE_TONE.warmth, 0, 1),
    motion: clamp(raw.motion ?? DEFAULT_NOISE_TONE.motion, 0, 1),
    meander: Boolean(raw.meander),
    perSound,
  };
}

/** Mutually prime slow meander periods (seconds) & phase offsets so multi-fader mixes breathe organically. */
const MEANDER_SPECS: Record<AtmosphereKey, { periodSec: number; phase: number }> = {
  brown: { periodSec: 211, phase: 0.4 },
  pink: { periodSec: 173, phase: 1.9 },
  white: { periodSec: 157, phase: 3.1 },
  rain: { periodSec: 191, phase: 0.0 },
  vinyl: { periodSec: 251, phase: 2.3 },
  fire: { periodSec: 163, phase: 4.2 },
  wind: { periodSec: 139, phase: 1.1 },
  waves: { periodSec: 229, phase: 5.0 },
  thunder: { periodSec: 277, phase: 2.8 },
  bowl: { periodSec: 241, phase: 0.9 },
};

function expLerp(minHz: number, maxHz: number, t: number): number {
  const u = clamp(t, 0, 1);
  return minHz * Math.pow(maxHz / minHz, u);
}

/**
 * 2-segment logarithmic filter curve hitting minHz @ 0, midHz @ 0.5, and maxHz @ 1.0 cleanly.
 */
function expLerp3(minHz: number, midHz: number, maxHz: number, t: number): number {
  const u = clamp(t, 0, 1);
  if (u <= 0.5) {
    return expLerp(minHz, midHz, u * 2);
  }
  return expLerp(midHz, maxHz, (u - 0.5) * 2);
}

/**
 * Maps effective motion [0, 1] cleanly:
 * - <= 0.02 ("Still"): strictly 0 (rock-steady sleep blanket)
 * - 0.5 ("Balanced"): exact midVal
 * - 1.0 ("Drift"): expressive maxVal
 */
function motionScale(effMotion: number, midVal: number, maxVal: number): number {
  const m = clamp(effMotion, 0, 1);
  if (m <= 0.02) return 0;
  if (m <= 0.5) {
    return midVal * ((m - 0.02) / 0.48);
  }
  return midVal + (maxVal - midVal) * ((m - 0.5) / 0.5);
}

/**
 * Zero-Loop Stereo Atmosphere & Procedural Noise Engine (v3).
 *
 * Key anti-repetition & anti-fatigue breakthroughs (100% standard Web Audio, WKWebView-safe):
 * - Dual-Stream Mutually-Prime Noise Floors (`brown`, `pink`, `white`): pairs two uncorrelated
 *   mutually-prime buffers (10.7–19.7s) at irrational rate ratios with slow crossfade drift ->
 *   effectively infinite, zero 6s/12s autocorrelation artifacts.
 * - Asymmetric Dual-Layer Phase-Drifting Atmospheres (`rain`, `fire`, `waves`, `wind`, `vinyl`, `thunder`):
 *   splits each recording into full loop A + offset stereo-mirrored mutually-prime sub-loop B
 *   at subtle rate offset with slow 1/f layer crossfading -> destroys 30–36s landmark repetition.
 * - Real-Time Poisson Micro-Event Scatterer (`tickEvents()`): overlays subtle unrepeatable
 *   droplets, cedar ticks, vinyl dust specks, and distant thunder rumbles via a zero-allocation panner pool.
 * - Irrational-Ratio (1/f) Dual-LFO Motion + 2–5 kHz ear-comfort spectral shaping across every channel.
 */
export class NoiseMixer {
  private readonly ctx: AudioContext;
  /** Spectral brown / pink / white only (engine: noise master chain, never the limiter). */
  private readonly outputNode: GainNode;
  /** Sampled atmospheres, micro-events and the bowl (engine: music path + limiter, as in v3). */
  private readonly atmosphereOutputNode: GainNode;

  private readonly channels: Record<SampledAtmosphereKey, BufferNoiseChannel>;
  private readonly spectral: Record<SpectralNoiseColor, SpectralNoiseChannel>;
  private readonly generator: SpectralNoiseGenerator;
  private readonly isOfflineContext: boolean;
  private outputRoute: AudioOutputRoute = 'auto';
  private noiseRoute: ResolvedNoiseRoute = 'auto';
  private masterWarmthTilt = 0;
  private readonly extraNodes: AudioNode[] = [];
  private readonly retirements = new Map<AtmosphereKey, FadeRetirement>();
  private readonly inactiveBuffers = new Set<BufferNoiseChannel>();
  private readonly events = new ScheduledVoices();

  // Shared zero-allocation spatial panner pool & micro-noise burst buffer for Poisson nature events
  private readonly eventBus: GainNode;
  private readonly eventPannerPool: StereoPannerPool;
  private readonly eventNoiseBuffer: AudioBuffer;
  private nextRainDropTime = 0;
  private nextFireTickTime = 0;
  private nextVinylTickTime = 0;
  private nextThunderRollTime = 0;

  // Lazy start flags for channel-specific LFOs & real CC0 atmosphere recording states
  private readonly sampleStates: Record<SampledAtmosphereKey, AtmosphereSampleState> = {
    fire: 'idle',
    rain: 'idle',
    waves: 'idle',
    vinyl: 'idle',
    wind: 'idle',
    thunder: 'idle',
  };
  private readonly sampleAbortControllers: Partial<
    Record<SampledAtmosphereKey, AbortController>
  > = {};

  // Real-time Warmth (tone) & Motion sculpting node references for the sampled atmospheres
  private readonly rainLp: BiquadFilterNode;
  private readonly rainSwellGain: GainNode;
  private readonly rainSwellDepth: GainNode;
  private readonly rainSwellDepth2: GainNode;
  private readonly rainPanDepth: GainNode;

  private readonly vinylLp: BiquadFilterNode;
  private readonly vinylToneDepth: GainNode;
  private readonly vinylSwellGain: GainNode;
  private readonly vinylSwellDepth: GainNode;
  private readonly fireLp: BiquadFilterNode;

  private readonly windFilterL: BiquadFilterNode;
  private readonly windFilterR: BiquadFilterNode;
  private readonly windDepthL: GainNode;
  private readonly windDepthR: GainNode;
  private readonly windAirLp: BiquadFilterNode;
  private readonly windPanDepth: GainNode;

  private readonly wavesLp: BiquadFilterNode;
  private readonly wavesSwellGain: GainNode;
  private readonly wavesSwellDepth: GainNode;
  private readonly wavesSwellDepth2: GainNode;
  private readonly wavesPanDepth: GainNode;

  private readonly thunderLp: BiquadFilterNode;

  // Singing bowl real-time bronze synthesizer (lazy-started on first bowl > 0.005)
  private readonly bowlGain: GainNode;
  private readonly bowlSwellGain: GainNode;
  private readonly bowlFilter: BiquadFilterNode;
  private readonly bowlSwellDepth: GainNode;
  private readonly bowlSwellDepthB: GainNode;
  private readonly bowlVoices: BowlOscVoice[] = [];
  private bowlLfos: OscillatorNode[] = [];
  private bowlStarted = false;

  private running = false;
  private disposed = false;
  private config: NoiseMixerConfig = { ...DEFAULT_NOISE_CONFIG };
  private toneConfig: NoiseToneConfig = sanitizeNoiseTone(DEFAULT_NOISE_TONE);
  private meanderElapsedSec = 0;

  constructor(ctx: AudioContext) {
    this.ctx = ctx;

    this.outputNode = ctx.createGain();
    this.outputNode.gain.value = 1;
    this.outputNode.channelCount = 2;
    this.outputNode.channelCountMode = 'explicit';

    this.atmosphereOutputNode = ctx.createGain();
    this.atmosphereOutputNode.gain.value = 1;
    this.atmosphereOutputNode.channelCount = 2;
    this.atmosphereOutputNode.channelCountMode = 'explicit';

    // Shared Poisson micro-event bus (zero per-event StereoPanner allocations)
    this.eventBus = ctx.createGain();
    this.eventBus.gain.value = 1;
    this.eventBus.channelCount = 2;
    this.eventBus.channelCountMode = 'explicit';
    this.eventBus.connect(this.atmosphereOutputNode);
    this.eventPannerPool = createStereoPannerPool(ctx, this.eventBus, 0.58, 9);
    this.eventNoiseBuffer = this.buildEventNoiseBuffer();

    const makeLayerPair = (target: AudioNode, panSpread = 0) => {
      let layerTargetA = target;
      let layerTargetB = target;
      if (panSpread > 0.001) {
        const panA = ctx.createStereoPanner();
        panA.pan.value = -panSpread;
        const panB = ctx.createStereoPanner();
        panB.pan.value = panSpread;
        panA.connect(target);
        panB.connect(target);
        this.extraNodes.push(panA, panB);
        layerTargetA = panA;
        layerTargetB = panB;
      }
      return { layerAGain: null, layerBGain: null, layerTargetA, layerTargetB };
    };

    // 1–3. Brown / Pink / White: Spectral Noise Engine v4.
    // Pool of exact circular IFFT buffers per route at unity playback rate, ONE highshelf + ONE
    // Butterworth lowpass for live Warmth, no pan LFO (coherent mono bass stays phase-locked).
    this.isOfflineContext =
      typeof OfflineAudioContext !== 'undefined' &&
      (ctx as unknown) instanceof OfflineAudioContext;
    this.generator = new SpectralNoiseGenerator(!this.isOfflineContext);

    const makeSpectral = (
      key: SpectralNoiseColor,
      lfoRates: number[],
      swellWeights: number[],
      swellMid: number,
      swellMax: number
    ): SpectralNoiseChannel => {
      const warmth = resolveSpectralWarmth(key, 0.5, ctx.sampleRate);
      const gain = ctx.createGain();
      gain.gain.value = 0;
      gain.channelCount = 2;
      gain.channelCountMode = 'explicit';
      const shelf = ctx.createBiquadFilter();
      shelf.type = 'highshelf';
      shelf.frequency.value = warmth.shelfHz;
      shelf.gain.value = warmth.shelfDb;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = warmth.lpHz;
      lp.Q.value = BUTTERWORTH_Q_DB;
      const swellGain = ctx.createGain();
      swellGain.gain.value = 1;
      const swellDepths = lfoRates.map(() => {
        const depth = ctx.createGain();
        depth.gain.value = 0;
        depth.connect(swellGain.gain);
        return depth;
      });
      gain.connect(shelf);
      shelf.connect(lp);
      lp.connect(swellGain);
      swellGain.connect(this.outputNode);
      return {
        key,
        gain,
        shelf,
        lp,
        swellGain,
        swellDepths,
        swellWeights,
        lfoRates,
        swellMid,
        swellMax,
        lfos: null,
        pool: [],
        poolRoute: null,
        poolCursor: 0,
        epoch: 0,
        pendingFills: 0,
        refreshPending: false,
        active: null,
        retiring: [],
        fadeEndTime: 0,
        nextHopTime: 0,
        nextRefreshTime: 0,
        cap: null,
        prevCapGain: 0,
        capBlendUntil: 0,
      };
    };

    this.spectral = {
      brown: makeSpectral('brown', [0.059, 0.097], [0.65, 0.35], 0.05, 0.14),
      pink: makeSpectral('pink', [0.067], [1], 0.05, 0.15),
      white: makeSpectral('white', [0.073], [1], 0.05, 0.15),
    };

    // 4. Rain: warm 62 Hz HP -> 3.8 kHz ear-comfort dip -> sweepable LP + dual-LFO 1/f gust swell
    const rainGain = ctx.createGain();
    rainGain.gain.value = 0;
    const rainLayers = makeLayerPair(rainGain, 0.16);
    const rainHp = ctx.createBiquadFilter();
    rainHp.type = 'highpass';
    rainHp.frequency.value = 62;
    rainHp.Q.value = BUTTERWORTH_Q_DB;
    const rainComfortDip = ctx.createBiquadFilter();
    rainComfortDip.type = 'peaking';
    rainComfortDip.frequency.value = 3900;
    rainComfortDip.Q.value = 1.1;
    rainComfortDip.gain.value = -2.4; // Gently tames harsh greenhouse 4 kHz glare while keeping crisp rain sheen
    const rainLp = ctx.createBiquadFilter();
    rainLp.type = 'lowpass';
    rainLp.frequency.value = 6400;
    rainLp.Q.value = BUTTERWORTH_Q_DB;
    const rainSwellGain = ctx.createGain();
    rainSwellGain.gain.value = 0.9;
    const rainSwellDepth = ctx.createGain();
    rainSwellDepth.gain.value = 0.11;
    rainSwellDepth.connect(rainSwellGain.gain);
    const rainSwellDepth2 = ctx.createGain();
    rainSwellDepth2.gain.value = 0.07;
    rainSwellDepth2.connect(rainSwellGain.gain);
    const rainPanner = ctx.createStereoPanner();
    const rainPanDepth = ctx.createGain();
    rainPanDepth.gain.value = 0.16;
    rainPanDepth.connect(rainPanner.pan);
    rainGain.connect(rainHp);
    rainHp.connect(rainComfortDip);
    rainComfortDip.connect(rainLp);
    rainLp.connect(rainSwellGain);
    rainSwellGain.connect(rainPanner);
    rainPanner.connect(this.atmosphereOutputNode);
    this.rainLp = rainLp;
    this.rainSwellGain = rainSwellGain;
    this.rainSwellDepth = rainSwellDepth;
    this.rainSwellDepth2 = rainSwellDepth2;
    this.rainPanDepth = rainPanDepth;
    this.extraNodes.push(
      rainHp,
      rainComfortDip,
      rainLp,
      rainSwellGain,
      rainSwellDepth,
      rainSwellDepth2,
      rainPanner,
      rainPanDepth
    );

    // 5. Vinyl: warm analog needle shelf + gentle transient soft-clipper + slow organic drift
    const vinylGain = ctx.createGain();
    vinylGain.gain.value = 0;
    const vinylLayers = makeLayerPair(vinylGain);
    const vinylSoftClip = ctx.createWaveShaper();
    // Gentle tanh curve rounds off harsh -0.1 dBFS crackle spikes in vinyl.mp3 into warm wax dust
    {
      const curve = new Float32Array(1024);
      const drive = 1.65;
      const norm = Math.tanh(drive);
      for (let i = 0; i < 1024; i++) {
        const x = (i * 2) / 1023 - 1;
        curve[i] = (Math.tanh(x * drive) / norm) * 0.72;
      }
      vinylSoftClip.curve = curve;
    }
    const vinylLp = ctx.createBiquadFilter();
    vinylLp.type = 'lowpass';
    vinylLp.frequency.value = 3400;
    vinylLp.Q.value = BUTTERWORTH_Q_DB;
    const vinylToneDepth = ctx.createGain();
    vinylToneDepth.gain.value = 520;
    vinylToneDepth.connect(vinylLp.frequency);
    const vinylSwellGain = ctx.createGain();
    vinylSwellGain.gain.value = 0.91;
    const vinylSwellDepth = ctx.createGain();
    vinylSwellDepth.gain.value = 0.14;
    vinylSwellDepth.connect(vinylSwellGain.gain);
    vinylGain.connect(vinylSoftClip);
    vinylSoftClip.connect(vinylLp);
    vinylLp.connect(vinylSwellGain);
    vinylSwellGain.connect(this.atmosphereOutputNode);
    this.vinylLp = vinylLp;
    this.vinylToneDepth = vinylToneDepth;
    this.vinylSwellGain = vinylSwellGain;
    this.vinylSwellDepth = vinylSwellDepth;
    this.extraNodes.push(vinylSoftClip, vinylLp, vinylToneDepth, vinylSwellGain, vinylSwellDepth);

    // 6. Fire: warm 56 Hz HP -> gentle 4 kHz ember comfort cushion -> sweepable LP
    const fireGain = ctx.createGain();
    fireGain.gain.value = 0;
    const fireLayers = makeLayerPair(fireGain, 0.14);
    const fireHp = ctx.createBiquadFilter();
    fireHp.type = 'highpass';
    fireHp.frequency.value = 56;
    fireHp.Q.value = BUTTERWORTH_Q_DB;
    const fireComfortDip = ctx.createBiquadFilter();
    fireComfortDip.type = 'peaking';
    fireComfortDip.frequency.value = 3800;
    fireComfortDip.Q.value = 1.05;
    fireComfortDip.gain.value = -1.8;
    const fireLp = ctx.createBiquadFilter();
    fireLp.type = 'lowpass';
    fireLp.frequency.value = 7200;
    fireLp.Q.value = BUTTERWORTH_Q_DB;
    fireGain.connect(fireHp);
    fireHp.connect(fireComfortDip);
    fireComfortDip.connect(fireLp);
    fireLp.connect(this.atmosphereOutputNode);
    this.fireLp = fireLp;
    this.extraNodes.push(fireHp, fireComfortDip, fireLp);

    // 7. Wind: sweeping warm pine-forest stereo gusts (warm low-mid body + dual resonant sweeps)
    const windGain = ctx.createGain();
    windGain.gain.value = 0;
    const windLayers = makeLayerPair(windGain);
    const windWarmShelf = ctx.createBiquadFilter();
    windWarmShelf.type = 'lowshelf';
    windWarmShelf.frequency.value = 220;
    windWarmShelf.gain.value = 1.0;
    const windSplitter = ctx.createChannelSplitter(2);
    const windFilterL = ctx.createBiquadFilter();
    windFilterL.type = 'bandpass';
    windFilterL.frequency.value = 590;
    windFilterL.Q.value = 0.65;
    const windFilterR = ctx.createBiquadFilter();
    windFilterR.type = 'bandpass';
    windFilterR.frequency.value = 660;
    windFilterR.Q.value = 0.65;
    const windDepthL = ctx.createGain();
    windDepthL.gain.value = 290;
    windDepthL.connect(windFilterL.frequency);
    const windDepthR = ctx.createGain();
    windDepthR.gain.value = 310;
    windDepthR.connect(windFilterR.frequency);
    const windMerger = ctx.createChannelMerger(2);
    const windAirHp = ctx.createBiquadFilter();
    windAirHp.type = 'highpass';
    windAirHp.frequency.value = 240;
    windAirHp.Q.value = BUTTERWORTH_Q_DB;
    const windAirLp = ctx.createBiquadFilter();
    windAirLp.type = 'lowpass';
    windAirLp.frequency.value = 1650;
    windAirLp.Q.value = BUTTERWORTH_Q_DB;
    const windAirGain = ctx.createGain();
    windAirGain.gain.value = 0.24;
    const windPanner = ctx.createStereoPanner();
    const windPanDepth = ctx.createGain();
    windPanDepth.gain.value = 0.22;
    windPanDepth.connect(windPanner.pan);
    windGain.connect(windWarmShelf);
    windWarmShelf.connect(windSplitter);
    windSplitter.connect(windFilterL, 0);
    windSplitter.connect(windFilterR, 1);
    windFilterL.connect(windMerger, 0, 0);
    windFilterR.connect(windMerger, 0, 1);
    windMerger.connect(windPanner);
    windWarmShelf.connect(windAirHp);
    windAirHp.connect(windAirLp);
    windAirLp.connect(windAirGain);
    windAirGain.connect(windPanner);
    windPanner.connect(this.atmosphereOutputNode);
    this.windFilterL = windFilterL;
    this.windFilterR = windFilterR;
    this.windDepthL = windDepthL;
    this.windDepthR = windDepthR;
    this.windAirLp = windAirLp;
    this.windPanDepth = windPanDepth;
    this.extraNodes.push(
      windWarmShelf,
      windSplitter,
      windFilterL,
      windFilterR,
      windDepthL,
      windDepthR,
      windMerger,
      windAirHp,
      windAirLp,
      windAirGain,
      windPanner,
      windPanDepth
    );

    // 8. Waves: open-air shoreline surf (natural coastal foam & sand wash — sitting on the beach, not underwater!)
    const wavesGain = ctx.createGain();
    wavesGain.gain.value = 0;
    const wavesLayers = makeLayerPair(wavesGain, 0.12);
    const wavesWarmShelf = ctx.createBiquadFilter();
    wavesWarmShelf.type = 'lowshelf';
    wavesWarmShelf.frequency.value = 160;
    wavesWarmShelf.gain.value = 0.6;
    const wavesComfortDip = ctx.createBiquadFilter();
    wavesComfortDip.type = 'peaking';
    wavesComfortDip.frequency.value = 3600;
    wavesComfortDip.Q.value = 1.1;
    wavesComfortDip.gain.value = -1.5;
    const wavesLp = ctx.createBiquadFilter();
    wavesLp.type = 'lowpass';
    wavesLp.frequency.value = 5800;
    wavesLp.Q.value = BUTTERWORTH_Q_DB;
    const wavesSwellGain = ctx.createGain();
    wavesSwellGain.gain.value = 0.96;
    const wavesSwellDepth = ctx.createGain();
    wavesSwellDepth.gain.value = 0.05;
    wavesSwellDepth.connect(wavesSwellGain.gain);
    const wavesSwellDepth2 = ctx.createGain();
    wavesSwellDepth2.gain.value = 0.035;
    wavesSwellDepth2.connect(wavesSwellGain.gain);
    const wavesPanner = ctx.createStereoPanner();
    const wavesPanDepth = ctx.createGain();
    wavesPanDepth.gain.value = 0.18;
    wavesPanDepth.connect(wavesPanner.pan);
    wavesGain.connect(wavesWarmShelf);
    wavesWarmShelf.connect(wavesComfortDip);
    wavesComfortDip.connect(wavesLp);
    wavesLp.connect(wavesSwellGain);
    wavesSwellGain.connect(wavesPanner);
    wavesPanner.connect(this.atmosphereOutputNode);
    this.wavesLp = wavesLp;
    this.wavesSwellGain = wavesSwellGain;
    this.wavesSwellDepth = wavesSwellDepth;
    this.wavesSwellDepth2 = wavesSwellDepth2;
    this.wavesPanDepth = wavesPanDepth;
    this.extraNodes.push(
      wavesWarmShelf,
      wavesComfortDip,
      wavesLp,
      wavesSwellGain,
      wavesSwellDepth,
      wavesSwellDepth2,
      wavesPanner,
      wavesPanDepth
    );

    // 9. Thunder: distant 32–240 Hz low-passed storm roll
    const thunderGain = ctx.createGain();
    thunderGain.gain.value = 0;
    const thunderLayers = makeLayerPair(thunderGain);
    const thunderHp = ctx.createBiquadFilter();
    thunderHp.type = 'highpass';
    thunderHp.frequency.value = 32;
    thunderHp.Q.value = BUTTERWORTH_Q_DB;
    const thunderLp = ctx.createBiquadFilter();
    thunderLp.type = 'lowpass';
    thunderLp.frequency.value = 240;
    thunderLp.Q.value = BUTTERWORTH_Q_DB;
    thunderGain.connect(thunderHp);
    thunderHp.connect(thunderLp);
    thunderLp.connect(this.atmosphereOutputNode);
    this.thunderLp = thunderLp;
    this.extraNodes.push(thunderHp, thunderLp);

    // 10. Singing Bowl: continuous Tibetan bronze overtone shimmer (lazy-started oscillators)
    this.bowlGain = ctx.createGain();
    this.bowlGain.gain.value = 0;
    this.bowlSwellGain = ctx.createGain();
    this.bowlSwellGain.gain.value = 0.9;
    this.bowlSwellDepth = ctx.createGain();
    this.bowlSwellDepth.gain.value = 0.08;
    this.bowlSwellDepth.connect(this.bowlSwellGain.gain);

    this.bowlSwellDepthB = ctx.createGain();
    this.bowlSwellDepthB.gain.value = 0.06;
    this.bowlSwellDepthB.connect(this.bowlSwellGain.gain);
    this.bowlFilter = ctx.createBiquadFilter();
    this.bowlFilter.type = 'lowpass';
    this.bowlFilter.frequency.value = 2200;
    this.bowlFilter.Q.value = BUTTERWORTH_Q_DB;
    this.bowlSwellGain.connect(this.bowlFilter);
    this.bowlFilter.connect(this.bowlGain);
    this.bowlGain.connect(this.atmosphereOutputNode);

    this.channels = {
      rain: {
        key: 'rain',
        sourceA: null,
        sourceB: null,
        ...rainLayers,
        gain: rainGain,
        bufferA: null,
        bufferB: null,
        buildBuffers: () => [this.buildRainBuffer(11.7), this.buildRainBuffer(17.3)],
        rateB: SAMPLED_DUAL_SPECS.rain.rateB,
        rateJitter: 0.045,
        trim: 0.86,
        activeLayer: 'A',
        nextHopTime: 0,
        fadeEndTime: 0,
        startLfos: (now) => [
          startSine(ctx, 0.061, rainSwellDepth, now),
          startSine(ctx, 0.099, rainSwellDepth2, now),
          startSine(ctx, 0.083, rainPanDepth, now),
        ],
      },
      vinyl: {
        key: 'vinyl',
        sourceA: null,
        sourceB: null,
        ...vinylLayers,
        gain: vinylGain,
        bufferA: null,
        bufferB: null,
        buildBuffers: () => [this.buildVinylBuffer(11.1), this.buildVinylBuffer(16.9)],
        rateB: SAMPLED_DUAL_SPECS.vinyl.rateB,
        rateJitter: 0.014,
        trim: 0.22,
        activeLayer: 'A',
        nextHopTime: 0,
        fadeEndTime: 0,
        startLfos: (now) => [
          startSine(ctx, 0.043, vinylToneDepth, now),
          startSine(ctx, 0.029, vinylSwellDepth, now),
        ],
      },
      fire: {
        key: 'fire',
        sourceA: null,
        sourceB: null,
        ...fireLayers,
        gain: fireGain,
        bufferA: null,
        bufferB: null,
        buildBuffers: () => [this.buildFireBuffer(14.3), this.buildFireBuffer(19.9)],
        rateB: SAMPLED_DUAL_SPECS.fire.rateB,
        rateJitter: 0.045,
        trim: 0.78,
        activeLayer: 'A',
        nextHopTime: 0,
        fadeEndTime: 0,
      },
      wind: {
        key: 'wind',
        sourceA: null,
        sourceB: null,
        ...windLayers,
        gain: windGain,
        bufferA: null,
        bufferB: null,
        buildBuffers: () => [this.buildWindBuffer(11.9), this.buildWindBuffer(17.7)],
        rateB: SAMPLED_DUAL_SPECS.wind.rateB,
        rateJitter: 0.045,
        trim: 0.95,
        activeLayer: 'A',
        nextHopTime: 0,
        fadeEndTime: 0,
        startLfos: (now) => [
          startSine(ctx, 0.047, windDepthL, now),
          startSine(ctx, 0.073, windDepthR, now),
          startSine(ctx, 0.059, windPanDepth, now),
        ],
      },
      waves: {
        key: 'waves',
        sourceA: null,
        sourceB: null,
        ...wavesLayers,
        gain: wavesGain,
        bufferA: null,
        bufferB: null,
        buildBuffers: () => [this.buildWavesBuffer(11.3), this.buildWavesBuffer(15.7)],
        rateB: SAMPLED_DUAL_SPECS.waves.rateB,
        rateJitter: 0.028,
        trim: 0.8,
        activeLayer: 'A',
        nextHopTime: 0,
        fadeEndTime: 0,
        startLfos: (now) => [
          startSine(ctx, 0.053, wavesSwellDepth, now),
          startSine(ctx, 0.086, wavesSwellDepth2, now),
          startSine(ctx, 0.071, wavesPanDepth, now),
        ],
      },
      thunder: {
        key: 'thunder',
        sourceA: null,
        sourceB: null,
        ...thunderLayers,
        gain: thunderGain,
        bufferA: null,
        bufferB: null,
        buildBuffers: () => [this.buildThunderBuffer(13.7), this.buildThunderBuffer(19.3)],
        rateB: SAMPLED_DUAL_SPECS.thunder.rateB,
        rateJitter: 0.045,
        trim: 0.86,
        activeLayer: 'A',
        nextHopTime: 0,
        fadeEndTime: 0,
      },
    };
  }

  /** Spectral brown / pink / white output (closed-form capped, no limiter needed). */
  get output(): AudioNode {
    return this.outputNode;
  }

  /**
   * Sampled atmospheres, micro-events and the bowl. Their recorded crest factor is not
   * bounded, so the engine sends them through the music path and its limiter.
   */
  get atmosphereOutput(): AudioNode {
    return this.atmosphereOutputNode;
  }

  /** Resolved route that shapes the brown / pink / white spectra. */
  getNoiseRoute(): ResolvedNoiseRoute {
    return this.noiseRoute;
  }

  /** Diagnostics: the current 3-cap result for each playing spectral color. */
  getSpectralCaps(): Partial<Record<SpectralNoiseColor, NoiseGainResult>> {
    const out: Partial<Record<SpectralNoiseColor, NoiseGainResult>> = {};
    for (const key of SPECTRAL_NOISE_COLORS) {
      const cap = this.spectral[key].cap;
      if (this.spectral[key].active && cap) out[key] = { ...cap };
    }
    return out;
  }

  /**
   * Physical output route. When it changes while brown / pink / white play, the mixer makes
   * buffers for the new route and equal-power crossfades to them over ~1.2 s.
   */
  setOutputRoute(route: AudioOutputRoute): void {
    if (this.disposed) return;
    this.outputRoute = route;
    const resolved = normalizeAudioOutputRoute(route);
    if (resolved === this.noiseRoute) {
      this.refreshSpectralCaps();
      if (this.running) this.applyGains(0.3);
      return;
    }
    this.noiseRoute = resolved;
    for (const key of SPECTRAL_NOISE_COLORS) {
      const ch = this.spectral[key];
      this.invalidateSpectralRequests(ch);
      if (!ch.active) {
        ch.pool = [];
        ch.poolRoute = null;
        ch.poolCursor = 0;
        continue;
      }
      this.requestSpectralRouteSwitch(ch);
    }
  }

  /**
   * Master Warm/Crisp tilt (-1..1). The engine applies it on the noise warm shelf; the 3-cap
   * gain includes that shelf, so even Warm on headphones never pushes peaks into the ceiling knee.
   */
  setMasterWarmthTilt(tilt: number): void {
    if (this.disposed) return;
    const next = clamp(tilt, -1, 1);
    if (Math.abs(next - this.masterWarmthTilt) < 1e-4) return;
    this.masterWarmthTilt = next;
    this.refreshSpectralCaps();
    if (this.running) this.applyGains(0.07);
  }

  private createStereoBuffer(data: StereoNoiseData): AudioBuffer {
    const buffer = this.ctx.createBuffer(2, data.left.length, this.ctx.sampleRate);
    buffer.getChannelData(0).set(data.left);
    buffer.getChannelData(1).set(data.right);
    return buffer;
  }

  private invalidateSpectralRequests(ch: SpectralNoiseChannel): void {
    ch.epoch++;
    ch.pendingFills = 0;
    ch.refreshPending = false;
  }

  private refreshSpectralCaps(only?: SpectralNoiseChannel): void {
    const sampleRate = this.ctx.sampleRate;
    const masterTilt = computeMasterTiltDb(this.masterWarmthTilt, this.outputRoute);
    for (const key of SPECTRAL_NOISE_COLORS) {
      const ch = this.spectral[key];
      if ((only && ch !== only) || !ch.active) continue;
      const tone = this.getEffectiveSculpt(key).effTone;
      ch.cap = computeNoiseChannelGain({
        color: key,
        route: ch.poolRoute ?? this.noiseRoute,
        sampleRate,
        warmth: resolveSpectralWarmth(key, tone, sampleRate),
        masterTilt,
      });
    }
  }

  /** Cap gain; during a route crossfade it is the min of the old and new route caps. */
  private getSpectralCapGain(ch: SpectralNoiseChannel, now: number): number {
    const gain = ch.cap?.gain ?? 0;
    return now < ch.capBlendUntil ? Math.min(gain, ch.prevCapGain) : gain;
  }

  private insertSpectralBuffer(ch: SpectralNoiseChannel, buffer: AudioBuffer): void {
    if (ch.pool.length < SPECTRAL_POOL_SIZE) {
      ch.pool.push(buffer);
      return;
    }
    // Replace the oldest slot (round robin). A playing source keeps its own buffer reference.
    ch.pool[ch.poolCursor] = buffer;
    ch.poolCursor = (ch.poolCursor + 1) % SPECTRAL_POOL_SIZE;
  }

  /** Fills the pool up to SPECTRAL_POOL_SIZE buffers (Worker, or synchronous fallback). */
  private fillSpectralPool(ch: SpectralNoiseChannel): void {
    const route = ch.poolRoute;
    if (!route) return;
    const needed = SPECTRAL_POOL_SIZE - ch.pool.length - ch.pendingFills;
    for (let i = 0; i < needed; i++) {
      const epoch = ch.epoch;
      ch.pendingFills++;
      this.generator.request(
        createSpectralNoiseParams(ch.key, route, this.ctx.sampleRate),
        (data) => {
          if (this.disposed || epoch !== ch.epoch) return;
          ch.pendingFills = Math.max(0, ch.pendingFills - 1);
          this.insertSpectralBuffer(ch, this.createStereoBuffer(data));
        }
      );
    }
  }

  private requestSpectralRouteSwitch(ch: SpectralNoiseChannel): void {
    const route = this.noiseRoute;
    const epoch = ch.epoch;
    this.generator.request(
      createSpectralNoiseParams(ch.key, route, this.ctx.sampleRate),
      (data) => {
        if (this.disposed || epoch !== ch.epoch || !ch.active) return;
        const buffer = this.createStereoBuffer(data);
        const now = this.ctx.currentTime;
        ch.prevCapGain = ch.cap?.gain ?? 0;
        ch.pool = [buffer];
        ch.poolRoute = route;
        ch.poolCursor = 0;
        // Never overlap two value curves on one voice: start after any running fade.
        const fadeStart = Math.max(now + 0.05, ch.fadeEndTime + 0.02);
        this.crossfadeSpectral(ch, buffer, fadeStart, SPECTRAL_ROUTE_XFADE_SEC);
        ch.nextHopTime = ch.fadeEndTime + 5 + Math.random() * 6;
        ch.nextRefreshTime = now + SPECTRAL_REFRESH_SEC;
        ch.capBlendUntil = ch.fadeEndTime + 0.1;
        this.refreshSpectralCaps(ch);
        if (this.running) this.applyGains(0.3);
        this.fillSpectralPool(ch);
      }
    );
  }

  private spawnSpectralVoice(
    ch: SpectralNoiseChannel,
    buffer: AudioBuffer,
    when: number,
    offset: number
  ): SpectralVoice {
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    // Strict unity rate (detune stays at its default 0): zero resampling coloration.
    src.playbackRate.value = 1;
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    src.connect(gain);
    gain.connect(ch.gain);
    src.start(when, offset);
    return { src, gain, startTime: when, startOffset: offset, releaseAt: Number.POSITIVE_INFINITY };
  }

  private releaseSpectralVoice(voice: SpectralVoice, stopNow: boolean): void {
    if (stopNow) {
      try {
        voice.src.stop();
      } catch {
        // already stopped
      }
    }
    voice.src.disconnect();
    voice.gain.disconnect();
  }

  /** Equal-power 256-point crossfade from the active voice to `buffer` at a fresh offset. */
  private crossfadeSpectral(
    ch: SpectralNoiseChannel,
    buffer: AudioBuffer,
    fadeStart: number,
    fadeDur: number
  ): void {
    const old = ch.active;
    const dur = buffer.duration;
    let offset = Math.random() * dur;
    if (old && old.src.buffer === buffer && dur > 2.5) {
      // Same buffer: read at least 1 s away from the outgoing position so the two stay uncorrelated.
      const pos = (old.startOffset + Math.max(0, fadeStart - old.startTime)) % dur;
      offset = (pos + 1 + Math.random() * (dur - 2)) % dur;
    }
    const voice = this.spawnSpectralVoice(ch, buffer, fadeStart, offset);
    voice.gain.gain.setValueCurveAtTime(EQUAL_POWER_IN, fadeStart, fadeDur);
    if (old) {
      old.gain.gain.setValueCurveAtTime(EQUAL_POWER_OUT, fadeStart, fadeDur);
      try {
        old.src.stop(fadeStart + fadeDur + 0.05);
      } catch {
        // already stopped
      }
      old.releaseAt = fadeStart + fadeDur + 0.15;
      ch.retiring.push(old);
    }
    ch.active = voice;
    ch.fadeEndTime = fadeStart + fadeDur;
  }

  private ensureSpectralStarted(ch: SpectralNoiseChannel, now: number): void {
    if (ch.active) return;
    if (ch.poolRoute !== this.noiseRoute || ch.pool.length === 0) {
      this.invalidateSpectralRequests(ch);
      ch.pool = [];
      ch.poolCursor = 0;
      ch.poolRoute = this.noiseRoute;
      // First activation: ONE buffer synchronously so playback starts on this click
      // (and deterministically in OfflineAudioContext). Slots 2 & 3 fill in the background.
      const data = this.generator.generateSync(
        createSpectralNoiseParams(ch.key, this.noiseRoute, this.ctx.sampleRate)
      );
      ch.pool.push(this.createStereoBuffer(data));
    }
    ch.lfos = ch.lfoRates.map((rate, i) => startSine(this.ctx, rate, ch.swellDepths[i], now));
    const buffer = ch.pool[Math.floor(Math.random() * ch.pool.length)];
    const voice = this.spawnSpectralVoice(ch, buffer, now, Math.random() * buffer.duration);
    voice.gain.gain.value = 1;
    ch.active = voice;
    ch.fadeEndTime = now;
    ch.capBlendUntil = 0;
    ch.nextHopTime = now + 5 + Math.random() * 6;
    ch.nextRefreshTime = now + SPECTRAL_REFRESH_SEC;
    this.refreshSpectralCaps(ch);
    this.fillSpectralPool(ch);
  }

  private retireSpectral(ch: SpectralNoiseChannel): void {
    if (ch.active) this.releaseSpectralVoice(ch.active, true);
    for (const voice of ch.retiring) this.releaseSpectralVoice(voice, true);
    ch.active = null;
    ch.retiring = [];
    ch.lfos?.forEach(stopSource);
    ch.lfos = null;
    ch.capBlendUntil = 0;
    this.invalidateSpectralRequests(ch);
    // Keep one buffer so the next activation on this route starts with zero synthesis cost.
    if (ch.pool.length > 1) ch.pool = [ch.pool[ch.pool.length - 1]];
    ch.poolCursor = 0;
  }

  /**
   * Hop engine for brown / pink / white: every irregular 5–11 s, an equal-power 256-point
   * crossfade (2.5–4 s) to another pool buffer at a random offset. Every 60 s while playing,
   * one fresh buffer replaces the oldest pool slot (Worker; or sync in OfflineAudioContext).
   * Returns true when a route-transition cap blend just ended.
   */
  private advanceSpectral(now: number): boolean {
    let capChanged = false;
    for (const key of SPECTRAL_NOISE_COLORS) {
      const ch = this.spectral[key];
      if (ch.retiring.length > 0) {
        ch.retiring = ch.retiring.filter((voice) => {
          if (now < voice.releaseAt) return true;
          this.releaseSpectralVoice(voice, false);
          return false;
        });
      }
      if (!ch.active) continue;

      if (ch.capBlendUntil > 0 && now >= ch.capBlendUntil) {
        ch.capBlendUntil = 0;
        capChanged = true;
      }

      const poolReady = ch.poolRoute === this.noiseRoute && ch.pool.length > 0;
      if (poolReady && now >= ch.nextHopTime && now >= ch.fadeEndTime + 0.02) {
        const current = ch.active.src.buffer;
        const others = ch.pool.filter((b) => b !== current);
        const choices = others.length > 0 ? others : ch.pool;
        const buffer = choices[Math.floor(Math.random() * choices.length)];
        const fadeStart = now + 0.06;
        const fadeDur = 2.5 + Math.random() * 1.5;
        this.crossfadeSpectral(ch, buffer, fadeStart, fadeDur);
        ch.nextHopTime = fadeStart + 5 + Math.random() * 6;
      }

      if (
        poolReady &&
        !ch.refreshPending &&
        now >= ch.nextRefreshTime &&
        (this.generator.isAsync || this.isOfflineContext)
      ) {
        ch.nextRefreshTime = now + SPECTRAL_REFRESH_SEC;
        ch.refreshPending = true;
        const epoch = ch.epoch;
        const route = ch.poolRoute!;
        this.generator.request(
          createSpectralNoiseParams(ch.key, route, this.ctx.sampleRate),
          (data) => {
            if (this.disposed || epoch !== ch.epoch) return;
            ch.refreshPending = false;
            this.insertSpectralBuffer(ch, this.createStereoBuffer(data));
          }
        );
      }
    }
    return capChanged;
  }

  start(
    config: NoiseMixerConfig,
    toneConfig: NoiseToneConfig = DEFAULT_NOISE_TONE
  ): void {
    if (this.disposed) return;
    this.config = sanitizeNoiseConfig(config);
    this.toneConfig = sanitizeNoiseTone(toneConfig);
    this.running = true;

    const now = this.ctx.currentTime;
    this.nextRainDropTime = now + 0.6 + Math.random() * 1.1;
    this.nextFireTickTime = now + 0.5 + Math.random() * 1.3;
    this.nextVinylTickTime = now + 1.0 + Math.random() * 1.8;
    this.nextThunderRollTime = now + 8.0 + Math.random() * 14.0;

    this.reconcileChannels(now);
    this.applyToneAndMotion(0.08);
    this.applyGains(0.06);
  }

  stop(immediate = false): void {
    if (this.disposed) return;
    this.running = false;
    this.reconcileChannels(this.ctx.currentTime, immediate);
    this.applyGains(0.045);
    if (immediate) this.events.stop();
  }

  update(
    config: NoiseMixerConfig,
    isPlaying: boolean,
    toneConfig: NoiseToneConfig = DEFAULT_NOISE_TONE
  ): void {
    if (this.disposed) return;
    this.config = sanitizeNoiseConfig(config);
    this.toneConfig = sanitizeNoiseTone(toneConfig);
    if (isPlaying) {
      this.running = true;
      this.reconcileChannels(this.ctx.currentTime);
      this.applyToneAndMotion(0.08);
      this.applyGains(0.055);
    }
  }

  private getEffectiveSculpt(key: AtmosphereKey): { effTone: number; effMotion: number } {
    const entry = this.toneConfig.perSound[key];
    const baseTone = clamp(entry?.tone ?? 0.5, 0, 1);
    const baseMotion = clamp(entry?.motion ?? 0.5, 0, 1);
    return {
      effTone: clamp(baseTone + (this.toneConfig.warmth - 0.5), 0, 1),
      effMotion: clamp(baseMotion + (this.toneConfig.motion - 0.5), 0, 1),
    };
  }

  /**
   * Click-free real-time Warmth (exponential tone filters) & Motion (Still <-> Drift LFO scaling)
   * across all 10 atmosphere channels.
   */
  private applyToneAndMotion(tau = 0.08): void {
    const now = this.ctx.currentTime;

    // 1–3. Brown / Pink / White: ONE highshelf + ONE Butterworth LP, then the 3-cap gain.
    for (const key of SPECTRAL_NOISE_COLORS) {
      const ch = this.spectral[key];
      if (!ch.active) continue;
      const sculpt = this.getEffectiveSculpt(key);
      const warmth = resolveSpectralWarmth(key, sculpt.effTone, this.ctx.sampleRate);
      smoothParam(ch.shelf.gain, warmth.shelfDb, now, tau);
      smoothParam(ch.lp.frequency, warmth.lpHz, now, tau);
      // Swell: base (1 - depth) + LFO (+/- depth), so the max multiplier is exactly 1.0.
      const swell = motionScale(sculpt.effMotion, ch.swellMid, ch.swellMax);
      smoothParam(ch.swellGain.gain, 1 - swell, now, tau);
      ch.swellDepths.forEach((depth, i) => {
        smoothParam(depth.gain, swell * ch.swellWeights[i], now, tau);
      });
    }
    this.refreshSpectralCaps();

    if (this.channels.rain.sourceA || this.channels.rain.sourceB) {
      // 4. Rain: 1800 Hz -> 6400 Hz -> 13000 Hz (open crisp rainfall with surgical 3.9 kHz cushion)
      const rain = this.getEffectiveSculpt('rain');
      const rainSwell = motionScale(rain.effMotion, 0.16, 0.26);
      const rainPan = motionScale(rain.effMotion, 0.16, 0.32);
      smoothParam(this.rainLp.frequency, expLerp3(1800, 6400, 13000, rain.effTone), now, tau);
      smoothParam(this.rainSwellGain.gain, 0.96 - rainSwell * 0.4, now, tau);
      smoothParam(this.rainSwellDepth.gain, rainSwell * 0.62, now, tau);
      smoothParam(this.rainSwellDepth2.gain, rainSwell * 0.38, now, tau);
      smoothParam(this.rainPanDepth.gain, rainPan, now, tau);
    }

    if (this.channels.vinyl.sourceA || this.channels.vinyl.sourceB) {
      // 5. Vinyl: 1500 Hz -> 3400 Hz -> 7200 Hz (silky warm dust, never harsh crackle spikes)
      const vinyl = this.getEffectiveSculpt('vinyl');
      const vinylBaseHz = expLerp3(1500, 3400, 7200, vinyl.effTone);
      const vinylSwell = motionScale(vinyl.effMotion, 0.12, 0.22);
      const vinylToneSweep = Math.min(vinylBaseHz * 0.22, motionScale(vinyl.effMotion, 520, 1050));
      smoothParam(this.vinylLp.frequency, vinylBaseHz, now, tau);
      smoothParam(this.vinylToneDepth.gain, vinylToneSweep, now, tau);
      smoothParam(this.vinylSwellGain.gain, 1 - vinylSwell * 0.5, now, tau);
      smoothParam(this.vinylSwellDepth.gain, vinylSwell, now, tau);
    }

    if (this.channels.fire.sourceA || this.channels.fire.sourceB) {
      // 6. Fire: 2000 Hz -> 7200 Hz -> 13500 Hz (crisp dry cedar embers, zero blanket)
      const fire = this.getEffectiveSculpt('fire');
      smoothParam(this.fireLp.frequency, expLerp3(2000, 7200, 13500, fire.effTone), now, tau);
    }

    if (this.channels.wind.sourceA || this.channels.wind.sourceB) {
      // 7. Wind: 260/300 Hz -> 590/660 Hz -> 1300/1450 Hz + open pine-needle air
      const wind = this.getEffectiveSculpt('wind');
      const windBaseL = expLerp3(260, 590, 1300, wind.effTone);
      const windBaseR = expLerp3(300, 660, 1450, wind.effTone);
      const windSweepFactor = motionScale(wind.effMotion, 1.0, 1.32);
      const windDepthL = Math.min(
        340 * (windBaseL / 590) * windSweepFactor,
        Math.max(0, windBaseL - 115)
      );
      const windDepthR = Math.min(
        360 * (windBaseR / 660) * windSweepFactor,
        Math.max(0, windBaseR - 115)
      );
      const windPan = motionScale(wind.effMotion, 0.22, 0.34);
      smoothParam(this.windFilterL.frequency, windBaseL, now, tau);
      smoothParam(this.windFilterR.frequency, windBaseR, now, tau);
      smoothParam(this.windDepthL.gain, windDepthL, now, tau);
      smoothParam(this.windDepthR.gain, windDepthR, now, tau);
      smoothParam(this.windAirLp.frequency, expLerp3(1050, 2400, 5200, wind.effTone), now, tau);
      smoothParam(this.windPanDepth.gain, windPan, now, tau);
    }

    if (this.channels.waves.sourceA || this.channels.waves.sourceB) {
      // 8. Waves: 1400 Hz -> 5800 Hz -> 12500 Hz (open coastal surf foam — sitting right on the shore!)
      const waves = this.getEffectiveSculpt('waves');
      const wavesSwell = motionScale(waves.effMotion, 0.08, 0.22);
      const wavesPan = motionScale(waves.effMotion, 0.18, 0.32);
      smoothParam(this.wavesLp.frequency, expLerp3(1400, 5800, 12500, waves.effTone), now, tau);
      smoothParam(this.wavesSwellGain.gain, 1 - wavesSwell * 0.45, now, tau);
      smoothParam(this.wavesSwellDepth.gain, wavesSwell * 0.62, now, tau);
      smoothParam(this.wavesSwellDepth2.gain, wavesSwell * 0.38, now, tau);
      smoothParam(this.wavesPanDepth.gain, wavesPan, now, tau);
    }

    if (this.channels.thunder.sourceA || this.channels.thunder.sourceB) {
      // 9. Thunder: 105 Hz -> 240 Hz -> 560 Hz
      const thunder = this.getEffectiveSculpt('thunder');
      smoothParam(this.thunderLp.frequency, expLerp3(105, 240, 560, thunder.effTone), now, tau);
    }

    if (this.bowlStarted) {
      // 10. Singing Bowl: 420 Hz -> 2200 Hz -> 6000 Hz
      const bowl = this.getEffectiveSculpt('bowl');
      const bowlSwell = motionScale(bowl.effMotion, 0.12, 0.24);
      smoothParam(this.bowlFilter.frequency, expLerp3(420, 2200, 6000, bowl.effTone), now, tau);
      smoothParam(this.bowlSwellGain.gain, 0.96 - bowlSwell * 0.5, now, tau);
      smoothParam(this.bowlSwellDepth.gain, bowlSwell * 0.6, now, tau);
      smoothParam(this.bowlSwellDepthB.gain, bowlSwell * 0.4, now, tau);
    }
  }

  /**
   * Lazily synthesizes buffers and starts dual-stream sources ONLY for channels dialed above 0.005.
   */
  private reconcileChannels(now: number, immediate = false): void {
    for (const key of ATMOSPHERE_KEYS) {
      const active = this.running && this.config[key] > 0.005;
      if (!active) {
        if (isSampledAtmosphere(key) && this.sampleAbortControllers[key]) {
          this.sampleAbortControllers[key]?.abort();
          delete this.sampleAbortControllers[key];
          this.sampleStates[key] = 'idle';
        }
        const started =
          key === 'bowl'
            ? this.bowlStarted
            : isSpectralNoiseKey(key)
              ? Boolean(this.spectral[key].active)
              : Boolean(this.channels[key].sourceA || this.channels[key].sourceB);
        if (!started) continue;
        if (immediate) {
          this.retirements.get(key)?.cancel();
          this.retirements.delete(key);
          this.retireChannel(key);
        } else {
          let retirement = this.retirements.get(key);
          if (!retirement) {
            retirement = new FadeRetirement(() => {
              this.retirements.delete(key);
              this.retireChannel(key);
            });
            this.retirements.set(key, retirement);
          }
          retirement.schedule(350);
        }
        continue;
      }

      this.retirements.get(key)?.cancel();
      this.retirements.delete(key);
      if (key === 'bowl') {
        this.ensureBowlStarted(now);
      } else if (isSpectralNoiseKey(key)) {
        this.ensureSpectralStarted(this.spectral[key], now);
      } else if (this.sampleStates[key] === 'idle') {
        void this.loadAtmosphereSample(key);
      } else if (this.sampleStates[key] !== 'loading') {
        this.ensureBufferChannelStarted(this.channels[key], now);
      }
    }
  }

  private retireChannel(key: AtmosphereKey): void {
    if (key === 'bowl') {
      for (const voice of this.bowlVoices) {
        stopSource(voice.osc);
        voice.gain.disconnect();
        voice.panner.disconnect();
      }
      this.bowlVoices.length = 0;
      this.bowlLfos.forEach(stopSource);
      this.bowlLfos.length = 0;
      this.bowlStarted = false;
      return;
    }
    if (isSpectralNoiseKey(key)) {
      this.retireSpectral(this.spectral[key]);
      return;
    }

    const channel = this.channels[key];
    this.stopChannelSources(channel);
    if (channel.bufferA && channel.bufferB) this.inactiveBuffers.add(channel);
    if (this.inactiveBuffers.size > 2) {
      const oldest = this.inactiveBuffers.values().next().value!;
      this.inactiveBuffers.delete(oldest);
      oldest.bufferA = oldest.bufferB = null;
      if (this.sampleStates[oldest.key] === 'loaded') {
        this.sampleStates[oldest.key] = 'idle';
      }
    }
  }

  private async loadAtmosphereSample(key: SampledAtmosphereKey): Promise<void> {
    if (this.disposed || this.sampleStates[key] !== 'idle') return;
    const ch = this.channels[key];

    if (typeof fetch !== 'function') {
      this.sampleStates[key] = 'failed';
      if (this.running && this.config[key] > 0.005) {
        this.ensureBufferChannelStarted(ch, this.ctx.currentTime);
        this.applyToneAndMotion();
        this.applyGains(0.08);
      }
      return;
    }

    this.sampleStates[key] = 'loading';
    const controller = new AbortController();
    this.sampleAbortControllers[key] = controller;

    try {
      const response = await fetch(resolveAtmosphereUrl(ATMOSPHERE_SAMPLE_PATHS[key]), {
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const contentType = response.headers.get('content-type') ?? '';
      if (contentType.includes('text/html')) {
        throw new Error(`Unexpected HTML response for ${key} sample`);
      }

      const arrayBuffer = await response.arrayBuffer();
      if (arrayBuffer.byteLength < 1024 || this.disposed || controller.signal.aborted) {
        throw new Error(`Empty ${key} sample buffer`);
      }

      const decoded = await this.ctx.decodeAudioData(arrayBuffer);
      if (this.disposed || controller.signal.aborted) return;

      const spec = SAMPLED_DUAL_SPECS[key];
      const [bufA, bufB] = createDualSeamlessLoopsFromDecoded(this.ctx, decoded, spec, 0.08);
      if (this.disposed) return;

      ch.bufferA = bufA;
      ch.bufferB = bufB;
      this.sampleStates[key] = 'loaded';

      if (this.running && this.config[key] > 0.005) {
        const now = this.ctx.currentTime;
        this.ensureBufferChannelStarted(ch, now);
        this.applyToneAndMotion();
        this.applyGains(0.08);
      }
    } catch {
      if (this.disposed || controller.signal.aborted) return;
      this.sampleStates[key] = 'failed';
      if (this.running && this.config[key] > 0.005) {
        const now = this.ctx.currentTime;
        this.ensureBufferChannelStarted(ch, now);
        this.applyToneAndMotion();
        this.applyGains(0.08);
      }
    } finally {
      if (this.sampleAbortControllers[key] === controller) {
        delete this.sampleAbortControllers[key];
      }
    }
  }

  private stopChannelSources(channel: BufferNoiseChannel): void {
    if (channel.sourceA) stopSource(channel.sourceA);
    if (channel.sourceB) stopSource(channel.sourceB);
    channel.sourceA = channel.sourceB = null;
    channel.lfos?.forEach(stopSource);
    channel.lfos = undefined;
    // A retired layer may have a live AudioParam curve from a mid-hop fader change.
    channel.layerAGain?.disconnect();
    channel.layerBGain?.disconnect();
    channel.layerAGain = channel.layerBGain = null;
  }

  private spawnLayerSource(
    buffer: AudioBuffer,
    targetGain: GainNode,
    now: number,
    baseRate: number,
    rateJitter: number
  ): AudioBufferSourceNode {
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const rate = baseRate * (1 + (Math.random() * 2 - 1) * rateJitter);
    src.playbackRate.setValueAtTime(clamp(rate, 0.78, 1.18), now);
    src.connect(targetGain);
    const offset = Math.random() * Math.max(0.05, buffer.duration - 0.2);
    src.start(now, offset);
    return src;
  }

  private ensureBufferChannelStarted(channel: BufferNoiseChannel, now: number): void {
    if (channel.sourceA || channel.sourceB) return;
    this.inactiveBuffers.delete(channel);
    if (!channel.bufferA || !channel.bufferB) {
      const [a, b] = channel.buildBuffers();
      channel.bufferA = a;
      channel.bufferB = b;
    }
    channel.lfos = channel.startLfos?.(now);
    channel.activeLayer = 'A';
    channel.layerAGain = this.ctx.createGain();
    channel.layerAGain.gain.value = 1;
    channel.layerAGain.connect(channel.layerTargetA);
    channel.layerBGain = this.ctx.createGain();
    channel.layerBGain.gain.value = 0;
    channel.layerBGain.connect(channel.layerTargetB);
    channel.sourceA = this.spawnLayerSource(
      channel.bufferA,
      channel.layerAGain,
      now,
      1.0,
      channel.rateJitter
    );
    channel.sourceB = null;
    channel.fadeEndTime = now;
    // Schedule first equal-power macro-granular crossfade hop at an irregular 4–8s mark
    channel.nextHopTime = now + 4.5 + Math.random() * 4.5;
  }

  /**
   * Equal-power Macro-Granular Crossfade Engine:
   * Every 8–16 irregular seconds, seamlessly equal-power crossfades from the active layer into
   * the dormant layer re-seeded at a fresh random offset and subtly varied playback rate,
   * making 30s field recordings and 11s noise buffers mathematically non-repeating forever.
   */
  private advanceMacroGranularHops(now: number): void {
    for (const key of ATMOSPHERE_KEYS) {
      if (key === 'bowl' || isSpectralNoiseKey(key) || this.config[key] <= 0.005) continue;
      const ch = this.channels[key];
      if (!ch.bufferA || !ch.bufferB || !ch.layerAGain || !ch.layerBGain) continue;

      // Once the previous fade finishes, cleanly stop the silent outgoing source to save CPU
      if (now >= ch.fadeEndTime + 0.15) {
        if (ch.activeLayer === 'A' && ch.sourceB) {
          try {
            ch.sourceB.stop();
          } catch {
            // ignore
          }
          ch.sourceB.disconnect();
          ch.sourceB = null;
        } else if (ch.activeLayer === 'B' && ch.sourceA) {
          try {
            ch.sourceA.stop();
          } catch {
            // ignore
          }
          ch.sourceA.disconnect();
          ch.sourceA = null;
        }
      }

      if (now < ch.nextHopTime) continue;

      const fadeDur = 4.6 + Math.random() * 2.4; // 4.6–7.0s silky constant-power weave
      const holdDur = 4.2 + Math.random() * 6.0; // Irregular non-periodic hold
      const fadeStart = now + 0.08;

      if (ch.activeLayer === 'A') {
        if (ch.sourceB) {
          try {
            ch.sourceB.stop();
          } catch {
            // ignore
          }
          ch.sourceB.disconnect();
        }
        ch.layerBGain.gain.cancelScheduledValues(now);
        ch.layerBGain.gain.setValueAtTime(0, now);
        ch.sourceB = this.spawnLayerSource(
          ch.bufferB,
          ch.layerBGain,
          fadeStart,
          ch.rateB,
          ch.rateJitter
        );
        ch.layerAGain.gain.cancelScheduledValues(fadeStart);
        ch.layerBGain.gain.cancelScheduledValues(fadeStart);
        ch.layerAGain.gain.setValueCurveAtTime(EQUAL_POWER_OUT, fadeStart, fadeDur);
        ch.layerBGain.gain.setValueCurveAtTime(EQUAL_POWER_IN, fadeStart, fadeDur);
        ch.activeLayer = 'B';
      } else {
        if (ch.sourceA) {
          try {
            ch.sourceA.stop();
          } catch {
            // ignore
          }
          ch.sourceA.disconnect();
        }
        ch.layerAGain.gain.cancelScheduledValues(now);
        ch.layerAGain.gain.setValueAtTime(0, now);
        ch.sourceA = this.spawnLayerSource(
          ch.bufferA,
          ch.layerAGain,
          fadeStart,
          1.0,
          ch.rateJitter
        );
        ch.layerBGain.gain.cancelScheduledValues(fadeStart);
        ch.layerAGain.gain.cancelScheduledValues(fadeStart);
        ch.layerBGain.gain.setValueCurveAtTime(EQUAL_POWER_OUT, fadeStart, fadeDur);
        ch.layerAGain.gain.setValueCurveAtTime(EQUAL_POWER_IN, fadeStart, fadeDur);
        ch.activeLayer = 'A';
      }

      ch.fadeEndTime = fadeStart + fadeDur;
      ch.nextHopTime = ch.fadeEndTime + holdDur;
    }
  }

  /**
   * Tibetan bronze singing bowl: authentic inharmonic overtone ratios (1, 2.76, 5.40, 8.93)
   * over a warm 136.1 Hz fundamental with natural slow acoustic beating (0.28–0.62 Hz).
   */
  private ensureBowlStarted(now: number): void {
    if (this.bowlStarted) return;
    this.bowlStarted = true;

    const baseHz = 136.1;
    // Mutually-irrational slow acoustic beat frequencies prevent periodic 10.7s re-phasing
    const partials: readonly {
      hz: number;
      beatHz: number;
      gain: number;
      panSpread: number;
    }[] = [
      { hz: baseHz * 1.0, beatHz: 0.173, gain: 0.44, panSpread: 0.24 },
      { hz: baseHz * 2.76, beatHz: 0.291, gain: 0.17, panSpread: 0.38 },
      { hz: baseHz * 5.4, beatHz: 0.467, gain: 0.068, panSpread: 0.48 },
      { hz: baseHz * 8.93, beatHz: 0.313, gain: 0.026, panSpread: 0.56 },
    ];

    for (const p of partials) {
      const freqs = [p.hz - p.beatHz * 0.5, p.hz + p.beatHz * 0.5];
      const pans = [-p.panSpread, p.panSpread];
      for (let i = 0; i < 2; i++) {
        const osc = this.ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freqs[i], now);

        const g = this.ctx.createGain();
        g.gain.setValueAtTime(p.gain * 0.55, now);

        const panner = this.ctx.createStereoPanner();
        panner.pan.setValueAtTime(pans[i], now);

        osc.connect(g);
        g.connect(panner);
        panner.connect(this.bowlSwellGain);
        osc.start(now);

        this.bowlVoices.push({ osc, gain: g, panner });
      }
    }

    this.bowlLfos = [
      startSine(this.ctx, 0.073, this.bowlSwellDepth, now),
      startSine(this.ctx, 0.047, this.bowlSwellDepthB, now),
    ];
  }

  /**
   * Called slowly (~1–2 Hz) by the AudioEngine Macro-Director or Pure meander timer.
   * Evolves both:
   * 1. Slow equal-power crossfading between Layer A and Layer B on every active channel
   *    (permanently breaking loop phase alignment even when Meander is off!).
   * 2. Optional user-enabled multi-fader Meander.
   */
  stepMeander(elapsedSec: number): void {
    if (this.disposed || !this.running) return;
    this.meanderElapsedSec = elapsedSec;
    const now = this.ctx.currentTime;
    this.advanceMacroGranularHops(now);
    const capChanged = this.advanceSpectral(now);

    if (this.toneConfig.meander) {
      this.applyGains(0.85);
    } else if (capChanged) {
      this.applyGains(0.3);
    }
  }

  /**
   * Real-time Poisson micro-event scatterer (called from engine clock / offline harness).
   * Overlays delicate, unrepeatable natural micro-details (water droplets, hearth cedar ticks,
   * sparse vinyl dust specks, distant storm swells) onto active atmospheres so hours of listening
   * stay organically alive with zero predictable landmarks.
   */
  tickEvents(): void {
    if (this.disposed || !this.running) return;
    const now = this.ctx.currentTime;

    // 1. Rain: soft warm Minnaert water-droplet plinks (850–2100 Hz, never harsh 4 kHz)
    if (this.config.rain > 0.06 && now >= this.nextRainDropTime) {
      const level = Math.pow(this.config.rain, 1.25);
      this.triggerRainDroplet(now + 0.02, level);
      this.nextRainDropTime = now + 0.55 + Math.random() * 1.65;
    }

    // 2. Fire: delicate unrepeatable cedar ember micro-tick or warm sap pop
    if (this.config.fire > 0.06 && now >= this.nextFireTickTime) {
      const level = Math.pow(this.config.fire, 1.25);
      this.triggerFireEmberEvent(now + 0.02, level);
      this.nextFireTickTime = now + 0.65 + Math.random() * 2.1;
    }

    // 3. Vinyl: subtle unrepeatable dust micro-speck
    if (this.config.vinyl > 0.06 && now >= this.nextVinylTickTime) {
      const level = Math.pow(this.config.vinyl, 1.25);
      this.triggerVinylSpeck(now + 0.02, level);
      this.nextVinylTickTime = now + 1.1 + Math.random() * 3.2;
    }

    // 4. Thunder: distant soft valley sub-rumble swell
    if (this.config.thunder > 0.08 && now >= this.nextThunderRollTime) {
      const level = Math.pow(this.config.thunder, 1.25);
      this.triggerDistantThunderSwell(now + 0.05, level);
      this.nextThunderRollTime = now + 14.0 + Math.random() * 22.0;
    }
  }

  private triggerRainDroplet(startTime: number, level: number): void {
    const pan = (Math.random() * 2 - 1) * 0.55;
    const dest = this.eventPannerPool.pick(pan);
    const baseHz = 780 + Math.random() * 1250; // Warm droplet band (780–2030 Hz)
    const dur = 0.016 + Math.random() * 0.018;

    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseHz, startTime);
    // Classic Minnaert rising pitch bubble chirp
    osc.frequency.exponentialRampToValueAtTime(baseHz * 1.32, startTime + dur);

    const env = this.ctx.createGain();
    const peak = level * (0.014 + Math.random() * 0.022);
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peak, startTime + 0.0025);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

    osc.connect(env);
    env.connect(dest);
    osc.start(startTime);
    osc.stop(startTime + dur + 0.01);
    this.events.track(osc, () => {
      osc.disconnect();
      env.disconnect();
    });
  }

  private triggerFireEmberEvent(startTime: number, level: number): void {
    const pan = (Math.random() * 2 - 1) * 0.48;
    const dest = this.eventPannerPool.pick(pan);
    const isSapPop = Math.random() < 0.28;

    const src = this.ctx.createBufferSource();
    src.buffer = this.eventNoiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(isSapPop ? 850 + Math.random() * 600 : 1900 + Math.random() * 1100, startTime);
    bp.Q.setValueAtTime(isSapPop ? 2.4 : 1.4, startTime);

    const env = this.ctx.createGain();
    const dur = isSapPop ? 0.016 + Math.random() * 0.01 : 0.006 + Math.random() * 0.006;
    const peak = level * (isSapPop ? 0.065 : 0.04) * (0.65 + Math.random() * 0.6);
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peak, startTime + 0.0012);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

    src.connect(bp);
    bp.connect(env);
    env.connect(dest);
    src.start(startTime, Math.random() * 0.18, dur + 0.01);
    this.events.track(src, () => {
      src.disconnect();
      bp.disconnect();
      env.disconnect();
    });
  }

  private triggerVinylSpeck(startTime: number, level: number): void {
    const pan = (Math.random() * 2 - 1) * 0.24;
    const dest = this.eventPannerPool.pick(pan);

    const src = this.ctx.createBufferSource();
    src.buffer = this.eventNoiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1700 + Math.random() * 1200, startTime);
    bp.Q.setValueAtTime(1.6, startTime);

    const env = this.ctx.createGain();
    const dur = 0.0028 + Math.random() * 0.0032;
    const peak = level * (0.007 + Math.random() * 0.011);
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peak, startTime + 0.0008);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

    src.connect(bp);
    bp.connect(env);
    env.connect(dest);
    src.start(startTime, Math.random() * 0.18, dur + 0.008);
    this.events.track(src, () => {
      src.disconnect();
      bp.disconnect();
      env.disconnect();
    });
  }

  private triggerDistantThunderSwell(startTime: number, level: number): void {
    const pan = (Math.random() * 2 - 1) * 0.4;
    const dest = this.eventPannerPool.pick(pan);

    const src = this.ctx.createBufferSource();
    src.buffer = this.eventNoiseBuffer;
    src.loop = true;

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(95 + Math.random() * 55, startTime);
    lp.Q.setValueAtTime(BUTTERWORTH_Q_DB, startTime);

    const env = this.ctx.createGain();
    const dur = 3.2 + Math.random() * 2.4;
    const peak = level * (0.09 + Math.random() * 0.06);
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peak, startTime + dur * 0.25);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

    src.connect(lp);
    lp.connect(env);
    env.connect(dest);
    src.start(startTime);
    src.stop(startTime + dur + 0.08);
    this.events.track(src, () => {
      src.disconnect();
      lp.disconnect();
      env.disconnect();
    });
  }

  private buildEventNoiseBuffer(): AudioBuffer {
    const sampleRate = this.ctx.sampleRate;
    const len = Math.max(1024, Math.floor(sampleRate * 0.25));
    const buf = this.ctx.createBuffer(1, len, sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  private getMeanderMultiplier(key: AtmosphereKey): number {
    if (!this.toneConfig.meander) return 1;
    const spec = MEANDER_SPECS[key];
    const primary = Math.sin(
      (this.meanderElapsedSec / spec.periodSec) * Math.PI * 2 + spec.phase
    );
    const secondary = Math.sin(
      (this.meanderElapsedSec / (spec.periodSec * 0.618)) * Math.PI * 2 +
        spec.phase * 1.7
    );
    const wave = primary * 0.7 + secondary * 0.3;
    // 0.78 .. 1.0: Meander only ever lowers a fader, so it never pushes noise above its peak cap.
    return 0.89 + wave * 0.11;
  }

  private applyGains(tau: number): void {
    const now = this.ctx.currentTime;
    const curve = (v: number): number => Math.pow(clamp(v, 0, 1), 1.25);

    // Equal-power bus headroom guard: any single fader stays at 1.0x, while stacking multiple
    // maxed channels scales smoothly by 1/sqrt(power) so combined RMS/peaks never overload.
    let activePowerSum = 0;
    if (this.running) {
      for (const key of ATMOSPHERE_KEYS) {
        const lvl = this.config[key];
        if (lvl <= 0.005) continue;
        const c = curve(lvl);
        activePowerSum += c * c;
      }
    }
    const multiStackTrim = activePowerSum > 1.05 ? 1 / Math.sqrt(activePowerSum) : 1;

    for (const key of ATMOSPHERE_KEYS) {
      const level = this.config[key];
      const meanderMul = this.getMeanderMultiplier(key);
      if (key === 'bowl') {
        if (!this.bowlStarted) continue;
        const target =
          this.running && level > 0.005
            ? curve(level) * 0.54 * meanderMul * multiStackTrim
            : 0;
        smoothParam(this.bowlGain.gain, target, now, tau);
      } else if (isSpectralNoiseKey(key)) {
        // 3-cap closed-form gain sets the exact loudness / RMS / excursion at fader 1.
        const ch = this.spectral[key];
        if (!ch.active) continue;
        const target =
          this.running && level > 0.005
            ? curve(level) * this.getSpectralCapGain(ch, now) * meanderMul * multiStackTrim
            : 0;
        smoothParam(ch.gain.gain, target, now, tau);
      } else {
        const ch = this.channels[key];
        if (!ch.sourceA && !ch.sourceB) continue;
        const target =
          this.running && level > 0.005
            ? curve(level) * ch.trim * meanderMul * multiStackTrim
            : 0;
        smoothParam(ch.gain.gain, target, now, tau);
      }
    }
  }

  /**
   * 4. Procedural Rain fallback (seamless stereo): warm rainfall bed + gusts + soft droplets.
   */
  private buildRainBuffer(durationSec = 11.7): AudioBuffer {
    return createSeamlessStereoBuffer(this.ctx, durationSec, (ch, totalSamples, sampleRate) => {
      const out = new Float32Array(totalSamples);
      const dur = totalSamples / sampleRate;

      let lpWarm = 0;
      let hpLow = 0;
      let lpAir = 0;
      const gustPhase = ch * 1.4;

      for (let i = 0; i < totalSamples; i++) {
        const white = Math.random() * 2 - 1;
        lpWarm += 0.2 * (white - lpWarm);
        hpLow += 0.04 * (lpWarm - hpLow);
        const body = lpWarm - hpLow;

        lpAir += 0.48 * (white - lpAir);
        const air = lpAir - lpWarm;

        const tSec = i / sampleRate;
        const gust =
          0.86 +
          0.14 * Math.sin(tSec * 0.68 + gustPhase) * Math.cos(tSec * 0.31 + ch);
        out[i] = (body * 0.46 + air * 0.18) * gust;
      }

      const patterCount = Math.floor(dur * 32);
      for (let p = 0; p < patterCount; p++) {
        const start = Math.floor(Math.random() * (totalSamples - 900));
        const len = Math.floor(sampleRate * (0.004 + Math.random() * 0.009));
        const amp = 0.08 + Math.random() * 0.18;
        const filterAlpha = 0.22 + Math.random() * 0.28;
        let state = 0;

        for (let j = 0; j < len && start + j < totalSamples; j++) {
          const t = j / Math.max(1, len);
          const env = Math.sin(Math.min(1, t * 5) * Math.PI * 0.5) * Math.exp(-t * 4.2);
          const noise = Math.random() * 2 - 1;
          state += filterAlpha * (noise - state);
          out[start + j] += state * env * amp;
        }
      }

      let maxAbs = 0.001;
      for (let i = 0; i < totalSamples; i++) {
        const a = Math.abs(out[i]);
        if (a > maxAbs) maxAbs = a;
      }
      const norm = 0.84 / maxAbs;
      for (let i = 0; i < totalSamples; i++) {
        out[i] *= norm;
      }
      return out;
    });
  }

  /**
   * 5. Procedural Vinyl Crackle fallback.
   */
  private buildVinylBuffer(durationSec = 11.1): AudioBuffer {
    return createSeamlessStereoBuffer(this.ctx, durationSec, (ch, totalSamples, sampleRate) => {
      const out = new Float32Array(totalSamples);
      const dur = totalSamples / sampleRate;

      let lpHiss = 0;
      let hpHiss = 0;
      let lpRumble = 0;
      let hpSub = 0;

      const rpmFreq = 33.333 / 60;
      const chPhase = ch * 0.9;

      for (let i = 0; i < totalSamples; i++) {
        const white = Math.random() * 2 - 1;

        lpHiss += 0.25 * (white - lpHiss);
        hpHiss += 0.08 * (lpHiss - hpHiss);
        const quietHiss = (lpHiss - hpHiss) * 0.03;

        lpRumble += 0.028 * (white - lpRumble);
        hpSub += 0.011 * (lpRumble - hpSub);
        const platterWarmth = (lpRumble - hpSub) * 0.16;

        const tSec = i / sampleRate;
        const grooveSway = 0.86 + 0.14 * Math.sin(2 * Math.PI * rpmFreq * tSec + chPhase);
        out[i] = (quietHiss + platterWarmth) * grooveSway;
      }

      const eventCount = Math.floor(dur * 4.5);
      for (let e = 0; e < eventCount; e++) {
        const isPop = Math.random() < 0.22;
        const cursor = Math.floor(Math.random() * (totalSamples - 4000));
        const durSec = isPop ? 0.0007 + Math.random() * 0.0004 : 0.00028 + Math.random() * 0.0004;
        const len = Math.max(8, Math.floor(sampleRate * durSec));
        const amp = isPop ? 0.36 + Math.random() * 0.38 : 0.16 + Math.random() * 0.28;
        const sign = Math.random() < 0.5 ? 1 : -1;
        const cycles = isPop ? 1.35 : 2.4;

        for (let j = 0; j < len && cursor + j < totalSamples; j++) {
          const t = j / len;
          const env = Math.pow(1 - t, 2.2) * Math.exp(-t * 3.4);
          const shape = Math.sin(t * Math.PI * cycles);
          out[cursor + j] += sign * amp * env * shape;
        }
      }

      for (let i = 0; i < totalSamples; i++) {
        out[i] = Math.tanh(out[i] * 1.1) * 0.92;
      }
      return out;
    });
  }

  /**
   * 6. Studio-Grade Crackling Cedar Fireplace fallback.
   */
  private buildFireBuffer(durationSec = 14.3): AudioBuffer {
    const sampleRate = this.ctx.sampleRate;
    const loopLength = Math.floor(sampleRate * durationSec);
    const fadeSamples = Math.floor(sampleRate * 0.35);
    const totalSamples = loopLength + fadeSamples;

    const left = new Float32Array(totalSamples);
    const right = new Float32Array(totalSamples);

    const equalPowerPan = (pan: number): [number, number] => {
      const p = clamp((pan + 1) * 0.5, 0, 1);
      return [Math.cos(p * Math.PI * 0.5), Math.sin(p * Math.PI * 0.5)];
    };

    let monoLp = 0;
    let monoHp = 0;
    let sideLpL = 0;
    let sideLpR = 0;
    let draftWalk = 0.96;
    let draftTarget = 0.96;
    let nextDraftUpdate = Math.floor(sampleRate * 1.4);

    for (let i = 0; i < totalSamples; i++) {
      if (i >= nextDraftUpdate) {
        draftTarget = 0.8 + Math.random() * 0.35;
        nextDraftUpdate = i + Math.floor(sampleRate * (1.2 + Math.random() * 2.2));
      }
      draftWalk += 0.00008 * (draftTarget - draftWalk);

      const wMono = Math.random() * 2 - 1;
      monoLp += 0.028 * (wMono - monoLp);
      monoHp += 0.0075 * (monoLp - monoHp);
      const warmMono = (monoLp - monoHp) * 0.14 * draftWalk;

      const wL = Math.random() * 2 - 1;
      const wR = Math.random() * 2 - 1;
      sideLpL += 0.032 * (wL - sideLpL);
      sideLpR += 0.032 * (wR - sideLpR);

      left[i] = warmMono + sideLpL * 0.022;
      right[i] = warmMono + sideLpR * 0.022;
    }

    const puffCount = Math.floor(durationSec * 0.8);
    for (let p = 0; p < puffCount; p++) {
      const len = Math.floor(sampleRate * (0.35 + Math.random() * 0.5));
      const start = Math.floor(Math.random() * Math.max(1, totalSamples - len - 200));
      const [panL, panR] = equalPowerPan((Math.random() * 2 - 1) * 0.25);
      const amp = 0.14 + Math.random() * 0.12;
      let lp = 0;
      let hp = 0;

      for (let j = 0; j < len && start + j < totalSamples; j++) {
        const u = j / len;
        const env = Math.sin(u * Math.PI);
        const bell = env * env;
        const n = Math.random() * 2 - 1;
        lp += 0.072 * (n - lp);
        hp += 0.021 * (lp - hp);
        const sample = (lp - hp) * bell * amp;
        left[start + j] += sample * panL;
        right[start + j] += sample * panR;
      }
    }

    const fineCount = Math.floor(durationSec * 24);
    for (let i = 0; i < fineCount; i++) {
      const start = Math.floor(Math.random() * (totalSamples - 400));
      const [panL, panR] = equalPowerPan((Math.random() * 2 - 1) * 0.52);
      const r = Math.random();
      const amp = r < 0.8 ? 0.07 + r * 0.24 : 0.36 + Math.random() * 0.34;
      const len = Math.max(6, Math.floor((sampleRate * (0.16 + Math.random() * 0.45)) / 1000));
      const freq = 2000 + Math.random() * 3200;
      const sign = Math.random() < 0.5 ? 1 : -1;
      let prevNoise = 0;

      for (let j = 0; j < len && start + j < totalSamples; j++) {
        const u = j / len;
        const env = Math.pow(1 - u, 2.0) * Math.exp(-u * 4.2);
        const rawN = Math.random() * 2 - 1;
        const hpSnap = (rawN - prevNoise) * 0.48;
        prevNoise = rawN;
        const ring = Math.sin((2 * Math.PI * freq * j) / sampleRate) * 0.52;
        const s = sign * (hpSnap + ring) * env * amp;
        left[start + j] += s * panL;
        right[start + j] += s * panR;
      }
    }

    const buffer = this.ctx.createBuffer(2, loopLength, sampleRate);
    const outL = buffer.getChannelData(0);
    const outR = buffer.getChannelData(1);

    let maxAbs = 0.001;
    for (let i = 0; i < loopLength; i++) {
      let sL: number;
      let sR: number;
      if (i < fadeSamples) {
        const t = i / fadeSamples;
        const fadeIn = Math.sin(t * Math.PI * 0.5);
        const fadeOut = Math.cos(t * Math.PI * 0.5);
        sL = left[i] * fadeIn + left[loopLength + i] * fadeOut;
        sR = right[i] * fadeIn + right[loopLength + i] * fadeOut;
      } else {
        sL = left[i];
        sR = right[i];
      }
      sL = Math.tanh(sL * 1.08);
      sR = Math.tanh(sR * 1.08);
      outL[i] = sL;
      outR[i] = sR;
      const aL = Math.abs(sL);
      const aR = Math.abs(sR);
      if (aL > maxAbs) maxAbs = aL;
      if (aR > maxAbs) maxAbs = aR;
    }

    const norm = 0.88 / maxAbs;
    for (let i = 0; i < loopLength; i++) {
      outL[i] *= norm;
      outR[i] *= norm;
    }

    return buffer;
  }

  /**
   * 7. Pine-Forest Wind Base fallback.
   */
  private buildWindBuffer(durationSec = 11.9): AudioBuffer {
    return createSeamlessStereoBuffer(this.ctx, durationSec, (ch, totalSamples, sampleRate) => {
      const out = new Float32Array(totalSamples);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let b3 = 0;
      let b4 = 0;
      let b5 = 0;
      let b6 = 0;
      const chPhase = ch * 1.85;

      for (let i = 0; i < totalSamples; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.13;
        b6 = white * 0.115926;

        const tSec = i / sampleRate;
        const gustEnv =
          0.66 +
          0.22 * Math.sin(tSec * 0.61 + chPhase) +
          0.12 * Math.sin(tSec * 1.07 + ch * 0.6);
        out[i] = clamp(pink * gustEnv, -1, 1);
      }
      return out;
    });
  }

  /**
   * 8. Slow Rolling Ocean Surf fallback.
   */
  private buildWavesBuffer(durationSec = 11.3): AudioBuffer {
    return createSeamlessStereoBuffer(this.ctx, durationSec, (ch, totalSamples, sampleRate) => {
      const out = new Float32Array(totalSamples);
      const cycleSec = durationSec;

      let lpDeep = 0;
      let lpWash = 0;
      let hpFoam = 0;
      const stereoLagSec = ch === 0 ? 0 : 0.45;

      for (let i = 0; i < totalSamples; i++) {
        const white = Math.random() * 2 - 1;
        const t = ((i / sampleRate + stereoLagSec) % cycleSec) / cycleSec;

        const surge = Math.pow(Math.sin(Math.min(1, t / 0.68) * Math.PI), 1.6);
        const foamArg = clamp((t - 0.24) / 0.38, 0, 1);
        const foam = foamArg > 0 && foamArg < 1 ? Math.pow(Math.sin(foamArg * Math.PI), 2.1) : 0;
        const hushArg = clamp((t - 0.44) / 0.56, 0, 1);
        const hush = hushArg > 0 ? Math.sin(hushArg * Math.PI) * 0.55 : 0;

        lpDeep += 0.055 * (white - lpDeep);
        lpWash += 0.22 * (white - lpWash);
        hpFoam += 0.095 * (lpWash - hpFoam);
        const foamBand = lpWash - hpFoam;

        out[i] =
          lpDeep * (0.4 + 1.15 * surge) +
          foamBand * (0.06 + 0.58 * foam) +
          lpWash * (0.1 + 0.32 * hush);
      }

      let maxAbs = 0.001;
      for (let i = 0; i < totalSamples; i++) {
        const a = Math.abs(out[i]);
        if (a > maxAbs) maxAbs = a;
      }
      const norm = 0.84 / maxAbs;
      for (let i = 0; i < totalSamples; i++) {
        out[i] *= norm;
      }
      return out;
    });
  }

  /**
   * 9. Distant Storm Thunder Roll fallback.
   */
  private buildThunderBuffer(durationSec = 13.7): AudioBuffer {
    return createSeamlessStereoBuffer(this.ctx, durationSec, (ch, totalSamples, sampleRate) => {
      const out = new Float32Array(totalSamples);

      let lpBed = 0;
      for (let i = 0; i < totalSamples; i++) {
        const white = Math.random() * 2 - 1;
        lpBed += 0.018 * (white - lpBed);
        out[i] = lpBed * 0.22;
      }

      const rolls = [
        { startSec: 1.4 + ch * 0.14, peak: 0.9, taps: [0, 0.55, 1.35, 2.25] },
        { startSec: durationSec * 0.56 + (1 - ch) * 0.18, peak: 0.68, taps: [0, 0.72, 1.65] },
      ];

      for (const roll of rolls) {
        for (let tIdx = 0; tIdx < roll.taps.length; tIdx++) {
          const tapStart = Math.floor((roll.startSec + roll.taps[tIdx]) * sampleRate);
          const tapDur = Math.floor((1.8 + tIdx * 0.45) * sampleRate);
          const tapGain = roll.peak * Math.pow(0.66, tIdx);
          let lp1 = 0;
          let lp2 = 0;
          const alpha = Math.max(0.012, 0.032 - tIdx * 0.005);

          for (let j = 0; j < tapDur && tapStart + j < totalSamples; j++) {
            const u = j / tapDur;
            const attack = Math.min(1, u / 0.12);
            const decay = Math.pow(1 - u, 1.9);
            const rumbleNoise = Math.random() * 2 - 1;
            lp1 += alpha * (rumbleNoise - lp1);
            lp2 += alpha * 1.15 * (lp1 - lp2);
            out[tapStart + j] += lp2 * attack * decay * tapGain * 4.5;
          }
        }
      }

      let maxAbs = 0.001;
      for (let i = 0; i < totalSamples; i++) {
        out[i] = Math.tanh(out[i] * 1.15);
        const a = Math.abs(out[i]);
        if (a > maxAbs) maxAbs = a;
      }
      const norm = 0.88 / maxAbs;
      for (let i = 0; i < totalSamples; i++) {
        out[i] *= norm;
      }
      return out;
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.running = false;

    for (const key of Object.keys(this.sampleAbortControllers) as SampledAtmosphereKey[]) {
      this.sampleAbortControllers[key]?.abort();
      delete this.sampleAbortControllers[key];
    }

    for (const retirement of this.retirements.values()) retirement.cancel();
    this.retirements.clear();
    this.inactiveBuffers.clear();
    this.events.stop();
    this.retireChannel('bowl');
    for (const channel of Object.values(this.channels)) {
      this.stopChannelSources(channel);
      channel.bufferA = channel.bufferB = null;
      channel.gain.disconnect();
    }
    this.generator.dispose();
    for (const ch of Object.values(this.spectral)) {
      this.retireSpectral(ch);
      ch.pool = [];
      ch.poolRoute = null;
      ch.gain.disconnect();
      ch.shelf.disconnect();
      ch.lp.disconnect();
      ch.swellGain.disconnect();
      for (const depth of ch.swellDepths) depth.disconnect();
    }

    this.eventPannerPool.dispose();
    this.eventBus.disconnect();
    this.bowlSwellDepth.disconnect();
    this.bowlSwellDepthB.disconnect();
    this.bowlSwellGain.disconnect();
    this.bowlFilter.disconnect();
    this.bowlGain.disconnect();

    for (const node of this.extraNodes) {
      node.disconnect();
    }
    this.outputNode.disconnect();
    this.atmosphereOutputNode.disconnect();
  }
}
