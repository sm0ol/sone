export type SampleInstrument = 'rhodes' | 'piano' | 'bass' | 'shimmer';
export type SampleDrum = 'kick' | 'snare' | 'rim' | 'hatClosed' | 'hatOpen';

interface ManifestInstrumentEntry {
  midi: number;
  note: string;
  url: string;
}

interface SampleManifest {
  version: number;
  instruments?: Partial<Record<SampleInstrument, ManifestInstrumentEntry[]>>;
  drums?: Partial<Record<SampleDrum, string>>;
}

interface DecodedInstrumentSample {
  midi: number;
  note: string;
  buffer: AudioBuffer;
}

const MANIFEST_URL = '/samples/manifest.json';

function resolveAssetUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const meta = import.meta as ImportMeta & { env?: { BASE_URL?: string } };
  const base = meta.env?.BASE_URL ?? '/';
  const normalizedBase = base.endsWith('/') ? base.slice(0, -1) : base;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${normalizedBase}${normalizedPath}`;
}

/**
 * Lazy in-memory micro-sample kit loader and polyphonic pitch-shifted playback engine.
 *
 * Fetches `/samples/manifest.json` on demand, decodes AudioBuffers into RAM, and falls back
 * gracefully (returning `false` from playNote / playDrum) whenever samples are still loading
 * or unavailable so synths never produce silence or errors.
 */
export class SampleLoader {
  private readonly ctx: AudioContext;
  private readonly instruments: Record<SampleInstrument, DecodedInstrumentSample[]> = {
    rhodes: [],
    piano: [],
    bass: [],
    shimmer: [],
  };
  private readonly drums: Partial<Record<SampleDrum, AudioBuffer>> = {};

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
    return this.drums[kind] !== undefined;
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

      const tasks: Promise<void>[] = [];

      const instrumentNames: readonly SampleInstrument[] = [
        'rhodes',
        'piano',
        'bass',
        'shimmer',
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
          tasks.push(
            this.decodeUrl(entry.url, controller.signal).then((buffer) => {
              if (!buffer || this.disposed) return;
              this.instruments[inst].push({
                midi: entry.midi,
                note: entry.note,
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
      ];
      for (const drum of drumNames) {
        const url = manifest.drums?.[drum];
        if (typeof url !== 'string' || !url) continue;
        tasks.push(
          this.decodeUrl(url, controller.signal).then((buffer) => {
            if (!buffer || this.disposed) return;
            this.drums[drum] = buffer;
          })
        );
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
        Object.keys(this.drums).length;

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

  /**
   * Plays a pitch-shifted melodic sample from the nearest stored MIDI sample.
   * Uses velocity-sensitive attack softening & optional warm low-pass rolloff on soft hits
   * so single-layer samples feel dynamically expressive rather than brittle.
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
    const pool = this.instruments[instrument];
    if (pool.length === 0) return false;

    let nearest = pool[0];
    let minDiff = Math.abs(midi - nearest.midi);
    for (let i = 1; i < pool.length; i++) {
      const diff = Math.abs(midi - pool[i].midi);
      if (diff < minDiff) {
        minDiff = diff;
        nearest = pool[i];
      }
    }

    const startTime = Math.max(this.ctx.currentTime, time);
    const playbackRate = Math.pow(2, (midi - nearest.midi) / 12);
    const safeGain = Math.max(0.0001, gain);
    const safeDuration = Math.max(0.08, duration);
    const vel = Math.min(1, Math.max(0.1, Number.isFinite(velocityNorm) ? velocityNorm : 0.72));

    const src = this.ctx.createBufferSource();
    src.buffer = nearest.buffer;
    src.playbackRate.setValueAtTime(playbackRate, startTime);
    if (detuneCents !== 0 && Number.isFinite(detuneCents)) {
      src.detune.setValueAtTime(detuneCents, startTime);
    }

    const env = this.ctx.createGain();
    const baseAttack =
      instrument === 'shimmer'
        ? 0.025
        : instrument === 'piano'
          ? 0.011
          : instrument === 'bass'
            ? 0.01
            : 0.01;
    // Soft hits bloom slightly more gently without blurring note clarity
    const attack = baseAttack * (1.3 - 0.45 * vel);
    const release =
      instrument === 'shimmer'
        ? 0.8
        : instrument === 'bass'
          ? 0.16
          : instrument === 'piano'
            ? 0.48
            : 0.38;
    const effectiveBufferSec = nearest.buffer.duration / Math.max(0.25, playbackRate);
    const noteEnd = Math.min(startTime + safeDuration + release, startTime + effectiveBufferSec);
    const releaseStart = Math.max(startTime + attack + 0.02, noteEnd - release);

    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(safeGain, startTime + attack);
    env.gain.setValueAtTime(safeGain, releaseStart);
    env.gain.exponentialRampToValueAtTime(0.0001, Math.max(releaseStart + 0.03, noteEnd));

    // Gentle velocity-to-timbre softening only on genuinely soft (pp) touches, preserving open clarity
    const needsSoftLp = instrument !== 'bass' && vel < 0.58;
    let softLp: BiquadFilterNode | null = null;
    if (needsSoftLp) {
      softLp = this.ctx.createBiquadFilter();
      softLp.type = 'lowpass';
      const minCut = instrument === 'shimmer' ? 3000 : 2500;
      const maxCut = instrument === 'shimmer' ? 7600 : 6800;
      const cut = minCut * Math.pow(maxCut / minCut, vel / 0.58);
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
   * Plays a decoded acoustic drum one-shot sample with optional transient/tone softening
   * to prevent machine-gun ear fatigue across long sessions.
   */
  playDrum(
    kind: SampleDrum,
    time: number,
    gain: number,
    dest: AudioNode,
    playbackRate = 1,
    toneLpHz?: number
  ): boolean {
    if (this.disposed) return false;
    const buffer = this.drums[kind];
    if (!buffer) return false;

    const startTime = Math.max(this.ctx.currentTime, time);
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    if (playbackRate !== 1 && Number.isFinite(playbackRate) && playbackRate > 0.25) {
      src.playbackRate.setValueAtTime(playbackRate, startTime);
    }

    const env = this.ctx.createGain();
    const safeGain = Math.max(0.0001, gain);
    // Tiny 2.5ms anti-click micro-attack cushions brittle sample transients without losing pocket
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(safeGain, startTime + 0.0025);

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
    delete this.drums.kick;
    delete this.drums.snare;
    delete this.drums.rim;
    delete this.drums.hatClosed;
    delete this.drums.hatOpen;
  }
}
