export type SampleInstrument = 'rhodes' | 'piano' | 'bass' | 'shimmer' | 'cello' | 'guitar';
export type SampleDrum = 'kick' | 'snare' | 'rim' | 'hatClosed' | 'hatOpen' | 'shaker';
export type SampleVelocityTier = 'soft' | 'med';

interface ManifestInstrumentEntry {
  midi: number;
  note: string;
  url: string;
  vel?: SampleVelocityTier;
  tuneCents?: number;
}

interface ManifestDrumEntry {
  url: string;
  vel?: SampleVelocityTier;
}

interface SampleManifest {
  version: number;
  instruments?: Partial<Record<SampleInstrument, ManifestInstrumentEntry[]>>;
  drums?: Partial<Record<SampleDrum, string | ManifestDrumEntry[]>>;
}

export type SampleBank = SampleInstrument | 'drums';

interface SampleEntry {
  url: string;
  vel: SampleVelocityTier;
  buffer: AudioBuffer | null;
}

interface InstrumentSample extends SampleEntry {
  midi: number;
  tuneCents: number;
}

interface SamplePool<T> {
  all: T[];
  soft: T[];
  med: T[];
}

type BankStatus = 'idle' | 'loading' | 'loaded' | 'failed';

interface Bank {
  status: BankStatus;
  entries: SampleEntry[];
  controller?: AbortController;
  pending?: Promise<boolean>;
  retryAt: number;
  failures: number;
  voices: number;
  decoded: number;
  evict: boolean;
  evictTimer?: ReturnType<typeof setTimeout>;
  evictAt?: number;
}

interface DecodeJob {
  run: () => Promise<void>;
  cancel: () => void;
}

const INSTRUMENTS: readonly SampleInstrument[] = ['rhodes', 'piano', 'bass', 'shimmer', 'cello', 'guitar'];
const DRUMS: readonly SampleDrum[] = ['kick', 'snare', 'rim', 'hatClosed', 'hatOpen', 'shaker'];
const BANKS: readonly SampleBank[] = [...INSTRUMENTS, 'drums'];
const CONCURRENCY = 3;
const BANK_IDLE_MS = 60_000;
const PURE_IDLE_MS = 5_000;

function partition<T extends SampleEntry>(all: T[]): SamplePool<T> {
  return { all, soft: all.filter((s) => s.vel === 'soft'), med: all.filter((s) => s.vel === 'med') };
}

function velocityTier(vel?: SampleVelocityTier): SampleVelocityTier {
  return vel === 'soft' ? 'soft' : 'med';
}

