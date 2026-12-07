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

interface DecodedInstrumentSample {
  midi: number;
  note: string;
  vel: SampleVelocityTier;
  tuneCents: number;
  buffer: AudioBuffer;
}

interface DecodedDrumSample {
  vel: SampleVelocityTier;
  buffer: AudioBuffer;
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
  private readonly ctx: AudioContext;
  private readonly instruments: Record<SampleInstrument, DecodedInstrumentSample[]> = {
    rhodes: [],
    piano: [],
    bass: [],
    shimmer: [],
    cello: [],
    guitar: [],
  };
  private readonly drums: Record<SampleDrum, DecodedDrumSample[]> = {
    kick: [],
    snare: [],
    rim: [],
    hatClosed: [],
    hatOpen: [],
    shaker: [],
  };
  private readonly lastDrumIndex: Partial<Record<string, number>> = {};

  private manifestVersion = 1;
  private loadPromise: Promise<boolean> | null = null;
  private abortController: AbortController | null = null;
  private loaded = false;
  private disposed = false;

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
  }

  isLoaded(): boolean {
    return this.loaded;
  }

  hasInstrument(instrument: SampleInstrument): boolean {
    return this.instruments[instrument].length > 0;
  }

  hasDrum(kind: SampleDrum): boolean {
    return this.drums[kind].length > 0;
  }

  load(onLoaded?: () => void): Promise<boolean> {
    if (this.disposed) return Promise.resolve(false);
    if (this.loaded) {
      onLoaded?.();
      return Promise.resolve(true);
    }
    if (this.loadPromise) {
      if (onLoaded) {
        void this.loadPromise.then((ok) => {
          if (ok && !this.disposed) onLoaded();
        });
      }
      return this.loadPromise;
    }

    this.loadPromise = this.fetchAndDecodeAll(onLoaded);
    return this.loadPromise;
  }

  private async fetchAndDecodeAll(onLoaded?: () => void): Promise<boolean> {
    if (typeof fetch !== 'function') return false;

    const controller = new AbortController();
    this.abortController = controller;

    try {
      const res = await fetch(resolveAssetUrl(MANIFEST_URL), {
        signal: controller.signal,
      });
      if (!res.ok) return false;

      const manifest = (await res.json()) as SampleManifest;
      if (!manifest || typeof manifest !== 'object') return false;
      this.manifestVersion = typeof manifest.version === 'number' ? manifest.version : 1;

      const tasks: Promise<void>[] = [];

      const instrumentNames: readonly SampleInstrument[] = [
        'rhodes',
        'piano',
        'bass',
        'shimmer',
        'cello',
        'guitar',
      ];
      for (const inst of instrumentNames) {
        const entries = manifest.instruments?.[inst];
        if (!Array.isArray(entries)) continue;
        for (const entry of entries) {
          if (
            !entry ||
            typeof entry.midi !== 'number' ||
            typeof entry.url !== 'string'
          ) {
            continue;
          }
          const vel: SampleVelocityTier = entry.vel === 'soft' ? 'soft' : 'med';
          const tuneCents =
            typeof entry.tuneCents === 'number' && Number.isFinite(entry.tuneCents)
              ? entry.tuneCents
              : 0;
          tasks.push(
            this.decodeUrl(entry.url, controller.signal).then((buffer) => {
              if (!buffer || this.disposed) return;
              this.instruments[inst].push({
                midi: entry.midi,
                note: entry.note,
                vel,
                tuneCents,
                buffer,
              });
            })
          );
        }
      }

      const drumNames: readonly SampleDrum[] = [
        'kick',
        'snare',
        'rim',
        'hatClosed',
        'hatOpen',
        'shaker',
      ];
      for (const drum of drumNames) {
        const raw = manifest.drums?.[drum];
        if (!raw) continue;
        const list: ManifestDrumEntry[] =
          typeof raw === 'string'
            ? [{ url: raw, vel: 'med' }]
            : Array.isArray(raw)
              ? raw
              : [];

        for (const item of list) {
          if (!item || typeof item.url !== 'string' || !item.url) continue;
          const vel: SampleVelocityTier = item.vel === 'soft' ? 'soft' : 'med';
          tasks.push(
            this.decodeUrl(item.url, controller.signal).then((buffer) => {
              if (!buffer || this.disposed) return;
              this.drums[drum].push({ vel, buffer });
            })
          );
        }
      }

      await Promise.allSettled(tasks);
      if (this.disposed) return false;

      // Sort instrument pools by MIDI ascending for deterministic nearest-note lookup
      for (const inst of instrumentNames) {
        this.instruments[inst].sort((a, b) => a.midi - b.midi);
      }

      const decodedCount =
        this.instruments.rhodes.length +
        this.instruments.piano.length +
        this.instruments.bass.length +
        this.instruments.shimmer.length +
        this.instruments.cello.length +
        this.instruments.guitar.length +
        drumNames.reduce((acc, d) => acc + this.drums[d].length, 0);

      this.loaded = decodedCount > 0;
      if (this.loaded) {
        onLoaded?.();
      }
      return this.loaded;
    } catch {
      return false;
    } finally {
      if (this.abortController === controller) {
        this.abortController = null;
      }
    }
  }

  private async decodeUrl(
    url: string,
    signal: AbortSignal
  ): Promise<AudioBuffer | null> {
    try {
      const response = await fetch(resolveAssetUrl(url), { signal });
      if (!response.ok) return null;
      const contentType = response.headers.get('content-type') ?? '';
      if (contentType.includes('text/html')) return null;

      const arrayBuffer = await response.arrayBuffer();
      if (arrayBuffer.byteLength < 256 || this.disposed) return null;

      return await this.ctx.decodeAudioData(arrayBuffer);
    } catch {
      return null;
    }
  }

  private pickInstrumentSample(
    instrument: SampleInstrument,
    midi: number,
    velNorm: number
  ): DecodedInstrumentSample | null {
    const all = this.instruments[instrument];
    if (all.length === 0) return null;

    // Select preferred velocity tier when multi-velocity layers are present.
    // For piano, let warm mp touches (>= 0.44) engage the richer soundboard body while true pp stays velvet-soft.
    const softCutoff = instrument === 'piano' ? 0.44 : 0.54;
    const wantSoft = velNorm < softCutoff;
    const tierPool = all.filter((s) => (wantSoft ? s.vel === 'soft' : s.vel === 'med'));
    const pool = tierPool.length > 0 ? tierPool : all;

    let nearest = pool[0];
    let minDiff = Math.abs(midi - nearest.midi);
    for (let i = 1; i < pool.length; i++) {
      const diff = Math.abs(midi - pool[i].midi);
      if (diff < minDiff) {
        minDiff = diff;
        nearest = pool[i];
      }
    }
    return nearest;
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
    if (!nearest) return false;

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
    src.onended = () => {
      src.disconnect();
      softLp?.disconnect();
      env.disconnect();
    };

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
    const all = this.drums[kind];
    if (all.length === 0) return false;

    const wantSoft = velocityNorm < 0.45;
    const tierPool = all.filter((d) => (wantSoft ? d.vel === 'soft' : d.vel === 'med'));
    const pool = tierPool.length > 0 ? tierPool : all;

    // Non-repeating round-robin index selection
    const rrKey = `${kind}:${wantSoft ? 'soft' : 'med'}`;
    const prevIdx = this.lastDrumIndex[rrKey] ?? -1;
    let nextIdx = 0;
    if (pool.length === 2) {
      nextIdx = prevIdx === 0 ? 1 : 0;
    } else if (pool.length > 2) {
      nextIdx = (prevIdx + 1 + Math.floor(Math.random() * (pool.length - 1))) % pool.length;
    }
    this.lastDrumIndex[rrKey] = nextIdx;
    const chosen = pool[nextIdx];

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
    src.onended = () => {
      src.disconnect();
      lp?.disconnect();
      env.disconnect();
    };

    return true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.loaded = false;

    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }

    this.instruments.rhodes.length = 0;
    this.instruments.piano.length = 0;
    this.instruments.bass.length = 0;
    this.instruments.shimmer.length = 0;
    this.instruments.cello.length = 0;
    this.instruments.guitar.length = 0;
    this.drums.kick.length = 0;
    this.drums.snare.length = 0;
    this.drums.rim.length = 0;
    this.drums.hatClosed.length = 0;
    this.drums.hatOpen.length = 0;
    this.drums.shaker.length = 0;
  }
}
