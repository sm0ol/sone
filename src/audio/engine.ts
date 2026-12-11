import {
  ATMOSPHERE_KEYS,
  DEFAULT_NOISE_TONE,
  isSpeakerOutputRoute,
  MODE_PRESETS,
  type AudioMixConfig,
  type AudioOutputRoute,
  type AudioTelemetry,
  type BinauralConfig,
  type NoiseToneConfig,
  type PressingTrack,
  type SessionArcState,
  type SoundSourceMode,
  type UiFoleyKind,
} from '../types/audio';
import { isHostHidden, isIOSNativeApp, subscribeHostVisibility } from '../native/macBridge';
import { AmbientSynth, type HarmonyInfo } from './ambientSynth';
import { BinauralEngine } from './binaural';
import { SchedulerClock } from './clockWorker';
import { GenerativeHarmonyEngine, getCircadianPhase } from './generativeHarmony';
import { LofiSynth } from './lofiSynth';
import { MasterComfortStage } from './masterComfort';
import { isNativeAudioAvailable, NativeBridgeBackend } from './nativeBridgeBackend';
import { NeuralDspRack } from './neuralDsp';
import { NoiseMixer } from './noiseMixer';
import { PressingsPlayer } from './pressingsPlayer';
import { SampleLoader, type SampleBank } from './sampleLoader';
import { computeSessionArc } from './sessionArc';
import {
  computeMasterTiltDb,
  MASTER_TILT_HIGH_SHELF_HZ,
  MASTER_TILT_LOW_SHELF_HZ,
} from './spectralNoise';
import { playUiFoley as synthUiFoley } from './uiFoley';
import {
  clamp,
  computeHarmonicCarrierHz,
  createTransparentSafetyCeilingCurve,
  getKeyDefinition,
  resetParamAutomation,
  ScheduledVoices,
  smoothParam,
} from './utils';
import { WasmDspBackend } from './wasmBackend';
import type { ChimeKind, DspBackend, DspEngineParams, DspTelemetry } from './wasmConfigPack';

/**
 * Runtime engine:
 * - 'native': the iOS / macOS shell runs the C++ DSP core in AVAudioEngine (no AudioContext).
 * - 'wasm': the C++ DSP core runs in an AudioWorklet inside our AudioContext.
 * - 'legacy': the Web Audio graph below (rollback if WASM or AudioWorklet fails).
 */
type EngineBackendKind = NonNullable<AudioTelemetry['engineBackend']>;

/** The DSP core fades out in ~240 ms on `isPlaying: false`; suspend the context after it. */
const WASM_FADE_OUT_MS = 300;
/** Longest singing-bowl chime tail (matches the legacy bowl), in seconds. */
const CHIME_TAIL_SEC = 4.4;

interface WebkitAudioWindow extends Window {
  webkitAudioContext?: typeof AudioContext;
}

interface NavigatorWithAudioSession extends Navigator {
  audioSession?: { type: string };
}

interface MacroArcPhase {
  label: string;
  durationSec: number;
  openness: number;
  density: number;
  padRichness: number;
}

/**
 * Long-form Macro-Director arcs (~11.5 minute full cycle, 2.25–3.5 minutes per phase).
 * Smoothly cosine-interpolated so multi-hour sessions breathe organically with zero abrupt jumps.
 */
const MACRO_ARCS: readonly MacroArcPhase[] = [
  { label: 'Settling', durationSec: 135, openness: 0.36, density: 0.34, padRichness: 0.8 },
  { label: 'Deep Flow', durationSec: 210, openness: 0.62, density: 0.58, padRichness: 0.94 },
  { label: 'Open Drift', durationSec: 180, openness: 0.86, density: 0.78, padRichness: 1.0 },
  { label: 'Warm Sustain', durationSec: 165, openness: 0.48, density: 0.46, padRichness: 0.88 },
];

const AMBIENT_CHAPTER_BY_PHASE = [0, 4, 3, 1];

const TOTAL_MACRO_CYCLE_SEC = MACRO_ARCS.reduce((acc, p) => acc + p.durationSec, 0);

function createAudioContext(): AudioContext {
  const win = window as WebkitAudioWindow;
  const Ctor = window.AudioContext ?? win.webkitAudioContext;
  if (!Ctor) {
    throw new Error('Web Audio API is not supported in this browser.');
  }
  try {
    return new Ctor({ latencyHint: 'playback' });
  } catch {
    return new Ctor();
  }
}

/**
 * Generates a 100% valid 60s silent 8 kHz 8-bit unsigned mono RIFF/WAVE PCM Blob URL (480 KB).
 * Playing this unmuted silent <audio> track on a user gesture forces iOS Safari/PWA into the
 * hardware `playback` audio session so Web Audio plays even with the Silent/Mute switch ON,
 * while minimizing end-of-track restarts (60s window) so MediaSession stays serenely `LIVE`.
 */
function createSilentWavBlobUrl(): string | null {
  if (
    typeof Blob === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return null;
  }

  const sampleRate = 8000;
  const numChannels = 1;
  const bitsPerSample = 8;
  const numSamples = 480000; // 60 seconds at 8 kHz (480 KB)
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = numSamples * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);
  // 8-bit unsigned PCM midpoint (0x80 = 128) is exact digital silence
  new Uint8Array(buffer, 44).fill(0x80);

  const blob = new Blob([buffer], { type: 'audio/wav' });
  return URL.createObjectURL(blob);
}

function cloneNoiseTone(raw?: NoiseToneConfig): NoiseToneConfig {
  const perSound: NoiseToneConfig['perSound'] = {};
  if (raw?.perSound) {
    for (const key of ATMOSPHERE_KEYS) {
      const entry = raw.perSound[key];
      if (!entry) continue;
      const cloned: { tone?: number; motion?: number } = {};
      if (typeof entry.tone === 'number' && Number.isFinite(entry.tone)) {
        cloned.tone = clamp(entry.tone, 0, 1);
      }
      if (typeof entry.motion === 'number' && Number.isFinite(entry.motion)) {
        cloned.motion = clamp(entry.motion, 0, 1);
      }
      if (cloned.tone !== undefined || cloned.motion !== undefined) {
        perSound[key] = cloned;
      }
    }
  }
  return {
    warmth: clamp(raw?.warmth ?? DEFAULT_NOISE_TONE.warmth, 0, 1),
    motion: clamp(raw?.motion ?? DEFAULT_NOISE_TONE.motion, 0, 1),
    meander: Boolean(raw?.meander),
    perSound,
  };
}

function cloneConfig(config: AudioMixConfig): AudioMixConfig {
  return {
    mode: config.mode,
    masterVolume: config.masterVolume,
    music: {
      ...config.music,
      drumsEnabled: config.music.drumsEnabled ?? true,
      lofiGroove: config.music.lofiGroove ?? 'auto',
      lofiTimbre: config.music.lofiTimbre ?? 'auto',
      melodyEnabled: config.music.melodyEnabled ?? true,
      ambientChapter: config.music.ambientChapter ?? 'auto',
      palette: config.music.palette ?? 'auto',
    },
    binaural: {
      ...config.binaural,
      toneStyle: config.binaural.toneStyle ?? 'velvet',
      deliveryMode: config.binaural.deliveryMode ?? 'auto',
    },
    neural: {
      ...config.neural,
      rhythmLock: Boolean(config.neural.rhythmLock),
    },
    noise: {
      brown: config.noise.brown ?? 0,
      pink: config.noise.pink ?? 0,
      white: config.noise.white ?? 0,
      rain: config.noise.rain ?? 0,
      vinyl: config.noise.vinyl ?? 0,
      fire: config.noise.fire ?? 0,
      wind: config.noise.wind ?? 0,
      waves: config.noise.waves ?? 0,
      thunder: config.noise.thunder ?? 0,
      bowl: config.noise.bowl ?? 0,
    },
    noiseTone: cloneNoiseTone(config.noiseTone),
  };
}

function computeSourceMixGains(
  source: SoundSourceMode,
  hybridBalance: number
): { ambientGain: number; lofiGain: number } {
  if (source === 'ambient') {
    return { ambientGain: 1, lofiGain: 0 };
  }
  if (source === 'lofi') {
    return { ambientGain: 0, lofiGain: 1 };
  }
  // Equal-power crossfade so blending Ambient <-> Lo-Fi never dips in energy
  const bal = clamp(hybridBalance, 0, 1);
  return {
    ambientGain: Math.cos(bal * Math.PI * 0.5),
    lofiGain: Math.sin(bal * Math.PI * 0.5),
  };
}

function shouldAutoTuckBinaural(config: AudioMixConfig): boolean {
  return config.music.source === 'ambient' || config.music.volume < 0.28;
}

/**
 * The displayed telemetry fields. The DSP backends post a heartbeat every ~250 ms;
 * the engine re-emits only when one of these fields changes.
 */
function telemetryKey(t: AudioTelemetry): string {
  const arc = t.sessionArc;
  return [
    t.isPlaying,
    t.leftEarHz.toFixed(2),
    t.rightEarHz.toFixed(2),
    t.activeCarrierHz.toFixed(2),
    t.activeBeatHz.toFixed(2),
    t.activeDeliveryMode,
    t.audioOutputRoute,
    t.musicalRootHz.toFixed(2),
    t.currentChordName,
    t.keyLabel ?? '',
    t.modalFamily ?? '',
    t.sampleKitLoaded,
    t.macroPhaseLabel,
    t.engineBackend ?? '',
    arc.active,
    arc.phase,
    arc.progress.toFixed(3),
    arc.currentBeatHz.toFixed(2),
    t.leftAnalyser !== null,
  ].join('|');
}

/**
 * Pure-browser Web Audio synthesis, micro-sample & DSP master engine for OpenBrain (v2).
 *
 * Signal Topology (100% stereo, zero mono downmix, zero clipping):
 * - AmbientSynth + LofiSynth (hybrid SampleLoader + synth fallback) -> musicSum
 *   -> NeuralDspRack (3-band LR4 250 Hz – 4.5 kHz attention-band AM + A/B bypass) -> musicBusGain -> mixMasterGain
 * - BinauralEngine (True stereo L/R ChannelMerger + Velvet Comfort Mode) -> mixMasterGain (0% L/R bleed)
 * - mixMasterGain -> sleepFadeGain -> master Warm/Crisp shelves -> MasterComfort.input
 *   (Butterworth sub-cleanup HPF + tone polish + busGlue) -> limiter -> safetyCeiling
 * - Singing-Bowl Chimes / UI foley -> chimeBus -> limiter
 * - NoiseMixer.atmosphereOutput (sampled atmospheres, micro-events, bowl) -> atmosphereBusGain
 *   (1.58 Pure, 1.08 Music) -> mixMasterGain (shares the music path and limiter, as in v3)
 * - NoiseMixer.output (Spectral Brown / Pink / White v4) -> noiseBusGain (1.0 Pure, 0.62 Music)
 *   -> noiseMasterGain (masterVolume x sleep fade, <= 1.0) -> noise warm shelves (route-aware)
 *   -> MasterComfort.noiseInput (tone polish only: no HPF, no compressor) -> safetyCeiling
 * - safetyCeiling (4x WaveShaper, emergency-only guard) -> AudioContext.destination
 * - safetyCeiling (side-branch taps) -> masterAnalyser & ChannelSplitter(2) -> leftAnalyser / rightAnalyser
 *
 * Runtime backends (picked once, on first use):
 * - 'native': every call goes to NativeBridgeBackend. No AudioContext, no keep-alive <audio>.
 * - 'wasm': WasmDspBackend in our AudioContext (pressings feed its input). If it fails to start,
 *   the engine disposes it and falls back to 'legacy' on the same AudioContext.
 * - 'legacy': the Web Audio graph above.
 */
export class OpenBrainAudioEngine {
  private backendKind: EngineBackendKind | null = null;
  private nativeBackend: NativeBridgeBackend | null = null;
  private wasmBackend: WasmDspBackend | null = null;
  private dspUnsubscribers: (() => void)[] = [];
  private pressingInputNode: AudioNode | null = null;
  private lastTelemetryKey = '';

