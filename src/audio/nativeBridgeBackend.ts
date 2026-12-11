import { isHostHidden, subscribeHostVisibility } from '../native/macBridge';
import type { AudioOutputRoute, SessionArcState, UiFoleyKind } from '../types/audio';
import { DspScopeBank } from './scopeAdapter';
import {
  SONE_DSP_SCOPE_FRAMES,
  SONE_ROUTE,
  type ChimeKind,
  type DspBackend,
  type DspEngineParams,
  type DspTelemetry,
} from './wasmConfigPack';

/**
 * Actions the native shell handles. Each one maps to a public method of
 * `SoneNativeAudioEngine` (shared/SoneAudio/Sources/SoneAudioHost):
 *
 * | action                 | payload                                   | Swift method |
 * | ---------------------- | ----------------------------------------- | ------------ |
 * | start                  | {}                                        | start() |
 * | stop                   | {}                                        | stop() |
 * | updateConfig           | { config: mix JSON, isPatch: false }      | updateConfig(json:isPatch:) |
 * | setHostVisible         | { visible }                               | setHostVisible(_:) |
 * | nextVariation          | {}                                        | nextVariation() |
 * | triggerChime           | { kind: 'focus-end' or 'break-end' }      | triggerChime(_:) |
 * | triggerFoley           | { kind: 'mode', 'toggle', 'skip', 'stamp' } | triggerFoley(_:) |
 * | setOutputRoute         | { route }                                 | setOutputRoute(_:) |
 * | setCircadianPhase      | { phase }                                 | setCircadianPhase(_:) |
 * | setMasterWarmth        | { tilt }                                  | setMasterWarmth(_:) |
 * | setSleepFadeGain       | { gain, remainingSec, windowSec }         | setSleepFadeGain |
 * | setSessionAge          | { seconds }                               | setSessionAge(_:) |
 * | setNeuralBypass        | { bypass }                                | setNeuralBypass(_:) |
 * | setSessionArcOverrides | { beatHz, neuralHz, sessionArc }          | setSessionArcOverrides(...) |
 * | resetSessionAge        | {}                                        | resetSessionAge() |
 *
 * Messages go out as `{ type: 'nativeAudio', action, payload }`.
 */
export type NativeAudioAction =
  | 'start'
  | 'stop'
  | 'updateConfig'
  | 'setHostVisible'
  | 'nextVariation'
  | 'triggerChime'
  | 'triggerFoley'
  | 'setOutputRoute'
  | 'setCircadianPhase'
  | 'setMasterWarmth'
  | 'setSleepFadeGain'
  | 'setSessionAge'
  | 'setNeuralBypass'
  | 'setSessionArcOverrides'
  | 'resetSessionAge';

type NativePayload = Record<string, unknown>;

/** Loose native engine state pushed through `onState`. */
export interface NativeAudioState {
  isPlaying?: boolean;
  isRunning?: boolean;
  ready?: boolean;
  error?: string;
  [key: string]: unknown;
}

/** Callbacks that Swift calls with `evaluateJavaScript`. */
export interface NativeAudioBridgeCallbacks {
  /** A `SoneTelemetryPayload` object or its JSON string. */
  onTelemetry(telemetry: unknown): void;
  /** Base64 interleaved little-endian Int16 stereo scope frames. */
  onScope(base64: string): void;
  /** A `NativeAudioState` object or its JSON string. */
  onState(state: unknown): void;
}

interface NativeAudioWindow extends Window {
  __SONE_NATIVE_AUDIO__?: boolean;
  __soneNativeAudioBridge?: NativeAudioBridgeCallbacks;
  webkit?: {
    messageHandlers?: {
      sone?: {
        postMessage: (msg: unknown) => void;
      };
    };
  };
}

/** Coalesce interval when requestAnimationFrame does not fire (hidden view). */
const COALESCE_FALLBACK_MS = 16;

const AUDIO_OUTPUT_ROUTES = Object.keys(SONE_ROUTE) as AudioOutputRoute[];

function nativeWindow(): NativeAudioWindow | null {
  return typeof window === 'undefined' ? null : (window as unknown as NativeAudioWindow);
}

