import {
  isSpeakerOutputRoute,
  normalizeAudioOutputRoute,
  type AudioOutputRoute,
  type ResolvedNoiseRoute,
} from '../types/audio';
import { COMFORT_AIR_SHELF, COMFORT_EAR_DIP } from './masterComfort';
import { BUTTERWORTH_Q_DB, clamp } from './utils';

/**
 * Sone Spectral Noise Engine v4 (Brown / Pink / White).
 *
 * - Exact IFFT synthesis: one packed complex radix-2 IFFT (L + jR) per stereo buffer of
 *   N = 2^19 samples. The buffer is exactly circular, so the loop has no seam.
 * - Each route gets its own spectrum: sub-bass corner, mono bass and diffuse-field width.
 * - A closed-form gain sets the level from three caps (loudness, Gaussian peak, driver excursion).
 *   It does not use getFrequencyResponse(), so it gives the same result in real browsers,
 *   OfflineAudioContext and the fake soak context.
 */

export type SpectralNoiseColor = 'brown' | 'pink' | 'white';

export const SPECTRAL_NOISE_COLORS: readonly SpectralNoiseColor[] = ['brown', 'pink', 'white'];

/** 2^19 = 524,288 samples (10.9 s at 48 kHz, 11.9 s at 44.1 kHz). */
export const SPECTRAL_NOISE_LOG2_LENGTH = 19;

/** Exact per-channel RMS of every generated buffer. The 3-cap gain is relative to this value. */
export const SPECTRAL_NOISE_REF_RMS = 0.15;

/** Steady single-channel RMS cap at the safety-ceiling input (dBFS). */
export const NOISE_PEAK_CAP_RMS_DBFS = -18.4;

/** Driver excursion cap: this many dB below the excursion of the v3 Deep brown at max volume. */
export const NOISE_EXCURSION_MARGIN_DB = 5;

/** |x| at the 99.99th percentile of a Gaussian signal, in units of sigma (3.89 sigma = +11.8 dB). */
const GAUSSIAN_P9999_SIGMA = 3.8906;

export interface NoiseRouteProfile {
  /** Sub-bass high-pass corner baked into the buffer (Butterworth). */
  subBassHz: number;
  subBassOrder: 2 | 4;
  /** L/R coherence is 1 below this frequency. */
  monoBelowHz: number;
  /** Stereo width above 4 x monoBelowHz (coherence = 1 - width). */
  width: number;
  /** Perceived loudness target (LUFS, K-weighted, plus the speaker HP when present). */
  loudnessTargetLufs: number;
  /** 4th-order high-pass that models what the speaker can play (null on headphones). */
  speakerHpHz: number | null;
  /**
   * Driver excursion model: drive voltage through a 2nd-order Butterworth low-pass at the driver
   * resonance, as a 99.99th-percentile peak (dB re full scale).
   * `v3PeakDb` is that value for the v3 Deep brown chain (Pure, fader 1, master 1, tilt 0),
   * measured in Chrome OfflineAudioContext: the iOS 'speakers' route for `phone`, and the
   * web/macOS 'headphones' route (no route signal) for `laptop` / `auto`.
   * The cap is v3PeakDb - NOISE_EXCURSION_MARGIN_DB.
   */
  excursion: { resonanceHz: number; v3PeakDb: number } | null;
}

export const NOISE_ROUTE_PROFILES: Record<ResolvedNoiseRoute, NoiseRouteProfile> = {
  headphones: {
    subBassHz: 25,
    subBassOrder: 2,
    monoBelowHz: 120,
    width: 1.0,
    loudnessTargetLufs: -18,
    speakerHpHz: null,
    excursion: null,
  },
  external: {
    subBassHz: 25,
    subBassOrder: 2,
    monoBelowHz: 120,
    width: 1.0,
    loudnessTargetLufs: -18,
    speakerHpHz: null,
    excursion: null,
  },
  auto: {
    subBassHz: 85,
    subBassOrder: 4,
    monoBelowHz: 200,
    width: 0.8,
    loudnessTargetLufs: -16,
    speakerHpHz: 170,
    excursion: { resonanceHz: 220, v3PeakDb: -3.5 },
  },
  laptop: {
    subBassHz: 105,
    subBassOrder: 4,
    monoBelowHz: 220,
    width: 0.75,
    loudnessTargetLufs: -16,
    speakerHpHz: 170,
    excursion: { resonanceHz: 220, v3PeakDb: -3.5 },
  },
  phone: {
    subBassHz: 185,
    subBassOrder: 4,
    monoBelowHz: 300,
    width: 0.6,
    loudnessTargetLufs: -17,
    speakerHpHz: 420,
    excursion: { resonanceHz: 700, v3PeakDb: -6.1 },
  },
};