  private ctx: AudioContext | null = null;
  private clock: SchedulerClock | null = null;
  private sampleLoader: SampleLoader | null = null;
  private pressingsPlayer: PressingsPlayer | null = null;
  private keepAliveAudio: HTMLAudioElement | null = null;
  private keepAliveBlobUrl: string | null = null;
  private ignoreKeepAlivePauseUntil = 0;
  private ignoreKeepAlivePlayUntil = 0;

  private binaural: BinauralEngine | null = null;
  private neuralDsp: NeuralDspRack | null = null;
  private noiseMixer: NoiseMixer | null = null;
  private readonly harmonyBrain = new GenerativeHarmonyEngine();
  private userLockedLabKey = false;
  private ambientSynth: AmbientSynth | null = null;
  private lofiSynth: LofiSynth | null = null;

  // Master buses & analysers
  private musicSumGain: GainNode | null = null;
  private musicBusGain: GainNode | null = null;
  private noiseBusGain: GainNode | null = null;
  private atmosphereBusGain: GainNode | null = null;
  private noiseMasterGain: GainNode | null = null;
  private noiseWarmLowShelf: BiquadFilterNode | null = null;
  private noiseWarmHighShelf: BiquadFilterNode | null = null;
  private mixMasterGain: GainNode | null = null;
  private sleepFadeGain: GainNode | null = null;
  private masterWarmLowShelf: BiquadFilterNode | null = null;
  private masterWarmHighShelf: BiquadFilterNode | null = null;
  private masterComfort: MasterComfortStage | null = null;
  private chimeBus: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private safetyCeiling: WaveShaperNode | null = null;
  private stereoSplitter: ChannelSplitterNode | null = null;
  private leftAnalyser: AnalyserNode | null = null;
  private rightAnalyser: AnalyserNode | null = null;
  private masterAnalyser: AnalyserNode | null = null;

  private config: AudioMixConfig = cloneConfig(MODE_PRESETS.focus);
  private isPlaying = false;
  private wantsPlayback = false;
  private readonly pendingResumes = new WeakMap<AudioContext, number>();
  private suspending: AudioContext | null = null;
  private nativeRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private resolveNativeRetry: (() => void) | null = null;
  private readonly chimeVoices = new ScheduledVoices();
  private pendingChimes = 0;
  private chimeUntil = 0;
  private chimeSuspendTimer: ReturnType<typeof setTimeout> | null = null;
  private neuralBypass = false;
  private masterWarmthTilt = 0; // -1 (Warm) .. 0 (Neutral) .. +1 (Crisp)
  private sleepRemainingSec = 0;
  private sleepWindowSec = 0;
  private sleepFadeMultiplier = 1; // 1.0 normal .. 0.0 silent sleep fade-out
  // Speaker-safe by default on Web until the user picks Headphones or native iOS/macOS reports hardware.
  private audioOutputRoute: AudioOutputRoute = 'auto';
  private activePressingId: string | null = null;
  private pressingStreaming = false;
  private pressingPending = false;
  private pressingSequence = 0;
  private generativeScheduling = false;
  private harmonyMode: AudioMixConfig['mode'] | null = null;
  private upcomingAmbientChapter: number | undefined;
  private startSequence = 0;
  private suspendTimer: ReturnType<typeof setTimeout> | null = null;
  private skipTimer: ReturnType<typeof setTimeout> | null = null;
  private modeMorphTimer: ReturnType<typeof setTimeout> | null = null;
  private pureTeardownTimer: ReturnType<typeof setTimeout> | null = null;
  private musicGeneration = 0;
  private atmosphereTimer: ReturnType<typeof setInterval> | null = null;

  // Gentle 3-second ease-in guard so non-volume updates during ease-in don't cut it short
  private easeInUntilTime = 0;

  // Macro-Director & continuous multi-hour comfort tracking state
  private macroElapsedSec = 0;
  private sessionPlayAgeSec = 0;
  private lastMacroTickMs = 0;
  private lastMacroApplyMs = 0;
  private macroPhaseLabel: string = MACRO_ARCS[0].label;

  // Brainwave Session Arc state (non-mutating ramp over timed sessions)
  private sessionArcProgress: number | null = null;
  private sessionArcDurationSec = 0;
  private sessionArcSleepDescent = false;
  private sessionArc: SessionArcState = computeSessionArc(
    MODE_PRESETS.focus.mode,
    MODE_PRESETS.focus.binaural.beatHz,
    null,
    0
  );

  private ambientHarmony: HarmonyInfo = {
    rootHz: getKeyDefinition(MODE_PRESETS.focus.music.keyIndex).rootHz,
    chordName: 'Cm9',
  };
  private lofiHarmony: HarmonyInfo = {
    rootHz: getKeyDefinition(MODE_PRESETS.focus.music.keyIndex).rootHz,
    chordName: 'Cm9',
  };

  private readonly telemetrySubscribers = new Set<(t: AudioTelemetry) => void>();
  private readonly keepAliveLoopSubscribers = new Set<() => void>();

  private emitKeepAliveLoop(): void {
    for (const cb of this.keepAliveLoopSubscribers) {
      cb();
    }
  }

  // ---------------------------------------------------------------------------
  // Backend selection & DSP backend plumbing
  // ---------------------------------------------------------------------------

  private resolveBackendKind(): EngineBackendKind {
    // The native shells inject `__SONE_NATIVE_AUDIO__` at document start, so this is final.
    this.backendKind ??= isNativeAudioAvailable()
      ? 'native'
      : WasmDspBackend.isSupported()
        ? 'wasm'
        : 'legacy';
    return this.backendKind;
  }

  /** The active DSP core host, or null on the legacy graph. */
  private get dspBackend(): DspBackend | null {
    return this.nativeBackend ?? this.wasmBackend;
  }

  /** Sends a params patch to the DSP core. No-op on the legacy graph. */
  private patchDsp(patch: Partial<DspEngineParams>): void {
    this.dspBackend?.updateConfig(patch);
  }

  /** Session arc overrides, mirroring the legacy binaural + neural arc coupling. */
  private buildArcPatch(): Pick<DspEngineParams, 'arcBeatHz' | 'arcNeuralHz' | 'sessionArc'> {
    const arc = this.sessionArc;
    if (!arc.active) {
      return { arcBeatHz: null, arcNeuralHz: null, sessionArc: { ...arc } };
    }
    const ratio = arc.targetBeatHz > 0 ? arc.currentBeatHz / arc.targetBeatHz : 1;
    return {
      arcBeatHz: arc.currentBeatHz,
      arcNeuralHz: clamp(this.config.neural.modRateHz * ratio, 4, 24),
      sessionArc: { ...arc },
    };
  }

  /** Every patch that carries `mix` also carries the palette and rhythm lock (packed apart). */
  private buildMixPatch(): Pick<DspEngineParams, 'mix' | 'palette' | 'neuralRhythmLock'> {
    return {
      mix: this.config,
      palette: this.config.music.palette ?? 'auto',
      neuralRhythmLock: Boolean(this.config.neural.rhythmLock),
    };
  }

  private buildPressingPatch(): Pick<DspEngineParams, 'pressingActive' | 'pressingRootHz'> {
    const track = this.pressingStreaming ? this.pressingsPlayer?.getActiveTrack() : null;
    return {
      pressingActive: this.pressingStreaming || this.pressingPending,
      pressingRootHz: track?.rootHz ?? 0,
    };
  }

  /**
   * Full params from engine state. Both backends drop `updateConfig()` before their first
   * `start()`, so every setter value lives here too. `isPlaying` follows `wantsPlayback`, so a
   * chime boot during a pending play start never overrides the play request.
   */
  private buildDspParams(): DspEngineParams {
    return {
      ...this.buildMixPatch(),
      ...this.buildArcPatch(),
      ...this.buildPressingPatch(),
      isPlaying: this.wantsPlayback,
      outputRoute: this.audioOutputRoute,
      circadianPhase: getCircadianPhase(),
      masterWarmth: this.masterWarmthTilt,
      sleepFadeGain: this.sleepFadeMultiplier,
      sleepRemainingSec: this.sleepRemainingSec,
      sleepWindowSec: this.sleepWindowSec,
      // The DSP core counts play age itself; 0 never resets a running count.
      sessionAgeSec: 0,
      userLockedKey: this.userLockedLabKey,
      neuralBypass: this.neuralBypass,
    };
  }

  /** Mirrors host visibility into the backend so no scope or telemetry traffic runs when hidden. */
  private watchHostVisibility(backend: DspBackend): void {
    backend.setScopeEnabled(!isHostHidden());
    this.dspUnsubscribers.push(
      subscribeHostVisibility((hidden) => backend.setScopeEnabled(!hidden))
    );
  }

  private clearDspSubscriptions(): void {
    for (const unsubscribe of this.dspUnsubscribers) unsubscribe();
    this.dspUnsubscribers = [];
  }

  private ensureNativeBackend(): NativeBridgeBackend {
    if (this.nativeBackend) return this.nativeBackend;
    const native = new NativeBridgeBackend();
    this.nativeBackend = native;
    this.dspUnsubscribers.push(
      native.subscribeTelemetry(this.handleDspTelemetry),
      // The native host can stop or start by itself (Lock Screen, interruptions, route loss).
      // Telemetry stops while hidden, so playback state syncs from `onState`.
      native.subscribeState((state) => {
        if (typeof state.isPlaying !== 'boolean') return;
        if (!state.isPlaying && this.isPlaying) this.startSequence++;
        this.isPlaying = state.isPlaying;
        this.wantsPlayback = state.isPlaying;
        if (state.isPlaying && !native.getParams()) native.adoptPlayback(this.buildDspParams());
        // Republish even an unchanged value to repair a stale view after suspension.
        this.emitTelemetry();
      })
    );
    this.watchHostVisibility(native);
    return native;
  }

  private ensureWasmBackend(ctx: AudioContext): WasmDspBackend {
    if (this.wasmBackend) return this.wasmBackend;
    const wasm = new WasmDspBackend(ctx, {
      onError: (error) => this.handleWasmRuntimeError(wasm, error),
    });
    this.wasmBackend = wasm;
    this.dspUnsubscribers.push(wasm.subscribeTelemetry(this.handleDspTelemetry));
    this.watchHostVisibility(wasm);
    return wasm;
  }

  private disposeWasmBackend(): void {
    if (!this.wasmBackend) return;
    this.clearDspSubscriptions();
    if (this.pressingInputNode && this.pressingsPlayer) {
      try {
        this.pressingsPlayer.output.disconnect(this.pressingInputNode);
      } catch {
        // Already disconnected
      }
    }
    this.pressingInputNode = null;
    this.wasmBackend.dispose();
    this.wasmBackend = null;
  }

  /** Permanently swaps WASM for the legacy graph (same AudioContext, no user-facing error). */
  private fallBackToLegacy(error: unknown): void {
    console.warn('[sone-dsp] WASM engine unavailable; using the Web Audio engine', error);
    this.disposeWasmBackend();
    this.backendKind = 'legacy';
  }

  /** The worklet failed after start: fall back and keep playing on the legacy graph. */
  private handleWasmRuntimeError(wasm: WasmDspBackend, error: Error): void {
    if (this.wasmBackend !== wasm) return;
    const resume = this.wantsPlayback;
    this.fallBackToLegacy(error);
    this.isPlaying = false;
    if (resume) {
      void this.start(this.config).catch(() => {
        // start() resets playback state itself on failure
      });
    } else {
      this.emitTelemetry();
    }
  }

  private connectPressingInput(wasm: WasmDspBackend): void {
    if (!this.pressingsPlayer || this.pressingInputNode) return;
    const input = wasm.getPressingInputNode();
    this.pressingsPlayer.output.connect(input);
    this.pressingInputNode = input;
  }

