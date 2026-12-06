import {
  ATMOSPHERE_KEYS,
  DEFAULT_NOISE_TONE,
  type AtmosphereKey,
  type NoiseMixerConfig,
  type NoiseToneConfig,
} from '../types/audio';
import { clamp, createSeamlessStereoBuffer, smoothParam } from './utils';

interface BufferNoiseChannel {
  key: Exclude<AtmosphereKey, 'bowl'>;
  source: AudioBufferSourceNode | null;
  gain: GainNode;
  buffer: AudioBuffer | null;
  buildBuffer: () => AudioBuffer;
  trim: number;
  onStartExtra?: (now: number) => void;
}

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

function resolveAtmosphereUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const meta = import.meta as ImportMeta & { env?: { BASE_URL?: string } };
  const base = meta.env?.BASE_URL ?? '/';
  const normalizedBase = base.endsWith('/') ? base.slice(0, -1) : base;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${normalizedBase}${normalizedPath}`;
}

/**
 * Trims MP3 encoder priming/padding silence from both ends and wraps the final `xfadeSec`
 * into the opening `xfadeSec` using an equal-power cosine/sine crossfade for zero-click looping.
 */
function createSeamlessLoopFromDecoded(
  ctx: AudioContext,
  decoded: AudioBuffer,
  trimSec = 0.08,
  xfadeSec = 1.2
): AudioBuffer {
  const sampleRate = decoded.sampleRate;
  const srcLen = decoded.length;
  const trimSamples = Math.min(
    Math.floor(sampleRate * trimSec),
    Math.floor(srcLen * 0.1)
  );
  const trimmedLen = Math.max(256, srcLen - trimSamples * 2);
  const xfadeSamples = Math.min(
    Math.floor(sampleRate * xfadeSec),
    Math.floor(trimmedLen * 0.25)
  );
  const loopLen = Math.max(128, trimmedLen - xfadeSamples);

  const out = ctx.createBuffer(2, loopLen, sampleRate);
  const srcChannels = decoded.numberOfChannels;

  for (let ch = 0; ch < 2; ch++) {
    const src = decoded.getChannelData(Math.min(ch, srcChannels - 1));
    const dst = out.getChannelData(ch);

    for (let i = 0; i < loopLen; i++) {
      if (i < xfadeSamples) {
        const u = i / xfadeSamples;
        const fadeIn = Math.sin(u * Math.PI * 0.5);
        const fadeOut = Math.cos(u * Math.PI * 0.5);
        dst[i] =
          src[trimSamples + i] * fadeIn +
          src[trimSamples + loopLen + i] * fadeOut;
      } else {
        dst[i] = src[trimSamples + i];
      }
    }
  }

  return out;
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
 * 0 KB procedural stereo noise & ambient texture generator (10 studio-grade channels).
 *
 * Buffers and LFO/oscillator chains are lazily synthesized on first non-zero level (> 0.005)
 * so app startup stays instant with near-zero memory/CPU overhead:
 * - brown: warm integrated white noise (ADHD favorite)
 * - pink: Paul Kellet 7-pole velvet studio floor
 * - white: softly shaped airy masking (220 Hz HP + 7.2 kHz LP)
 * - rain: airy 650 Hz–5.8 kHz rainfall bed + gusts + Minnaert water-droplet plinks
 * - vinyl: quiet -12 dB wax floor + 33.3 RPM platter warmth + crisp sparse needle pops/crackle
 * - fire: 3-layer fireplace hearth (low flame roar, mid licking flames, cedar ember crackles & pops)
 * - wind: sweeping pine-forest gusts with dual phase-offset resonant stereo LFO filters
 * - waves: 11s dual-phase shoreline surf (deep surge, frothy foam crest, receding pebble hush)
 * - thunder: distant 35–240 Hz multi-tap storm rolls engineered to layer under Rain
 * - bowl: continuous Tibetan bronze singing bowl (inharmonic ratios 1, 2.76, 5.40, 8.93 + slow beating)
 */
export class NoiseMixer {
  private readonly ctx: AudioContext;
  private readonly outputNode: GainNode;

  private readonly channels: Record<Exclude<AtmosphereKey, 'bowl'>, BufferNoiseChannel>;
  private readonly extraNodes: AudioNode[] = [];
  private readonly lfos: OscillatorNode[] = [];

  // Lazy start flags for channel-specific LFOs & real CC0 atmosphere recording states
  private brownLfosStarted = false;
  private pinkLfosStarted = false;
  private whiteLfosStarted = false;
  private rainLfosStarted = false;
  private vinylLfosStarted = false;
  private windLfosStarted = false;
  private wavesLfosStarted = false;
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

  // Real-time Warmth (tone) & Motion sculpting node references across all 10 channels
  private readonly brownFilter: BiquadFilterNode;
  private readonly brownTiltShelf: BiquadFilterNode;
  private readonly brownSwellGain: GainNode;
  private readonly brownSwellDepth: GainNode;
  private readonly brownPanDepth: GainNode;

  private readonly pinkLp: BiquadFilterNode;
  private readonly pinkSwellGain: GainNode;
  private readonly pinkSwellDepth: GainNode;
  private readonly pinkPanDepth: GainNode;

  private readonly whiteLp: BiquadFilterNode;
  private readonly whiteSwellGain: GainNode;
  private readonly whiteSwellDepth: GainNode;
  private readonly whitePanDepth: GainNode;

  private readonly rainLp: BiquadFilterNode;
  private readonly rainSwellGain: GainNode;
  private readonly rainSwellDepth: GainNode;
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
  private readonly wavesPanDepth: GainNode;

  private readonly thunderLp: BiquadFilterNode;

  // Singing bowl real-time bronze synthesizer (lazy-started on first bowl > 0.005)
  private readonly bowlGain: GainNode;
  private readonly bowlSwellGain: GainNode;
  private readonly bowlFilter: BiquadFilterNode;
  private readonly bowlSwellLfo: OscillatorNode;
  private readonly bowlSwellDepth: GainNode;
  private readonly bowlVoices: BowlOscVoice[] = [];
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

    // 1. Brown Noise: warm low-shelf tilt + sweepable LP + optional slow cabin breath/pan
    const brownGain = ctx.createGain();
    brownGain.gain.value = 0;
    const brownTiltShelf = ctx.createBiquadFilter();
    brownTiltShelf.type = 'lowshelf';
    brownTiltShelf.frequency.value = 180;
    brownTiltShelf.gain.value = 0;
    const brownFilter = ctx.createBiquadFilter();
    brownFilter.type = 'lowpass';
    brownFilter.frequency.value = 460;
    brownFilter.Q.value = 0.55;
    const brownSwellGain = ctx.createGain();
    brownSwellGain.gain.value = 0.97;
    const brownSwellLfo = ctx.createOscillator();
    brownSwellLfo.type = 'sine';
    brownSwellLfo.frequency.value = 0.075;
    const brownSwellDepth = ctx.createGain();
    brownSwellDepth.gain.value = 0.06;
    brownSwellLfo.connect(brownSwellDepth);
    brownSwellDepth.connect(brownSwellGain.gain);
    const brownPanner = ctx.createStereoPanner();
    const brownPanLfo = ctx.createOscillator();
    brownPanLfo.type = 'sine';
    brownPanLfo.frequency.value = 0.052;
    const brownPanDepth = ctx.createGain();
    brownPanDepth.gain.value = 0.1;
    brownPanLfo.connect(brownPanDepth);
    brownPanDepth.connect(brownPanner.pan);
    brownGain.connect(brownTiltShelf);
    brownTiltShelf.connect(brownFilter);
    brownFilter.connect(brownSwellGain);
    brownSwellGain.connect(brownPanner);
    brownPanner.connect(this.outputNode);
    this.brownTiltShelf = brownTiltShelf;
    this.brownFilter = brownFilter;
    this.brownSwellGain = brownSwellGain;
    this.brownSwellDepth = brownSwellDepth;
    this.brownPanDepth = brownPanDepth;
    this.extraNodes.push(
      brownTiltShelf,
      brownFilter,
      brownSwellGain,
      brownSwellDepth,
      brownPanner,
      brownPanDepth
    );
    this.lfos.push(brownSwellLfo, brownPanLfo);

    // 2. Pink Noise: dedicated sweepable velvet LP + optional slow breath/pan
    const pinkGain = ctx.createGain();
    pinkGain.gain.value = 0;
    const pinkLp = ctx.createBiquadFilter();
    pinkLp.type = 'lowpass';
    pinkLp.frequency.value = 4200;
    pinkLp.Q.value = 0.55;
    const pinkSwellGain = ctx.createGain();
    pinkSwellGain.gain.value = 0.97;
    const pinkSwellLfo = ctx.createOscillator();
    pinkSwellLfo.type = 'sine';
    pinkSwellLfo.frequency.value = 0.071;
    const pinkSwellDepth = ctx.createGain();
    pinkSwellDepth.gain.value = 0.06;
    pinkSwellLfo.connect(pinkSwellDepth);
    pinkSwellDepth.connect(pinkSwellGain.gain);
    const pinkPanner = ctx.createStereoPanner();
    const pinkPanLfo = ctx.createOscillator();
    pinkPanLfo.type = 'sine';
    pinkPanLfo.frequency.value = 0.056;
    const pinkPanDepth = ctx.createGain();
    pinkPanDepth.gain.value = 0.1;
    pinkPanLfo.connect(pinkPanDepth);
    pinkPanDepth.connect(pinkPanner.pan);
    pinkGain.connect(pinkLp);
    pinkLp.connect(pinkSwellGain);
    pinkSwellGain.connect(pinkPanner);
    pinkPanner.connect(this.outputNode);
    this.pinkLp = pinkLp;
    this.pinkSwellGain = pinkSwellGain;
    this.pinkSwellDepth = pinkSwellDepth;
    this.pinkPanDepth = pinkPanDepth;
    this.extraNodes.push(
      pinkLp,
      pinkSwellGain,
      pinkSwellDepth,
      pinkPanner,
      pinkPanDepth
    );
    this.lfos.push(pinkSwellLfo, pinkPanLfo);

    // 3. White Noise: silky soft air masking (220 Hz HP + sweepable LP + optional slow breath/pan)
    const whiteGain = ctx.createGain();
    whiteGain.gain.value = 0;
    const whiteHp = ctx.createBiquadFilter();
    whiteHp.type = 'highpass';
    whiteHp.frequency.value = 220;
    whiteHp.Q.value = 0.6;
    const whiteLp = ctx.createBiquadFilter();
    whiteLp.type = 'lowpass';
    whiteLp.frequency.value = 6400;
    whiteLp.Q.value = 0.55;
    const whiteSwellGain = ctx.createGain();
    whiteSwellGain.gain.value = 0.97;
    const whiteSwellLfo = ctx.createOscillator();
    whiteSwellLfo.type = 'sine';
    whiteSwellLfo.frequency.value = 0.078;
    const whiteSwellDepth = ctx.createGain();
    whiteSwellDepth.gain.value = 0.06;
    whiteSwellLfo.connect(whiteSwellDepth);
    whiteSwellDepth.connect(whiteSwellGain.gain);
    const whitePanner = ctx.createStereoPanner();
    const whitePanLfo = ctx.createOscillator();
    whitePanLfo.type = 'sine';
    whitePanLfo.frequency.value = 0.049;
    const whitePanDepth = ctx.createGain();
    whitePanDepth.gain.value = 0.1;
    whitePanLfo.connect(whitePanDepth);
    whitePanDepth.connect(whitePanner.pan);
    whiteGain.connect(whiteHp);
    whiteHp.connect(whiteLp);
    whiteLp.connect(whiteSwellGain);
    whiteSwellGain.connect(whitePanner);
    whitePanner.connect(this.outputNode);
    this.whiteLp = whiteLp;
    this.whiteSwellGain = whiteSwellGain;
    this.whiteSwellDepth = whiteSwellDepth;
    this.whitePanDepth = whitePanDepth;
    this.extraNodes.push(
      whiteHp,
      whiteLp,
      whiteSwellGain,
      whiteSwellDepth,
      whitePanner,
      whitePanDepth
    );
    this.lfos.push(whiteSwellLfo, whitePanLfo);

    // 4. Rain: warm 56 Hz HP -> sweepable LP + wind-gust swell + stereo sway for real CC0 rain recording
    const rainGain = ctx.createGain();
    rainGain.gain.value = 0;
    const rainHp = ctx.createBiquadFilter();
    rainHp.type = 'highpass';
    rainHp.frequency.value = 56;
    rainHp.Q.value = 0.65;
    const rainLp = ctx.createBiquadFilter();
    rainLp.type = 'lowpass';
    rainLp.frequency.value = 5800;
    rainLp.Q.value = 0.55;
    const rainSwellGain = ctx.createGain();
    rainSwellGain.gain.value = 0.88;
    const rainSwellLfo = ctx.createOscillator();
    rainSwellLfo.type = 'sine';
    rainSwellLfo.frequency.value = 0.11;
    const rainSwellDepth = ctx.createGain();
    rainSwellDepth.gain.value = 0.2;
    rainSwellLfo.connect(rainSwellDepth);
    rainSwellDepth.connect(rainSwellGain.gain);
    const rainPanner = ctx.createStereoPanner();
    const rainPanLfo = ctx.createOscillator();
    rainPanLfo.type = 'sine';
    rainPanLfo.frequency.value = 0.16;
    const rainPanDepth = ctx.createGain();
    rainPanDepth.gain.value = 0.24;
    rainPanLfo.connect(rainPanDepth);
    rainPanDepth.connect(rainPanner.pan);
    rainGain.connect(rainHp);
    rainHp.connect(rainLp);
    rainLp.connect(rainSwellGain);
    rainSwellGain.connect(rainPanner);
    rainPanner.connect(this.outputNode);
    this.rainLp = rainLp;
    this.rainSwellGain = rainSwellGain;
    this.rainSwellDepth = rainSwellDepth;
    this.rainPanDepth = rainPanDepth;
    this.extraNodes.push(
      rainHp,
      rainLp,
      rainSwellGain,
      rainSwellDepth,
      rainPanner,
      rainPanDepth
    );
    this.lfos.push(rainSwellLfo, rainPanLfo);

    // 5. Vinyl: warm analog needle shelf + slow asynchronous tone/swell drift so crackle never feels repetitive
    const vinylGain = ctx.createGain();
    vinylGain.gain.value = 0;
    const vinylLp = ctx.createBiquadFilter();
    vinylLp.type = 'lowpass';
    vinylLp.frequency.value = 6400;
    vinylLp.Q.value = 0.5;
    const vinylToneLfo = ctx.createOscillator();
    vinylToneLfo.type = 'sine';
    vinylToneLfo.frequency.value = 0.043; // ~23.3s slow tonal warmth drift
    const vinylToneDepth = ctx.createGain();
    vinylToneDepth.gain.value = 950;
    vinylToneLfo.connect(vinylToneDepth);
    vinylToneDepth.connect(vinylLp.frequency);
    const vinylSwellGain = ctx.createGain();
    vinylSwellGain.gain.value = 0.90;
    const vinylSwellLfo = ctx.createOscillator();
    vinylSwellLfo.type = 'sine';
    vinylSwellLfo.frequency.value = 0.029; // ~34.5s mutually prime gentle level drift
    const vinylSwellDepth = ctx.createGain();
    vinylSwellDepth.gain.value = 0.16;
    vinylSwellLfo.connect(vinylSwellDepth);
    vinylSwellDepth.connect(vinylSwellGain.gain);
    vinylGain.connect(vinylLp);
    vinylLp.connect(vinylSwellGain);
    vinylSwellGain.connect(this.outputNode);
    this.vinylLp = vinylLp;
    this.vinylToneDepth = vinylToneDepth;
    this.vinylSwellGain = vinylSwellGain;
    this.vinylSwellDepth = vinylSwellDepth;
    this.extraNodes.push(vinylLp, vinylToneDepth, vinylSwellGain, vinylSwellDepth);
    this.lfos.push(vinylToneLfo, vinylSwellLfo);

    // 6. Fire: clean transparent 52 Hz HP -> sweepable gentle LP for authentic real fireplace warmth
    const fireGain = ctx.createGain();
    fireGain.gain.value = 0;
    const fireHp = ctx.createBiquadFilter();
    fireHp.type = 'highpass';
    fireHp.frequency.value = 52;
    fireHp.Q.value = 0.7;
    const fireLp = ctx.createBiquadFilter();
    fireLp.type = 'lowpass';
    fireLp.frequency.value = 7000;
    fireLp.Q.value = 0.5;
    fireGain.connect(fireHp);
    fireHp.connect(fireLp);
    fireLp.connect(this.outputNode);
    this.fireLp = fireLp;
    this.extraNodes.push(fireHp, fireLp);

    // 7. Wind: sweeping pine-forest stereo gusts (0.055 Hz L / 0.082 Hz R sweeping 240–1150 Hz + pan drift)
    const windGain = ctx.createGain();
    windGain.gain.value = 0;
    const windSplitter = ctx.createChannelSplitter(2);
    const windFilterL = ctx.createBiquadFilter();
    windFilterL.type = 'bandpass';
    windFilterL.frequency.value = 640;
    windFilterL.Q.value = 0.75;
    const windFilterR = ctx.createBiquadFilter();
    windFilterR.type = 'bandpass';
    windFilterR.frequency.value = 720;
    windFilterR.Q.value = 0.75;
    const windLfoL = ctx.createOscillator();
    windLfoL.type = 'sine';
    windLfoL.frequency.value = 0.055;
    const windDepthL = ctx.createGain();
    windDepthL.gain.value = 410;
    windLfoL.connect(windDepthL);
    windDepthL.connect(windFilterL.frequency);
    const windLfoR = ctx.createOscillator();
    windLfoR.type = 'sine';
    windLfoR.frequency.value = 0.082;
    const windDepthR = ctx.createGain();
    windDepthR.gain.value = 430;
    windLfoR.connect(windDepthR);
    windDepthR.connect(windFilterR.frequency);
    const windMerger = ctx.createChannelMerger(2);
    // Soft pine-needle airy whisper layer blended beneath the resonant gust core
    const windAirHp = ctx.createBiquadFilter();
    windAirHp.type = 'highpass';
    windAirHp.frequency.value = 340;
    const windAirLp = ctx.createBiquadFilter();
    windAirLp.type = 'lowpass';
    windAirLp.frequency.value = 2200;
    const windAirGain = ctx.createGain();
    windAirGain.gain.value = 0.28;
    const windPanner = ctx.createStereoPanner();
    const windPanLfo = ctx.createOscillator();
    windPanLfo.type = 'sine';
    windPanLfo.frequency.value = 0.07;
    const windPanDepth = ctx.createGain();
    windPanDepth.gain.value = 0.28;
    windPanLfo.connect(windPanDepth);
    windPanDepth.connect(windPanner.pan);
    windGain.connect(windSplitter);
    windSplitter.connect(windFilterL, 0);
    windSplitter.connect(windFilterR, 1);
    windFilterL.connect(windMerger, 0, 0);
    windFilterR.connect(windMerger, 0, 1);
    windMerger.connect(windPanner);
    windGain.connect(windAirHp);
    windAirHp.connect(windAirLp);
    windAirLp.connect(windAirGain);
    windAirGain.connect(windPanner);
    windPanner.connect(this.outputNode);
    this.windFilterL = windFilterL;
    this.windFilterR = windFilterR;
    this.windDepthL = windDepthL;
    this.windDepthR = windDepthR;
    this.windAirLp = windAirLp;
    this.windPanDepth = windPanDepth;
    this.extraNodes.push(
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
    this.lfos.push(windLfoL, windLfoR, windPanLfo);

    // 8. Waves: slow rolling ocean surf with gentle shoreline swell & stereo drift
    const wavesGain = ctx.createGain();
    wavesGain.gain.value = 0;
    const wavesLp = ctx.createBiquadFilter();
    wavesLp.type = 'lowpass';
    wavesLp.frequency.value = 4600;
    wavesLp.Q.value = 0.55;
    const wavesSwellGain = ctx.createGain();
    wavesSwellGain.gain.value = 0.97;
    const wavesSwellLfo = ctx.createOscillator();
    wavesSwellLfo.type = 'sine';
    wavesSwellLfo.frequency.value = 0.068;
    const wavesSwellDepth = ctx.createGain();
    wavesSwellDepth.gain.value = 0.06;
    wavesSwellLfo.connect(wavesSwellDepth);
    wavesSwellDepth.connect(wavesSwellGain.gain);
    const wavesPanner = ctx.createStereoPanner();
    const wavesPanLfo = ctx.createOscillator();
    wavesPanLfo.type = 'sine';
    wavesPanLfo.frequency.value = 0.088;
    const wavesPanDepth = ctx.createGain();
    wavesPanDepth.gain.value = 0.22;
    wavesPanLfo.connect(wavesPanDepth);
    wavesPanDepth.connect(wavesPanner.pan);
    wavesGain.connect(wavesLp);
    wavesLp.connect(wavesSwellGain);
    wavesSwellGain.connect(wavesPanner);
    wavesPanner.connect(this.outputNode);
    this.wavesLp = wavesLp;
    this.wavesSwellGain = wavesSwellGain;
    this.wavesSwellDepth = wavesSwellDepth;
    this.wavesPanDepth = wavesPanDepth;
    this.extraNodes.push(
      wavesLp,
      wavesSwellGain,
      wavesSwellDepth,
      wavesPanner,
      wavesPanDepth
    );
    this.lfos.push(wavesSwellLfo, wavesPanLfo);

    // 9. Thunder: distant 35–240 Hz low-passed storm roll (layers cleanly under Rain)
    const thunderGain = ctx.createGain();
    thunderGain.gain.value = 0;
    const thunderHp = ctx.createBiquadFilter();
    thunderHp.type = 'highpass';
    thunderHp.frequency.value = 32;
    thunderHp.Q.value = 0.7;
    const thunderLp = ctx.createBiquadFilter();
    thunderLp.type = 'lowpass';
    thunderLp.frequency.value = 240;
    thunderLp.Q.value = 0.85;
    thunderGain.connect(thunderHp);
    thunderHp.connect(thunderLp);
    thunderLp.connect(this.outputNode);
    this.thunderLp = thunderLp;
    this.extraNodes.push(thunderHp, thunderLp);

    // 10. Singing Bowl: continuous Tibetan bronze overtone shimmer (lazy-started oscillators)
    this.bowlGain = ctx.createGain();
    this.bowlGain.gain.value = 0;
    this.bowlSwellGain = ctx.createGain();
    this.bowlSwellGain.gain.value = 0.9;
    this.bowlSwellLfo = ctx.createOscillator();
    this.bowlSwellLfo.type = 'sine';
    this.bowlSwellLfo.frequency.value = 0.075;
    this.bowlSwellDepth = ctx.createGain();
    this.bowlSwellDepth.gain.value = 0.12;
    this.bowlSwellLfo.connect(this.bowlSwellDepth);
    this.bowlSwellDepth.connect(this.bowlSwellGain.gain);
    this.bowlFilter = ctx.createBiquadFilter();
    this.bowlFilter.type = 'lowpass';
    this.bowlFilter.frequency.value = 2400;
    this.bowlFilter.Q.value = 0.55;
    this.bowlSwellGain.connect(this.bowlFilter);
    this.bowlFilter.connect(this.bowlGain);
    this.bowlGain.connect(this.outputNode);

    this.channels = {
      brown: {
        key: 'brown',
        source: null,
        gain: brownGain,
        buffer: null,
        buildBuffer: () => this.buildBrownBuffer(),
        trim: 0.95,
        onStartExtra: (now) => {
          if (!this.brownLfosStarted) {
            brownSwellLfo.start(now);
            brownPanLfo.start(now);
            this.brownLfosStarted = true;
          }
        },
      },
      pink: {
        key: 'pink',
        source: null,
        gain: pinkGain,
        buffer: null,
        buildBuffer: () => this.buildPinkBuffer(),
        trim: 0.48,
        onStartExtra: (now) => {
          if (!this.pinkLfosStarted) {
            pinkSwellLfo.start(now);
            pinkPanLfo.start(now);
            this.pinkLfosStarted = true;
          }
        },
      },
      white: {
        key: 'white',
        source: null,
        gain: whiteGain,
        buffer: null,
        buildBuffer: () => this.buildWhiteBuffer(),
        trim: 0.32,
        onStartExtra: (now) => {
          if (!this.whiteLfosStarted) {
            whiteSwellLfo.start(now);
            whitePanLfo.start(now);
            this.whiteLfosStarted = true;
          }
        },
      },
      rain: {
        key: 'rain',
        source: null,
        gain: rainGain,
        buffer: null,
        buildBuffer: () => this.buildRainBuffer(),
        trim: 1.12,
        onStartExtra: (now) => {
          if (!this.rainLfosStarted) {
            rainSwellLfo.start(now);
            rainPanLfo.start(now);
            this.rainLfosStarted = true;
          }
        },
      },
      vinyl: {
        key: 'vinyl',
        source: null,
        gain: vinylGain,
        buffer: null,
        buildBuffer: () => this.buildVinylBuffer(),
        trim: 0.76,
        onStartExtra: (now) => {
          if (!this.vinylLfosStarted) {
            vinylToneLfo.start(now);
            vinylSwellLfo.start(now);
            this.vinylLfosStarted = true;
          }
        },
      },
      fire: {
        key: 'fire',
        source: null,
        gain: fireGain,
        buffer: null,
        buildBuffer: () => this.buildFireBuffer(),
        trim: 1.18,
      },
      wind: {
        key: 'wind',
        source: null,
        gain: windGain,
        buffer: null,
        buildBuffer: () => this.buildWindBuffer(),
        trim: 1.08,
        onStartExtra: (now) => {
          if (!this.windLfosStarted) {
            windLfoL.start(now);
            windLfoR.start(now);
            windPanLfo.start(now);
            this.windLfosStarted = true;
          }
        },
      },
      waves: {
        key: 'waves',
        source: null,
        gain: wavesGain,
        buffer: null,
        buildBuffer: () => this.buildWavesBuffer(),
        trim: 1.22,
        onStartExtra: (now) => {
          if (!this.wavesLfosStarted) {
            wavesSwellLfo.start(now);
            wavesPanLfo.start(now);
            this.wavesLfosStarted = true;
          }
        },
      },
      thunder: {
        key: 'thunder',
        source: null,
        gain: thunderGain,
        buffer: null,
        buildBuffer: () => this.buildThunderBuffer(),
        trim: 1.14,
      },
    };
  }

  get output(): AudioNode {
    return this.outputNode;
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
    this.ensureActiveChannelsStarted(now);
    this.applyToneAndMotion(0.08);
    this.applyGains(0.06);
  }

  stop(): void {
    if (this.disposed) return;
    this.running = false;
    const now = this.ctx.currentTime;
    for (const key of ATMOSPHERE_KEYS) {
      if (key === 'bowl') {
        smoothParam(this.bowlGain.gain, 0, now, 0.045);
      } else {
        smoothParam(this.channels[key].gain.gain, 0, now, 0.045);
      }
    }
  }

  update(
    config: NoiseMixerConfig,
    isPlaying: boolean,
    toneConfig: NoiseToneConfig = DEFAULT_NOISE_TONE
  ): void {
    if (this.disposed) return;
    this.config = sanitizeNoiseConfig(config);
    this.toneConfig = sanitizeNoiseTone(toneConfig);
    this.applyToneAndMotion(0.08);
    if (isPlaying) {
      this.running = true;
      this.ensureActiveChannelsStarted(this.ctx.currentTime);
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

    // 1. Brown: 160 Hz -> 460 Hz -> 1350 Hz + warm lowshelf tilt (+2.5 dB -> 0 dB -> -1.5 dB)
    const brown = this.getEffectiveSculpt('brown');
    const brownCutoff = expLerp3(160, 460, 1350, brown.effTone);
    const brownShelfDb =
      brown.effTone <= 0.5
        ? 2.5 * (1 - brown.effTone * 2)
        : -1.5 * ((brown.effTone - 0.5) * 2);
    const brownSwell = motionScale(brown.effMotion, 0.06, 0.18);
    const brownPan = motionScale(brown.effMotion, 0.1, 0.3);
    smoothParam(this.brownFilter.frequency, brownCutoff, now, tau);
    smoothParam(this.brownTiltShelf.gain, brownShelfDb, now, tau);
    smoothParam(this.brownSwellGain.gain, 1 - brownSwell * 0.45, now, tau);
    smoothParam(this.brownSwellDepth.gain, brownSwell, now, tau);
    smoothParam(this.brownPanDepth.gain, brownPan, now, tau);

    // 2. Pink: 550 Hz -> 4200 Hz -> 12500 Hz + slow breath/pan
    const pink = this.getEffectiveSculpt('pink');
    const pinkSwell = motionScale(pink.effMotion, 0.06, 0.18);
    const pinkPan = motionScale(pink.effMotion, 0.1, 0.3);
    smoothParam(this.pinkLp.frequency, expLerp3(550, 4200, 12500, pink.effTone), now, tau);
    smoothParam(this.pinkSwellGain.gain, 1 - pinkSwell * 0.45, now, tau);
    smoothParam(this.pinkSwellDepth.gain, pinkSwell, now, tau);
    smoothParam(this.pinkPanDepth.gain, pinkPan, now, tau);

    // 3. White: 1400 Hz -> 6400 Hz -> 14500 Hz + slow breath/pan
    const white = this.getEffectiveSculpt('white');
    const whiteSwell = motionScale(white.effMotion, 0.06, 0.18);
    const whitePan = motionScale(white.effMotion, 0.1, 0.3);
    smoothParam(this.whiteLp.frequency, expLerp3(1400, 6400, 14500, white.effTone), now, tau);
    smoothParam(this.whiteSwellGain.gain, 1 - whiteSwell * 0.45, now, tau);
    smoothParam(this.whiteSwellDepth.gain, whiteSwell, now, tau);
    smoothParam(this.whitePanDepth.gain, whitePan, now, tau);

    // 4. Rain: 1500 Hz -> 5800 Hz -> 11500 Hz + wind-gust swell & stereo sway
    const rain = this.getEffectiveSculpt('rain');
    const rainSwell = motionScale(rain.effMotion, 0.2, 0.28);
    const rainPan = motionScale(rain.effMotion, 0.24, 0.38);
    smoothParam(this.rainLp.frequency, expLerp3(1500, 5800, 11500, rain.effTone), now, tau);
    smoothParam(this.rainSwellGain.gain, 0.96 - rainSwell * 0.4, now, tau);
    smoothParam(this.rainSwellDepth.gain, rainSwell, now, tau);
    smoothParam(this.rainPanDepth.gain, rainPan, now, tau);

    // 5. Vinyl: 2000 Hz -> 6400 Hz -> 11500 Hz + slow organic tone/swell drift
    const vinyl = this.getEffectiveSculpt('vinyl');
    const vinylBaseHz = expLerp3(2000, 6400, 11500, vinyl.effTone);
    const vinylSwell = motionScale(vinyl.effMotion, 0.16, 0.28);
    const vinylToneSweep = Math.min(vinylBaseHz * 0.28, motionScale(vinyl.effMotion, 950, 1800));
    smoothParam(this.vinylLp.frequency, vinylBaseHz, now, tau);
    smoothParam(this.vinylToneDepth.gain, vinylToneSweep, now, tau);
    smoothParam(this.vinylSwellGain.gain, 1 - vinylSwell * 0.55, now, tau);
    smoothParam(this.vinylSwellDepth.gain, vinylSwell, now, tau);

    // 6. Fire: 1800 Hz -> 7000 Hz -> 13000 Hz
    const fire = this.getEffectiveSculpt('fire');
    smoothParam(this.fireLp.frequency, expLerp3(1800, 7000, 13000, fire.effTone), now, tau);

    // 7. Wind: 260/300 Hz -> 640/720 Hz -> 1350/1500 Hz + safe sweep depth (>= 120 Hz floor)
    const wind = this.getEffectiveSculpt('wind');
    const windBaseL = expLerp3(260, 640, 1350, wind.effTone);
    const windBaseR = expLerp3(300, 720, 1500, wind.effTone);
    const windSweepFactor = motionScale(wind.effMotion, 1.0, 1.32);
    const windDepthL = Math.min(
      410 * (windBaseL / 640) * windSweepFactor,
      Math.max(0, windBaseL - 120)
    );
    const windDepthR = Math.min(
      430 * (windBaseR / 720) * windSweepFactor,
      Math.max(0, windBaseR - 120)
    );
    const windPan = motionScale(wind.effMotion, 0.28, 0.38);
    smoothParam(this.windFilterL.frequency, windBaseL, now, tau);
    smoothParam(this.windFilterR.frequency, windBaseR, now, tau);
    smoothParam(this.windDepthL.gain, windDepthL, now, tau);
    smoothParam(this.windDepthR.gain, windDepthR, now, tau);
    smoothParam(this.windAirLp.frequency, expLerp3(900, 2200, 4800, wind.effTone), now, tau);
    smoothParam(this.windPanDepth.gain, windPan, now, tau);

    // 8. Waves: 850 Hz -> 4600 Hz -> 10500 Hz + shoreline swell & stereo drift
    const waves = this.getEffectiveSculpt('waves');
    const wavesSwell = motionScale(waves.effMotion, 0.06, 0.2);
    const wavesPan = motionScale(waves.effMotion, 0.22, 0.36);
    smoothParam(this.wavesLp.frequency, expLerp3(850, 4600, 10500, waves.effTone), now, tau);
    smoothParam(this.wavesSwellGain.gain, 1 - wavesSwell * 0.45, now, tau);
    smoothParam(this.wavesSwellDepth.gain, wavesSwell, now, tau);
    smoothParam(this.wavesPanDepth.gain, wavesPan, now, tau);

    // 9. Thunder: 105 Hz -> 240 Hz -> 560 Hz
    const thunder = this.getEffectiveSculpt('thunder');
    smoothParam(this.thunderLp.frequency, expLerp3(105, 240, 560, thunder.effTone), now, tau);

    // 10. Singing Bowl: 420 Hz -> 2400 Hz -> 6800 Hz + shimmer breath depth
    const bowl = this.getEffectiveSculpt('bowl');
    const bowlSwell = motionScale(bowl.effMotion, 0.12, 0.24);
    smoothParam(this.bowlFilter.frequency, expLerp3(420, 2400, 6800, bowl.effTone), now, tau);
    smoothParam(this.bowlSwellGain.gain, 0.96 - bowlSwell * 0.5, now, tau);
    smoothParam(this.bowlSwellDepth.gain, bowlSwell, now, tau);
  }

  /**
   * Lazily synthesizes buffers and starts sources ONLY for channels dialed above 0.005,
   * keeping startup instantaneous and memory footprint minimal.
   */
  private ensureActiveChannelsStarted(now: number): void {
    for (const key of ATMOSPHERE_KEYS) {
      if (this.config[key] <= 0.005) continue;
      if (key === 'bowl') {
        this.ensureBowlStarted(now);
      } else if (isSampledAtmosphere(key)) {
        const state = this.sampleStates[key];
        if (state === 'idle') {
          void this.loadAtmosphereSample(key);
        } else if (state === 'loaded' || state === 'failed') {
          this.ensureBufferChannelStarted(this.channels[key], now);
        }
      } else {
        this.ensureBufferChannelStarted(this.channels[key], now);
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
      if (arrayBuffer.byteLength < 1024 || this.disposed) {
        throw new Error(`Empty ${key} sample buffer`);
      }

      const decoded = await this.ctx.decodeAudioData(arrayBuffer);
      if (this.disposed) return;

      const wrapped = createSeamlessLoopFromDecoded(this.ctx, decoded, 0.08, 1.2);
      if (this.disposed) return;

      ch.buffer = wrapped;
      this.sampleStates[key] = 'loaded';

      if (this.running && this.config[key] > 0.005) {
        const now = this.ctx.currentTime;
        // Start cleanly at gain 0 and smoothly ramp over 0.08s so there is zero pop
        ch.gain.gain.cancelScheduledValues(now);
        ch.gain.gain.setValueAtTime(0, now);
        if (ch.source) {
          try {
            ch.source.stop();
          } catch {
            // ignore
          }
          ch.source.disconnect();
          ch.source = null;
        }
        this.ensureBufferChannelStarted(ch, now);
        const level = this.config[key];
        const target = Math.pow(clamp(level, 0, 1), 1.25) * ch.trim;
        smoothParam(ch.gain.gain, target, now, 0.08);
      }
    } catch {
      if (this.disposed) return;
      this.sampleStates[key] = 'failed';
      // Offline / uncached fallback: use procedural synthesis buffer cleanly
      if (this.running && this.config[key] > 0.005) {
        const now = this.ctx.currentTime;
        ch.gain.gain.setValueAtTime(0, now);
        this.ensureBufferChannelStarted(ch, now);
        this.applyGains(0.08);
      }
    } finally {
      if (this.sampleAbortControllers[key] === controller) {
        delete this.sampleAbortControllers[key];
      }
    }
  }

  private ensureBufferChannelStarted(channel: BufferNoiseChannel, now: number): void {
    if (channel.source) return;
    if (!channel.buffer) {
      channel.buffer = channel.buildBuffer();
    }
    channel.onStartExtra?.(now);

    const src = this.ctx.createBufferSource();
    src.buffer = channel.buffer;
    src.loop = true;
    src.connect(channel.gain);
    src.start(now);
    channel.source = src;
  }

  /**
   * Tibetan bronze singing bowl: authentic inharmonic overtone ratios (1, 2.76, 5.40, 8.93)
   * over a warm 136.1 Hz fundamental with natural slow acoustic beating (0.28–0.62 Hz).
   */
  private ensureBowlStarted(now: number): void {
    if (this.bowlStarted) return;
    this.bowlStarted = true;

    const baseHz = 136.1; // Warm meditative bronze fundamental (C#3 / Om frequency)
    const partials: readonly {
      hz: number;
      beatHz: number;
      gain: number;
      panSpread: number;
    }[] = [
      { hz: baseHz * 1.0, beatHz: 0.28, gain: 0.44, panSpread: 0.22 },
      { hz: baseHz * 2.76, beatHz: 0.45, gain: 0.17, panSpread: 0.36 },
      { hz: baseHz * 5.4, beatHz: 0.62, gain: 0.068, panSpread: 0.48 },
      { hz: baseHz * 8.93, beatHz: 0.38, gain: 0.026, panSpread: 0.56 },
    ];

    for (const p of partials) {
      // Pair of slightly detuned sines panned gently L/R creates organic bronze bowl shimmer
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

    this.bowlSwellLfo.start(now);
  }

  /**
   * Called slowly (~2 Hz) by the AudioEngine Macro-Director when active so enabled atmospheres
   * gently swell and recede around the user's fader levels when Meander is enabled.
   */
  stepMeander(elapsedSec: number): void {
    if (this.disposed) return;
    this.meanderElapsedSec = elapsedSec;
    if (this.running && this.toneConfig.meander) {
      this.applyGains(0.85);
    }
  }

  private getMeanderMultiplier(key: AtmosphereKey): number {
    if (!this.toneConfig.meander) return 1;
    const spec = MEANDER_SPECS[key];
    // Smooth dual-harmonic organic drift in [0.70, 1.18] around user's dialed level
    const primary = Math.sin(
      (this.meanderElapsedSec / spec.periodSec) * Math.PI * 2 + spec.phase
    );
    const secondary = Math.sin(
      (this.meanderElapsedSec / (spec.periodSec * 0.618)) * Math.PI * 2 +
        spec.phase * 1.7
    );
    const wave = primary * 0.7 + secondary * 0.3; // [-1, 1]
    return 0.94 + wave * 0.24;
  }

  private applyGains(tau: number): void {
    const now = this.ctx.currentTime;
    const curve = (v: number): number => Math.pow(clamp(v, 0, 1), 1.25);
    const brownTone = this.getEffectiveSculpt('brown').effTone;
    const brownWarmMakeup = brownTone < 0.5 ? 1 + (0.5 - brownTone) * 1.1 : 1;

    for (const key of ATMOSPHERE_KEYS) {
      const level = this.config[key];
      const meanderMul = this.getMeanderMultiplier(key);
      if (key === 'bowl') {
        const target =
          this.running && level > 0.005 ? curve(level) * 0.54 * meanderMul : 0;
        smoothParam(this.bowlGain.gain, target, now, tau);
      } else {
        const ch = this.channels[key];
        const samplePending =
          isSampledAtmosphere(key) &&
          (this.sampleStates[key] === 'idle' || this.sampleStates[key] === 'loading');
        const makeup = key === 'brown' ? brownWarmMakeup : 1;
        const target =
          this.running && level > 0.005 && !samplePending
            ? curve(level) * ch.trim * makeup * meanderMul
            : 0;
        smoothParam(ch.gain.gain, target, now, tau);
      }
    }
  }

  /**
   * 1. Warm integrated white noise (Brownian / Red noise) with DC blocker.
   */
  private buildBrownBuffer(): AudioBuffer {
    return createSeamlessStereoBuffer(this.ctx, 6.0, (_ch, totalSamples) => {
      const out = new Float32Array(totalSamples);
      let lastOut = 0;
      let dcPrevIn = 0;
      let dcPrevOut = 0;
      let maxAbs = 0.001;

      for (let i = 0; i < totalSamples; i++) {
        const white = Math.random() * 2 - 1;
        lastOut = (lastOut + 0.022 * white) / 1.022;
        const hp = lastOut - dcPrevIn + 0.9985 * dcPrevOut;
        dcPrevIn = lastOut;
        dcPrevOut = hp;
        out[i] = hp;
        const abs = Math.abs(hp);
        if (abs > maxAbs) maxAbs = abs;
      }

      const norm = 0.85 / maxAbs;
      for (let i = 0; i < totalSamples; i++) {
        out[i] *= norm;
      }
      return out;
    });
  }

  /**
   * 2. Paul Kellet's classic 7-pole Pink Noise filter (-3 dB/octave).
   */
  private buildPinkBuffer(): AudioBuffer {
    return createSeamlessStereoBuffer(this.ctx, 6.0, (_ch, totalSamples) => {
      const out = new Float32Array(totalSamples);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let b3 = 0;
      let b4 = 0;
      let b5 = 0;
      let b6 = 0;

      for (let i = 0; i < totalSamples; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
        b6 = white * 0.115926;
        out[i] = clamp(pink, -1, 1);
      }
      return out;
    });
  }

  /**
   * 3. Softly shaped stereo white masking noise (filtered cleanly at 220 Hz–7.2 kHz).
   */
  private buildWhiteBuffer(): AudioBuffer {
    return createSeamlessStereoBuffer(this.ctx, 6.0, (_ch, totalSamples) => {
      const out = new Float32Array(totalSamples);
      let lp = 0;
      for (let i = 0; i < totalSamples; i++) {
        const white = Math.random() * 2 - 1;
        lp += 0.65 * (white - lp);
        out[i] = lp * 0.72;
      }
      return out;
    });
  }

  /**
   * 4. Procedural Rain (8s seamless stereo): airy rain bed + gusts + Minnaert water-droplet plinks.
   */
  private buildRainBuffer(): AudioBuffer {
    return createSeamlessStereoBuffer(this.ctx, 8.0, (ch, totalSamples, sampleRate) => {
      const out = new Float32Array(totalSamples);
      const durationSec = totalSamples / sampleRate;

      let lpWarm = 0;
      let hpLow = 0;
      let lpAir = 0;
      const gustPhase = ch * 1.4;

      for (let i = 0; i < totalSamples; i++) {
        const white = Math.random() * 2 - 1;
        lpWarm += 0.22 * (white - lpWarm);
        hpLow += 0.045 * (lpWarm - hpLow);
        const body = lpWarm - hpLow;

        lpAir += 0.58 * (white - lpAir);
        const air = lpAir - lpWarm;

        const tSec = i / sampleRate;
        const gust =
          0.84 +
          0.16 * Math.sin(tSec * 0.78 + gustPhase) * Math.cos(tSec * 0.34 + ch);
        out[i] = (body * 0.42 + air * 0.24) * gust;
      }

      const patterCount = Math.floor(durationSec * 36);
      for (let p = 0; p < patterCount; p++) {
        const start = Math.floor(Math.random() * (totalSamples - 900));
        const len = Math.floor(sampleRate * (0.004 + Math.random() * 0.009));
        const amp = 0.09 + Math.random() * 0.22;
        const filterAlpha = 0.25 + Math.random() * 0.35;
        let state = 0;

        for (let j = 0; j < len && start + j < totalSamples; j++) {
          const t = j / Math.max(1, len);
          const env = Math.sin(Math.min(1, t * 5) * Math.PI * 0.5) * Math.exp(-t * 4.2);
          const noise = Math.random() * 2 - 1;
          state += filterAlpha * (noise - state);
          out[start + j] += state * env * amp;
        }
      }

      const dropCount = Math.floor(durationSec * 18);
      for (let d = 0; d < dropCount; d++) {
        const clusterSize = Math.random() < 0.26 ? 2 : 1;
        const baseStart = Math.floor(Math.random() * (totalSamples - 2600));

        for (let k = 0; k < clusterSize; k++) {
          const start =
            baseStart + k * Math.floor(sampleRate * (0.025 + Math.random() * 0.045));
          const freq = 1050 + Math.random() * 2350;
          const len = Math.floor(sampleRate * (0.009 + Math.random() * 0.017));
          const amp = (0.14 + Math.random() * 0.24) * (k === 0 ? 1 : 0.65);
          let phase = 0;

          for (let j = 0; j < len && start + j < totalSamples; j++) {
            const t = j / Math.max(1, len);
            const env = Math.sin(Math.min(1, t * 7) * Math.PI * 0.5) * Math.exp(-t * 5.0);
            const instFreq = freq * (1 + 0.34 * t);
            phase += (2 * Math.PI * instFreq) / sampleRate;
            out[start + j] += Math.sin(phase) * env * amp;
          }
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
   * 5. Procedural Vinyl Crackle (8s seamless stereo): -12 dB hiss floor + platter warmth + crisp pops.
   */
  private buildVinylBuffer(): AudioBuffer {
    return createSeamlessStereoBuffer(this.ctx, 8.0, (ch, totalSamples, sampleRate) => {
      const out = new Float32Array(totalSamples);
      const durationSec = totalSamples / sampleRate;

      let lpHiss = 0;
      let hpHiss = 0;
      let lpRumble = 0;
      let hpSub = 0;

      const rpmFreq = 33.333 / 60;
      const chPhase = ch * 0.9;

      for (let i = 0; i < totalSamples; i++) {
        const white = Math.random() * 2 - 1;

        lpHiss += 0.28 * (white - lpHiss);
        hpHiss += 0.08 * (lpHiss - hpHiss);
        const quietHiss = (lpHiss - hpHiss) * 0.032;

        lpRumble += 0.028 * (white - lpRumble);
        hpSub += 0.011 * (lpRumble - hpSub);
        const platterWarmth = (lpRumble - hpSub) * 0.16;

        const tSec = i / sampleRate;
        const grooveSway = 0.86 + 0.14 * Math.sin(2 * Math.PI * rpmFreq * tSec + chPhase);
        out[i] = (quietHiss + platterWarmth) * grooveSway;
      }

      const eventCount = Math.floor(durationSec * 5.5);
      for (let e = 0; e < eventCount; e++) {
        const isPop = Math.random() < 0.24;
        const isCluster = !isPop && Math.random() < 0.32;
        const clusterLen = isCluster ? 2 + Math.floor(Math.random() * 3) : 1;
        let cursor = Math.floor(Math.random() * (totalSamples - 4000));

        for (let k = 0; k < clusterLen; k++) {
          if (cursor >= totalSamples - 120) break;

          const durSec = isPop
            ? 0.0007 + Math.random() * 0.0004
            : 0.00025 + Math.random() * 0.0004;
          const len = Math.max(8, Math.floor(sampleRate * durSec));
          const amp = isPop
            ? 0.42 + Math.random() * 0.44
            : (0.18 + Math.random() * 0.34) * (k === 0 ? 1 : 0.72);
          const sign = Math.random() < 0.5 ? 1 : -1;
          const cycles = isPop ? 1.35 : 2.6;

          for (let j = 0; j < len && cursor + j < totalSamples; j++) {
            const t = j / len;
            const env = Math.pow(1 - t, 2.2) * Math.exp(-t * 3.4);
            const shape = Math.sin(t * Math.PI * cycles);
            out[cursor + j] += sign * amp * env * shape;
          }

          cursor += Math.floor(sampleRate * (0.012 + Math.random() * 0.036));
        }
      }

      for (let i = 0; i < totalSamples; i++) {
        out[i] = Math.tanh(out[i] * 1.1) * 0.92;
      }
      return out;
    });
  }

  /**
   * 6. Studio-Grade Crackling Cedar Fireplace (14s joint stereo seamless buffer):
   * - Quiet, grounded ~85% mono-correlated warm hearth bed (60–220 Hz, slow random-walk draft — ZERO L/R sine tremolo!)
   * - Subtle stochastic soft flame whoosh puffs (~0.8/sec, 150–520 Hz)
   * - Foreground dry ember crackles (~30/sec), rapid same-spot cedar bark clusters (~6/sec, 3–7 snaps),
   *   and warm hardwood sap pops (~2.5/sec with woody cavity ring + brief ember sizzle), all placed at
   *   physical equal-power stereo positions across the hearth.
   */
  private buildFireBuffer(): AudioBuffer {
    const sampleRate = this.ctx.sampleRate;
    const durationSec = 14.0;
    const loopLength = Math.floor(sampleRate * durationSec);
    const fadeSamples = Math.floor(sampleRate * 0.35);
    const totalSamples = loopLength + fadeSamples;

    const left = new Float32Array(totalSamples);
    const right = new Float32Array(totalSamples);

    const equalPowerPan = (pan: number): [number, number] => {
      const p = clamp((pan + 1) * 0.5, 0, 1);
      return [Math.cos(p * Math.PI * 0.5), Math.sin(p * Math.PI * 0.5)];
    };

    // 1. Quiet, grounded centered warm hearth bed (~85% mono correlated, slow random-walk draft, NO sine LFO!)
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

      // Tiny ~15% stereo width whisper so the bed feels alive without any ear-to-ear motion
      const wL = Math.random() * 2 - 1;
      const wR = Math.random() * 2 - 1;
      sideLpL += 0.032 * (wL - sideLpL);
      sideLpR += 0.032 * (wR - sideLpR);

      left[i] = warmMono + sideLpL * 0.022;
      right[i] = warmMono + sideLpR * 0.022;
    }

    // 2. Subtle stochastic soft flame whoosh puffs (~0.8/sec, 0.35–0.85s smooth bell, 150–520 Hz)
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

    // Helper: stamp a single crisp dry ember crackle tick at an exact physical stereo pan
    const addEmberTick = (
      start: number,
      panL: number,
      panR: number,
      amp: number,
      durMs: number
    ): void => {
      const len = Math.max(6, Math.floor((sampleRate * durMs) / 1000));
      if (start < 0 || start + len >= totalSamples) return;
      const freq = 2600 + Math.random() * 4600;
      const sign = Math.random() < 0.5 ? 1 : -1;
      let prevNoise = 0;

      for (let j = 0; j < len; j++) {
        const u = j / len;
        const env = Math.pow(1 - u, 2.0) * Math.exp(-u * 4.2);
        const rawN = Math.random() * 2 - 1;
        // High-pass diff for crisp broadband snap + damped 2.6–7.2 kHz micro-impulse
        const hpSnap = (rawN - prevNoise) * 0.55;
        prevNoise = rawN;
        const ring = Math.sin((2 * Math.PI * freq * j) / sampleRate) * 0.55;
        const s = sign * (hpSnap + ring) * env * amp;
        left[start + j] += s * panL;
        right[start + j] += s * panR;
      }
    };

    // 3A. Fine dry ember crackles (~30/sec total across the hearth, wide dynamic range)
    const fineCount = Math.floor(durationSec * 30);
    for (let i = 0; i < fineCount; i++) {
      const start = Math.floor(Math.random() * (totalSamples - 400));
      const [panL, panR] = equalPowerPan((Math.random() * 2 - 1) * 0.55);
      // Skewed natural distribution: mostly delicate quiet ticks, occasional crisp snaps
      const r = Math.random();
      const amp = r < 0.8 ? 0.08 + r * 0.28 : 0.42 + Math.random() * 0.42;
      const durMs = 0.15 + Math.random() * 0.5;
      addEmberTick(start, panL, panR, amp, durMs);
    }

    // 3B. Rapid cedar bark crackle clusters (~6/sec, 3–7 micro-snaps over 35–110 ms at SAME pan!)
    const clusterCount = Math.floor(durationSec * 6);
    for (let c = 0; c < clusterCount; c++) {
      const clusterSpanSamples = Math.floor(sampleRate * (0.035 + Math.random() * 0.075));
      const baseStart = Math.floor(
        Math.random() * Math.max(1, totalSamples - clusterSpanSamples - 600)
      );
      const [panL, panR] = equalPowerPan((Math.random() * 2 - 1) * 0.52);
      const snaps = 3 + Math.floor(Math.random() * 5); // 3..7 micro-snaps

      for (let k = 0; k < snaps; k++) {
        const offset = Math.floor(
          ((k + Math.random() * 0.65) / snaps) * clusterSpanSamples
        );
        const amp = (0.24 + Math.random() * 0.48) * (k === 0 ? 1.0 : 0.72 + Math.random() * 0.35);
        const durMs = 0.2 + Math.random() * 0.48;
        addEmberTick(baseStart + offset, panL, panR, amp, durMs);
      }
    }

    // 3C. Warm hardwood sap pops (~2.5/sec, pan [-0.45, +0.45]): snap + hollow woody cavity ring + 20ms sizzle
    const popCount = Math.floor(durationSec * 2.5);
    for (let p = 0; p < popCount; p++) {
      const sizzleLen = Math.floor(sampleRate * 0.024);
      const start = Math.floor(Math.random() * Math.max(1, totalSamples - sizzleLen - 400));
      const [panL, panR] = equalPowerPan((Math.random() * 2 - 1) * 0.45);
      const amp = 0.55 + Math.random() * 0.42;
      const cavityFreq = 580 + Math.random() * 770; // 580–1350 Hz warm hollow wood body
      const cavityLen = Math.floor(sampleRate * (0.006 + Math.random() * 0.008));
      const snapSamples = Math.max(8, Math.floor(sampleRate * 0.00035));
      const sign = Math.random() < 0.5 ? 1 : -1;
      let prevN = 0;

      for (let j = 0; j < sizzleLen && start + j < totalSamples; j++) {
        let s = 0;

        // Instant 0.35 ms broadband snap
        if (j < snapSamples) {
          const uSnap = j / snapSamples;
          s += sign * (1 - uSnap) * 1.15;
        }

        // Warm hollow woody cavity ring (6–14 ms exponential decay)
        if (j < cavityLen) {
          const uCav = j / cavityLen;
          const envCav = Math.exp(-uCav * 4.8);
          s += Math.sin((2 * Math.PI * cavityFreq * j) / sampleRate) * envCav * 0.62;
        }

        // Brief 20 ms crisp ember sizzle tail
        const uSiz = j / sizzleLen;
        const n = Math.random() * 2 - 1;
        const hpN = n - prevN;
        prevN = n;
        s += hpN * Math.exp(-uSiz * 5.2) * 0.22;

        const outSample = s * amp;
        left[start + j] += outSample * panL;
        right[start + j] += outSample * panR;
      }
    }

    // Equal-power seamless loop wrap + conservative normalization (zero clipping, crisp transients)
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
   * 7. Pine-Forest Wind Base (8s seamless stereo pink-weighted noise sculpted live by dual LFO filters).
   */
  private buildWindBuffer(): AudioBuffer {
    return createSeamlessStereoBuffer(this.ctx, 8.0, (ch, totalSamples, sampleRate) => {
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
          0.62 +
          0.26 * Math.sin(tSec * 0.785 + chPhase) +
          0.12 * Math.sin(tSec * 1.57 + ch * 0.6);
        out[i] = clamp(pink * gustEnv, -1, 1);
      }
      return out;
    });
  }

  /**
   * 8. Slow Rolling Ocean Surf (11s seamless stereo dual-phase shoreline cycle):
   * - Deep low-mid surge rising cleanly
   * - Frothy white-foam crest washing forward (800–4200 Hz)
   * - Long gentle pebble/sand receding hush with diagonal L/R arrival offset
   */
  private buildWavesBuffer(): AudioBuffer {
    return createSeamlessStereoBuffer(this.ctx, 11.0, (ch, totalSamples, sampleRate) => {
      const out = new Float32Array(totalSamples);
      const cycleSec = 11.0;

      let lpDeep = 0;
      let lpWash = 0;
      let hpFoam = 0;

      // Slight stereo shoreline arrival offset (~0.45s between L and R)
      const stereoLagSec = ch === 0 ? 0 : 0.45;

      for (let i = 0; i < totalSamples; i++) {
        const white = Math.random() * 2 - 1;
        const t = ((i / sampleRate + stereoLagSec) % cycleSec) / cycleSec; // 0..1

        // 1. Deep water surge (peaks cleanly around t = 0.30)
        const surge = Math.pow(Math.sin(Math.min(1, t / 0.68) * Math.PI), 1.6);

        // 2. Frothy white-foam crest (swells swiftly around t = 0.32..0.58)
        const foamArg = clamp((t - 0.24) / 0.38, 0, 1);
        const foam = foamArg > 0 && foamArg < 1 ? Math.pow(Math.sin(foamArg * Math.PI), 2.1) : 0;

        // 3. Long gentle receding sand/pebble hush (t = 0.48..1.0)
        const hushArg = clamp((t - 0.44) / 0.56, 0, 1);
        const hush = hushArg > 0 ? Math.sin(hushArg * Math.PI) * 0.55 : 0;

        lpDeep += 0.055 * (white - lpDeep);
        lpWash += 0.24 * (white - lpWash);
        hpFoam += 0.095 * (lpWash - hpFoam);
        const foamBand = lpWash - hpFoam;

        out[i] =
          lpDeep * (0.35 + 1.15 * surge) +
          foamBand * (0.08 + 0.72 * foam) +
          lpWash * (0.1 + 0.34 * hush);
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
   * 9. Distant Storm Thunder Roll (12s seamless stereo):
   * Multi-tap decaying sub-rumble bursts (35–240 Hz) spaced organically across 12s
   * with slight L/R valley echo spread, engineered to layer warmly beneath Rain.
   */
  private buildThunderBuffer(): AudioBuffer {
    return createSeamlessStereoBuffer(this.ctx, 12.0, (ch, totalSamples, sampleRate) => {
      const out = new Float32Array(totalSamples);

      // Subtle continuous distant atmospheric storm bed
      let lpBed = 0;
      for (let i = 0; i < totalSamples; i++) {
        const white = Math.random() * 2 - 1;
        lpBed += 0.018 * (white - lpBed);
        out[i] = lpBed * 0.22;
      }

      // 2 distant multi-tap thunder rolls spaced organically across the 12s stereo canvas
      const rolls = [
        { startSec: 1.4 + ch * 0.14, peak: 0.95, taps: [0, 0.55, 1.35, 2.25] },
        { startSec: 7.1 + (1 - ch) * 0.18, peak: 0.72, taps: [0, 0.72, 1.65] },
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

    for (const key of ATMOSPHERE_KEYS) {
      if (key === 'bowl') continue;
      const ch = this.channels[key];
      if (ch.source) {
        try {
          ch.source.stop();
        } catch {
          // ignore
        }
        ch.source.disconnect();
        ch.source = null;
      }
      ch.buffer = null;
      ch.gain.disconnect();
    }

    for (const lfo of this.lfos) {
      try {
        lfo.stop();
      } catch {
        // Not started or already stopped
      }
      lfo.disconnect();
    }

    if (this.bowlStarted) {
      try {
        this.bowlSwellLfo.stop();
      } catch {
        // ignore
      }
      for (const v of this.bowlVoices) {
        try {
          v.osc.stop();
        } catch {
          // ignore
        }
        v.osc.disconnect();
        v.gain.disconnect();
        v.panner.disconnect();
      }
      this.bowlVoices.length = 0;
    }

    this.bowlSwellLfo.disconnect();
    this.bowlSwellDepth.disconnect();
    this.bowlSwellGain.disconnect();
    this.bowlFilter.disconnect();
    this.bowlGain.disconnect();

    for (const node of this.extraNodes) {
      node.disconnect();
    }
    this.outputNode.disconnect();
  }
}