// ---------------------------------------------------------------------------------------------
// Live Warmth curves: ONE highshelf + ONE Butterworth lowpass per color.
// ---------------------------------------------------------------------------------------------

export interface SpectralWarmth {
  shelfHz: number;
  shelfDb: number;
  lpHz: number;
}

const WARMTH_CURVES: Record<
  SpectralNoiseColor,
  { shelfHz: number; shelfDb: [number, number, number]; lpHz: [number, number, number] }
> = {
  brown: { shelfHz: 700, shelfDb: [-8, 0, 3], lpHz: [1800, 7000, 14000] },
  pink: { shelfHz: 1500, shelfDb: [-6, -1, 0], lpHz: [4000, 10000, 16000] },
  white: { shelfHz: 3000, shelfDb: [-6, 0, 3], lpHz: [7000, 13000, 18000] },
};

/**
 * Maps the effective tone (0 Deep, 0.5 Natural, 1 Bright) to the shelf gain (linear) and the
 * LP corner (log scale). The filter order never changes, so the sweep has no audible step.
 */
export function resolveSpectralWarmth(
  color: SpectralNoiseColor,
  tone: number,
  sampleRate: number
): SpectralWarmth {
  const curve = WARMTH_CURVES[color];
  const t = clamp(Number.isFinite(tone) ? tone : 0.5, 0, 1);
  const seg = t <= 0.5 ? 0 : 1;
  const u = t <= 0.5 ? t * 2 : (t - 0.5) * 2;
  const shelfDb = curve.shelfDb[seg] + (curve.shelfDb[seg + 1] - curve.shelfDb[seg]) * u;
  const lpLo = curve.lpHz[seg];
  const lpHi = curve.lpHz[seg + 1];
  const lpHz = Math.min(lpLo * Math.pow(lpHi / lpLo, u), sampleRate * 0.45);
  return { shelfHz: curve.shelfHz, shelfDb, lpHz };
}

// ---------------------------------------------------------------------------------------------
// Master Warm/Crisp tilt (shared by the music master and the noise warm shelf).
// ---------------------------------------------------------------------------------------------

export const MASTER_TILT_LOW_SHELF_HZ = 220;
export const MASTER_TILT_HIGH_SHELF_HZ = 3800;

/** True when the route may play on small drivers (phone, laptop, legacy 'speakers', or unknown 'auto'). */
export function isSpeakerSafeNoiseRoute(route: AudioOutputRoute): boolean {
  const resolved = normalizeAudioOutputRoute(route);
  return resolved !== 'headphones' && resolved !== 'external';
}

/**
 * Warm (-1): +2.8 dB low shelf (full-range routes only), -4.8 dB silky high roll-off.
 * Crisp (+1): -1.8 dB tidy low end, +3.2 dB open air.
 * - `'noise'` path: every speaker-safe noise route ('auto' included) gets lowDb <= 0.
 * - `'music'` path: only speaker routes (phone / laptop / speakers) get lowDb <= 0, so music
 *   (and the sampled atmospheres that share its limiter) keep the v3 Warm boost on 'auto'.
 */
export function computeMasterTiltDb(
  tilt: number,
  route: AudioOutputRoute,
  path: 'noise' | 'music' = 'noise'
): { lowDb: number; highDb: number } {
  const t = clamp(Number.isFinite(tilt) ? tilt : 0, -1, 1);
  const rawLowDb = t < 0 ? -t * 2.8 : -t * 1.8;
  const highDb = t < 0 ? t * 4.8 : t * 3.2;
  const speakerSafe =
    path === 'music' ? isSpeakerOutputRoute(route) : isSpeakerSafeNoiseRoute(route);
  const lowDb = speakerSafe ? Math.min(0, rawLowDb) : rawLowDb;
  return { lowDb, highDb };
}