  private readonly handleDspTelemetry = (): void => {
    if (this.telemetrySubscribers.size === 0) return;
    const snapshot = this.getTelemetry();
    if (telemetryKey(snapshot) === this.lastTelemetryKey) return;
    this.publishTelemetry(snapshot);
  };

  private readonly handleCtxStateChange = (): void => {
    if (!this.ctx || this.suspending === this.ctx || this.pendingResumes.has(this.ctx)) return;

    // On native iOS, there is no silent <audio> keep-alive element: when the user taps Pause
    // on the Lock Screen / Control Center media player, WebKit suspends AudioContext directly.
    // Never fight iOS by auto-resuming a suspended context — sync Sone cleanly to paused instead!
    // (Phone-call/Siri interruptions are handled cleanly by native AudioSessionCoordinator.)
    if (isIOSNativeApp()) {
      if (this.isPlaying && this.ctx.state !== 'running') {
        this.stop();
      }
      return;
    }

    const keepAliveActive = !this.keepAliveAudio || !this.keepAliveAudio.paused;
    if (this.isPlaying && keepAliveActive && this.ctx.state !== 'running') {
      void this.resumeContext(this.ctx).catch(() => {
        // Ignore transient interruption resume errors until iOS restores audio focus
      });
    }
  };

  private readonly handleVisibilityChange = (): void => {
    if (document.hidden && !this.wantsPlayback && this.suspendTimer !== null) {
      this.finishPause();
    }
  };

  private async resumeContext(ctx: AudioContext): Promise<void> {
    if (ctx.state === 'running' && this.suspending !== ctx) return;
    this.pendingResumes.set(ctx, (this.pendingResumes.get(ctx) ?? 0) + 1);
    try {
      await ctx.resume();
    } finally {
      const pending = this.pendingResumes.get(ctx)! - 1;
      if (pending > 0) this.pendingResumes.set(ctx, pending);
      else this.pendingResumes.delete(ctx);
      if (ctx === this.ctx && !this.wantsPlayback && this.suspendTimer === null) {
        this.suspendIfIdle();
      }
    }
  }

  private suspendIfIdle(): void {
    const ctx = this.ctx;
    if (!ctx || this.wantsPlayback || this.pendingChimes > 0 || this.suspending === ctx) return;
    const remaining = this.chimeUntil - ctx.currentTime;
    if (remaining > 0 && ctx.state === 'running') {
      this.clearChimeSuspendTimer();
      this.chimeSuspendTimer = setTimeout(() => {
        this.chimeSuspendTimer = null;
        this.suspendIfIdle();
      }, remaining * 1000 + 25);
      return;
    }

    if (ctx.state !== 'running') return;
    this.clearChimeSuspendTimer();
    this.suspending = ctx;
    void ctx.suspend().catch(() => {}).finally(() => {
      if (this.suspending === ctx) this.suspending = null;
      if (this.ctx === ctx && (this.wantsPlayback || this.pendingChimes > 0 || this.chimeUntil > ctx.currentTime)) {
        void this.resumeContext(ctx).catch(() => {});
      }
    });
  }

  private clearChimeSuspendTimer(): void {
    if (this.chimeSuspendTimer !== null) clearTimeout(this.chimeSuspendTimer);
    this.chimeSuspendTimer = null;
  }

  private clearNativeRetry(): void {
    if (this.nativeRetryTimer !== null) clearTimeout(this.nativeRetryTimer);
    this.nativeRetryTimer = null;
    this.resolveNativeRetry?.();
    this.resolveNativeRetry = null;
  }

  private readonly handleKeepAlivePause = (): void => {
    if (performance.now() < this.ignoreKeepAlivePauseUntil) return;
    // Natural end of the 60s silent clip fires 'pause' right before 'ended' restarts it
    if (
      this.keepAliveAudio &&
      (this.keepAliveAudio.ended ||
        (Number.isFinite(this.keepAliveAudio.duration) &&
          this.keepAliveAudio.duration > 0 &&
          this.keepAliveAudio.currentTime >= this.keepAliveAudio.duration - 0.05))
    ) {
      return;
    }
    if (this.wantsPlayback) {
      this.stop();
    }
  };

  private readonly handleKeepAlivePlay = (): void => {
    if (performance.now() < this.ignoreKeepAlivePlayUntil) return;
    if (!this.wantsPlayback) {
      void this.start(this.config);
    }
  };

  private readonly handleKeepAliveEnded = (): void => {
    if (!this.isPlaying || !this.keepAliveAudio) return;
    try {
      this.ignoreKeepAlivePlayUntil = performance.now() + 300;
      this.keepAliveAudio.currentTime = 0;
      const playPromise = this.keepAliveAudio.play();
      this.emitKeepAliveLoop();
      if (playPromise && typeof playPromise.then === 'function') {
        void playPromise
          .then(() => {
            if (this.isPlaying) {
              this.emitKeepAliveLoop();
            } else if (!this.wantsPlayback) {
              this.pauseKeepAlive();
            }
          })
          .catch(() => {
            // Ignore transient background play rejections
          });
      }
    } catch {
      // Ignore
    }
  };

  private ensureKeepAliveAudio(): HTMLAudioElement | null {
    // Native iOS Swift owns AVAudioSession.Category.playback + MPNowPlayingInfoCenter directly
    if (isIOSNativeApp()) {
      return null;
    }
    if (this.keepAliveAudio) {
      return this.keepAliveAudio;
    }
    if (typeof Audio === 'undefined') {
      return null;
    }
    const url = createSilentWavBlobUrl();
    if (!url) {
      return null;
    }

    const audio = new Audio(url) as HTMLAudioElement & { playsInline?: boolean };
    audio.playsInline = true;
    audio.setAttribute('playsinline', '');
    audio.setAttribute('webkit-playsinline', '');
    audio.loop = false;
    audio.preload = 'auto';
    audio.muted = false;
    audio.volume = 1;
    audio.addEventListener('pause', this.handleKeepAlivePause);
    audio.addEventListener('play', this.handleKeepAlivePlay);
    audio.addEventListener('ended', this.handleKeepAliveEnded);

    this.keepAliveBlobUrl = url;
    this.keepAliveAudio = audio;
    return audio;
  }

  private primeMobileAudioSession(): void {
    // 1. iOS Safari 17+ / WKWebView AudioSession playback category (keeps background & Lock Screen audio alive)
    if (typeof navigator !== 'undefined') {
      const nav = navigator as NavigatorWithAudioSession;
      if (nav.audioSession) {
        try {
          nav.audioSession.type = 'playback';
        } catch {
          // Ignore unsupported audioSession mutation
        }
      }
    }

    // 2. Synchronous unmuted silent <audio> loop unlock for iOS Silent switch & lock-screen keep-alive (Web PWA only)
    const keepAlive = this.ensureKeepAliveAudio();
    if (keepAlive) {
      try {
        this.ignoreKeepAlivePlayUntil = performance.now() + 300;
        void keepAlive.play().then(() => {
          if (keepAlive === this.keepAliveAudio && !this.wantsPlayback) this.pauseKeepAlive();
        }).catch(() => {
          // Ignore autoplay rejections outside user gesture
        });
      } catch {
        // Ignore
      }
    }
  }

  private fireSilentUnlockPulse(ctx: AudioContext): void {
    try {
      const silentBuf = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = silentBuf;
      src.connect(ctx.destination);
      src.start(0);
      this.chimeVoices.track(src, () => src.disconnect());
    } catch {
      // Ignore if context is not ready
    }
  }

  /**
   * Creates the shared AudioContext (WASM and legacy) and the Sone Pressings player.
   * Never called on the native backend.
   */
  private ensureContext(): AudioContext {
    if (this.ctx) {
      return this.ctx;
    }

    const ctx = createAudioContext();
    ctx.addEventListener('statechange', this.handleCtxStateChange);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }
    this.ctx = ctx;

    // Sone Pressings curated audio stream player. Legacy: -> musicSumGain -> Neural DSP -> mixMasterGain.
    // WASM: -> the worklet input (the DSP core mixes it in its chain).
    const pressingsPlayer = new PressingsPlayer(ctx);
    void pressingsPlayer.loadManifest();
    this.pressingsPlayer = pressingsPlayer;

