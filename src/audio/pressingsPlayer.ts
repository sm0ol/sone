import type { MentalMode, PressingTrack } from '../types/audio';
import { clamp, smoothParam } from './utils';

interface PressingsManifest {
  version?: number;
  tracks?: unknown[];
}

const VALID_MODES = new Set<MentalMode>([
  'pure',
  'focus',
  'adhd-beta',
  'adhd-gamma',
  'relax',
]);

function resolvePressingUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const meta = import.meta as ImportMeta & { env?: { BASE_URL?: string } };
  const base = meta.env?.BASE_URL ?? '/';
  const normalizedBase = base.endsWith('/') ? base.slice(0, -1) : base;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${normalizedBase}${normalizedPath}`;
}

function sanitizeTrack(raw: unknown): PressingTrack | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  if (
    typeof obj.id !== 'string' ||
    !obj.id.trim() ||
    typeof obj.title !== 'string' ||
    !obj.title.trim() ||
    typeof obj.url !== 'string' ||
    !obj.url.trim() ||
    typeof obj.license !== 'string' ||
    !obj.license.trim()
  ) {
    return null;
  }

  const mode = obj.mode as MentalMode;
  if (!VALID_MODES.has(mode)) return null;

  const genre = obj.genre === 'ambient' || obj.genre === 'lofi' ? obj.genre : null;
  if (!genre) return null;

  return {
    id: obj.id.trim(),
    title: obj.title.trim(),
    edition: typeof obj.edition === 'string' && obj.edition.trim() ? obj.edition.trim() : undefined,
    mode,
    genre,
    url: obj.url.trim(),
    rootHz:
      typeof obj.rootHz === 'number' && Number.isFinite(obj.rootHz) && obj.rootHz > 20
        ? obj.rootHz
        : undefined,
    bpm:
      typeof obj.bpm === 'number' && Number.isFinite(obj.bpm) && obj.bpm > 30
        ? obj.bpm
        : undefined,
    license: obj.license.trim(),
    attribution:
      typeof obj.attribution === 'string' && obj.attribution.trim()
        ? obj.attribution.trim()
        : undefined,
  };
}

/**
 * Curated CC0 / ACE-Step audio stream player ("Sone Pressings").
 *
 * Routes external/local audio tracks via `<audio crossOrigin="anonymous">` +
 * `MediaElementAudioSourceNode` directly into Sone's stereo `musicSumGain` so curated
 * pressings automatically receive Velvet Binaural Beats (with `rootHz` Harmonic Lock),
 * Neural AM shimmer, and Atmosphere textures — falling back gracefully to built-in
 * generative synths whenever offline or when no pressing is active.
 */
export class PressingsPlayer {
  private readonly ctx: AudioContext;
  private readonly outputNode: GainNode;

  private audioEl: HTMLAudioElement | null = null;
  private mediaSource: MediaElementAudioSourceNode | null = null;

  private tracks: PressingTrack[] = [];
  private activeTrack: PressingTrack | null = null;
  private streaming = false;
  private manifestPromise: Promise<PressingTrack[]> | null = null;
  private abortController: AbortController | null = null;
  private stopTimer: ReturnType<typeof setTimeout> | null = null;
  private playSeq = 0;
  private playRequested = false;
  private disposed = false;

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    this.outputNode = ctx.createGain();
    this.outputNode.gain.value = 0;
    this.outputNode.channelCount = 2;
    this.outputNode.channelCountMode = 'explicit';
  }

  get output(): AudioNode {
    return this.outputNode;
  }

  getTracks(): PressingTrack[] {
    return [...this.tracks];
  }

  getActiveTrack(): PressingTrack | null {
    return this.activeTrack;
  }

  isStreaming(): boolean {
    return this.streaming;
  }

  loadManifest(): Promise<PressingTrack[]> {
    if (this.disposed) return Promise.resolve([]);
    if (this.manifestPromise) return this.manifestPromise;

    this.manifestPromise = this.fetchManifest();
    return this.manifestPromise;
  }

  private async fetchManifest(): Promise<PressingTrack[]> {
    if (typeof fetch !== 'function') return [];

    const controller = new AbortController();
    this.abortController = controller;

    try {
      const response = await fetch(resolvePressingUrl('/pressings/manifest.json'), {
        signal: controller.signal,
      });
      if (!response.ok) return [];

      const json = (await response.json()) as PressingsManifest;
      if (!json || !Array.isArray(json.tracks)) return [];

      const parsed: PressingTrack[] = [];
      for (const entry of json.tracks) {
        const clean = sanitizeTrack(entry);
        if (clean) parsed.push(clean);
      }

      if (!this.disposed) {
        this.tracks = parsed;
      }
      return parsed;
    } catch {
      return [];
    } finally {
      if (this.abortController === controller) {
        this.abortController = null;
      }
    }
  }

  private ensureMediaElement(): HTMLAudioElement | null {
    if (this.audioEl) return this.audioEl;
    if (typeof Audio === 'undefined') return null;

    const audio = new Audio() as HTMLAudioElement & { playsInline?: boolean };
    audio.crossOrigin = 'anonymous';
    audio.loop = true;
    audio.preload = 'auto';
    audio.playsInline = true;
    audio.setAttribute('playsinline', '');
    audio.setAttribute('webkit-playsinline', '');

    try {
      const source = this.ctx.createMediaElementSource(audio);
      source.connect(this.outputNode);
      this.mediaSource = source;
      this.audioEl = audio;
      return audio;
    } catch {
      return null;
    }
  }

  private clearStopTimer(): void {
    if (this.stopTimer !== null) {
      clearTimeout(this.stopTimer);
      this.stopTimer = null;
    }
  }

  async play(track: PressingTrack, fadeSec = 0.55): Promise<boolean> {
    if (this.disposed) return false;
    const seq = ++this.playSeq;
    this.clearStopTimer();

    const audio = this.ensureMediaElement();
    if (!audio) return false;
    this.playRequested = true;

    const resolvedUrl = resolvePressingUrl(track.url);
    try {
      if (audio.getAttribute('src') !== resolvedUrl) {
        audio.src = resolvedUrl;
        audio.load();
      }
      await audio.play();

      if (seq !== this.playSeq || this.disposed) {
        if (!this.playRequested) audio.pause();
        return false;
      }

      this.activeTrack = track;
      this.streaming = true;
      const tau = clamp(fadeSec / 3, 0.04, 0.6);
      smoothParam(this.outputNode.gain, 0.92, this.ctx.currentTime, tau);
      return true;
    } catch {
      // Graceful offline/CORS fallback so built-in generative synth stays seamless
      if (seq === this.playSeq) {
        this.playRequested = false;
        this.activeTrack = null;
        this.streaming = false;
        smoothParam(this.outputNode.gain, 0, this.ctx.currentTime, 0.05);
      }
      return false;
    }
  }

  stop(fadeSec = 0.35): void {
    if (this.disposed) return;
    this.playSeq++;
    this.playRequested = false;
    this.streaming = false;
    this.activeTrack = null;
    this.clearStopTimer();

    const tau = clamp(fadeSec / 3, 0.03, 0.4);
    smoothParam(this.outputNode.gain, 0, this.ctx.currentTime, tau);

    if (!this.audioEl) return;
    if (fadeSec <= 0) {
      this.audioEl.pause();
      return;
    }
    const delayMs = Math.max(80, Math.round(fadeSec * 1000) + 60);
    this.stopTimer = setTimeout(() => {
      this.stopTimer = null;
      if (!this.streaming && this.audioEl) {
        try {
          this.audioEl.pause();
        } catch {
          // ignore
        }
      }
    }, delayMs);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.playSeq++;
    this.playRequested = false;
    this.streaming = false;
    this.activeTrack = null;
    this.clearStopTimer();

    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }

    if (this.audioEl) {
      try {
        this.audioEl.pause();
        this.audioEl.removeAttribute('src');
        this.audioEl.load();
      } catch {
        // ignore
      }
      this.audioEl = null;
    }

    this.mediaSource?.disconnect();
    this.mediaSource = null;
    this.outputNode.disconnect();
    this.tracks = [];
  }
}
