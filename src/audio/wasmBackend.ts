import { isHostHidden, subscribeHostVisibility } from '../native/macBridge';
import type { UiFoleyKind } from '../types/audio';
import { DspScopeBank } from './scopeAdapter';
import {
  SONE_BANK,
  SONE_CHIME,
  SONE_DRUM,
  SONE_DSP_SCOPE_FRAMES,
  SONE_FOLEY,
  SONE_STATUS,
  packEngineConfig,
  unpackTelemetry,
  PACKED_CONFIG_LENGTH,
  type ChimeKind,
  type DspBackend,
  type DspEngineParams,
  type DspTelemetry,
  type SoneDrumName,
  type SoneSampleBankName,
} from './wasmConfigPack';

const WASM_PATH = '/audio/sone-dsp.wasm';
const WORKLET_PATH = '/audio/sone-worklet.js';
const MANIFEST_PATH = '/samples/manifest.json';
const PROCESSOR_NAME = 'sone-dsp-processor';
const READY_TIMEOUT_MS = 8000;
const SAMPLE_FETCH_CONCURRENCY = 2;

/** Mirrors `kSampleArenaFloats` in sone_wasm_exports.cpp. */
const SAMPLE_ARENA_FLOATS = 15 * 1024 * 1024;
/**
 * Headroom kept free in the arena. `SampleRegistry::register_sample()` in
 * sone_samples.hpp uses exactly frames x channels floats per sample (no padding),
 * and holds at most 256 entries (the full kit is 137), so no margin is needed.
 */
const SAMPLE_ARENA_MARGIN_FLOATS = 0;
/** Mirrors `kSampleStageFrames` (used until the worklet reports its value). */
const DEFAULT_STAGE_MAX_FRAMES = 512 * 1024;
/** A sample shorter than this after a budget trim is not worth sending. */
const MIN_SAMPLE_SEC = 0.25;

/**
 * Sample arena budget per bank.
 *
 * The WASM sample arena holds about 11.5M floats. The full sample set is about
 * 453 s of instruments and drums plus 6 atmosphere beds of about 33 s each, which
 * is about 3x the arena at 44.1 kHz. To fit:
 * - drums stay mono at the context rate (decimated only above ~88 kHz);
 * - melodic banks go mono, decimated to >= 22.05 kHz (2:1 at 44.1/48 kHz), with a
 *   per-bank length cap and a fade-out at the cut;
 * - atmospheres stay stereo, decimated to >= 22.05 kHz, 10 s each. The engine
 *   plays them through random-offset grain heads with Hann crossfades, so a
 *   10 s bed has enough material and needs no baked loop crossfade.
 * At 48 kHz this totals about 10.9M floats. `registerPrepared()` also reserves
 * the atmosphere share up front and trims or skips late samples if the real
 * total is higher, so the atmospheres (loaded last) always fit.
 */
interface BankBudget {
  /** Keep two channels (atmospheres only). Others are downmixed to mono. */
  stereo: boolean;
  /** Lowest acceptable rate. Decimation factor = floor(contextRate / minRate). */
  minRate: number;
  /** Maximum duration kept, in seconds. */
  maxSec: number;
  /** Fade-out length applied when the sample is cut short, in seconds. */
  fadeSec: number;
}

const BANK_BUDGET: Readonly<Record<SoneSampleBankName, BankBudget>> = {
  drums: { stereo: true, minRate: 44100, maxSec: 1.5, fadeSec: 0.02 },
  piano: { stereo: true, minRate: 22050, maxSec: 3.4, fadeSec: 0.12 },
  rhodes: { stereo: true, minRate: 22050, maxSec: 2.6, fadeSec: 0.12 },
  bass: { stereo: false, minRate: 22050, maxSec: 2.6, fadeSec: 0.12 },
  shimmer: { stereo: false, minRate: 22050, maxSec: 3.0, fadeSec: 0.12 },
  guitar: { stereo: false, minRate: 22050, maxSec: 2.8, fadeSec: 0.12 },
  cello: { stereo: false, minRate: 22050, maxSec: 3.0, fadeSec: 0.12 },
  atmosphere: { stereo: true, minRate: 22050, maxSec: 10, fadeSec: 0 },
};