function parseMaybeJson(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function asRecord(raw: unknown): Record<string, unknown> | null {
  return raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
}

function numberField(o: Record<string, unknown>, key: string): number {
  const v = o[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

function stringField(o: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const v = o[key];
    if (typeof v === 'string') return v;
  }
  return '';
}

function parseSessionArc(raw: unknown): SessionArcState | undefined {
  const o = asRecord(raw);
  if (!o || typeof o.phase !== 'string') return undefined;
  const phase = o.phase;
  if (phase !== 'idle' && phase !== 'entry' && phase !== 'sustain' && phase !== 'landing') {
    return undefined;
  }
  return {
    active: Boolean(o.active),
    phase,
    phaseLabel: stringField(o, 'phaseLabel'),
    progress: numberField(o, 'progress'),
    currentBeatHz: numberField(o, 'currentBeatHz'),
    targetBeatHz: numberField(o, 'targetBeatHz'),
    entryBeatHz: numberField(o, 'entryBeatHz'),
  };
}

/** Maps the Swift `SoneTelemetryPayload` JSON onto `DspTelemetry`. */
function parseNativeTelemetry(raw: unknown): DspTelemetry | null {
  const o = asRecord(parseMaybeJson(raw));
  if (!o) return null;
  const route = o.audioOutputRoute;
  const telemetry: DspTelemetry = {
    isPlaying: Boolean(o.isPlaying),
    activeDeliveryMode: o.activeDeliveryMode === 'isochronic' ? 'isochronic' : 'binaural',
    audioOutputRoute:
      typeof route === 'string' && (AUDIO_OUTPUT_ROUTES as string[]).includes(route)
        ? (route as AudioOutputRoute)
        : 'auto',
    leftEarHz: numberField(o, 'leftEarHz'),
    rightEarHz: numberField(o, 'rightEarHz'),
    activeCarrierHz: numberField(o, 'activeCarrierHz'),
    activeBeatHz: numberField(o, 'activeBeatHz'),
    musicalRootHz: numberField(o, 'musicalRootHz'),
    sampleKitLoaded: Boolean(o.sampleKitLoaded),
    activeVoices: Math.trunc(numberField(o, 'activeVoices')),
    rmsLeft: numberField(o, 'rmsLeft'),
    rmsRight: numberField(o, 'rmsRight'),
    peakLinear: numberField(o, 'peakLinear'),
    gainReductionDb: numberField(o, 'gainReductionDb'),
    faultCount: Math.trunc(numberField(o, 'faultCount')),
    latencyFrames: Math.trunc(numberField(o, 'latencyFrames')),
    chordName: stringField(o, 'currentChordName', 'chordName'),
    keyLabel: stringField(o, 'keyLabel'),
    modalFamily: stringField(o, 'modalFamily'),
    macroPhaseLabel: stringField(o, 'macroPhaseLabel'),
  };
  const arc = parseSessionArc(o.sessionArc);
  if (arc) telemetry.sessionArc = arc;
  return telemetry;
}

function positiveHzOrNull(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

/** True inside an iOS or macOS shell that hosts the native DSP engine. */
export function isNativeAudioAvailable(): boolean {
  return NativeBridgeBackend.isAvailable();
}

/**
 * The mix JSON that `SoneMixConfigPayload` decodes. Palette and rhythm lock
 * travel inside `music` and `neural`, where the Swift decoder reads them.
 */
function buildMixPayload(params: DspEngineParams): NativePayload {
  const { mix } = params;
  return {
    ...mix,
    music: { ...mix.music, palette: params.palette ?? mix.music.palette ?? 'auto' },
    neural: { ...mix.neural, rhythmLock: Boolean(params.neuralRhythmLock ?? mix.neural.rhythmLock) },
  };
}

/**
 * Client for the native AVAudioEngine host inside the iOS and macOS shells.
 *
 * Slider-type updates are coalesced: each action posts at most once per
 * animation frame (or per 16 ms when the view is hidden), with the newest
 * payload. Play, stop, cues, variation and visibility changes post at once,
 * after the pending coalesced updates, so the native side sees them in order.
 *
 * Fields with no native setter (`pressingActive`, `pressingRootHz`,
 * `userLockedKey`) are not sent: the native host has no pressing input and
 * computes the key lock itself.
 */
export class NativeBridgeBackend implements DspBackend {
  readonly scope = new DspScopeBank(SONE_DSP_SCOPE_FRAMES);

  private params: DspEngineParams | null = null;
  private lastMixJson: string | null = null;
  private lastArcJson: string | null = null;

  private readonly pending = new Map<NativeAudioAction, NativePayload>();
  private rafId: number | null = null;
  private timeoutId: ReturnType<typeof setTimeout> | null = null;

  private bridge: NativeAudioBridgeCallbacks | null = null;
  private telemetry: DspTelemetry | null = null;
  private state: NativeAudioState | null = null;
  private readonly telemetrySubscribers = new Set<(t: DspTelemetry) => void>();
  private readonly stateSubscribers = new Set<(s: NativeAudioState) => void>();

  private scopeRequested = true;
  private visibleSent: boolean | null = null;
  private unsubscribeVisibility: (() => void) | null = null;
  private disposed = false;

  /** True inside a native shell that hosts the DSP engine. */
  static isAvailable(): boolean {
    const w = nativeWindow();
    return (
      w?.__SONE_NATIVE_AUDIO__ === true &&
      typeof w.webkit?.messageHandlers?.sone?.postMessage === 'function'
    );
  }

  constructor() {
    this.registerBridge();
  }

  // A new web process can join an existing AVAudioEngine session. Seed the
  // diff baseline without sending start, changing the mix, or resetting its age.
  adoptPlayback(params: DspEngineParams): void {
    if (this.disposed || this.params) return;
    this.params = { ...params, isPlaying: true };
    this.lastMixJson = JSON.stringify(buildMixPayload(params));
    this.lastArcJson = JSON.stringify(this.arcPayload(params));
  }

  async start(params: DspEngineParams): Promise<void> {
    if (this.disposed) throw new Error('NativeBridgeBackend is disposed');
    this.registerBridge();
    if (!this.unsubscribeVisibility) {
      this.unsubscribeVisibility = subscribeHostVisibility(() => this.syncVisibility());
    }

    const prev = this.params;
    this.params = { ...params };
    this.enqueueDiff(prev, this.params);
    this.flush();
    this.syncVisibility();
    this.syncPlaying(prev, this.params);
  }

  updateConfig(patch: Partial<DspEngineParams>): void {
    if (this.disposed || !this.params) return;
    const prev = this.params;
    this.params = { ...prev, ...patch };
    this.enqueueDiff(prev, this.params);
    this.syncPlaying(prev, this.params);
  }

  getParams(): Readonly<DspEngineParams> | null {
    return this.params;
  }

  nextVariation(): void {
    this.sendNow('nextVariation');
  }

  triggerChime(kind: ChimeKind = 'focus-end'): void {
    this.sendNow('triggerChime', { kind });
  }

  triggerFoley(kind: UiFoleyKind): void {
    this.sendNow('triggerFoley', { kind });
  }

  resetSessionAge(): void {
    if (this.params) this.params = { ...this.params, sessionAgeSec: 0 };
    this.pending.delete('setSessionAge');
    this.sendNow('resetSessionAge');
  }

  /**
   * Requests scope and telemetry frames. Maps to `setHostVisible`, which gates
   * the native polling of both, and stays off while the host is hidden.
   */
  setScopeEnabled(enabled: boolean): void {
    this.scopeRequested = enabled;
    this.syncVisibility();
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

  subscribeState(cb: (s: NativeAudioState) => void): () => void {
    this.stateSubscribers.add(cb);
    return () => {
      this.stateSubscribers.delete(cb);
    };
  }

  getState(): NativeAudioState | null {
    return this.state;
  }

  /**
   * Sends the pending updates and detaches from the bridge. It does not stop
   * native playback: send `updateConfig({ isPlaying: false })` first for that.
   */
  dispose(): void {
    if (this.disposed) return;
    this.flush();
    this.disposed = true;
    this.unsubscribeVisibility?.();
    this.unsubscribeVisibility = null;

    const w = nativeWindow();
    if (w && this.bridge && w.__soneNativeAudioBridge === this.bridge) {
      delete w.__soneNativeAudioBridge;
    }
    this.bridge = null;
    this.telemetrySubscribers.clear();
    this.stateSubscribers.clear();
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private registerBridge(): void {
    const w = nativeWindow();
    if (!w || this.disposed) return;
    if (this.bridge && w.__soneNativeAudioBridge === this.bridge) return;
    const bridge: NativeAudioBridgeCallbacks = {
      onTelemetry: (raw) => this.handleTelemetry(raw),
      onScope: (base64) => {
        if (typeof base64 === 'string') this.scope.pushBase64Int16Stereo(base64);
      },
      onState: (raw) => this.handleState(raw),
    };
    this.bridge = bridge;
    w.__soneNativeAudioBridge = bridge;
  }

  private handleTelemetry(raw: unknown): void {
    if (this.disposed) return;
    const t = parseNativeTelemetry(raw);
    if (!t) return;
    this.telemetry = t;
    for (const cb of Array.from(this.telemetrySubscribers)) {
      try {
        cb(t);
      } catch (err) {
        console.warn('[sone-native] telemetry subscriber failed', err);
      }
    }
  }

  private handleState(raw: unknown): void {
    if (this.disposed) return;
    const o = asRecord(parseMaybeJson(raw));
    if (!o) return;
    const s = o as NativeAudioState;
    this.state = s;
    // The native host can stop by itself (interruption, route loss). Keep the
    // cached play state in step so the next play request posts `start` again.
    if (typeof s.isPlaying === 'boolean' && this.params && this.params.isPlaying !== s.isPlaying) {
      this.params = { ...this.params, isPlaying: s.isPlaying };
    }
    for (const cb of Array.from(this.stateSubscribers)) {
      try {
        cb(s);
      } catch (err) {
        console.warn('[sone-native] state subscriber failed', err);
      }
    }
  }

  private arcPayload(params: DspEngineParams) {
    return {
      beatHz: positiveHzOrNull(params.arcBeatHz),
      neuralHz: positiveHzOrNull(params.arcNeuralHz),
      sessionArc: params.sessionArc ?? null,
    };
  }

  /** Queues a coalesced action for each field that changed. */
  private enqueueDiff(prev: DspEngineParams | null, next: DspEngineParams): void {
    const mixPayload = buildMixPayload(next);
    const mixJson = JSON.stringify(mixPayload);
    if (mixJson !== this.lastMixJson) {
      this.lastMixJson = mixJson;
      this.queue('updateConfig', { config: mixPayload, isPatch: false });
    }

    if (!prev || prev.outputRoute !== next.outputRoute) {
      this.queue('setOutputRoute', { route: next.outputRoute });
    }
    if (!prev || prev.circadianPhase !== next.circadianPhase) {
      this.queue('setCircadianPhase', { phase: next.circadianPhase });
    }
    if (!prev || prev.masterWarmth !== next.masterWarmth) {
      this.queue('setMasterWarmth', { tilt: next.masterWarmth });
    }
    if (!prev || prev.sleepFadeGain !== next.sleepFadeGain ||
        prev.sleepRemainingSec !== next.sleepRemainingSec || prev.sleepWindowSec !== next.sleepWindowSec) {
      this.queue('setSleepFadeGain', {
        gain: next.sleepFadeGain,
        remainingSec: next.sleepRemainingSec ?? 0,
        windowSec: next.sleepWindowSec ?? 0,
      });
    }
    if (!prev || prev.sessionAgeSec !== next.sessionAgeSec) {
      this.queue('setSessionAge', { seconds: next.sessionAgeSec });
    }
    if (!prev || Boolean(prev.neuralBypass) !== Boolean(next.neuralBypass)) {
      this.queue('setNeuralBypass', { bypass: Boolean(next.neuralBypass) });
    }

    const arcPayload = this.arcPayload(next);
    const arcJson = JSON.stringify(arcPayload);
    if (arcJson !== this.lastArcJson) {
      this.lastArcJson = arcJson;
      this.queue('setSessionArcOverrides', arcPayload);
    }
  }

  /** Play and stop post at once, after the queued config they depend on. */
  private syncPlaying(prev: DspEngineParams | null, next: DspEngineParams): void {
    const was = prev?.isPlaying ?? false;
    if (!prev || was !== next.isPlaying) {
      if (next.isPlaying) this.sendNow('start');
      else if (prev) this.sendNow('stop');
    }
  }

  private syncVisibility(): void {
    const visible = this.scopeRequested && !isHostHidden();
    if (visible === this.visibleSent) return;
    this.visibleSent = visible;
    this.sendNow('setHostVisible', { visible });
  }

  private queue(action: NativeAudioAction, payload: NativePayload): void {
    if (this.disposed) return;
    this.pending.set(action, payload);
    this.scheduleFlush();
  }

  private sendNow(action: NativeAudioAction, payload: NativePayload = {}): void {
    if (this.disposed) return;
    this.flush();
    this.postToNative(action, payload);
  }

  private scheduleFlush(): void {
    if (this.rafId !== null || this.timeoutId !== null) return;
    if (typeof requestAnimationFrame === 'function') {
      this.rafId = requestAnimationFrame(() => {
        this.rafId = null;
        this.flush();
      });
    }
    // rAF does not fire while the view is hidden (for example, during a sleep fade).
    this.timeoutId = setTimeout(() => {
      this.timeoutId = null;
      this.flush();
    }, COALESCE_FALLBACK_MS);
  }

  private flush(): void {
    if (this.rafId !== null) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.timeoutId !== null) {
      clearTimeout(this.timeoutId);
      this.timeoutId = null;
    }
    if (this.pending.size === 0) return;
    const entries = Array.from(this.pending.entries());
    this.pending.clear();
    for (const [action, payload] of entries) {
      this.postToNative(action, payload);
    }
  }

  private postToNative(action: NativeAudioAction, payload: NativePayload): void {
    const handler = nativeWindow()?.webkit?.messageHandlers?.sone;
    if (!handler || typeof handler.postMessage !== 'function') return;
    try {
      handler.postMessage({ type: 'nativeAudio', action, payload });
    } catch {
      // Ignore transient WKWebView message channel errors
    }
  }
}