    return ctx;
  }

  /** Builds the legacy Web Audio graph once on the shared AudioContext. */
  private ensureGraph(): AudioContext {
    const ctx = this.ensureContext();
    if (this.safetyCeiling) {
      return ctx;
    }

    // Master buses (strictly stereo)
    const musicSumGain = ctx.createGain();
    musicSumGain.gain.value = 1;
    musicSumGain.channelCount = 2;
    musicSumGain.channelCountMode = 'explicit';

    const musicBusGain = ctx.createGain();
    musicBusGain.gain.value = 0;
    musicBusGain.channelCount = 2;
    musicBusGain.channelCountMode = 'explicit';

    const noiseBusGain = ctx.createGain();
    noiseBusGain.gain.value = this.getNoiseBusTargetGain();
    noiseBusGain.channelCount = 2;
    noiseBusGain.channelCountMode = 'explicit';

    // Sampled atmospheres keep the v3 gain staging and the limiter (unbounded recorded crest factor)
    const atmosphereBusGain = ctx.createGain();
    atmosphereBusGain.gain.value = this.getAtmosphereBusTargetGain();
    atmosphereBusGain.channelCount = 2;
    atmosphereBusGain.channelCountMode = 'explicit';

    // Noise master: tracks masterVolume x sleep fade (<= 1.0 at full volume). The 3-cap gain inside
    // NoiseMixer already sets the exact loudness / RMS at fader 1 and master 1.
    const noiseMasterGain = ctx.createGain();
    noiseMasterGain.gain.value = 0;
    noiseMasterGain.channelCount = 2;
    noiseMasterGain.channelCountMode = 'explicit';

    // Route-aware noise warm shelves (speaker routes never get a low-shelf boost)
    const noiseWarmLowShelf = ctx.createBiquadFilter();
    noiseWarmLowShelf.type = 'lowshelf';
    noiseWarmLowShelf.frequency.value = MASTER_TILT_LOW_SHELF_HZ;

    const noiseWarmHighShelf = ctx.createBiquadFilter();
    noiseWarmHighShelf.type = 'highshelf';
    noiseWarmHighShelf.frequency.value = MASTER_TILT_HIGH_SHELF_HZ;

    const mixMasterGain = ctx.createGain();
    mixMasterGain.gain.value = 0;
    mixMasterGain.channelCount = 2;
    mixMasterGain.channelCountMode = 'explicit';

    const chimeBus = ctx.createGain();
    chimeBus.gain.value = 0.7;
    chimeBus.channelCount = 2;
    chimeBus.channelCountMode = 'explicit';

    // Stereo-linked master safety limiter (35ms attack / 300ms release avoids brown-noise cycle tracking)
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -3.0;
    limiter.knee.value = 12;
    limiter.ratio.value = 8;
    limiter.attack.value = 0.035;
    limiter.release.value = 0.3;

    // 4x-oversampled transparent true-peak ceiling: strictly linear (0% THD, 0 L/R bleed) up to -1.94 dBFS,
    // C1-smooth asymptotic ceiling at -0.63 dBFS so digital or inter-sample clipping is mathematically impossible.
    const safetyCeiling = ctx.createWaveShaper();
    safetyCeiling.curve = createTransparentSafetyCeilingCurve(0.8, 0.93, 4097);
    safetyCeiling.oversample = '4x';
    safetyCeiling.channelCount = 2;
    safetyCeiling.channelCountMode = 'explicit';

    // Side-branch analysers (never alter audio signal path)
    const masterAnalyser = ctx.createAnalyser();
    masterAnalyser.fftSize = 2048;
    masterAnalyser.smoothingTimeConstant = 0.82;

    const stereoSplitter = ctx.createChannelSplitter(2);

    const leftAnalyser = ctx.createAnalyser();
    leftAnalyser.fftSize = 2048;
    leftAnalyser.smoothingTimeConstant = 0.8;

    const rightAnalyser = ctx.createAnalyser();
    rightAnalyser.fftSize = 2048;
    rightAnalyser.smoothingTimeConstant = 0.8;

    // Lazy background micro-sample loader (graceful fallback to synth while decoding)
    const sampleLoader = new SampleLoader(ctx);

    // Master Ear-Warmth Tilt (Baxandall-style dual shelf) + 8-hour Psychoacoustic Comfort Stage + Sleep Fade
    const sleepFadeGain = ctx.createGain();
    sleepFadeGain.gain.value = this.sleepFadeMultiplier;

    const masterWarmLowShelf = ctx.createBiquadFilter();
    masterWarmLowShelf.type = 'lowshelf';
    masterWarmLowShelf.frequency.value = MASTER_TILT_LOW_SHELF_HZ;

    const masterWarmHighShelf = ctx.createBiquadFilter();
    masterWarmHighShelf.type = 'highshelf';
    masterWarmHighShelf.frequency.value = MASTER_TILT_HIGH_SHELF_HZ;

    const masterComfort = new MasterComfortStage(ctx);
    masterComfort.setSessionAgeSeconds(this.sessionPlayAgeSec);
    masterComfort.setOutputRoute(this.audioOutputRoute);

    const noiseMixer = new NoiseMixer(ctx);
    noiseMixer.setOutputRoute(this.audioOutputRoute);
    noiseMixer.setMasterWarmthTilt(this.masterWarmthTilt);
    musicBusGain.connect(mixMasterGain);

    // Wire sampled atmospheres -> atmosphereBusGain -> mixMasterGain (music path + limiter)
    noiseMixer.atmosphereOutput.connect(atmosphereBusGain);
    atmosphereBusGain.connect(mixMasterGain);

    // Wire Procedural Noise -> noiseBusGain -> noiseMasterGain -> noise warm shelves
    //   -> MasterComfort.noiseInput (tone polish only) -> safetyCeiling (skips busGlue & limiter)
    noiseMixer.output.connect(noiseBusGain);
    noiseBusGain.connect(noiseMasterGain);
    noiseMasterGain.connect(noiseWarmLowShelf);
    noiseWarmLowShelf.connect(noiseWarmHighShelf);
    noiseWarmHighShelf.connect(masterComfort.noiseInput);
    masterComfort.noiseOutput.connect(safetyCeiling);

    // Wire mixMasterGain -> sleepFadeGain -> Ear-Warmth Tilt -> MasterComfortStage -> Safety Limiter -> True-Peak Ceiling -> Destination
    mixMasterGain.connect(sleepFadeGain);
    sleepFadeGain.connect(masterWarmLowShelf);
    masterWarmLowShelf.connect(masterWarmHighShelf);
    masterWarmHighShelf.connect(masterComfort.input);
    masterComfort.output.connect(limiter);
    chimeBus.connect(limiter);
    limiter.connect(safetyCeiling);
    safetyCeiling.connect(ctx.destination);

    // Side-branch telemetry analysers
    safetyCeiling.connect(masterAnalyser);
    safetyCeiling.connect(stereoSplitter);
    stereoSplitter.connect(leftAnalyser, 0);
    stereoSplitter.connect(rightAnalyser, 1);

    this.musicSumGain = musicSumGain;
    this.musicBusGain = musicBusGain;
    this.noiseBusGain = noiseBusGain;
    this.atmosphereBusGain = atmosphereBusGain;
    this.noiseMasterGain = noiseMasterGain;
    this.noiseWarmLowShelf = noiseWarmLowShelf;
    this.noiseWarmHighShelf = noiseWarmHighShelf;
    this.mixMasterGain = mixMasterGain;
    this.sleepFadeGain = sleepFadeGain;
    this.masterWarmLowShelf = masterWarmLowShelf;
    this.masterWarmHighShelf = masterWarmHighShelf;
    this.masterComfort = masterComfort;
    this.chimeBus = chimeBus;
    this.limiter = limiter;
    this.safetyCeiling = safetyCeiling;
    this.stereoSplitter = stereoSplitter;
    this.leftAnalyser = leftAnalyser;
    this.rightAnalyser = rightAnalyser;
    this.masterAnalyser = masterAnalyser;

    this.sampleLoader = sampleLoader;
    this.noiseMixer = noiseMixer;

    this.applyMasterWarmthFilters(ctx.currentTime, 0.01);

    return ctx;
  }

  private clearSuspendTimer(): void {
    if (this.suspendTimer !== null) {
      clearTimeout(this.suspendTimer);
      this.suspendTimer = null;
    }
  }

  private syncAtmosphereTimer(): void {
    if (this.isPlaying && !this.generativeScheduling) {
      this.atmosphereTimer ??= setInterval(() => {
        if (!this.isPlaying || this.generativeScheduling) return;
        this.noiseMixer?.tickEvents();
        this.stepMacroDirector(performance.now());
      }, 450);
    } else if (this.atmosphereTimer !== null) {
      clearInterval(this.atmosphereTimer);
      this.atmosphereTimer = null;
    }
  }

  private clearSkipTimer(): void {
    if (this.skipTimer !== null) {
      clearTimeout(this.skipTimer);
      this.skipTimer = null;
    }
  }

  private getEffectiveSourceMixGains(): { ambientGain: number; lofiGain: number } {
    const openingPressing = this.pressingPending && !this.generativeScheduling;
    if (this.pressingStreaming || openingPressing || this.config.music.volume <= 0.001) {
      return { ambientGain: 0, lofiGain: 0 };
    }
    return computeSourceMixGains(
      this.config.music.source,
      this.config.music.hybridBalance
    );
  }

  private getActiveHarmony(): HarmonyInfo {
    const activePressing = this.pressingStreaming
      ? this.pressingsPlayer?.getActiveTrack()
      : null;
    if (activePressing) {
      const keyDef = getKeyDefinition(this.config.music.keyIndex);
      return {
        rootHz: activePressing.rootHz ?? keyDef.rootHz,
        chordName: activePressing.title,
      };
    }

    const { source, hybridBalance } = this.config.music;
    const preferLofi = source === 'lofi' || (source === 'hybrid' && hybridBalance >= 0.5);

    const chosen = preferLofi ? this.lofiHarmony : this.ambientHarmony;
    const liveKey = this.harmonyBrain.getKeyContext();
    const liveChord = this.harmonyBrain.getCurrentChord();
    return {
      rootHz: chosen.rootHz || liveKey.rootHz,
      chordName: chosen.chordName || liveChord.name || liveKey.keyLabel,
    };
  }

  private syncHarmonicLockAndNotify(): void {
    const harmony = this.getActiveHarmony();
    if (this.binaural) {
      this.binaural.setMusicalRootHz(harmony.rootHz, 0.35);
    }
    this.emitTelemetry();
  }

  private stepMacroDirector(nowMs: number): void {
    if (this.lastMacroTickMs === 0) {
      this.lastMacroTickMs = nowMs;
      return;
    }

    const deltaSec = Math.min(2, Math.max(0, (nowMs - this.lastMacroTickMs) / 1000));
    this.lastMacroTickMs = nowMs;
    this.macroElapsedSec = (this.macroElapsedSec + deltaSec) % TOTAL_MACRO_CYCLE_SEC;
    this.sessionPlayAgeSec += deltaSec;

    // Throttle DSP parameter updates to ~2 Hz for silky smooth, low-overhead modulation
    const interval = this.generativeScheduling ? 500 : 425;
    if (nowMs - this.lastMacroApplyMs < interval) {
      return;
    }
    this.lastMacroApplyMs = nowMs;
    this.masterComfort?.setSessionAgeSeconds(this.sessionPlayAgeSec);
    this.noiseMixer?.stepMeander(this.macroElapsedSec);
    if (this.isPureMode()) return;

    let cursor = 0;
    let phaseIndex = 0;
    let phaseProgress = 0;
    for (let i = 0; i < MACRO_ARCS.length; i++) {
      const dur = MACRO_ARCS[i].durationSec;
      if (this.macroElapsedSec < cursor + dur || i === MACRO_ARCS.length - 1) {
        phaseIndex = i;
        phaseProgress = clamp((this.macroElapsedSec - cursor) / dur, 0, 1);
        break;
      }
      cursor += dur;
    }

    const current = MACRO_ARCS[phaseIndex];
    const next = MACRO_ARCS[(phaseIndex + 1) % MACRO_ARCS.length];
    // Smooth cosine blend across the final 35% of each phase into the next arc
    const blendT = phaseProgress > 0.65 ? (phaseProgress - 0.65) / 0.35 : 0;
    const smoothT = 0.5 - 0.5 * Math.cos(blendT * Math.PI);

    // Add ultra-slow irrational drift so multi-hour sessions never repeat the exact same 11.5-minute arc
    const driftA = Math.sin(this.sessionPlayAgeSec * 0.0023);
    const driftB = Math.cos(this.sessionPlayAgeSec * 0.0037);
    const openness = clamp(
      current.openness + (next.openness - current.openness) * smoothT + driftA * 0.06,
      0.22,
      0.94
    );
    const density = clamp(
      current.density + (next.density - current.density) * smoothT + driftB * 0.06,
      0.2,
      0.9
    );
    const padRichness = clamp(
      current.padRichness + (next.padRichness - current.padRichness) * smoothT + driftA * 0.04,
      0.72,
      1.04
    );

    this.ambientSynth?.setMacroState(openness, density, padRichness);
    this.lofiSynth?.setMacroState(openness, density);
    this.binaural?.stepEvolution(this.sessionPlayAgeSec);
    this.neuralDsp?.stepEvolution(this.sessionPlayAgeSec);
    this.upcomingAmbientChapter = current.durationSec * (1 - phaseProgress) <= 12
      ? AMBIENT_CHAPTER_BY_PHASE[(phaseIndex + 1) % MACRO_ARCS.length]
      : undefined;

    if (current.label !== this.macroPhaseLabel) {
      this.macroPhaseLabel = current.label;
      // Rotate AmbientSynth smoothly through its 5 Sonic Chapters (including Felt Piano!)
      if (this.getEffectiveSourceMixGains().ambientGain > 0.01) {
        this.ambientSynth?.setChapter(AMBIENT_CHAPTER_BY_PHASE[phaseIndex]);
      }
      this.emitTelemetry();
    }
    this.syncSampleDemand();
  }

  private isPureMode(): boolean {
    return this.config.mode === 'pure';
  }

  /** Pure: 1.0 (the 3-cap gain sets the exact level). Music: 0.62 so noise sits behind music. */
  private getNoiseBusTargetGain(): number {
    return this.isPureMode() ? 1.0 : 0.62;
  }

  /** Sampled atmospheres keep the v3 noise bus staging (they still pass mixMaster + limiter). */
  private getAtmosphereBusTargetGain(): number {
    return this.isPureMode() ? 1.58 : 1.08;
  }

  /** Noise master: masterVolume^1.15 x sleep fade, never above 1.0. */
  private getNoiseMasterTargetGain(masterVolume: number): number {
    return Math.min(1, Math.pow(clamp(masterVolume, 0, 1), 1.15)) * clamp(this.sleepFadeMultiplier, 0, 1);
  }

  private getMasterTargetGain(masterVolume: number): number {
    return Math.pow(clamp(masterVolume, 0, 1), 1.15) * 1.24;
  }

  private initHarmony(): void {
    if (this.harmonyMode === this.config.mode) return;
    const key = this.harmonyBrain.initSession({
      mode: this.config.mode,
      fallbackKeyIndex: this.config.music.keyIndex,
      lockToFallbackKey: this.userLockedLabKey,
    });
    const chord = this.harmonyBrain.getCurrentChord();
    this.ambientHarmony = { rootHz: key.rootHz, chordName: chord.name };
    this.lofiHarmony = this.ambientHarmony;
    this.harmonyMode = this.config.mode;
  }

  private startMusicSubsystems(now: number, rampSec = 0.06): void {
    const ctx = this.ctx!;
    this.initHarmony();
    if (!this.binaural) {
      this.binaural = new BinauralEngine(ctx);
      this.binaural.setOutputRoute(this.audioOutputRoute);
      this.binaural.output.connect(this.mixMasterGain!);
    }
    if (!this.neuralDsp) {
      this.neuralDsp = new NeuralDspRack(ctx);
      this.musicSumGain!.connect(this.neuralDsp.input);
      this.neuralDsp.output.connect(this.musicBusGain!);
      this.pressingsPlayer?.output.connect(this.musicSumGain!);
    }
    this.neuralDsp.setBypass(this.neuralBypass);
    this.binaural.start(
      this.getEffectiveBinauralConfig(),
      this.getActiveHarmony().rootHz,
      shouldAutoTuckBinaural(this.config)
    );
    if (this.activePressingId) this.applyActivePressing();
    this.applyLiveMusicAndNeuralParams(now, rampSec);
  }

  private syncMusicClock(shouldRun: boolean): void {
    if (this.generativeScheduling !== shouldRun) {
      this.generativeScheduling = shouldRun;
      if (shouldRun) {
        this.clock ??= new SchedulerClock(25);
        this.clock.start(this.tickMusic);
      } else {
        this.clock?.stop();
      }
    }
    this.syncAtmosphereTimer();
  }

  private readonly tickMusic = (): void => {
    if (!this.generativeScheduling || !this.isPlaying || this.isPureMode()) return;
    const { ambientGain, lofiGain } = this.getEffectiveSourceMixGains();
    const lofiAudible = lofiGain > 0.01;
    this.ambientSynth?.tick(ambientGain > 0.01, lofiAudible);
    this.lofiSynth?.tick(lofiAudible);
    this.noiseMixer?.tickEvents();
    this.stepMacroDirector(performance.now());
  };

  private readonly onSampleBankReady = (): void => this.emitTelemetry();

  private syncSampleDemand(): void {
    if (!this.sampleLoader) return;
    const banks: SampleBank[] = [];
    if (this.generativeScheduling && this.isPlaying && !this.isPureMode() && !this.pressingPending) {
      const { ambientGain, lofiGain } = this.getEffectiveSourceMixGains();
      if (lofiGain > 0.01) banks.push(...(this.lofiSynth?.getSampleBanks() ?? []));
      if (ambientGain > 0.01) {
        banks.push(...(this.ambientSynth?.getSampleBanks(lofiGain > 0.01, this.upcomingAmbientChapter) ?? []));
      }
    }
    this.sampleLoader.setDemand(banks, this.isPureMode(), this.onSampleBankReady);
  }

  private stopPressing(immediate: boolean): void {
    this.pressingSequence++;
    this.pressingStreaming = false;
    this.pressingPending = false;
    this.pressingsPlayer?.stop(immediate ? 0 : 0.22);
  }

  private stopMusicSubsystems(immediate: boolean): void {
    this.syncMusicClock(false);
    this.stopPressing(immediate);
    this.ambientSynth?.stop(immediate);
    this.lofiSynth?.stop(immediate);
    this.binaural?.stop(immediate);
    this.neuralDsp?.stop(immediate);
    if (immediate) this.sampleLoader?.stopVoices();
    this.syncSampleDemand();
  }

  async start(config: AudioMixConfig): Promise<void> {
    if (this.isPlaying) {
      this.updateConfig(config);
      return;
    }
    this.config = cloneConfig(config);
    const seq = ++this.startSequence;
    this.wantsPlayback = true;
    this.clearSuspendTimer();
    this.clearChimeSuspendTimer();
    this.clearNativeRetry();

    const backend = this.resolveBackendKind();
    if (backend === 'native') {
      await this.startNative();
      return;
    }

    const ctx = await this.openContextForStart(seq, backend === 'legacy');
    if (!ctx) return;

    if (backend === 'wasm' && (await this.startWasm(seq, ctx))) return;

    // Legacy graph (directly, or after a WASM start failure on the same running context)
    if (seq !== this.startSequence || this.ctx !== ctx) return;
    this.ensureGraph();
    this.startLegacyPlayback(ctx);
  }

  private async startNative(): Promise<void> {
    const native = this.ensureNativeBackend();
    this.refreshSessionArc();
    this.isPlaying = true;
    await native.start(this.buildDspParams());
    this.emitTelemetry();
  }

  /**
   * Starts the WASM DSP core. Returns false only when it failed for a still-current start,
   * so the caller continues on the legacy graph.
   */
  private async startWasm(seq: number, ctx: AudioContext): Promise<boolean> {
    if (!WasmDspBackend.isSupported(ctx)) {
      this.fallBackToLegacy(new Error('AudioWorklet is not available in this context'));
      return false;
    }

    const wasm = this.ensureWasmBackend(ctx);
    this.refreshSessionArc();
    try {
      await wasm.start(this.buildDspParams());
    } catch (error) {
      // A rejection from our own dispose() or a superseded start is not a WASM failure.
      if (this.wasmBackend === wasm && this.ctx === ctx) this.fallBackToLegacy(error);
      return seq !== this.startSequence || this.ctx !== ctx;
    }

    if (seq !== this.startSequence || this.ctx !== ctx) return true;
    if (this.wasmBackend !== wasm) return false;

    this.connectPressingInput(wasm);
    this.isPlaying = true;
    if (this.activePressingId && !this.isPureMode()) this.applyActivePressing();
    this.emitTelemetry();
    return true;
  }

  /**
   * Unlocks the iOS audio session and resumes the AudioContext inside the user gesture.
   * Returns null when the start is stale or iOS kept the context suspended.
   */
  private async openContextForStart(seq: number, buildGraph: boolean): Promise<AudioContext | null> {
    let ctx: AudioContext;
    try {
      // All iOS/mobile unlock actions run synchronously inside the user gesture.
      this.primeMobileAudioSession();
      ctx = buildGraph ? this.ensureGraph() : this.ensureContext();
      this.fireSilentUnlockPulse(ctx);
      await this.resumeContext(ctx);
    } catch (error) {
      if (seq !== this.startSequence) return null;
      this.wantsPlayback = false;
      this.pauseKeepAlive();
      this.suspendIfIdle();
      throw error;
    }

    // On native iOS (especially waking from a Home Screen widget while another audio app is active),
    // AudioContext may briefly remain suspended/interrupted on the first tick; retry once cleanly.
    if (
      isIOSNativeApp() &&
      seq === this.startSequence &&
      this.ctx &&
      (ctx.state as AudioContextState) !== 'running'
    ) {
      await new Promise<void>((resolve) => {
        this.resolveNativeRetry = resolve;
        this.nativeRetryTimer = setTimeout(() => this.clearNativeRetry(), 160);
      });
      if (
        seq === this.startSequence &&
        this.ctx &&
        (ctx.state as AudioContextState) !== 'running'
      ) {
        try {
          await this.resumeContext(ctx);
        } catch {
          // Handled below by state check
        }
      }
    }

    // Abort if stop() or dispose() or a newer start() ran while awaiting resume()
    if (seq !== this.startSequence || this.ctx !== ctx) {
      return null;
    }

    // Never claim isPlaying = true if iOS kept AudioContext suspended (keeps UI 100% honest)
    if (isIOSNativeApp() && (ctx.state as AudioContextState) !== 'running') {
      this.wantsPlayback = false;
      this.pauseKeepAlive();
      this.emitTelemetry();
      return null;
    }

    return ctx;
  }

  private startLegacyPlayback(ctx: AudioContext): void {
    this.isPlaying = true;
    const now = ctx.currentTime;
    const { noise, noiseTone, masterVolume } = this.config;
    if (this.sleepFadeGain) {
      resetParamAutomation(this.sleepFadeGain.gain, now, this.sleepFadeMultiplier);
    }
    this.refreshSessionArc();

    this.noiseMixer?.start(noise, noiseTone ?? DEFAULT_NOISE_TONE);

    if (this.noiseBusGain) {
      smoothParam(this.noiseBusGain.gain, this.getNoiseBusTargetGain(), now, 0.06);
    }
    if (this.atmosphereBusGain) {
      smoothParam(this.atmosphereBusGain.gain, this.getAtmosphereBusTargetGain(), now, 0.06);
    }

    if (this.isPureMode()) {
      // True Pure mode power-down: zero music/binaural/neural/clock activity overnight
      this.stopMusicSubsystems(true);
    } else {
      this.startMusicSubsystems(now);
    }
    this.lastMacroTickMs = performance.now();
    this.lastMacroApplyMs = 0;
    this.syncAtmosphereTimer();

    // Gentle 3-second ease-in glide when pressing Play instead of abrupt start
    if (this.mixMasterGain) {
      const targetMaster = this.getMasterTargetGain(masterVolume);
      resetParamAutomation(this.mixMasterGain.gain, now);
      smoothParam(this.mixMasterGain.gain, targetMaster, now, 0.85);
      this.easeInUntilTime = now + 3.0;
    }
    if (this.noiseMasterGain) {
      resetParamAutomation(this.noiseMasterGain.gain, now);
      smoothParam(this.noiseMasterGain.gain, this.getNoiseMasterTargetGain(masterVolume), now, 0.85);
    }

    this.emitTelemetry();
  }

  stop(): void {
    if (this.resolveBackendKind() === 'native') {
      this.stopNative();
      return;
    }

    const wasPlaying = this.isPlaying;
    const hidden = typeof document !== 'undefined' && document.hidden;
    if (!wasPlaying && !hidden && this.suspendTimer !== null) {
      return;
    }
    this.startSequence++;
    this.wantsPlayback = false;
    this.isPlaying = false;
    this.easeInUntilTime = 0;
    this.lastMacroTickMs = 0;
    this.clearNativeRetry();
    this.clearSuspendTimer();
    this.clearModeMorphTimer();
    this.clearPureTeardown();
    this.clearSkipTimer();
    this.pauseKeepAlive();

    if (this.wasmBackend) {
      // `isPlaying: false` starts the DSP core's own ~240 ms fade-out.
      this.stopPressing(hidden || !wasPlaying);
      this.patchDsp({ isPlaying: false, ...this.buildPressingPatch() });
    }

    if (hidden || !wasPlaying) {
      // Hidden pages may freeze timers, so suspend now (WASM finishes its fade on next resume).
      this.finishPause();
    } else if (this.wasmBackend) {
      this.suspendTimer = setTimeout(() => this.finishPause(), WASM_FADE_OUT_MS);
    } else {
      this.stopMusicSubsystems(false);
      this.noiseMixer?.stop();
      if (this.ctx && this.mixMasterGain) {
        const now = this.ctx.currentTime;
        resetParamAutomation(this.mixMasterGain.gain, now);
        smoothParam(this.mixMasterGain.gain, 0, now, 0.05);
      }
      if (this.ctx && this.noiseMasterGain) {
        const now = this.ctx.currentTime;
        resetParamAutomation(this.noiseMasterGain.gain, now);
        smoothParam(this.noiseMasterGain.gain, 0, now, 0.05);
      }
      this.suspendTimer = setTimeout(() => this.finishPause(), 240);
    }
    this.emitTelemetry();
  }

  private stopNative(): void {
    this.startSequence++;
    this.wantsPlayback = false;
    this.isPlaying = false;
    this.patchDsp({ isPlaying: false });
    this.emitTelemetry();
  }

  private pauseKeepAlive(): void {
    if (!this.keepAliveAudio) return;
    this.ignoreKeepAlivePauseUntil = performance.now() + 300;
    this.keepAliveAudio.pause();
  }

  private finishPause(): void {
    this.clearSuspendTimer();
    if (this.wantsPlayback) return;
    if (this.ctx && this.mixMasterGain) {
      resetParamAutomation(this.mixMasterGain.gain, this.ctx.currentTime, 0);
    }
    if (this.ctx && this.noiseMasterGain) {
      resetParamAutomation(this.noiseMasterGain.gain, this.ctx.currentTime, 0);
    }
    this.stopMusicSubsystems(true);
    this.noiseMixer?.stop(true);
    this.suspendIfIdle();
  }

  private clearPureTeardown(): void {
    this.musicGeneration++;
    if (this.pureTeardownTimer !== null) clearTimeout(this.pureTeardownTimer);
    this.pureTeardownTimer = null;
  }

  private enterPure(now: number): void {
    this.clearModeMorphTimer();
    this.clearSkipTimer();
    this.syncMusicClock(false);
    this.syncSampleDemand();
    if (!this.isPlaying || !this.musicBusGain) {
      this.stopMusicSubsystems(true);
      return;
    }
    resetParamAutomation(this.musicBusGain.gain, now);
    smoothParam(this.musicBusGain.gain, 0, now, 0.12);
    this.binaural?.stop();
    const generation = ++this.musicGeneration;
    // Wait ~7 time constants (0.85s for tau=0.12s -> ~-61 dB) so sustained pads/tails
    // reach silence before hard-stopping oscillators and sample voices.
    this.pureTeardownTimer = setTimeout(() => {
      if (generation !== this.musicGeneration || !this.ctx || !this.isPureMode()) return;
      this.pureTeardownTimer = null;
      this.stopMusicSubsystems(true);
    }, 850);
  }

  private clearModeMorphTimer(): void {
    if (this.modeMorphTimer !== null) {
      clearTimeout(this.modeMorphTimer);
      this.modeMorphTimer = null;
    }
  }

  private applyLiveMusicAndNeuralParams(now: number, rampSec: number): void {
    const { music, neural } = this.config;
    this.syncGenerativeSources();
    const harmony = this.getActiveHarmony();
    if (music.volume > 0.001) this.neuralDsp?.start(neural);
    else this.neuralDsp?.stop();
    this.binaural?.update(
      this.getEffectiveBinauralConfig(),
      harmony.rootHz,
      shouldAutoTuckBinaural(this.config)
    );

    if (this.musicBusGain) {
      const targetMusicGain = Math.pow(clamp(music.volume, 0, 1), 1.25) * 0.88;
      smoothParam(this.musicBusGain.gain, targetMusicGain, now, rampSec);
    }
  }

  updateConfig(config: AudioMixConfig): void {
    if (this.resolveBackendKind() !== 'legacy') {
      this.updateDspConfig(config);
      return;
    }

    const prevMode = this.config.mode;
    const wasPure = this.isPureMode();
    const prevKeyIndex = this.config.music.keyIndex;
    if (config.masterVolume <= 0) this.chimeVoices.stop();
    const prevMasterVolume = this.config.masterVolume;
    this.config = cloneConfig(config);

    const modeChanged = prevMode !== this.config.mode;
    const isNowPure = this.isPureMode();
    const { music, noise, noiseTone, masterVolume } = this.config;
    this.refreshSessionArc();

    if (!modeChanged && prevKeyIndex !== music.keyIndex) {
      // Explicit Lab key selection locks cleanly to the user's chosen key
      this.userLockedLabKey = true;
      const locked = this.harmonyBrain.lockToLegacyKeyIndex(music.keyIndex);
      const liveChord = this.harmonyBrain.getCurrentChord();
      this.ambientHarmony = { rootHz: locked.rootHz, chordName: liveChord.name };
      this.lofiHarmony = { rootHz: locked.rootHz, chordName: liveChord.name };
    } else if (modeChanged && !isNowPure && this.harmonyMode !== this.config.mode) {
      this.userLockedLabKey = false;
      this.initHarmony();
    }

    if (this.ctx) {
      const now = this.ctx.currentTime;
      this.noiseMixer?.update(noise, this.isPlaying, noiseTone ?? DEFAULT_NOISE_TONE);

      if (this.noiseBusGain) {
        smoothParam(this.noiseBusGain.gain, this.getNoiseBusTargetGain(), now, modeChanged ? 0.16 : 0.06);
      }
      if (this.atmosphereBusGain) {
        smoothParam(
          this.atmosphereBusGain.gain,
          this.getAtmosphereBusTargetGain(),
          now,
          modeChanged ? 0.16 : 0.06
        );
      }

      if (isNowPure) {
        if (!wasPure) this.enterPure(now);
      } else if (wasPure && this.isPlaying) {
        this.clearPureTeardown();
        if (this.musicBusGain) resetParamAutomation(this.musicBusGain.gain, now, 0.0001);
        this.startMusicSubsystems(now, 0.22);
      } else if (modeChanged && this.isPlaying && this.musicBusGain) {
        // Harmonic studio console crossfade between musical modes (cancellable on rapid clicking)
        this.clearModeMorphTimer();
        const targetMusicGain = Math.pow(clamp(music.volume, 0, 1), 1.25) * 0.88;
        const valleyGain = Math.min(targetMusicGain * 0.14, 0.08);
        smoothParam(this.musicBusGain.gain, valleyGain, now, 0.075);

        this.modeMorphTimer = setTimeout(() => {
          this.modeMorphTimer = null;
          if (!this.ctx || !this.isPlaying || this.isPureMode()) return;
          this.applyLiveMusicAndNeuralParams(this.ctx.currentTime, 0.19);
        }, 210);
      } else {
        // If a mode morph is in flight, let its valley commit pick up the latest config;
        // otherwise apply live parameter tweaks immediately.
        if (this.isPlaying && this.modeMorphTimer === null) {
          this.applyLiveMusicAndNeuralParams(now, 0.055);
        }
      }

      if (!this.isPlaying && !isNowPure) {
        this.binaural?.update(
          this.getEffectiveBinauralConfig(),
          this.getActiveHarmony().rootHz,
          shouldAutoTuckBinaural(this.config)
        );
      }

      if (this.mixMasterGain && this.isPlaying) {
        const masterChanged = Math.abs(masterVolume - prevMasterVolume) > 0.001;
        // Preserve the smooth 3-second ease-in unless the user explicitly adjusts master volume
        if (masterChanged || now >= this.easeInUntilTime) {
          this.easeInUntilTime = 0;
          smoothParam(
            this.mixMasterGain.gain,
            this.getMasterTargetGain(masterVolume),
            now,
            0.055
          );
          if (this.noiseMasterGain) {
            smoothParam(
              this.noiseMasterGain.gain,
              this.getNoiseMasterTargetGain(masterVolume),
              now,
              0.055
            );
          }
        }
      }
    }

    this.syncAtmosphereTimer();
    this.emitTelemetry();
  }

  /**
   * Native / WASM: the DSP core owns key locking (WasmDspBackend mirrors the native rule),
   * mode morphs, Pure power-down and all ramps, so the engine only forwards the new mix.
   */
  private updateDspConfig(config: AudioMixConfig): void {
    const wasPure = this.isPureMode();
    const prev = this.config;
    this.config = cloneConfig(config);
    // Same rule as WasmDspBackend / SoneNativeAudioEngine: a key pick locks, a mode change
    // unlocks. Kept here so a key picked before the first Play reaches `start()`.
    if (prev.mode !== this.config.mode) {
      this.userLockedLabKey = false;
    } else if (prev.music.keyIndex !== this.config.music.keyIndex) {
      this.userLockedLabKey = true;
    }
    this.refreshSessionArc();
    const isNowPure = this.isPureMode();

    // Pure mode has no music bus, so a streaming pressing stops (and resumes when leaving Pure).
    if (isNowPure && !wasPure) this.stopPressing(false);
    this.patchDsp({
      ...this.buildMixPatch(),
      ...this.buildArcPatch(),
      ...this.buildPressingPatch(),
    });
    if (wasPure && !isNowPure && this.activePressingId) this.applyActivePressing();

    this.emitTelemetry();
  }

  private refreshSessionArc(): SessionArcState {
    this.sessionArc = computeSessionArc(
      this.config.mode,
      this.config.binaural.beatHz,
      this.sessionArcProgress,
      this.sessionArcDurationSec,
      this.sessionArcSleepDescent
    );
    return this.sessionArc;
  }

  private getEffectiveBinauralConfig(): BinauralConfig {
    if (!this.sessionArc.active) {
      return this.config.binaural;
    }
    return {
      ...this.config.binaural,
      beatHz: this.sessionArc.currentBeatHz,
    };
  }

  /**
   * Drives the non-mutating Brainwave Session Arc (Entry -> Sustain -> Landing, or Bedside Delta Descent).
   * Pass `(null, 0)` when no timed arc is active to restore the user's direct target beatHz.
   */
  setSessionArcProgress(
    progress: number | null,
    totalDurationSec: number,
    sleepDescent = false
  ): void {
    const prev = this.sessionArc;
    this.sessionArcProgress = progress;
    this.sessionArcDurationSec = totalDurationSec;
    this.sessionArcSleepDescent = Boolean(sleepDescent);

    const next = this.refreshSessionArc();
    const beatChanged =
      Math.round(next.currentBeatHz * 10) !== Math.round(prev.currentBeatHz * 10);
    const phaseChanged = next.phase !== prev.phase || next.active !== prev.active;
    const progressChanged = Math.abs(next.progress - prev.progress) >= 0.002;

    if (this.dspBackend) {
      if (phaseChanged || beatChanged || progressChanged) {
        this.patchDsp(this.buildArcPatch());
        this.emitTelemetry();
      }
      return;
    }

    if (
      this.ctx &&
      this.isPlaying &&
      !this.isPureMode() &&
      this.binaural &&
      (beatChanged || phaseChanged)
    ) {
      const harmony = this.getActiveHarmony();
      this.binaural.update(
        this.getEffectiveBinauralConfig(),
        harmony.rootHz,
        shouldAutoTuckBinaural(this.config)
      );
      // Couple 3-band Neural AM gently to the Brainwave Session Arc (clamped inside 4-24 Hz sweet spot)
      if (next.active) {
        const ratio = next.targetBeatHz > 0 ? next.currentBeatHz / next.targetBeatHz : 1;
        const arcNeuralHz = clamp(this.config.neural.modRateHz * ratio, 4, 24);
        this.neuralDsp?.setSessionArcRate(arcNeuralHz);
      } else {
        this.neuralDsp?.setSessionArcRate(null);
      }
    }

    if (phaseChanged || beatChanged || progressChanged) {
      this.emitTelemetry();
    }
  }

  /**
   * Non-destructive master sleep fade-out multiplier (`1` normal -> `0` silent rest).
   * Leaves the user's masterVolume slider untouched so the next session wakes at full volume.
   */
  setSleepFadeGain(multiplier: number, remainingSec = 0, windowSec = 0): void {
    const next = clamp(multiplier, 0, 1);
    if (next === this.sleepFadeMultiplier && remainingSec === this.sleepRemainingSec &&
        windowSec === this.sleepWindowSec) return;
    this.sleepFadeMultiplier = next;
    this.sleepRemainingSec = remainingSec;
    this.sleepWindowSec = windowSec;
    this.patchDsp({ sleepFadeGain: next, sleepRemainingSec: remainingSec, sleepWindowSec: windowSec });
    if (this.ctx && this.sleepFadeGain) {
      smoothParam(this.sleepFadeGain.gain, next, this.ctx.currentTime, 0.35);
    }
    if (this.ctx && this.noiseMasterGain && this.isPlaying) {
      smoothParam(
        this.noiseMasterGain.gain,
        this.getNoiseMasterTargetGain(this.config.masterVolume),
        this.ctx.currentTime,
        0.35
      );
    }
  }

  private applyMasterWarmthFilters(now: number, tau: number): void {
    // Warm (-1): +2.8 dB low warmth (full-range routes only), -4.8 dB silky high roll-off.
    // Crisp (+1): -1.8 dB tidy low end, +3.2 dB open air.
    // Music: speaker routes ('phone' | 'laptop' | 'speakers') NEVER get a low-shelf boost.
    // Spectral noise: every speaker-safe noise route ('auto' included) NEVER gets one.
    const music = computeMasterTiltDb(this.masterWarmthTilt, this.audioOutputRoute, 'music');
    const noise = computeMasterTiltDb(this.masterWarmthTilt, this.audioOutputRoute, 'noise');
    if (this.masterWarmLowShelf && this.masterWarmHighShelf) {
      smoothParam(this.masterWarmLowShelf.gain, music.lowDb, now, tau);
      smoothParam(this.masterWarmHighShelf.gain, music.highDb, now, tau);
    }
    if (this.noiseWarmLowShelf && this.noiseWarmHighShelf) {
      smoothParam(this.noiseWarmLowShelf.gain, noise.lowDb, now, tau);
      smoothParam(this.noiseWarmHighShelf.gain, noise.highDb, now, tau);
    }
    // The noise 3-cap gain includes the noise warm shelf, so Warm never pushes peaks into the knee.
    this.noiseMixer?.setMasterWarmthTilt(this.masterWarmthTilt);
  }

  /**
   * Master Ear-Warmth Tilt (`-1` Warm velvet roll-off .. `0` Neutral .. `+1` Crisp open air).
   */
  setMasterWarmth(tilt: number): void {
    const next = clamp(tilt, -1, 1);
    this.masterWarmthTilt = next;
    this.patchDsp({ masterWarmth: next });
    if (this.ctx) {
      this.applyMasterWarmthFilters(this.ctx.currentTime, 0.07);
    }
  }

  /**
   * Updates the physical audio output route (user choice on Web, or native iOS/macOS detection):
   * - Binaural 'auto' delivery engages speaker-safe isochronic pulses on phone / laptop / speakers.
   * - MasterComfort adapts the music sub-cleanup HPF.
   * - NoiseMixer regenerates brown / pink / white for the route and crossfades over ~1.2 s.
   * - The Warm tilt drops its low-shelf boost on speaker routes.
   */
  setAudioOutputRoute(route: AudioOutputRoute): void {
    if (route === this.audioOutputRoute) return;
    this.audioOutputRoute = route;
    this.patchDsp({ outputRoute: route });
    this.binaural?.setOutputRoute(route);
    this.masterComfort?.setOutputRoute(route);
    this.noiseMixer?.setOutputRoute(route);
    if (this.ctx) this.applyMasterWarmthFilters(this.ctx.currentTime, 0.12);
    this.emitTelemetry();
  }

  /**
   * Instant click-free live A/B bypass toggle for the 3-band Neural AM DSP rack.
   */
  setNeuralBypass(bypassed: boolean): void {
    this.neuralBypass = Boolean(bypassed);
    this.neuralDsp?.setBypass(this.neuralBypass);
    this.patchDsp({ neuralBypass: this.neuralBypass });
  }

  /**
   * Gentle harmonic singing-bowl chime for Pomodoro & countdown transitions.
   * Works smoothly both while audio is playing and while paused.
   */
  triggerChime(kind: ChimeKind = 'focus-end'): void {
    if (this.config.masterVolume <= 0) return;
    const backend = this.resolveBackendKind();
    if (backend === 'native') {
      this.ensureNativeBackend().triggerChime(kind);
      return;
    }
    if (backend === 'wasm') {
      this.triggerWasmChime(kind);
      return;
    }

    let ctx: AudioContext;
    try {
      ctx = this.ensureGraph();
    } catch {
      return;
    }

    if (!this.chimeBus) return;
    this.clearChimeSuspendTimer();

    const playBowl = (): void => {
      if (this.ctx !== ctx || !this.chimeBus) return;
      const now = this.ctx.currentTime + 0.02;
      const chimeLevel = clamp(this.config.masterVolume, 0, 1) * 0.45;
      if (!chimeLevel) return;

      const scheduleTone = (
        baseHz: number,
        startOffset: number,
        duration: number,
        gainScale: number,
        pan: number
      ): void => {
        if (!this.ctx || !this.chimeBus) return;
        const t0 = now + startOffset;

        const partials: readonly { ratio: number; amp: number; decayMul: number }[] = [
          { ratio: 1.0, amp: 0.58, decayMul: 1.0 },
          { ratio: 1.0038, amp: 0.34, decayMul: 0.92 },
          { ratio: 2.0, amp: 0.16, decayMul: 0.65 },
          { ratio: 2.756, amp: 0.075, decayMul: 0.42 },
        ];

        const panner = this.ctx.createStereoPanner();
        panner.pan.setValueAtTime(pan, t0);
        panner.connect(this.chimeBus);

        for (const p of partials) {
          const osc = this.ctx.createOscillator();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(baseHz * p.ratio, t0);

          const env = this.ctx.createGain();
          const peak = chimeLevel * gainScale * p.amp;
          const tail = duration * p.decayMul;

          env.gain.setValueAtTime(0.0001, t0);
          env.gain.linearRampToValueAtTime(peak, t0 + 0.032);
          env.gain.exponentialRampToValueAtTime(0.0001, t0 + tail);

          osc.connect(env);
          env.connect(panner);

          osc.start(t0);
          osc.stop(t0 + tail + 0.08);
          this.chimeVoices.track(osc, () => {
            osc.disconnect();
            env.disconnect();
            if (p.ratio === 1.0) panner.disconnect();
          });
        }
      };

      if (kind === 'break-end') {
        scheduleTone(440, 0, 2.7, 0.85, -0.18);
        scheduleTone(659.25, 0.24, 3.1, 0.78, 0.18);
      } else {
        scheduleTone(528, 0, 3.8, 0.95, 0);
        scheduleTone(264, 0.06, 4.1, 0.48, -0.1);
      }

      this.chimeUntil = Math.max(this.chimeUntil, now + 4.38);
    };

    this.pendingChimes++;
    const complete = (): void => {
      if (this.ctx !== ctx) return;
      this.pendingChimes--;
      if (this.suspendTimer === null) this.suspendIfIdle();
    };
    if (ctx.state !== 'running' || this.suspending === ctx) {
      void this.resumeContext(ctx).then(playBowl).catch(() => {}).finally(complete);
    } else {
      playBowl();
      complete();
    }
  }

  /**
   * WASM chime, also while paused: resumes the context if needed, boots the worklet if it never
   * started (with `isPlaying` from engine state), rings, then `suspendIfIdle()` suspends again
   * after the tail if playback is still paused.
   */
  private triggerWasmChime(kind: ChimeKind): void {
    let ctx: AudioContext;
    try {
      ctx = this.ensureContext();
    } catch {
      return;
    }
    if (!WasmDspBackend.isSupported(ctx)) {
      this.fallBackToLegacy(new Error('AudioWorklet is not available in this context'));
      this.triggerChime(kind);
      return;
    }

    const wasm = this.ensureWasmBackend(ctx);
    this.clearChimeSuspendTimer();
    this.pendingChimes++;
    const complete = (): void => {
      if (this.ctx !== ctx) return;
      this.pendingChimes--;
      if (this.suspendTimer === null) this.suspendIfIdle();
    };

    const ring = async (): Promise<void> => {
      try {
        await this.resumeContext(ctx);
      } catch {
        return;
      }
      try {
        // Resolves at once when the worklet already runs; never hands a chime to a node
        // that has not reported ready.
        await wasm.start(this.buildDspParams());
      } catch (error) {
        if (this.wasmBackend !== wasm || this.ctx !== ctx) return;
        this.fallBackToLegacy(error);
        this.triggerChime(kind);
        return;
      }
      if (this.wasmBackend !== wasm || this.ctx !== ctx) return;
      this.connectPressingInput(wasm);
      wasm.triggerChime(kind);
      this.chimeUntil = Math.max(this.chimeUntil, ctx.currentTime + CHIME_TAIL_SEC);
    };
    void ring().finally(complete);
  }

  /**
   * Returns curated Sone Pressings loaded from `/pressings/manifest.json`.
   * Empty on the native backend: the native host has no pressing input and no AudioContext.
   */
  getPressings(): PressingTrack[] {
    return this.pressingsPlayer?.getTracks() ?? [];
  }

  /**
   * Selects a curated pressing stream by ID (or `null` for built-in generative synths).
   * Falls back seamlessly to built-in synths if offline or unavailable.
   */
  setActivePressing(id: string | null): void {
    this.activePressingId = id;
    this.applyActivePressing();
  }

  private applyActivePressing(): void {
    if (!this.isPlaying || !this.pressingsPlayer || this.isPureMode()) return;
    const id = this.activePressingId;
    if (!id) {
      this.stopPressing(false);
      this.syncPressingSources(true);
      return;
    }

    const player = this.pressingsPlayer;
    const sequence = ++this.pressingSequence;
    this.pressingPending = true;
    this.syncPressingSources(false);
    const play = async (): Promise<void> => {
      const tracks = player.getTracks();
      const available = tracks.length > 0 ? tracks : await player.loadManifest();
      if (sequence !== this.pressingSequence || !this.isPlaying || this.isPureMode()) return;
      const track = available.find((item) => item.id === id);
      const ok = track ? await player.play(track, 0.55) : false;
      if (sequence !== this.pressingSequence || !this.isPlaying || this.isPureMode()) return;
      this.pressingPending = false;
      this.pressingStreaming = ok;
      if (!ok) player.stop(0.35);
      this.syncPressingSources(true);
    };
    void play();
  }

  /** Mutes or restores generative music around a pressing (legacy synths, or the DSP core). */
  private syncPressingSources(notify: boolean): void {
    if (this.wasmBackend) {
      this.patchDsp(this.buildPressingPatch());
      if (notify) this.emitTelemetry();
      return;
    }
    this.syncGenerativeSources();
    if (notify) this.syncHarmonicLockAndNotify();
  }

  private syncGenerativeSources(): void {
    if (!this.ctx || !this.isPlaying || this.isPureMode()) return;
    const { music } = this.config;
    const { ambientGain, lofiGain } = this.getEffectiveSourceMixGains();
    const ambientAudible = ambientGain > 0.01;
    const lofiAudible = lofiGain > 0.01;

    if (ambientAudible) {
      if (!this.ambientSynth) {
        this.ambientSynth = new AmbientSynth(this.ctx, (info) => {
          this.ambientHarmony = info;
          this.syncHarmonicLockAndNotify();
        }, this.sampleLoader!, this.harmonyBrain);
        this.ambientSynth.output.connect(this.musicSumGain!);
      }
      this.ambientSynth.start(music.keyIndex, music.brightness, ambientGain, music.ambientChapter, music.melodyEnabled);
    } else {
      this.ambientSynth?.stop();
    }

    if (lofiAudible) {
      if (!this.lofiSynth) {
        this.lofiSynth = new LofiSynth(this.ctx, (info) => {
          this.lofiHarmony = info;
          this.syncHarmonicLockAndNotify();
        }, this.sampleLoader!, this.harmonyBrain);
        this.lofiSynth.output.connect(this.musicSumGain!);
      }
      this.lofiSynth.start(music.keyIndex, music.bpm, music.brightness, lofiGain, {
        drumsEnabled: music.drumsEnabled,
        lofiGroove: music.lofiGroove,
        lofiTimbre: music.lofiTimbre,
        melodyEnabled: music.melodyEnabled,
      });
    } else {
      this.lofiSynth?.stop();
    }
    this.syncMusicClock(ambientAudible || lofiAudible);
    this.syncSampleDemand();
  }

  /**
   * Plays an ultra-quiet (-26 dB to -22 dB) tactile pen-and-paper micro-foley cue.
   * Safe no-op when AudioContext is not running (never wakes suspended contexts unexpectedly).
   */
  playUiFoley(kind: UiFoleyKind): void {
    if (this.nativeBackend || this.wasmBackend) {
      if (!this.isPlaying) return;
      if (this.wasmBackend && this.ctx?.state !== 'running') return;
      this.dspBackend?.triggerFoley(kind);
      return;
    }
    if (!this.ctx || this.ctx.state !== 'running' || !this.chimeBus) return;
    synthUiFoley(this.ctx, this.chimeBus, kind, this.config.masterVolume, this.chimeVoices);
  }

  /**
   * Silky `>>` skip crossfade: dips musicBusGain over 140 ms -> swaps variation -> blooms back
   * over 260 ms while keeping Velvet Binaural Beats and Atmosphere 100% uninterrupted.
   */
  nextVariation(): void {
    if (this.isPureMode()) return;
    if (this.dspBackend) {
      // The DSP core runs its own dip -> swap -> bloom skip crossfade.
      this.dspBackend.nextVariation();
      this.emitTelemetry();
      return;
    }
    this.clearSkipTimer();

    if (this.ctx && this.isPlaying && this.musicBusGain) {
      const now = this.ctx.currentTime;
      const gainParam = this.musicBusGain.gain;
      const targetMusicGain =
        Math.pow(clamp(this.config.music.volume, 0, 1), 1.25) * 0.88;
      const dipLevel = targetMusicGain * 0.06;

      resetParamAutomation(gainParam, now);
      gainParam.linearRampToValueAtTime(dipLevel, now + 0.14);

      this.skipTimer = setTimeout(() => {
        this.skipTimer = null;
        this.harmonyBrain.jumpToFreshWorld(this.config.mode);
        this.ambientSynth?.nextVariation();
        this.lofiSynth?.nextVariation();
        this.syncSampleDemand();
        if (this.ctx && this.isPlaying && this.musicBusGain) {
          const swapNow = this.ctx.currentTime;
          const bloomTarget =
            Math.pow(clamp(this.config.music.volume, 0, 1), 1.25) * 0.88;
          resetParamAutomation(this.musicBusGain.gain, swapNow);
          this.musicBusGain.gain.linearRampToValueAtTime(bloomTarget, swapNow + 0.26);
        }
        this.emitTelemetry();
      }, 140);
      return;
    }

    this.harmonyBrain.jumpToFreshWorld(this.config.mode);
    this.ambientSynth?.nextVariation();
    this.lofiSynth?.nextVariation();
    this.emitTelemetry();
  }

  /** Binaural ear frequencies derived from config (before a live binaural voice reports state). */
  private estimateBinauralState(
    rootHz: number
  ): Pick<
    AudioTelemetry,
    'leftEarHz' | 'rightEarHz' | 'activeCarrierHz' | 'activeBeatHz' | 'activeDeliveryMode'
  > {
    const effectiveBeat = this.sessionArc.active
      ? this.sessionArc.currentBeatHz
      : this.config.binaural.beatHz;
    const activeBeatHz = clamp(effectiveBeat, 1, 45);
    const activeCarrierHz = this.config.binaural.harmonicLock
      ? computeHarmonicCarrierHz(rootHz, 140, 240)
      : clamp(this.config.binaural.carrierHz, 100, 350);
    const deliverySetting = this.config.binaural.deliveryMode ?? 'auto';
    const activeDeliveryMode =
      deliverySetting === 'binaural' || deliverySetting === 'isochronic'
        ? deliverySetting
        : isSpeakerOutputRoute(this.audioOutputRoute)
          ? 'isochronic'
          : 'binaural';
    const isochronic = activeDeliveryMode === 'isochronic';
    return {
      leftEarHz: isochronic ? activeCarrierHz : Math.max(40, activeCarrierHz - activeBeatHz * 0.5),
      rightEarHz: isochronic ? activeCarrierHz : activeCarrierHz + activeBeatHz * 0.5,
      activeCarrierHz,
      activeBeatHz,
      activeDeliveryMode,
    };
  }

  getTelemetry(): AudioTelemetry {
    const backend = this.resolveBackendKind();
    if (backend !== 'legacy') {
      return this.getDspTelemetry(backend);
    }

    const harmony = this.getActiveHarmony();
    const binaural = this.binaural?.getState() ?? this.estimateBinauralState(harmony.rootHz);

    return {
      isPlaying: this.isPlaying,
      leftEarHz: binaural.leftEarHz,
      rightEarHz: binaural.rightEarHz,
      activeCarrierHz: binaural.activeCarrierHz,
      activeBeatHz: binaural.activeBeatHz,
      activeDeliveryMode: binaural.activeDeliveryMode,
      audioOutputRoute: this.audioOutputRoute,
      musicalRootHz: harmony.rootHz,
      currentChordName: harmony.chordName,
      sampleKitLoaded: this.sampleLoader?.isLoaded() ?? false,
      macroPhaseLabel: this.macroPhaseLabel,
      engineBackend: 'legacy',
      sessionArc: { ...this.sessionArc },
      leftAnalyser: this.leftAnalyser,
      rightAnalyser: this.rightAnalyser,
      masterAnalyser: this.masterAnalyser,
    };
  }

  /**
   * DSP core telemetry merged with engine state: playback state, route and Session Arc come from
   * the engine (they are what the UI asked for); harmony and ear frequencies from the DSP core.
   */
  private getDspTelemetry(backend: EngineBackendKind): AudioTelemetry {
    const dsp = this.dspBackend;
    const t: DspTelemetry | null = dsp?.getTelemetry() ?? null;
    const pressing = this.pressingStreaming ? this.pressingsPlayer?.getActiveTrack() : null;
    // Config-derived harmony until the DSP core reports its own.
    const harmony = this.getActiveHarmony();
    const rootHz =
      pressing?.rootHz ?? (t && t.musicalRootHz > 0 ? t.musicalRootHz : harmony.rootHz);
    const binaural = this.isPlaying && t ? t : this.estimateBinauralState(rootHz);

    return {
      isPlaying: this.isPlaying,
      leftEarHz: binaural.leftEarHz,
      rightEarHz: binaural.rightEarHz,
      activeCarrierHz: binaural.activeCarrierHz,
      activeBeatHz: binaural.activeBeatHz,
      activeDeliveryMode: binaural.activeDeliveryMode,
      audioOutputRoute: this.audioOutputRoute,
      musicalRootHz: rootHz,
      currentChordName: pressing?.title ?? (t?.chordName || harmony.chordName),
      keyLabel: t?.keyLabel || undefined,
      modalFamily: t?.modalFamily || undefined,
      sampleKitLoaded: t?.sampleKitLoaded ?? false,
      macroPhaseLabel: t?.macroPhaseLabel || this.macroPhaseLabel,
      engineBackend: backend,
      sessionArc: { ...this.sessionArc },
      leftAnalyser: dsp?.scope.leftAnalyser ?? null,
      rightAnalyser: dsp?.scope.rightAnalyser ?? null,
      masterAnalyser: dsp?.scope.masterAnalyser ?? null,
    };
  }

  subscribeTelemetry(cb: (t: AudioTelemetry) => void): () => void {
    // Register the state callback before the page announces readiness to Swift.
    if (this.resolveBackendKind() === 'native') this.ensureNativeBackend();
    this.telemetrySubscribers.add(cb);
    cb(this.getTelemetry());
    return () => {
      this.telemetrySubscribers.delete(cb);
    };
  }

  subscribeKeepAliveLoop(cb: () => void): () => void {
    this.keepAliveLoopSubscribers.add(cb);
    return () => {
      this.keepAliveLoopSubscribers.delete(cb);
    };
  }

  private emitTelemetry(): void {
    if (this.telemetrySubscribers.size === 0) return;
    this.publishTelemetry(this.getTelemetry());
  }

  private publishTelemetry(snapshot: AudioTelemetry): void {
    this.lastTelemetryKey = telemetryKey(snapshot);
    for (const cb of this.telemetrySubscribers) {
      cb(snapshot);
    }
  }

  dispose(): void {
    if (this.nativeBackend) {
      // NativeBridgeBackend.dispose() alone leaves native playback running.
      this.nativeBackend.updateConfig({ isPlaying: false });
      this.nativeBackend.dispose();
      this.nativeBackend = null;
    }
    this.disposeWasmBackend();
    this.clearDspSubscriptions();

    this.startSequence++;
    this.pressingSequence++;
    this.wantsPlayback = false;
    this.isPlaying = false;
    this.generativeScheduling = false;
    this.harmonyMode = null;
    this.upcomingAmbientChapter = undefined;
    this.easeInUntilTime = 0;
    this.sessionArcProgress = null;
    this.sessionArcDurationSec = 0;
    this.refreshSessionArc();
    this.clearSuspendTimer();
    this.clearNativeRetry();
    this.clearChimeSuspendTimer();
    this.clearModeMorphTimer();
    this.clearPureTeardown();
    this.clearSkipTimer();
    this.syncAtmosphereTimer();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }
    this.chimeVoices.stop();
    this.chimeUntil = 0;
    this.pendingChimes = 0;

    this.clock?.dispose();
    this.clock = null;

    this.pressingsPlayer?.dispose();
    this.pressingsPlayer = null;
    this.activePressingId = null;
    this.pressingStreaming = false;
    this.pressingPending = false;

    this.sampleLoader?.dispose();
    this.sampleLoader = null;

    this.binaural?.dispose();
    this.binaural = null;

    this.neuralDsp?.dispose();
    this.neuralDsp = null;

    this.noiseMixer?.dispose();
    this.noiseMixer = null;

    this.ambientSynth?.dispose();
    this.ambientSynth = null;

    this.lofiSynth?.dispose();
    this.lofiSynth = null;

    this.musicSumGain?.disconnect();
    this.musicBusGain?.disconnect();
    this.noiseBusGain?.disconnect();
    this.atmosphereBusGain?.disconnect();
    this.noiseMasterGain?.disconnect();
    this.noiseWarmLowShelf?.disconnect();
    this.noiseWarmHighShelf?.disconnect();
    this.mixMasterGain?.disconnect();
    this.sleepFadeGain?.disconnect();
    this.masterWarmLowShelf?.disconnect();
    this.masterWarmHighShelf?.disconnect();
    this.masterComfort?.dispose();
    this.chimeBus?.disconnect();
    this.limiter?.disconnect();
    this.safetyCeiling?.disconnect();
    this.stereoSplitter?.disconnect();
    this.leftAnalyser?.disconnect();
    this.rightAnalyser?.disconnect();
    this.masterAnalyser?.disconnect();

    this.musicSumGain = null;
    this.musicBusGain = null;
    this.noiseBusGain = null;
    this.atmosphereBusGain = null;
    this.noiseMasterGain = null;
    this.noiseWarmLowShelf = null;
    this.noiseWarmHighShelf = null;
    this.mixMasterGain = null;
    this.sleepFadeGain = null;
    this.masterWarmLowShelf = null;
    this.masterWarmHighShelf = null;
    this.masterComfort = null;
    this.chimeBus = null;
    this.limiter = null;
    this.safetyCeiling = null;
    this.stereoSplitter = null;
    this.leftAnalyser = null;
    this.rightAnalyser = null;
    this.masterAnalyser = null;

    if (this.keepAliveAudio) {
      try {
        this.ignoreKeepAlivePauseUntil = performance.now() + 300;
        this.keepAliveAudio.removeEventListener('pause', this.handleKeepAlivePause);
        this.keepAliveAudio.removeEventListener('play', this.handleKeepAlivePlay);
        this.keepAliveAudio.removeEventListener('ended', this.handleKeepAliveEnded);
        this.keepAliveAudio.pause();
        this.keepAliveAudio.removeAttribute('src');
        this.keepAliveAudio.load();
      } catch {
        // Ignore
      }
      this.keepAliveAudio = null;
    }
    if (this.keepAliveBlobUrl) {
      URL.revokeObjectURL(this.keepAliveBlobUrl);
      this.keepAliveBlobUrl = null;
    }

    if (this.ctx) {
      const ctx = this.ctx;
      ctx.removeEventListener('statechange', this.handleCtxStateChange);
      this.ctx = null;
      this.suspending = null;
      void ctx.close();
    }

    this.emitTelemetry();
    this.telemetrySubscribers.clear();
    this.keepAliveLoopSubscribers.clear();
  }
}

export const audioEngine = new OpenBrainAudioEngine();