/** Priority order: rhythm first, then the keys, then color, then the beds. */
const DRUM_ORDER: readonly SoneDrumName[] = ['kick', 'snare', 'rim', 'hatClosed', 'hatOpen', 'shaker'];
const INSTRUMENT_ORDER: readonly SoneSampleBankName[] = [
  'piano',
  'rhodes',
  'bass',
  'shimmer',
  'guitar',
  'cello',
];
/** Sampled atmosphere beds (SoneAtmosphereIndex 3..8). Not in the manifest. */
const ATMOSPHERE_SAMPLES: readonly { key: string; index: number }[] = [
  { key: 'rain', index: 3 },
  { key: 'vinyl', index: 4 },
  { key: 'fire', index: 5 },
  { key: 'wind', index: 6 },
  { key: 'waves', index: 7 },
  { key: 'thunder', index: 8 },
];

interface ManifestEntry {
  midi?: number;
  vel?: string;
  url?: string;
  tuneCents?: number;
}

interface SampleManifest {
  instruments?: Partial<Record<string, ManifestEntry[]>>;
  drums?: Partial<Record<string, ManifestEntry[]>>;
}

interface SampleJob {
  url: string;
  bankName: SoneSampleBankName;
  bank: number;
  /** MIDI note, SoneDrumKind for drums, or SoneAtmosphereIndex for atmospheres. */
  midiNote: number;
  /** 0 = soft, 1 = med */
  velocityTier: number;
  tuneCents: number;
}

interface PreparedSample {
  left: Float32Array<ArrayBuffer>;
  right: Float32Array<ArrayBuffer> | null;
  rate: number;
  frames: number;
}

interface ReadyInfo {
  abiVersion: number;
  sampleRate: number;
  stageMaxFrames: number;
}

type WorkletMessage =
  | { type: 'ready'; abiVersion: number; sampleRate: number; stageMaxFrames: number }
  | { type: 'error'; message: string }
  | { type: 'telemetry'; scalars: Float32Array; strings: Uint8Array }
  | { type: 'scope'; frames: number; left: Float32Array; right: Float32Array; meters?: Float32Array }
  | { type: 'sampleResult'; id: number; status: number };

export interface WasmDspBackendOptions {
  /** Node that receives the engine output. Defaults to `ctx.destination`. */
  destination?: AudioNode;
  /** Set false to skip the sample bank (synth voices only). */
  loadSamples?: boolean;
  wasmUrl?: string;
  workletUrl?: string;
  manifestUrl?: string;
  /** Called when the worklet reports a runtime error after start. */
  onError?: (error: Error) => void;
}

// ---------------------------------------------------------------------------
// Module-level caches (survive start/stop and backend instances)
// ---------------------------------------------------------------------------

let wasmModulePromise: Promise<WebAssembly.Module> | null = null;
const workletModuleLoads = new WeakMap<BaseAudioContext, Promise<void>>();

function resolveAssetUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const meta = import.meta as ImportMeta & { env?: { BASE_URL?: string } };
  const base = meta.env?.BASE_URL ?? '/';
  const normalizedBase = base.endsWith('/') ? base.slice(0, -1) : base;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${normalizedBase}${normalizedPath}`;
}

async function compileWasm(url: string): Promise<WebAssembly.Module> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
  const contentType = res.headers.get('content-type') ?? '';
  if (typeof WebAssembly.compileStreaming === 'function' && contentType.includes('application/wasm')) {
    return WebAssembly.compileStreaming(res);
  }
  return WebAssembly.compile(await res.arrayBuffer());
}

/** Compiles sone-dsp.wasm once per page. A failed compile clears the cache. */
function loadWasmModule(url: string): Promise<WebAssembly.Module> {
  if (!wasmModulePromise) {
    wasmModulePromise = compileWasm(url).catch((err: unknown) => {
      wasmModulePromise = null;
      throw err;
    });
  }
  return wasmModulePromise;
}

/** Adds the worklet module once per AudioContext. A failed load clears the cache. */
function loadWorkletModule(ctx: BaseAudioContext, url: string): Promise<void> {
  let load = workletModuleLoads.get(ctx);
  if (!load) {
    load = ctx.audioWorklet.addModule(url).catch((err: unknown) => {
      workletModuleLoads.delete(ctx);
      throw err;
    });
    workletModuleLoads.set(ctx, load);
  }
  return load;
}

function randomSeeds(): [number, number] {
  const seeds = new Uint32Array(2);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(seeds);
  } else {
    seeds[0] = (Math.random() * 0x100000000) >>> 0;
    seeds[1] = (Math.random() * 0x100000000) >>> 0;
  }
  return [seeds[0], seeds[1]];
}

// ---------------------------------------------------------------------------
// Sample preparation (downmix, decimate, trim)
// ---------------------------------------------------------------------------

const firCache = new Map<number, Float32Array>();

/** Blackman-windowed sinc low-pass for an integer decimation factor. */
function decimationFilter(factor: number): Float32Array {
  const cached = firCache.get(factor);
  if (cached) return cached;
  // At 48 -> 24 kHz: flat to 9 kHz, -20 dB at 12 kHz, < -46 dB from 13 kHz.
  const taps = 24 * factor + 1;
  const mid = (taps - 1) / 2;
  const fc = 0.45 / factor; // cycles per input sample; output Nyquist is 0.5 / factor
  const h = new Float32Array(taps);
  let sum = 0;
  for (let k = 0; k < taps; k++) {
    const x = k - mid;
    const sinc = x === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * x) / (Math.PI * x);
    const w =
      0.42 -
      0.5 * Math.cos((2 * Math.PI * k) / (taps - 1)) +
      0.08 * Math.cos((4 * Math.PI * k) / (taps - 1));
    h[k] = sinc * w;
    sum += h[k];
  }
  for (let k = 0; k < taps; k++) h[k] /= sum;
  firCache.set(factor, h);
  return h;
}

function decimationFactor(sourceRate: number, minRate: number): number {
  return Math.max(1, Math.floor(sourceRate / minRate));
}

/** First frame above about -56 dBFS (skips MP3 encoder priming), capped at 4096. */
function findOnset(channels: readonly Float32Array[], length: number): number {
  const limit = Math.min(length, 4096);
  for (let i = 0; i < limit; i++) {
    for (const ch of channels) {
      if (Math.abs(ch[i]) > 0.0015) return Math.max(0, i - 32);
    }
  }
  return 0;
}

/** Reads `outFrames` frames at `factor`:1 from `sources` (averaged) starting at `start`. */
function resample(
  sources: readonly Float32Array[],
  start: number,
  outFrames: number,
  factor: number,
): Float32Array<ArrayBuffer> {
  const out = new Float32Array(outFrames);
  const srcLen = sources[0].length;
  const gain = 1 / sources.length;

  if (factor === 1) {
    for (const src of sources) {
      for (let i = 0; i < outFrames; i++) out[i] += src[start + i] * gain;
    }
    return out;
  }

  const h = decimationFilter(factor);
  const taps = h.length;
  const mid = (taps - 1) >> 1;
  for (const src of sources) {
    for (let m = 0; m < outFrames; m++) {
      const base = start + m * factor - mid;
      let acc = 0;
      if (base >= 0 && base + taps <= srcLen) {
        for (let k = 0; k < taps; k++) acc += h[k] * src[base + k];
      } else {
        for (let k = 0; k < taps; k++) {
          const idx = base + k;
          if (idx >= 0 && idx < srcLen) acc += h[k] * src[idx];
        }
      }
      out[m] += acc * gain;
    }
  }
  return out;
}

function applyFadeOut(data: Float32Array, frames: number): void {
  const n = Math.min(frames, data.length);
  if (n <= 1) return;
  const start = data.length - n;
  for (let i = 0; i < n; i++) {
    data[start + i] *= 0.5 + 0.5 * Math.cos((Math.PI * i) / (n - 1));
  }
}

function prepareSample(
  buffer: AudioBuffer,
  budget: BankBudget,
  stageMaxFrames: number,
): PreparedSample | null {
  const factor = decimationFactor(buffer.sampleRate, budget.minRate);
  const rate = buffer.sampleRate / factor;
  const channels: Float32Array[] = [];
  for (let c = 0; c < Math.min(2, buffer.numberOfChannels); c++) {
    channels.push(buffer.getChannelData(c));
  }
  if (channels.length === 0) return null;

  const start = findOnset(channels, buffer.length);
  const availableOut = Math.floor((buffer.length - start) / factor);
  const maxOut = Math.min(Math.floor(budget.maxSec * rate), stageMaxFrames);
  const frames = Math.min(availableOut, maxOut);
  if (frames < 64) return null;

  let left: Float32Array<ArrayBuffer>;
  let right: Float32Array<ArrayBuffer> | null = null;
  if (budget.stereo && channels.length > 1) {
    left = resample([channels[0]], start, frames, factor);
    right = resample([channels[1]], start, frames, factor);
  } else {
    left = resample(channels, start, frames, factor);
  }

  if (frames < availableOut && budget.fadeSec > 0) {
    const fade = Math.min(Math.floor(budget.fadeSec * rate), frames >> 2);
    applyFadeOut(left, fade);
    if (right) applyFadeOut(right, fade);
  }
  return { left, right, rate, frames };
}

function truncateSample(sample: PreparedSample, frames: number, fadeSec: number): PreparedSample {
  const left = sample.left.slice(0, frames);
  const right = sample.right ? sample.right.slice(0, frames) : null;
  const fade = Math.min(Math.floor(Math.max(fadeSec, 0.02) * sample.rate), frames >> 2);
  applyFadeOut(left, fade);
  if (right) applyFadeOut(right, fade);
  return { left, right, rate: sample.rate, frames };
}

async function fetchSampleJobs(manifestUrl: string, signal: AbortSignal): Promise<SampleJob[]> {
  const jobs: SampleJob[] = [];
  let manifest: SampleManifest | null = null;
  try {
    const res = await fetch(resolveAssetUrl(manifestUrl), { signal });
    if (res.ok) manifest = (await res.json()) as SampleManifest;
  } catch (err) {
    if (signal.aborted) throw err;
    console.warn('[sone-dsp] sample manifest unavailable; loading atmospheres only', err);
  }

  const velocityTier = (vel: string | undefined) => (vel === 'soft' ? 0 : 1);

  for (const drum of DRUM_ORDER) {
    for (const entry of manifest?.drums?.[drum] ?? []) {
      if (!entry.url) continue;
      jobs.push({
        url: entry.url,
        bankName: 'drums',
        bank: SONE_BANK.drums,
        midiNote: SONE_DRUM[drum],
        velocityTier: velocityTier(entry.vel),
        tuneCents: 0,
      });
    }
  }

  for (const name of INSTRUMENT_ORDER) {
    for (const entry of manifest?.instruments?.[name] ?? []) {
      if (!entry.url || typeof entry.midi !== 'number') continue;
      jobs.push({
        url: entry.url,
        bankName: name,
        bank: SONE_BANK[name],
        midiNote: entry.midi,
        velocityTier: velocityTier(entry.vel),
        tuneCents: typeof entry.tuneCents === 'number' ? entry.tuneCents : 0,
      });
    }
  }

  for (const atmos of ATMOSPHERE_SAMPLES) {
    jobs.push({
      url: `/samples/atmosphere/${atmos.key}.mp3`,
      bankName: 'atmosphere',
      bank: SONE_BANK.atmosphere,
      midiNote: atmos.index,
      velocityTier: 1,
      tuneCents: 0,
    });
  }

  return jobs;
}

// ---------------------------------------------------------------------------
// WasmDspBackend
// ---------------------------------------------------------------------------

/**
 * Web host for the C++20 DSP core: one AudioWorkletNode running sone-dsp.wasm.
 *
 * Lifecycle: `start()` builds the node and connects it to the destination.
 * `stop()` removes the node but keeps the backend reusable (the compiled module
 * and the worklet registration stay cached). `dispose()` stops for good.
 * To fade out, send `updateConfig({ isPlaying: false })` and wait before `stop()`.
 */
export class WasmDspBackend implements DspBackend {
  readonly scope = new DspScopeBank(SONE_DSP_SCOPE_FRAMES);

  private readonly ctx: AudioContext;
  private readonly destination: AudioNode;
  private readonly loadSamplesEnabled: boolean;
  private readonly wasmUrl: string;
  private readonly workletUrl: string;
  private readonly manifestUrl: string;
  private readonly onError?: (error: Error) => void;

  private node: AudioWorkletNode | null = null;
  private starting: Promise<void> | null = null;
  private disposed = false;
  /** Increments on every stop; async work from an older generation drops its result. */
  private generation = 0;

  private params: DspEngineParams | null = null;
  private readonly packed = new Float32Array(PACKED_CONFIG_LENGTH);
  private readonly lastSentPacked = new Float32Array(PACKED_CONFIG_LENGTH);
  private hasSentConfig = false;

  private readyWaiter: { resolve: (info: ReadyInfo) => void; reject: (err: Error) => void } | null =
    null;
  private stageMaxFrames = DEFAULT_STAGE_MAX_FRAMES;

  private scopeRequested = true;
  private scopeSent: boolean | null = null;
  private unsubscribeVisibility: (() => void) | null = null;

  private telemetry: DspTelemetry | null = null;
  private readonly telemetrySubscribers = new Set<(t: DspTelemetry) => void>();

  private sampleAbort: AbortController | null = null;
  private registerChain: Promise<void> = Promise.resolve();
  private readonly pendingSamples = new Map<number, (status: number) => void>();
  private sampleSeq = 0;
  private committedFloats = 0;
  private atmosJobsPending = 0;
  private atmosReservePerJob = 0;
  private arenaFull = false;

  constructor(ctx: AudioContext, options: WasmDspBackendOptions = {}) {
    this.ctx = ctx;
    this.destination = options.destination ?? ctx.destination;
    this.loadSamplesEnabled = options.loadSamples ?? true;
    this.wasmUrl = options.wasmUrl ?? WASM_PATH;
    this.workletUrl = options.workletUrl ?? WORKLET_PATH;
    this.manifestUrl = options.manifestUrl ?? MANIFEST_PATH;
    this.onError = options.onError;
  }

  /** True when this browser can host the WASM worklet. */
  static isSupported(ctx?: BaseAudioContext): boolean {
    return (
      typeof WebAssembly === 'object' &&
      typeof WebAssembly.Instance === 'function' &&
      typeof AudioWorkletNode === 'function' &&
      (!ctx || typeof ctx.audioWorklet?.addModule === 'function')
    );
  }

  /** Compiles the module ahead of `start()` (for example, on first user gesture). */
  static preload(wasmUrl: string = WASM_PATH): Promise<void> {
    return loadWasmModule(resolveAssetUrl(wasmUrl)).then(() => undefined);
  }

  get isStarted(): boolean {
    return this.node !== null;
  }

  /** The worklet node: its output carries the full master mix. */
  getOutputNode(): AudioNode | null {
    return this.node;
  }

  /** Connect a pressing (stereo music stream) here. The engine mixes it in its chain. */
  getPressingInputNode(): AudioNode {
    if (!this.node) throw new Error('WasmDspBackend: start() must finish before connecting a pressing');
    return this.node;
  }

  start(params: DspEngineParams): Promise<void> {
    if (this.disposed) return Promise.reject(new Error('WasmDspBackend is disposed'));
    this.params = withUserLockedKey(this.params, params);
    // `node` is set before the worklet reports ready, so test `starting` first.
    if (this.starting) return this.starting;
    if (this.node) {
      this.postConfig(false);
      return Promise.resolve();
    }
    const run = this.boot();
    this.starting = run;
    const clear = () => {
      if (this.starting === run) this.starting = null;
    };
    void run.then(clear, clear);
    return run;
  }

  private async boot(): Promise<void> {
    const gen = this.generation;
    const [wasmModule] = await Promise.all([
      loadWasmModule(resolveAssetUrl(this.wasmUrl)),
      loadWorkletModule(this.ctx, resolveAssetUrl(this.workletUrl)),
    ]);
    if (gen !== this.generation || this.disposed) return;

    const [seedLo, seedHi] = randomSeeds();
    const node = new AudioWorkletNode(this.ctx, PROCESSOR_NAME, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      channelCount: 2,
      channelCountMode: 'explicit',
      channelInterpretation: 'speakers',
      processorOptions: {
        wasmModule,
        sampleRate: this.ctx.sampleRate,
        seedLo,
        seedHi,
      },
    });

    const timer: { id: ReturnType<typeof setTimeout> | null } = { id: null };
    const ready = new Promise<ReadyInfo>((resolve, reject) => {
      this.readyWaiter = { resolve, reject };
      // A suspended context may not build the processor until it resumes
      // (first user gesture), so the timeout counts only running time.
      const arm = () => {
        timer.id = setTimeout(() => {
          if (this.ctx.state === 'suspended') arm();
          else reject(new Error('sone-dsp worklet did not report ready in time'));
        }, READY_TIMEOUT_MS);
      };
      arm();
    });

    node.port.onmessage = (event: MessageEvent<WorkletMessage>) => this.handleMessage(event.data);
    node.onprocessorerror = () => this.handleProcessorError(new Error('sone-dsp-processor failed'));
    this.node = node;

    let info: ReadyInfo;
    try {
      info = await ready;
    } catch (err) {
      if (this.node === node) this.teardownNode();
      throw err instanceof Error ? err : new Error(String(err));
    } finally {
      if (timer.id !== null) clearTimeout(timer.id);
      this.readyWaiter = null;
    }
    if (gen !== this.generation || this.disposed || this.node !== node) return;

    this.stageMaxFrames = info.stageMaxFrames > 0 ? info.stageMaxFrames : DEFAULT_STAGE_MAX_FRAMES;
    this.hasSentConfig = false;
    this.postConfig(true);
    this.scopeSent = null;
    this.syncScopeEnabled();
    this.unsubscribeVisibility = subscribeHostVisibility(() => this.syncScopeEnabled());
    node.connect(this.destination);

    if (this.loadSamplesEnabled) {
      void this.loadSamples(gen);
    }
  }

  /** Merges the patch into the current params and sends the packed config if it changed. */
  updateConfig(patch: Partial<DspEngineParams>): void {
    if (!this.params) return;
    this.params = withUserLockedKey(this.params, { ...this.params, ...patch }, patch);
    this.postConfig(false);
  }

  getParams(): Readonly<DspEngineParams> | null {
    return this.params;
  }

  nextVariation(): void {
    this.post({ type: 'nextVariation' });
  }

  triggerChime(kind: ChimeKind = 'focus-end'): void {
    this.post({ type: 'chime', kind: SONE_CHIME[kind] ?? SONE_CHIME['focus-end'] });
  }

  triggerFoley(kind: UiFoleyKind): void {
    const value = SONE_FOLEY[kind];
    if (value === undefined) return;
    this.post({ type: 'foley', kind: value });
  }

  resetSessionAge(): void {
    if (this.params) {
      this.params = { ...this.params, sessionAgeSec: 0 };
      this.postConfig(false);
    }
    this.post({ type: 'resetSessionAge' });
  }

  /** Requests scope frames. The worklet sends them only while the host is visible. */
  setScopeEnabled(enabled: boolean): void {
    this.scopeRequested = enabled;
    this.syncScopeEnabled();
  }

  subscribeTelemetry(cb: (t: DspTelemetry) => void): () => void {
    this.telemetrySubscribers.add(cb);
    return () => {
      this.telemetrySubscribers.delete(cb);
    };
  }

  getTelemetry(): DspTelemetry | null {
    return this.telemetry;
  }

  /** Removes the node. `start()` can build a new one; cached modules are reused. */
  stop(): void {
    this.generation++;
    this.starting = null;
    this.readyWaiter?.reject(new Error('WasmDspBackend stopped'));
    this.readyWaiter = null;
    this.teardownNode();
  }

  dispose(): void {
    if (this.disposed) return;
    this.stop();
    this.disposed = true;
    this.telemetrySubscribers.clear();
    this.telemetry = null;
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private post(message: Record<string, unknown>, transfer?: Transferable[]): void {
    const node = this.node;
    if (!node) return;
    try {
      if (transfer && transfer.length > 0) node.port.postMessage(message, transfer);
      else node.port.postMessage(message);
    } catch (err) {
      console.warn('[sone-dsp] postMessage failed', err);
    }
  }

  private postConfig(force: boolean): void {
    if (!this.node || !this.params) return;
    packEngineConfig(this.params, this.packed);
    if (!force && this.hasSentConfig && sameFloats(this.packed, this.lastSentPacked)) return;
    this.lastSentPacked.set(this.packed);
    this.hasSentConfig = true;
    this.post({ type: 'config', packed: this.packed });
  }

  private syncScopeEnabled(): void {
    const effective = this.scopeRequested && !isHostHidden();
    if (effective === this.scopeSent || !this.node) return;
    this.scopeSent = effective;
    this.post({ type: 'scopeEnabled', enabled: effective });
  }

  private handleMessage(msg: WorkletMessage): void {
    if (!msg || typeof msg !== 'object') return;
    switch (msg.type) {
      case 'ready':
        this.readyWaiter?.resolve({
          abiVersion: msg.abiVersion,
          sampleRate: msg.sampleRate,
          stageMaxFrames: msg.stageMaxFrames,
        });
        break;
      case 'error': {
        const error = new Error(`sone-dsp worklet: ${msg.message}`);
        if (this.readyWaiter) this.readyWaiter.reject(error);
        else this.handleProcessorError(error);
        break;
      }
      case 'telemetry': {
        const t = unpackTelemetry(msg.scalars, msg.strings);
        this.telemetry = t;
        for (const cb of Array.from(this.telemetrySubscribers)) {
          try {
            cb(t);
          } catch (err) {
            console.warn('[sone-dsp] telemetry subscriber failed', err);
          }
        }
        break;
      }
      case 'scope': {
        this.scope.pushFloatStereo(msg.left, msg.right, msg.meters);
        const buffer = msg.left.buffer;
        if (buffer instanceof ArrayBuffer && buffer.byteLength > 0) {
          this.post({ type: 'scopeRecycle', buffer }, [buffer]);
        }
        break;
      }
      case 'sampleResult': {
        const resolve = this.pendingSamples.get(msg.id);
        if (resolve) {
          this.pendingSamples.delete(msg.id);
          resolve(msg.status);
        }
        break;
      }
      default:
        break;
    }
  }

  private handleProcessorError(error: Error): void {
    console.warn('[sone-dsp]', error.message);
    this.onError?.(error);
  }

  private teardownNode(): void {
    this.sampleAbort?.abort();
    this.sampleAbort = null;
    for (const resolve of this.pendingSamples.values()) resolve(-1);
    this.pendingSamples.clear();
    this.registerChain = Promise.resolve();

    this.unsubscribeVisibility?.();
    this.unsubscribeVisibility = null;
    this.scopeSent = null;
    this.hasSentConfig = false;

    const node = this.node;
    this.node = null;
    if (!node) return;
    try {
      node.port.postMessage({ type: 'dispose' });
    } catch {
      // Port already closed
    }
    node.port.onmessage = null;
    node.onprocessorerror = null;
    try {
      node.disconnect();
    } catch {
      // Already disconnected
    }
    node.port.close();
  }

  private async loadSamples(gen: number): Promise<void> {
    const abort = new AbortController();
    this.sampleAbort = abort;
    this.committedFloats = 0;
    this.arenaFull = false;

    let jobs: SampleJob[];
    try {
      jobs = await fetchSampleJobs(this.manifestUrl, abort.signal);
    } catch {
      return; // Aborted
    }
    if (gen !== this.generation) return;

    const atmos = BANK_BUDGET.atmosphere;
    const atmosRate = this.ctx.sampleRate / decimationFactor(this.ctx.sampleRate, atmos.minRate);
    this.atmosReservePerJob = Math.min(Math.floor(atmos.maxSec * atmosRate), this.stageMaxFrames) * 2;
    this.atmosJobsPending = jobs.filter((job) => job.bankName === 'atmosphere').length;

    let next = 0;
    const worker = async () => {
      while (next < jobs.length) {
        if (gen !== this.generation || this.arenaFull) return;
        const job = jobs[next++];
        try {
          await this.loadOne(job, gen, abort.signal);
        } catch (err) {
          if (!abort.signal.aborted) console.warn(`[sone-dsp] sample failed: ${job.url}`, err);
        } finally {
          if (job.bankName === 'atmosphere' && gen === this.generation) {
            this.atmosJobsPending = Math.max(0, this.atmosJobsPending - 1);
          }
        }
      }
    };
    const workers: Promise<void>[] = [];
    for (let i = 0; i < SAMPLE_FETCH_CONCURRENCY; i++) workers.push(worker());
    await Promise.all(workers);
  }

  private async loadOne(job: SampleJob, gen: number, signal: AbortSignal): Promise<void> {
    const res = await fetch(resolveAssetUrl(job.url), { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const encoded = await res.arrayBuffer();
    if (gen !== this.generation) return;

    const decoded = await this.ctx.decodeAudioData(encoded);
    if (gen !== this.generation) return;

    const prepared = prepareSample(decoded, BANK_BUDGET[job.bankName], this.stageMaxFrames);
    if (!prepared) return;

    // Decode runs two at a time; registration runs one at a time so the worklet
    // never copies two large samples in one render quantum.
    const run = this.registerChain.then(() => this.registerPrepared(job, prepared, gen));
    this.registerChain = run.catch(() => undefined);
    await run;
  }

  private async registerPrepared(job: SampleJob, prepared: PreparedSample, gen: number): Promise<void> {
    if (gen !== this.generation || !this.node || this.arenaFull) return;

    const channels = prepared.right ? 2 : 1;
    const otherAtmos =
      job.bankName === 'atmosphere' ? Math.max(0, this.atmosJobsPending - 1) : this.atmosJobsPending;
    const available =
      SAMPLE_ARENA_FLOATS -
      SAMPLE_ARENA_MARGIN_FLOATS -
      this.committedFloats -
      otherAtmos * this.atmosReservePerJob;

    let sample = prepared;
    if (prepared.frames * channels > available) {
      const frames = Math.floor(Math.max(0, available) / channels);
      if (frames < prepared.rate * MIN_SAMPLE_SEC) return;
      sample = truncateSample(prepared, frames, BANK_BUDGET[job.bankName].fadeSec);
    }

    const id = ++this.sampleSeq;
    const result = new Promise<number>((resolve) => this.pendingSamples.set(id, resolve));
    const transfer: Transferable[] = [sample.left.buffer];
    if (sample.right) transfer.push(sample.right.buffer);
    this.post(
      {
        type: 'sample',
        id,
        bank: job.bank,
        midiNote: job.midiNote,
        velocityTier: job.velocityTier,
        tuneCents: job.tuneCents,
        sampleRate: sample.rate,
        channels,
        left: sample.left,
        right: sample.right ?? undefined,
      },
      transfer,
    );

    const status = await result;
    if (gen !== this.generation) return;
    if (status === SONE_STATUS.ok) {
      this.committedFloats += sample.frames * channels;
    } else if (status === SONE_STATUS.outOfMemory) {
      this.arenaFull = true;
      console.warn(
        `[sone-dsp] sample arena full after ${this.committedFloats} floats; remaining samples skipped`,
      );
    } else if (status > 0) {
      console.warn(`[sone-dsp] sample rejected (status ${status}): ${job.url}`);
    }
  }
}

/**
 * Mirrors `SoneNativeAudioEngine.updateConfig`: a key change inside the same
 * mode locks the key; a mode change unlocks it. An explicit `userLockedKey` in
 * the patch wins.
 */
function withUserLockedKey(
  prev: DspEngineParams | null,
  next: DspEngineParams,
  patch: Partial<DspEngineParams> = next,
): DspEngineParams {
  if (patch.userLockedKey !== undefined) return next;
  if (!prev) return { ...next, userLockedKey: false };
  if (prev.mix.mode !== next.mix.mode) return { ...next, userLockedKey: false };
  if (prev.mix.music.keyIndex !== next.mix.music.keyIndex) return { ...next, userLockedKey: true };
  return { ...next, userLockedKey: prev.userLockedKey ?? false };
}

function sameFloats(a: Float32Array, b: Float32Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}