// ---------------------------------------------------------------------------------------------
// IFFT kernel (self-contained: also runs inside the Blob Worker via Function.prototype.toString).
// ---------------------------------------------------------------------------------------------

export interface SpectralNoiseKernelParams {
  color: SpectralNoiseColor;
  sampleRate: number;
  log2n: number;
  subBassHz: number;
  subBassOrder: number;
  monoBelowHz: number;
  width: number;
  refRms: number;
  seed: number;
}

export interface StereoNoiseData {
  left: Float32Array;
  right: Float32Array;
}

/**
 * Generates one exact-spectrum, exactly periodic stereo noise buffer.
 *
 * IMPORTANT: this function must not reference ANY identifier outside its own body (only
 * globals such as Math and typed arrays). The Worker gets it through `toString()`.
 */
export function spectralNoiseKernel(p: SpectralNoiseKernelParams): StereoNoiseData {
  const n = 1 << p.log2n;
  const half = n >> 1;
  const sr = p.sampleRate;
  const df = sr / n;

  // mulberry32 PRNG (seedable, fast, good enough for random phases)
  let state = (p.seed >>> 0) || 0x9e3779b9;
  const rand = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // Analog Butterworth high-pass magnitude of order `order`
  const hpMag = (f: number, fc: number, order: number): number => {
    const r = Math.pow(f / fc, order);
    return r / Math.sqrt(1 + r * r);
  };

  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const twoPi = Math.PI * 2;
  const monoHz = p.monoBelowHz;
  const minCoherence = 1 - Math.min(1, Math.max(0, p.width));

  // DC (bin 0) and Nyquist (bin N/2) stay exactly 0.
  for (let k = 1; k < half; k++) {
    const f = k * df;
    let mag: number;
    if (p.color === 'brown') {
      mag = 1 / f; // 1/f^2 PSD, -6 dB/oct
    } else if (p.color === 'pink') {
      mag = 1 / Math.sqrt(f); // 1/f PSD, -3 dB/oct
    } else {
      // Flat to 1.2 kHz, then -2 dB/oct PSD; 60 Hz base HPF
      mag = (f > 1200 ? 1 / Math.cbrt(f / 1200) : 1) * hpMag(f, 60, 2);
    }
    mag *= hpMag(f, p.subBassHz, p.subBassOrder);

    // Diffuse-field coherence: 1 below monoHz, raised-cosine fall over 2 octaves to 1 - width
    let gamma: number;
    if (f <= monoHz) {
      gamma = 1;
    } else if (f >= monoHz * 4) {
      gamma = minCoherence;
    } else {
      const u = Math.log2(f / monoHz) / 2;
      const fall = 0.5 - 0.5 * Math.cos(u * Math.PI);
      gamma = 1 - fall * (1 - minCoherence);
    }
    const a = Math.sqrt((1 + gamma) * 0.5) * mag;
    const b = Math.sqrt((1 - gamma) * 0.5) * mag;

    const phM = rand() * twoPi;
    const phS = rand() * twoPi;
    const mr = Math.cos(phM);
    const mi = Math.sin(phM);
    const sr2 = Math.cos(phS);
    const si = Math.sin(phS);

    const lr = a * mr + b * sr2;
    const li = a * mi + b * si;
    const rr = a * mr - b * sr2;
    const ri = a * mi - b * si;

    // Pack X = L + jR so one complex IFFT yields l (real part) and r (imaginary part).
    re[k] = lr - ri;
    im[k] = li + rr;
    re[n - k] = lr + ri;
    im[n - k] = rr - li;
  }

  // In-place iterative radix-2 inverse FFT (scale ignored: we normalize RMS afterwards)
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  const cosT = new Float64Array(half);
  const sinT = new Float64Array(half);
  for (let i = 0; i < half; i++) {
    const ang = (twoPi * i) / n;
    cosT[i] = Math.cos(ang);
    sinT[i] = Math.sin(ang); // + sign: inverse transform
  }
  for (let size = 2; size <= n; size <<= 1) {
    const halfSize = size >> 1;
    const step = n / size;
    for (let start = 0; start < n; start += size) {
      for (let j = 0, k = 0; j < halfSize; j++, k += step) {
        const a = start + j;
        const b = a + halfSize;
        const c = cosT[k];
        const s = sinT[k];
        const tr = re[b] * c - im[b] * s;
        const ti = re[b] * s + im[b] * c;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }

  // Normalize each channel to the exact reference RMS
  let sumL = 0;
  let sumR = 0;
  for (let i = 0; i < n; i++) {
    sumL += re[i] * re[i];
    sumR += im[i] * im[i];
  }
  const scaleL = sumL > 0 ? p.refRms / Math.sqrt(sumL / n) : 0;
  const scaleR = sumR > 0 ? p.refRms / Math.sqrt(sumR / n) : 0;
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    left[i] = re[i] * scaleL;
    right[i] = im[i] * scaleR;
  }
  return { left, right };
}

export function createSpectralNoiseParams(
  color: SpectralNoiseColor,
  route: ResolvedNoiseRoute,
  sampleRate: number,
  seed = Math.floor(Math.random() * 0xffffffff)
): SpectralNoiseKernelParams {
  const profile = NOISE_ROUTE_PROFILES[route];
  return {
    color,
    sampleRate,
    log2n: SPECTRAL_NOISE_LOG2_LENGTH,
    subBassHz: profile.subBassHz,
    subBassOrder: profile.subBassOrder,
    monoBelowHz: profile.monoBelowHz,
    width: profile.width,
    refRms: SPECTRAL_NOISE_REF_RMS,
    seed: seed >>> 0,
  };
}

// ---------------------------------------------------------------------------------------------
// Blob Web Worker generator with synchronous fallback.
// ---------------------------------------------------------------------------------------------

interface PendingRequest {
  params: SpectralNoiseKernelParams;
  callback: (data: StereoNoiseData) => void;
}

function canUseWorker(): boolean {
  return (
    typeof Worker === 'function' &&
    typeof Blob === 'function' &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function'
  );
}

/**
 * Generates spectral noise buffers in a lightweight inline Blob Worker so background pool
 * refreshes never block the main thread. Falls back to the synchronous kernel when Worker is
 * not available (fake soak contexts, OfflineAudioContext renders, restricted WebViews or CSP).
 */
export class SpectralNoiseGenerator {
  private worker: Worker | null = null;
  private workerUrl: string | null = null;
  private workerDisabled: boolean;
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();
  private disposed = false;

  constructor(allowWorker = true) {
    this.workerDisabled = !allowWorker || !canUseWorker();
  }

  /** True while an async Worker path is available. */
  get isAsync(): boolean {
    return !this.disposed && !this.workerDisabled;
  }

  generateSync(params: SpectralNoiseKernelParams): StereoNoiseData {
    return spectralNoiseKernel(params);
  }

  /**
   * Generates one buffer. The callback runs later (Worker) or before this call returns
   * (synchronous fallback). It never runs after dispose().
   */
  request(params: SpectralNoiseKernelParams, callback: (data: StereoNoiseData) => void): void {
    if (this.disposed) return;
    const worker = this.ensureWorker();
    if (!worker) {
      callback(spectralNoiseKernel(params));
      return;
    }
    const id = this.nextId++;
    this.pending.set(id, { params, callback });
    try {
      worker.postMessage({ id, params });
    } catch {
      this.disableWorker();
    }
  }

  private ensureWorker(): Worker | null {
    if (this.workerDisabled || this.disposed) return null;
    if (this.worker) return this.worker;
    try {
      const source =
        '"use strict";\n' +
        `const kernel = (${spectralNoiseKernel.toString()});\n` +
        'self.onmessage = function (e) {\n' +
        '  const d = e.data;\n' +
        '  try {\n' +
        '    const out = kernel(d.params);\n' +
        '    self.postMessage({ id: d.id, left: out.left, right: out.right }, [out.left.buffer, out.right.buffer]);\n' +
        '  } catch (err) {\n' +
        '    self.postMessage({ id: d.id, error: String(err) });\n' +
        '  }\n' +
        '};\n';
      const blob = new Blob([source], { type: 'text/javascript' });
      const url = URL.createObjectURL(blob);
      const worker = new Worker(url);
      worker.onmessage = this.handleMessage;
      worker.onerror = this.handleError;
      worker.onmessageerror = this.handleError;
      this.worker = worker;
      this.workerUrl = url;
      return worker;
    } catch {
      this.disableWorker();
      return null;
    }
  }

  private readonly handleMessage = (event: MessageEvent): void => {
    if (this.disposed) return;
    const data = event.data as {
      id: number;
      left?: Float32Array;
      right?: Float32Array;
      error?: string;
    };
    const entry = this.pending.get(data.id);
    if (!entry) return;
    this.pending.delete(data.id);
    if (data.error || !data.left || !data.right) {
      entry.callback(spectralNoiseKernel(entry.params));
      return;
    }
    entry.callback({ left: data.left, right: data.right });
  };

  private readonly handleError = (event: Event): void => {
    event.preventDefault?.();
    this.disableWorker();
  };

  /** Worker blocked (CSP) or crashed: finish every pending request synchronously. */
  private disableWorker(): void {
    this.workerDisabled = true;
    this.teardownWorker();
    if (this.disposed) return;
    const pending = [...this.pending.values()];
    this.pending.clear();
    for (const entry of pending) {
      if (this.disposed) return;
      entry.callback(spectralNoiseKernel(entry.params));
    }
  }

  private teardownWorker(): void {
    if (this.worker) {
      this.worker.onmessage = null;
      this.worker.onerror = null;
      this.worker.onmessageerror = null;
      this.worker.terminate();
      this.worker = null;
    }
    if (this.workerUrl) {
      URL.revokeObjectURL(this.workerUrl);
      this.workerUrl = null;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.pending.clear();
    this.teardownWorker();
  }
}

// ---------------------------------------------------------------------------------------------
// Analytical closed-form 3-cap gain calculator.
// ---------------------------------------------------------------------------------------------

type BiquadKind = 'lowpass' | 'highpass' | 'lowshelf' | 'highshelf' | 'peaking';

interface BiquadCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a0: number;
  a1: number;
  a2: number;
}

/** Biquad coefficients exactly as the Web Audio spec defines them (LP/HP Q in dB, shelves S = 1). */
function webAudioBiquad(
  kind: BiquadKind,
  f0: number,
  q: number,
  gainDb: number,
  sampleRate: number
): BiquadCoeffs {
  const nyq = sampleRate / 2;
  const w0 = (2 * Math.PI * clamp(f0, 1, nyq * 0.9999)) / sampleRate;
  const cosW = Math.cos(w0);
  const sinW = Math.sin(w0);
  const A = Math.pow(10, gainDb / 40);
  switch (kind) {
    case 'lowpass':
    case 'highpass': {
      const alpha = sinW / (2 * Math.pow(10, q / 20));
      const k = kind === 'lowpass' ? 1 - cosW : 1 + cosW;
      return {
        b0: k / 2,
        b1: kind === 'lowpass' ? k : -k,
        b2: k / 2,
        a0: 1 + alpha,
        a1: -2 * cosW,
        a2: 1 - alpha,
      };
    }
    case 'lowshelf': {
      const alphaS = (sinW / 2) * Math.SQRT2;
      const s = 2 * alphaS * Math.sqrt(A);
      return {
        b0: A * (A + 1 - (A - 1) * cosW + s),
        b1: 2 * A * (A - 1 - (A + 1) * cosW),
        b2: A * (A + 1 - (A - 1) * cosW - s),
        a0: A + 1 + (A - 1) * cosW + s,
        a1: -2 * (A - 1 + (A + 1) * cosW),
        a2: A + 1 + (A - 1) * cosW - s,
      };
    }
    case 'highshelf': {
      const alphaS = (sinW / 2) * Math.SQRT2;
      const s = 2 * alphaS * Math.sqrt(A);
      return {
        b0: A * (A + 1 + (A - 1) * cosW + s),
        b1: -2 * A * (A - 1 + (A + 1) * cosW),
        b2: A * (A + 1 + (A - 1) * cosW - s),
        a0: A + 1 - (A - 1) * cosW + s,
        a1: 2 * (A - 1 - (A + 1) * cosW),
        a2: A + 1 - (A - 1) * cosW - s,
      };
    }
    case 'peaking':
    default: {
      const alpha = sinW / (2 * q);
      return {
        b0: 1 + alpha * A,
        b1: -2 * cosW,
        b2: 1 - alpha * A,
        a0: 1 + alpha / A,
        a1: -2 * cosW,
        a2: 1 - alpha / A,
      };
    }
  }
}

function biquadPowerAt(c: BiquadCoeffs, f: number, sampleRate: number): number {
  const w = (2 * Math.PI * f) / sampleRate;
  const cw = Math.cos(w);
  const sw = Math.sin(w);
  const c2 = Math.cos(2 * w);
  const s2 = Math.sin(2 * w);
  const nr = c.b0 + c.b1 * cw + c.b2 * c2;
  const ni = -(c.b1 * sw + c.b2 * s2);
  const dr = c.a0 + c.a1 * cw + c.a2 * c2;
  const di = -(c.a1 * sw + c.a2 * s2);
  return (nr * nr + ni * ni) / (dr * dr + di * di);
}

function butterworthHpPower(f: number, fc: number, order: number): number {
  const r = Math.pow(f / fc, 2 * order);
  return r / (1 + r);
}

function butterworthLpPower(f: number, fc: number, order: number): number {
  return 1 / (1 + Math.pow(f / fc, 2 * order));
}

/** Expected per-bin power of the generated buffer (before RMS normalization). */
function basePower(color: SpectralNoiseColor, profile: NoiseRouteProfile, f: number): number {
  let p: number;
  if (color === 'brown') {
    p = 1 / (f * f);
  } else if (color === 'pink') {
    p = 1 / f;
  } else {
    const roll = f > 1200 ? Math.pow(f / 1200, -2 / 3) : 1;
    p = roll * butterworthHpPower(f, 60, 2);
  }
  return p * butterworthHpPower(f, profile.subBassHz, profile.subBassOrder);
}

export interface NoiseGainInput {
  color: SpectralNoiseColor;
  route: ResolvedNoiseRoute;
  sampleRate: number;
  warmth: SpectralWarmth;
  /** Noise warm shelf (master Warm/Crisp tilt after route rules). */
  masterTilt?: { lowDb: number; highDb: number };
}

export interface NoiseGainResult {
  gain: number;
  loudnessGain: number;
  peakGain: number;
  excursionGain: number;
  binding: 'loudness' | 'peak' | 'excursion';
  /** Predicted values at fader 1, master 1 and the chosen gain. */
  rmsDbfs: number;
  lufs: number;
  audibleLufs: number;
  excursionPeakDb: number | null;
}

const LOW_GRID_POINTS = 64;
const MAIN_GRID_POINTS = 256;

/**
 * Computes the exact post-filter spectrum (base · warmth shelf · Butterworth LP · noise warm
 * shelf · comfort polish) analytically and returns the minimum of 3 physical caps:
 * 1. Perceived loudness target (BS.1770 K-weighting + route speaker HP weighting).
 * 2. Gaussian peak cap: steady single-channel RMS <= NOISE_PEAK_CAP_RMS_DBFS.
 * 3. Driver excursion cap (speaker routes): v3 Deep brown excursion - NOISE_EXCURSION_MARGIN_DB.
 */
export function computeNoiseChannelGain(input: NoiseGainInput): NoiseGainResult {
  const { color, route, sampleRate, warmth } = input;
  const profile = NOISE_ROUTE_PROFILES[route];
  const tilt = input.masterTilt ?? { lowDb: 0, highDb: 0 };
  const nyq = sampleRate / 2;

  const filters: BiquadCoeffs[] = [
    webAudioBiquad('highshelf', warmth.shelfHz, 0, warmth.shelfDb, sampleRate),
    webAudioBiquad('lowpass', warmth.lpHz, BUTTERWORTH_Q_DB, 0, sampleRate),
    webAudioBiquad('lowshelf', MASTER_TILT_LOW_SHELF_HZ, 0, tilt.lowDb, sampleRate),
    webAudioBiquad('highshelf', MASTER_TILT_HIGH_SHELF_HZ, 0, tilt.highDb, sampleRate),
    webAudioBiquad('peaking', COMFORT_EAR_DIP.hz, COMFORT_EAR_DIP.q, COMFORT_EAR_DIP.baseDb, sampleRate),
    webAudioBiquad('highshelf', COMFORT_AIR_SHELF.hz, 0, COMFORT_AIR_SHELF.db, sampleRate),
  ];
  // BS.1770 K-weighting (pre-filter shelf + RLB high-pass), designed at this sample rate.
  const kShelf = webAudioBiquad('highshelf', 1681.97, 0, 3.99984, sampleRate);
  const kHpQ = 20 * Math.log10(0.500327); // RLB high-pass Q expressed in Web Audio dB units
  const kHp = webAudioBiquad('highpass', 38.1355, kHpQ, 0, sampleRate);

  // Log-spaced grid: 64 points 2–20 Hz (buffer energy only) + 256 points 20 Hz–Nyquist.
  let sumBase = 0;
  let sumOut = 0;
  let sumKPlain = 0;
  let sumK = 0;
  let sumExc = 0;
  const accumulate = (f0: number, f1: number, points: number): void => {
    const lnStep = Math.log(f1 / f0) / (points - 1);
    for (let i = 0; i < points; i++) {
      const f = f0 * Math.exp(lnStep * i);
      const w = (i === 0 || i === points - 1 ? 0.5 : 1) * lnStep * f; // trapezoid in ln f
      const base = basePower(color, profile, f) * w;
      sumBase += base;
      let h = 1;
      for (const c of filters) h *= biquadPowerAt(c, f, sampleRate);
      const out = base * h;
      sumOut += out;
      const kPlain = out * biquadPowerAt(kShelf, f, sampleRate) * biquadPowerAt(kHp, f, sampleRate);
      sumKPlain += kPlain;
      sumK +=
        profile.speakerHpHz !== null ? kPlain * butterworthHpPower(f, profile.speakerHpHz, 4) : kPlain;
      if (profile.excursion) {
        sumExc += out * butterworthLpPower(f, profile.excursion.resonanceHz, 2);
      }
    }
  };
  accumulate(2, 20, LOW_GRID_POINTS);
  accumulate(20, nyq * 0.999, MAIN_GRID_POINTS);

  const norm = sumBase > 0 ? (SPECTRAL_NOISE_REF_RMS * SPECTRAL_NOISE_REF_RMS) / sumBase : 0;
  const unitPower = Math.max(sumOut * norm, 1e-15);
  const unitKPlain = Math.max(sumKPlain * norm, 1e-15);
  const unitK = Math.max(sumK * norm, 1e-15);
  const unitExc = sumExc * norm;

  // 1. Loudness: LUFS = -0.691 + 10 log10(L + R) with equal channel power.
  const targetK = Math.pow(10, (profile.loudnessTargetLufs + 0.691) / 10) / 2;
  const loudnessGain = Math.sqrt(targetK / unitK);

  // 2. Gaussian peak cap on steady single-channel RMS.
  const peakGain = Math.pow(10, NOISE_PEAK_CAP_RMS_DBFS / 20) / Math.sqrt(unitPower);

  // 3. Driver excursion cap (99.99th-percentile peak of the excursion-weighted drive).
  let excursionGain = Number.POSITIVE_INFINITY;
  const p9999Db = 20 * Math.log10(GAUSSIAN_P9999_SIGMA);
  if (profile.excursion && unitExc > 0) {
    const capDb = profile.excursion.v3PeakDb - NOISE_EXCURSION_MARGIN_DB;
    excursionGain = Math.pow(10, (capDb - p9999Db) / 20) / Math.sqrt(unitExc);
  }

  let gain = loudnessGain;
  let binding: NoiseGainResult['binding'] = 'loudness';
  if (peakGain < gain) {
    gain = peakGain;
    binding = 'peak';
  }
  if (excursionGain < gain) {
    gain = excursionGain;
    binding = 'excursion';
  }

  const g2 = gain * gain;
  return {
    gain,
    loudnessGain,
    peakGain,
    excursionGain,
    binding,
    rmsDbfs: 10 * Math.log10(g2 * unitPower),
    lufs: -0.691 + 10 * Math.log10(2 * g2 * unitKPlain),
    audibleLufs: -0.691 + 10 * Math.log10(2 * g2 * unitK),
    excursionPeakDb: profile.excursion && unitExc > 0 ? 10 * Math.log10(g2 * unitExc) + p9999Db : null,
  };
}