function canWarmCache(): boolean {
  try {
    return typeof location !== 'undefined' && /^https?:$/.test(location.protocol) &&
      typeof caches !== 'undefined' &&
      !(typeof navigator !== 'undefined' &&
        (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData);
  } catch {
    return false;
  }
}

const MANIFEST_URL = '/samples/manifest.json';

/**
 * Calibrates studio-normalized (-5.5 to -9.5 dBFS peak) v2 heirloom samples to match
 * Sone's mix bus gain staging (previously calibrated for -21 dBFS FluidR3 GM MP3s).
 */
const V2_INSTRUMENT_GAIN_TRIM: Record<SampleInstrument, number> = {
  piano: 0.96,
  rhodes: 0.56,
  bass: 0.78,
  shimmer: 0.54,
  cello: 0.72,
  guitar: 0.68,
};

function resolveAssetUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const meta = import.meta as ImportMeta & { env?: { BASE_URL?: string } };
  const base = meta.env?.BASE_URL ?? '/';
  const normalizedBase = base.endsWith('/') ? base.slice(0, -1) : base;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${normalizedBase}${normalizedPath}`;
}

/**
 * Lazy in-memory studio heirloom sample loader and polyphonic pitch-shifted playback engine (v2).
 *
 * Supports:
 * - Multi-velocity melodic sample pools (`soft` pp vs `med` mp/mf) with SFZ concert-pitch `tuneCents`
 * - Non-repeating round-robin + velocity-tiered studio drum pools (eliminating machine-gun fatigue)
 * - 100% backward compatibility with manifest v1 and graceful synth fallback while decoding
 */
export class SampleLoader {
  private readonly banks = new Map<SampleBank, Bank>(BANKS.map((name) => [
    name, { status: 'idle', entries: [], retryAt: 0, failures: 0, voices: 0, decoded: 0, evict: false },
  ]));
  private readonly instruments = new Map<SampleInstrument, SamplePool<InstrumentSample>>();
  private readonly drums = new Map<SampleDrum, SamplePool<SampleEntry>>();
  private readonly lastDrumIndex: Partial<Record<string, number>> = {};
  private readonly liveVoices = new Map<AudioBufferSourceNode, () => void>();
  private readonly queue = new Map<AbortSignal, DecodeJob[]>();
  private activeJobs = 0;
  private manifestVersion = 1;
  private manifestPromise: Promise<void> | null = null;
  private manifestController: AbortController | null = null;
  private preloadPromise: Promise<boolean> | null = null;
  private preload = false;
  private preloaded = false;
  private demand = new Set<SampleBank>();
  private disposed = false;

  constructor(private readonly ctx: AudioContext) {}

  isLoaded(): boolean {
    if (this.disposed) return false;
    if (this.preload) return this.preloaded;
    return this.demand.size > 0 &&
      [...this.demand].every((name) => this.banks.get(name)!.status === 'loaded');
  }

  hasInstrument(instrument: SampleInstrument): boolean {
    return this.banks.get(instrument)!.decoded > 0;
  }

  hasDrum(kind: SampleDrum): boolean {
    return this.drums.get(kind)?.all.some((entry) => entry.buffer) ?? false;
  }

  /** Offline callers explicitly pin and preload the full kit. */
  load(onLoaded?: () => void): Promise<boolean> {
    if (this.disposed) return Promise.resolve(false);
    const fullyLoaded = BANKS.every((name) => this.banks.get(name)!.status === 'loaded');
    if (fullyLoaded) {
      this.preload = this.preloaded = true;
      onLoaded?.();
      return Promise.resolve(true);
    }
    this.preload = true;
    this.preloadPromise ??= Promise.all(BANKS.map((name) => this.loadBank(name)))
      .then(() => {
        this.preloaded = !this.disposed && [...this.banks.values()].some((bank) => bank.decoded > 0);
        return this.preloaded;
      })
      .finally(() => { this.preloadPromise = null; });
    if (onLoaded) {
      void this.preloadPromise.then((ok) => {
        if (ok && !this.disposed) onLoaded();
      });
    }
    return this.preloadPromise;
  }

  /** Reconcile audible banks, retaining recent buffers for quick source changes. */
  setDemand(names: readonly SampleBank[], pure: boolean, onLoaded: () => void): void {
    if (this.disposed || this.preload) return;
    const previous = this.demand;
    this.demand = new Set(names);
    for (const [name, bank] of this.banks) {
      if (this.demand.has(name)) continue;
      this.abortBank(bank);
      if (bank.decoded > 0 && !bank.evict) this.scheduleEviction(bank, pure ? PURE_IDLE_MS : BANK_IDLE_MS);
    }
    for (const name of this.demand) {
      const bank = this.banks.get(name)!;
      this.cancelEviction(bank);
      if (!previous.has(name) && bank.status === 'failed' && bank.failures >= 3) {
        // Explicit re-entry into demand gets one fresh retry
        bank.failures = 2;
        bank.retryAt = 0;
      }
      if (bank.status === 'idle' ||
          (bank.status === 'failed' && bank.failures < 3 && (!previous.has(name) || Date.now() >= bank.retryAt))) {
        void this.loadBank(name).then(() => {
          if (!this.disposed && this.demand.has(name)) onLoaded();
        });
      }
    }
  }

  private scheduleEviction(bank: Bank, delay: number): void {
    const deadline = Date.now() + delay;
    if (bank.evictAt !== undefined && bank.evictAt <= deadline) return;
    this.cancelEviction(bank);
    bank.evictAt = deadline;
    bank.evictTimer = setTimeout(() => {
      bank.evictTimer = undefined;
      bank.evictAt = undefined;
      bank.evict = true;
      this.evictWhenQuiet(bank);
    }, delay);
  }

  private cancelEviction(bank: Bank): void {
    if (bank.evictTimer !== undefined) clearTimeout(bank.evictTimer);
    bank.evictTimer = undefined;
    bank.evictAt = undefined;
    bank.evict = false;
  }

  private evictWhenQuiet(bank: Bank): void {
    if (!bank.evict || bank.voices > 0) return;
    for (const entry of bank.entries) entry.buffer = null;
    bank.decoded = 0;
    bank.status = 'idle';
    bank.evict = false;
  }

  private abortBank(bank: Bank): void {
    if (!bank.controller) return;
    const { signal } = bank.controller;
    bank.controller.abort();
    for (const job of this.queue.get(signal) ?? []) job.cancel();
    this.queue.delete(signal);
    bank.controller = undefined;
    bank.pending = undefined;
    bank.status = 'idle';
  }

  private ensureManifest(): Promise<void> {
    if (this.manifestPromise) return this.manifestPromise;
    const controller = new AbortController();
    this.manifestController = controller;
    this.manifestPromise = (async () => {
      const res = await fetch(resolveAssetUrl(MANIFEST_URL), { signal: controller.signal });
      if (!res.ok) throw new Error('Sample manifest unavailable');
      const manifest = (await res.json()) as SampleManifest;
      if (!manifest || typeof manifest !== 'object' || this.disposed) throw new Error('Invalid sample manifest');
      this.manifestVersion = typeof manifest.version === 'number' ? manifest.version : 1;

      for (const name of INSTRUMENTS) {
        const raw = manifest.instruments?.[name];
        const entries: InstrumentSample[] = [];
        if (Array.isArray(raw)) {
          for (const item of raw) {
            if (!item || !Number.isFinite(item.midi) || typeof item.url !== 'string' || !item.url) continue;
            entries.push({
              midi: item.midi, url: item.url, vel: velocityTier(item.vel),
              tuneCents: Number.isFinite(item.tuneCents) ? item.tuneCents! : 0, buffer: null,
            });
          }
        }
        entries.sort((a, b) => a.midi - b.midi);
        this.instruments.set(name, partition(entries));
        this.banks.get(name)!.entries = entries;
      }
      for (const name of DRUMS) {
        const raw = manifest.drums?.[name];
        const list = typeof raw === 'string' ? [{ url: raw }] : Array.isArray(raw) ? raw : [];
        const entries: SampleEntry[] = [];
        for (const item of list) {
          if (!item || typeof item.url !== 'string' || !item.url) continue;
          entries.push({ url: item.url, vel: velocityTier(item.vel), buffer: null });
        }
        this.drums.set(name, partition(entries));
        this.banks.get('drums')!.entries.push(...entries);
      }
    })().catch((error: unknown) => {
      this.manifestPromise = null;
      throw error;
    }).finally(() => {
      this.manifestController = null;
    });
    return this.manifestPromise;
  }

  private loadBank(name: SampleBank): Promise<boolean> {
    const bank = this.banks.get(name)!;
    this.cancelEviction(bank);
    if (bank.status === 'loaded') return Promise.resolve(true);
    if (bank.pending) return bank.pending;
    const controller = new AbortController();
    const { signal } = controller;
    bank.controller = controller;
    bank.status = 'loading';
    bank.pending = (async () => {
      try {
        await this.ensureManifest();
        if (signal.aborted) return false;

        const responses = new Map<string, Response>();
        const warm = canWarmCache();
        await Promise.all(bank.entries.map((entry) => {
          if (entry.buffer) return;
          return this.enqueue(signal, async () => {
            const response = await this.decodeEntry(bank, entry, signal, warm);
            if (response) responses.set(resolveAssetUrl(entry.url), response);
          });
        }));
        if (signal.aborted) return false;
        const ok = bank.decoded > 0 && bank.decoded === bank.entries.length;
        bank.status = ok ? 'loaded' : 'failed';
        if (ok) {
          bank.failures = 0;
          if (responses.size > 0) void this.warmBankCache(responses, signal);
        } else {
          bank.failures = Math.min(bank.failures + 1, 3);
        }
        return ok;
      } catch {
        if (!signal.aborted) {
          bank.status = 'failed';
          bank.failures = Math.min(bank.failures + 1, 3);
        }
        return false;
      } finally {
        if (bank.controller === controller) {
          bank.controller = undefined;
          bank.pending = undefined;
          const backoffMs = bank.failures <= 1 ? 15_000 : bank.failures === 2 ? 60_000 : 300_000;
          bank.retryAt = Date.now() + backoffMs;
        }
      }
    })();
    return bank.pending;
  }

  private enqueue(signal: AbortSignal, run: () => Promise<void>): Promise<void> {
    return new Promise((resolve) => {
      let jobs = this.queue.get(signal);
      if (!jobs) {
        jobs = [];
        this.queue.set(signal, jobs);
      }
      jobs.push({
        run: async () => { try { await run(); } finally { resolve(); } },
        cancel: resolve,
      });
      this.drainQueue();
    });
  }

  private drainQueue(): void {
    while (this.activeJobs < CONCURRENCY && this.queue.size > 0) {
      const [signal, jobs] = this.queue.entries().next().value!;
      const job = jobs.shift()!;
      this.queue.delete(signal);
      // Round-robin between banks so a large kit cannot block the opening voices.
      if (jobs.length > 0) this.queue.set(signal, jobs);
      this.activeJobs++;
      void job.run().finally(() => {
        this.activeJobs--;
        this.drainQueue();
      });
    }
  }

  private async decodeEntry(bank: Bank, entry: SampleEntry, signal: AbortSignal, warm: boolean): Promise<Response | null> {
    try {
      const response = await fetch(resolveAssetUrl(entry.url), { signal });
      if (!response.ok || signal.aborted || response.headers.get('content-type')?.includes('text/html')) return null;
      let cacheCopy: Response | null = null;
      if (warm) {
        try { cacheCopy = response.clone(); } catch { /* Cache warming is optional. */ }
      }
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength < 256 || signal.aborted) return null;
      const buffer = await this.ctx.decodeAudioData(bytes);
      if (signal.aborted) return null;
      entry.buffer = buffer;
      bank.decoded++;
      return cacheCopy;
    } catch {
      return null;
    }
  }

  private async warmBankCache(responses: Map<string, Response>, signal: AbortSignal): Promise<void> {
    try {
      const cache = await caches.open('sone-instrument-samples-v2');
      for (const [url, response] of responses) {
        if (this.disposed || signal.aborted) return;
        if (!(await cache.match(url)) && !this.disposed) await cache.put(url, response);
      }
    } catch {
      // Private browsing, cache quota, and custom schemes can reject cache access.
    }
  }

  private pickInstrumentSample(instrument: SampleInstrument, midi: number, vel: number): InstrumentSample | undefined {
    const samples = this.instruments.get(instrument);
    if (!samples) return;
    const preferred = vel < (instrument === 'piano' ? 0.44 : 0.54) ? samples.soft : samples.med;
    const pool = preferred.length > 0 ? preferred : samples.all;
    let nearest: InstrumentSample | undefined;
    let minDiff = Infinity;
    for (const entry of pool) {
      const diff = Math.abs(midi - entry.midi);
      if (diff < minDiff) {
        minDiff = diff;
        nearest = entry;
      }
    }
    return nearest;
  }

  private trackVoice(bank: Bank, source: AudioBufferSourceNode, cleanup: () => void): void {
    bank.voices++;
    const release = () => {
      source.onended = null;
      this.liveVoices.delete(source);
      cleanup();
      bank.voices--;
      this.evictWhenQuiet(bank);
    };
    this.liveVoices.set(source, release);
    source.onended = release;
  }

  /**
   * Plays a pitch-shifted melodic sample from the nearest stored MIDI sample and velocity layer.
   * Applies SFZ concert-pitch `tuneCents` + calibrated studio headroom + soft-touch bloom.
   * Returns `true` if scheduled from decoded sample, or `false` to trigger synth fallback.
   */
  playNote(
    instrument: SampleInstrument,
    midi: number,
    time: number,
    gain: number,
    duration: number,
    dest: AudioNode,
    detuneCents = 0,
    velocityNorm = 0.72
  ): boolean {
    if (this.disposed) return false;
    const vel = Math.min(1, Math.max(0.1, Number.isFinite(velocityNorm) ? velocityNorm : 0.72));
    const nearest = this.pickInstrumentSample(instrument, midi, vel);
    if (!nearest?.buffer) return false;

    const startTime = Math.max(this.ctx.currentTime, time);
    const playbackRate = Math.pow(2, (midi - nearest.midi) / 12);
    const v2Trim = this.manifestVersion >= 2 ? V2_INSTRUMENT_GAIN_TRIM[instrument] : 1.0;
    const safeGain = Math.max(0.0001, gain * v2Trim);
    const safeDuration = Math.max(0.08, duration);

    const src = this.ctx.createBufferSource();
    src.buffer = nearest.buffer;
    src.playbackRate.setValueAtTime(playbackRate, startTime);
    const totalDetune =
      (Number.isFinite(detuneCents) ? detuneCents : 0) + nearest.tuneCents;
    if (totalDetune !== 0) {
      src.detune.setValueAtTime(totalDetune, startTime);
    }

    const env = this.ctx.createGain();
    const baseAttack =
      instrument === 'cello'
        ? Math.min(0.68, safeDuration * 0.42)
        : instrument === 'shimmer'
          ? 0.016
          : instrument === 'guitar'
            ? 0.008
            : 0.009;
    const attack =
      instrument === 'cello'
        ? Math.max(0.08, baseAttack)
        : baseAttack * (1.25 - 0.35 * vel);
    const release =
      instrument === 'cello'
        ? 1.15
        : instrument === 'shimmer'
          ? 0.95
          : instrument === 'bass'
            ? 0.2
            : instrument === 'piano'
              ? 0.62
              : instrument === 'guitar'
                ? 0.52
                : 0.48;
    const effectiveBufferSec = nearest.buffer.duration / Math.max(0.25, playbackRate);
    const noteEnd = Math.min(startTime + safeDuration + release, startTime + effectiveBufferSec);
    const releaseStart = Math.max(startTime + attack + 0.02, noteEnd - release);

    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(safeGain, startTime + attack);
    env.gain.setValueAtTime(safeGain, releaseStart);
    env.gain.exponentialRampToValueAtTime(0.0001, Math.max(releaseStart + 0.03, noteEnd));

    // With real multi-velocity studio samples (v2), only apply a whisper-subtle LP on ultra-soft pp notes
    const needsSoftLp =
      instrument !== 'bass' &&
      instrument !== 'cello' &&
      (this.manifestVersion >= 2 ? vel < (instrument === 'piano' ? 0.28 : 0.34) : vel < 0.58);
    let softLp: BiquadFilterNode | null = null;
    if (needsSoftLp) {
      softLp = this.ctx.createBiquadFilter();
      softLp.type = 'lowpass';
      const minCut = instrument === 'shimmer' ? 3600 : 3000;
      const maxCut = instrument === 'shimmer' ? 8400 : 7200;
      const frac = this.manifestVersion >= 2 ? vel / 0.34 : vel / 0.58;
      const cut = minCut * Math.pow(maxCut / minCut, frac);
      softLp.frequency.setValueAtTime(cut, startTime);
      softLp.Q.setValueAtTime(0.55, startTime);
      src.connect(softLp);
      softLp.connect(env);
    } else {
      src.connect(env);
    }

    env.connect(dest);

    src.start(startTime);
    src.stop(Math.max(releaseStart + 0.05, noteEnd + 0.04));
    this.trackVoice(this.banks.get(instrument)!, src, () => {
      src.disconnect();
      softLp?.disconnect();
      env.disconnect();
    });

    return true;
  }

  /**
   * Plays a decoded studio drum hit using true non-repeating round-robin + velocity tier selection.
   */
  playDrum(
    kind: SampleDrum,
    time: number,
    gain: number,
    dest: AudioNode,
    playbackRate = 1,
    toneLpHz?: number,
    velocityNorm = 0.72
  ): boolean {
    if (this.disposed) return false;
    const samples = this.drums.get(kind);
    if (!samples || samples.all.length === 0) return false;
    const tier = velocityNorm < 0.45 ? 'soft' : 'med';
    const pool = samples[tier].length > 0 ? samples[tier] : samples.all;

    // Choose against the full manifest even while a velocity layer is decoding.
    const rrKey = `${kind}:${tier}`;
    const prevIdx = this.lastDrumIndex[rrKey] ?? -1;
    let nextIdx = 0;
    if (pool.length === 2) {
      nextIdx = prevIdx === 0 ? 1 : 0;
    } else if (pool.length > 2) {
      nextIdx = (prevIdx + 1 + Math.floor(Math.random() * (pool.length - 1))) % pool.length;
    }
    const chosen = pool[nextIdx];
    if (!chosen.buffer) return false;
    this.lastDrumIndex[rrKey] = nextIdx;

    const startTime = Math.max(this.ctx.currentTime, time);
    const src = this.ctx.createBufferSource();
    src.buffer = chosen.buffer;
    if (playbackRate !== 1 && Number.isFinite(playbackRate) && playbackRate > 0.25) {
      src.playbackRate.setValueAtTime(playbackRate, startTime);
    }

    const env = this.ctx.createGain();
    const safeGain = Math.max(0.0001, gain);
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(safeGain, startTime + 0.002);

    let lp: BiquadFilterNode | null = null;
    if (toneLpHz !== undefined && Number.isFinite(toneLpHz) && toneLpHz > 80) {
      lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(toneLpHz, startTime);
      lp.Q.setValueAtTime(0.6, startTime);
      src.connect(lp);
      lp.connect(env);
    } else {
      src.connect(env);
    }

    env.connect(dest);

    src.start(startTime);
    this.trackVoice(this.banks.get('drums')!, src, () => {
      src.disconnect();
      lp?.disconnect();
      env.disconnect();
    });

    return true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.manifestController?.abort();
    for (const bank of this.banks.values()) {
      this.abortBank(bank);
      this.cancelEviction(bank);
      for (const entry of bank.entries) entry.buffer = null;
      bank.decoded = 0;
    }
    this.stopVoices();
  }

  /** Immediately release scheduled voices after the mix has faded or been muted. */
  stopVoices(): void {
    for (const [source, release] of this.liveVoices) {
      source.stop();
      release();
    }
  }
}
