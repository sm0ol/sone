import {
  ATMOSPHERE_KEYS,
  DEFAULT_NOISE_TONE,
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
import { isIOSNativeApp } from '../native/macBridge';
import { AmbientSynth, type HarmonyInfo } from './ambientSynth';
import { BinauralEngine } from './binaural';
import { SchedulerClock } from './clockWorker';
import { GenerativeHarmonyEngine } from './generativeHarmony';
import { LofiSynth } from './lofiSynth';
import { MasterComfortStage } from './masterComfort';
import { NeuralDspRack } from './neuralDsp';
import { NoiseMixer } from './noiseMixer';
import { PressingsPlayer } from './pressingsPlayer';
import { SampleLoader } from './sampleLoader';
import { computeSessionArc } from './sessionArc';
import { playUiFoley as synthUiFoley } from './uiFoley';
import {
  clamp,
  computeHarmonicCarrierHz,
  getKeyDefinition,
  smoothParam,
} from './utils';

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

const TOTAL_MACRO_CYCLE_SEC = MACRO_ARCS.reduce((acc, p) => acc + p.durationSec, 0);

function createAudioContext(): AudioContext {
  const win = window as WebkitAudioWindow;
  const Ctor = window.AudioContext ?? win.webkitAudioContext;
  if (!Ctor) {
    throw new Error('Web Audio API is not supported in this browser.');
  }
  try {
    return new Ctor({ latencyHint: 'interactive' });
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
    },
    binaural: {
      ...config.binaural,
      toneStyle: config.binaural.toneStyle ?? 'velvet',
      deliveryMode: config.binaural.deliveryMode ?? 'auto',
    },
    neural: { ...config.neural },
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
 * Pure-browser Web Audio synthesis, micro-sample & DSP master engine for OpenBrain (v2).
 *
 * Signal Topology (100% stereo, zero mono downmix, zero clipping):
 * - AmbientSynth + LofiSynth (hybrid SampleLoader + synth fallback) -> musicSum
 *   -> NeuralDspRack (3-band LR4 250 Hz – 4.5 kHz attention-band AM + A/B bypass) -> musicBusGain -> mixMasterGain
 * - NoiseMixer (Brown / Pink / Rain / Vinyl) -> noiseBusGain -> mixMasterGain
 * - BinauralEngine (True stereo L/R ChannelMerger + Velvet Comfort Mode) -> mixMasterGain (0% L/R bleed)
 * - Singing-Bowl Chimes -> chimeBus -> limiter
 * - mixMasterGain + chimeBus -> DynamicsCompressorNode (master safety limiter) -> AudioContext.destination
 * - limiter (side-branch taps) -> masterAnalyser & ChannelSplitter(2) -> leftAnalyser / rightAnalyser
 */
export class OpenBrainAudioEngine {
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
  private mixMasterGain: GainNode | null = null;
  private sleepFadeGain: GainNode | null = null;
  private masterWarmLowShelf: BiquadFilterNode | null = null;
  private masterWarmHighShelf: BiquadFilterNode | null = null;
  private masterComfort: MasterComfortStage | null = null;
  private chimeBus: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private stereoSplitter: ChannelSplitterNode | null = null;
  private leftAnalyser: AnalyserNode | null = null;
  private rightAnalyser: AnalyserNode | null = null;
  private masterAnalyser: AnalyserNode | null = null;

  private config: AudioMixConfig = cloneConfig(MODE_PRESETS.focus);
  private isPlaying = false;
  private neuralBypass = false;
  private masterWarmthTilt = 0; // -1 (Warm) .. 0 (Neutral) .. +1 (Crisp)
  private sleepFadeMultiplier = 1; // 1.0 normal .. 0.0 silent sleep fade-out
  private audioOutputRoute: AudioOutputRoute = 'headphones';
  private activePressingId: string | null = null;
  private pressingStreaming = false;
  private startSequence = 0;
  private suspendTimer: ReturnType<typeof setTimeout> | null = null;
  private skipTimer: ReturnType<typeof setTimeout> | null = null;
  private modeMorphTimer: ReturnType<typeof setTimeout> | null = null;
  private pureMeanderTimer: ReturnType<typeof setInterval> | null = null;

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

  private readonly handleCtxStateChange = (): void => {
    if (!this.ctx) return;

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
      void this.ctx.resume().catch(() => {
        // Ignore transient interruption resume errors until iOS restores audio focus
      });
    }
  };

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
    if (this.isPlaying) {
      this.stop();
    }
  };

  private readonly handleKeepAlivePlay = (): void => {
    if (performance.now() < this.ignoreKeepAlivePlayUntil) return;
    if (!this.isPlaying) {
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
        void keepAlive.play().catch(() => {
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
      src.onended = () => {
        src.disconnect();
      };
    } catch {
      // Ignore if context is not ready
    }
  }

  private ensureGraph(): AudioContext {
    if (this.ctx) {
      return this.ctx;
    }

    const ctx = createAudioContext();
    ctx.addEventListener('statechange', this.handleCtxStateChange);
    this.ctx = ctx;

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

    const mixMasterGain = ctx.createGain();
    mixMasterGain.gain.value = 0;
    mixMasterGain.channelCount = 2;
    mixMasterGain.channelCountMode = 'explicit';

    const chimeBus = ctx.createGain();
    chimeBus.gain.value = 0.7;
    chimeBus.channelCount = 2;
    chimeBus.channelCountMode = 'explicit';

    // Stereo-linked master safety limiter (prevents digital clipping without L/R crosstalk)
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -1.5;
    limiter.knee.value = 4;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.14;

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
    void sampleLoader.load(() => {
      this.emitTelemetry();
    });

    // Sone Pressings curated audio stream player (routes through musicSumGain -> Neural DSP -> mixMasterGain)
    const pressingsPlayer = new PressingsPlayer(ctx);
    void pressingsPlayer.loadManifest();

    // Instantiate sub-engines
    const binaural = new BinauralEngine(ctx);
    binaural.setOutputRoute(this.audioOutputRoute);
    const neuralDsp = new NeuralDspRack(ctx);
    neuralDsp.setBypass(this.neuralBypass);

    // Master Ear-Warmth Tilt (Baxandall-style dual shelf) + 8-hour Psychoacoustic Comfort Stage + Sleep Fade
    const sleepFadeGain = ctx.createGain();
    sleepFadeGain.gain.value = this.sleepFadeMultiplier;

    const masterWarmLowShelf = ctx.createBiquadFilter();
    masterWarmLowShelf.type = 'lowshelf';
    masterWarmLowShelf.frequency.value = 220;

    const masterWarmHighShelf = ctx.createBiquadFilter();
    masterWarmHighShelf.type = 'highshelf';
    masterWarmHighShelf.frequency.value = 3800;

    const masterComfort = new MasterComfortStage(ctx);
    masterComfort.setSessionAgeSeconds(this.sessionPlayAgeSec);

    const noiseMixer = new NoiseMixer(ctx);
    const ambientSynth = new AmbientSynth(
      ctx,
      (info) => {
        this.ambientHarmony = info;
        this.syncHarmonicLockAndNotify();
      },
      sampleLoader,
      this.harmonyBrain
    );
    const lofiSynth = new LofiSynth(
      ctx,
      (info) => {
        this.lofiHarmony = info;
        this.syncHarmonicLockAndNotify();
      },
      sampleLoader,
      this.harmonyBrain
    );

    // Wire Music + Pressings -> 3-Band Neural AM Rack -> musicBusGain -> mixMasterGain
    ambientSynth.output.connect(musicSumGain);
    lofiSynth.output.connect(musicSumGain);
    pressingsPlayer.output.connect(musicSumGain);
    musicSumGain.connect(neuralDsp.input);
    neuralDsp.output.connect(musicBusGain);
    musicBusGain.connect(mixMasterGain);

    // Wire Procedural Noise -> noiseBusGain -> mixMasterGain
    noiseMixer.output.connect(noiseBusGain);
    noiseBusGain.connect(mixMasterGain);

    // Wire True-Stereo Binaural Engine directly to mixMasterGain (zero bleed!)
    binaural.output.connect(mixMasterGain);

    // Wire mixMasterGain -> sleepFadeGain -> Ear-Warmth Tilt -> MasterComfortStage -> Safety Limiter -> Destination
    mixMasterGain.connect(sleepFadeGain);
    sleepFadeGain.connect(masterWarmLowShelf);
    masterWarmLowShelf.connect(masterWarmHighShelf);
    masterWarmHighShelf.connect(masterComfort.input);
    masterComfort.output.connect(limiter);
    chimeBus.connect(limiter);
    limiter.connect(ctx.destination);

    // Side-branch telemetry analysers
    limiter.connect(masterAnalyser);
    limiter.connect(stereoSplitter);
    stereoSplitter.connect(leftAnalyser, 0);
    stereoSplitter.connect(rightAnalyser, 1);

    this.musicSumGain = musicSumGain;
    this.musicBusGain = musicBusGain;
    this.noiseBusGain = noiseBusGain;
    this.mixMasterGain = mixMasterGain;
    this.sleepFadeGain = sleepFadeGain;
    this.masterWarmLowShelf = masterWarmLowShelf;
    this.masterWarmHighShelf = masterWarmHighShelf;
    this.masterComfort = masterComfort;
    this.chimeBus = chimeBus;
    this.limiter = limiter;
    this.stereoSplitter = stereoSplitter;
    this.leftAnalyser = leftAnalyser;
    this.rightAnalyser = rightAnalyser;
    this.masterAnalyser = masterAnalyser;

    this.applyMasterWarmthFilters(ctx.currentTime, 0.01);

    this.sampleLoader = sampleLoader;
    this.pressingsPlayer = pressingsPlayer;
    this.binaural = binaural;
    this.neuralDsp = neuralDsp;
    this.noiseMixer = noiseMixer;
    this.ambientSynth = ambientSynth;
    this.lofiSynth = lofiSynth;

    this.clock = new SchedulerClock(25);

    return ctx;
  }

  private clearSuspendTimer(): void {
    if (this.suspendTimer !== null) {
      clearTimeout(this.suspendTimer);
      this.suspendTimer = null;
    }
  }

  private syncPureMeanderTimer(): void {
    const shouldRun = this.isPlaying && this.isPureMode();
    if (shouldRun) {
      if (this.pureMeanderTimer === null) {
        this.pureMeanderTimer = setInterval(() => {
          if (!this.isPlaying || !this.isPureMode()) {
            return;
          }
          this.macroElapsedSec =
            (this.macroElapsedSec + 0.45) % TOTAL_MACRO_CYCLE_SEC;
          this.sessionPlayAgeSec += 0.45;
          this.noiseMixer?.stepMeander(this.macroElapsedSec);
          this.noiseMixer?.tickEvents();
          this.masterComfort?.setSessionAgeSeconds(this.sessionPlayAgeSec);
        }, 450);
      }
    } else if (this.pureMeanderTimer !== null) {
      clearInterval(this.pureMeanderTimer);
      this.pureMeanderTimer = null;
    }
  }

  private clearSkipTimer(): void {
    if (this.skipTimer !== null) {
      clearTimeout(this.skipTimer);
      this.skipTimer = null;
    }
  }

  private getEffectiveSourceMixGains(): { ambientGain: number; lofiGain: number } {
    if (this.pressingStreaming) {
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
    if (nowMs - this.lastMacroApplyMs < 500) {
      return;
    }
    this.lastMacroApplyMs = nowMs;
    this.masterComfort?.setSessionAgeSeconds(this.sessionPlayAgeSec);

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
    this.noiseMixer?.stepMeander(this.macroElapsedSec);
    this.binaural?.stepEvolution(this.sessionPlayAgeSec);
    this.neuralDsp?.stepEvolution(this.sessionPlayAgeSec);

    if (current.label !== this.macroPhaseLabel) {
      this.macroPhaseLabel = current.label;
      // Rotate AmbientSynth smoothly through its 5 Sonic Chapters (including Felt Piano!)
      const chapterByPhase = [0, 4, 3, 1]; // Settling->Cloud, Deep Flow->Felt Piano, Open Drift->Crystalline, Warm Sustain->Fifths
      this.ambientSynth?.setChapter(chapterByPhase[phaseIndex] ?? phaseIndex);
      this.emitTelemetry();
    }
  }

  private isPureMode(): boolean {
    return this.config.mode === 'pure';
  }

  private getNoiseBusTargetGain(): number {
    return this.isPureMode() ? 2.25 : 1.15;
  }

  private getMasterTargetGain(masterVolume: number): number {
    return Math.pow(clamp(masterVolume, 0, 1), 1.15) * 1.35;
  }

  private startMusicSubsystems(now: number): void {
    const { music, neural } = this.config;
    const { ambientGain, lofiGain } = this.getEffectiveSourceMixGains();

    // Fresh 12-key circadian session acoustic identity (honors Lab key lock if user explicitly chose one)
    const keyCtx = this.harmonyBrain.initSession({
      mode: this.config.mode,
      fallbackKeyIndex: music.keyIndex,
      lockToFallbackKey: this.userLockedLabKey,
    });
    const openingChord = this.harmonyBrain.getCurrentChord();
    this.ambientHarmony = { rootHz: keyCtx.rootHz, chordName: openingChord.name };
    this.lofiHarmony = { rootHz: keyCtx.rootHz, chordName: openingChord.name };
    const harmony = this.getActiveHarmony();

    this.ambientSynth?.start(
      music.keyIndex,
      music.brightness,
      ambientGain,
      music.ambientChapter,
      music.melodyEnabled
    );
    this.lofiSynth?.start(music.keyIndex, music.bpm, music.brightness, lofiGain, {
      drumsEnabled: music.drumsEnabled,
      lofiGroove: music.lofiGroove,
      lofiTimbre: music.lofiTimbre,
      melodyEnabled: music.melodyEnabled,
    });
    this.neuralDsp?.start(neural);
    this.neuralDsp?.setBypass(this.neuralBypass);
    this.binaural?.start(
      this.getEffectiveBinauralConfig(),
      harmony.rootHz,
      shouldAutoTuckBinaural(this.config)
    );

    if (this.activePressingId) {
      this.applyActivePressing();
    }

    if (this.musicBusGain) {
      smoothParam(
        this.musicBusGain.gain,
        Math.pow(clamp(music.volume, 0, 1), 1.25) * 0.88,
        now,
        0.06
      );
    }

    // Prime Macro-Director immediately on start
    this.lastMacroTickMs = performance.now();
    this.lastMacroApplyMs = 0;
    this.stepMacroDirector(this.lastMacroTickMs);

    this.clock?.start(() => {
      if (!this.isPlaying || this.isPureMode()) return;
      const gains = this.getEffectiveSourceMixGains();
      const lofiAudible = gains.lofiGain > 0.01;
      // In Hybrid mode, LofiSynth drives the shared Markov chord bar clock and AmbientSynth follows seamlessly
      this.ambientSynth?.tick(gains.ambientGain > 0.01, lofiAudible);
      this.lofiSynth?.tick(lofiAudible);
      this.noiseMixer?.tickEvents();
      this.stepMacroDirector(performance.now());
    });
  }

  private stopMusicSubsystems(now: number): void {
    this.clearSkipTimer();
    this.syncPureMeanderTimer();
    this.clock?.stop();
    this.lastMacroTickMs = 0;
    this.pressingStreaming = false;
    this.pressingsPlayer?.stop(0.22);
    this.ambientSynth?.stop();
    this.lofiSynth?.stop();
    this.binaural?.stop();
    this.neuralDsp?.stop();
    if (this.musicBusGain) {
      smoothParam(this.musicBusGain.gain, 0, now, 0.045);
    }
  }

  async start(config: AudioMixConfig): Promise<void> {
    this.config = cloneConfig(config);
    const seq = ++this.startSequence;
    this.clearSuspendTimer();

    // Execute ALL iOS/mobile audio unlock actions synchronously inside the user gesture before any await!
    this.primeMobileAudioSession();

    const ctx = this.ensureGraph();
    this.fireSilentUnlockPulse(ctx);
    const resumePromise = ctx.state !== 'running' ? ctx.resume() : Promise.resolve();
    await resumePromise;

    // On native iOS (especially waking from a Home Screen widget while another audio app is active),
    // AudioContext may briefly remain suspended/interrupted on the first tick; retry once cleanly.
    if (
      isIOSNativeApp() &&
      seq === this.startSequence &&
      this.ctx &&
      (ctx.state as AudioContextState) !== 'running'
    ) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 160);
      });
      if (
        seq === this.startSequence &&
        this.ctx &&
        (ctx.state as AudioContextState) !== 'running'
      ) {
        try {
          await ctx.resume();
        } catch {
          // Handled below by state check
        }
      }
    }

    // Abort if stop() or dispose() or a newer start() ran while awaiting resume()
    if (seq !== this.startSequence || !this.ctx) {
      return;
    }

    // Never claim isPlaying = true if iOS kept AudioContext suspended (keeps UI 100% honest)
    if (isIOSNativeApp() && (ctx.state as AudioContextState) !== 'running') {
      this.isPlaying = false;
      this.emitTelemetry();
      return;
    }

    this.isPlaying = true;
    const now = ctx.currentTime;
    const { noise, noiseTone, masterVolume } = this.config;
    this.sleepFadeMultiplier = 1;
    if (this.sleepFadeGain) {
      this.sleepFadeGain.gain.cancelScheduledValues(now);
      this.sleepFadeGain.gain.setValueAtTime(1, now);
    }
    this.refreshSessionArc();

    this.noiseMixer?.start(noise, noiseTone ?? DEFAULT_NOISE_TONE);

    if (this.noiseBusGain) {
      smoothParam(this.noiseBusGain.gain, this.getNoiseBusTargetGain(), now, 0.06);
    }

    if (this.isPureMode()) {
      // True Pure mode power-down: zero music/binaural/neural/clock activity overnight
      this.stopMusicSubsystems(now);
    } else {
      this.startMusicSubsystems(now);
    }
    this.syncPureMeanderTimer();

    // Gentle 3-second ease-in glide when pressing Play instead of abrupt start
    if (this.mixMasterGain) {
      const targetMaster = this.getMasterTargetGain(masterVolume);
      this.mixMasterGain.gain.cancelScheduledValues(now);
      this.mixMasterGain.gain.setValueAtTime(this.mixMasterGain.gain.value, now);
      this.mixMasterGain.gain.setTargetAtTime(targetMaster, now, 0.85);
      this.easeInUntilTime = now + 3.0;
    }

    this.emitTelemetry();
  }

  stop(): void {
    this.startSequence++;
    this.isPlaying = false;
    this.easeInUntilTime = 0;
    this.lastMacroTickMs = 0;
    this.clearSkipTimer();
    this.syncPureMeanderTimer();
    this.clock?.stop();
    this.pressingStreaming = false;
    this.pressingsPlayer?.stop(0.22);

    if (this.keepAliveAudio) {
      try {
        this.ignoreKeepAlivePauseUntil = performance.now() + 300;
        this.keepAliveAudio.pause();
      } catch {
        // Ignore
      }
    }

    if (this.ctx && this.mixMasterGain) {
      const now = this.ctx.currentTime;
      const isBackgrounded = typeof document !== 'undefined' && document.hidden;

      this.mixMasterGain.gain.cancelScheduledValues(now);
      this.clearSuspendTimer();
      this.clearModeMorphTimer();

      if (isBackgrounded) {
        // On a locked phone / backgrounded iOS PWA, setTimeout is throttled — silence & suspend immediately
        this.mixMasterGain.gain.setValueAtTime(0, now);
        this.binaural?.stop();
        this.neuralDsp?.stop();
        this.noiseMixer?.stop();
        this.ambientSynth?.stop();
        this.lofiSynth?.stop();
        if (this.ctx.state === 'running') {
          void this.ctx.suspend().catch(() => {
            // Ignore
          });
        }
      } else {
        this.mixMasterGain.gain.setValueAtTime(this.mixMasterGain.gain.value, now);
        smoothParam(this.mixMasterGain.gain, 0, now, 0.05);
        this.binaural?.stop();
        this.neuralDsp?.stop();
        this.noiseMixer?.stop();
        this.ambientSynth?.stop();
        this.lofiSynth?.stop();

        // Suspend AudioContext cleanly after fade completes to conserve CPU/battery
        this.suspendTimer = setTimeout(() => {
          this.suspendTimer = null;
          if (!this.isPlaying && this.ctx && this.ctx.state === 'running') {
            void this.ctx.suspend();
          }
        }, 240);
      }
    }

    this.emitTelemetry();
  }

  private clearModeMorphTimer(): void {
    if (this.modeMorphTimer !== null) {
      clearTimeout(this.modeMorphTimer);
      this.modeMorphTimer = null;
    }
  }

  private applyLiveMusicAndNeuralParams(now: number, rampSec: number): void {
    const { music, neural } = this.config;
    const { ambientGain, lofiGain } = this.getEffectiveSourceMixGains();
    const harmony = this.getActiveHarmony();

    this.ambientSynth?.update(
      music.keyIndex,
      music.brightness,
      ambientGain,
      music.ambientChapter,
      music.melodyEnabled
    );
    this.lofiSynth?.update(music.keyIndex, music.bpm, music.brightness, lofiGain, {
      drumsEnabled: music.drumsEnabled,
      lofiGroove: music.lofiGroove,
      lofiTimbre: music.lofiTimbre,
      melodyEnabled: music.melodyEnabled,
    });
    this.neuralDsp?.update(neural);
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
    const prevMode = this.config.mode;
    const wasPure = this.isPureMode();
    const prevKeyIndex = this.config.music.keyIndex;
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
    } else if (modeChanged && !isNowPure) {
      // Switching mental modes wakes a fresh harmonically appropriate 12-key circadian world
      this.userLockedLabKey = false;
      const fresh = this.harmonyBrain.initSession({
        mode: this.config.mode,
        fallbackKeyIndex: music.keyIndex,
        lockToFallbackKey: false,
      });
      const liveChord = this.harmonyBrain.getCurrentChord();
      this.ambientHarmony = { rootHz: fresh.rootHz, chordName: liveChord.name };
      this.lofiHarmony = { rootHz: fresh.rootHz, chordName: liveChord.name };
    }

    if (this.ctx) {
      const now = this.ctx.currentTime;
      this.noiseMixer?.update(noise, this.isPlaying, noiseTone ?? DEFAULT_NOISE_TONE);

      if (this.noiseBusGain) {
        smoothParam(this.noiseBusGain.gain, this.getNoiseBusTargetGain(), now, modeChanged ? 0.16 : 0.06);
      }

      if (isNowPure) {
        this.clearModeMorphTimer();
        if (!wasPure) {
          if (this.isPlaying && this.musicBusGain) {
            // Gracefully dissolve music into atmosphere before stopping music synths
            smoothParam(this.musicBusGain.gain, 0, now, 0.12);
            this.binaural?.stop();
            this.modeMorphTimer = setTimeout(() => {
              this.modeMorphTimer = null;
              if (this.ctx && this.isPureMode()) {
                this.stopMusicSubsystems(this.ctx.currentTime);
              }
            }, 340);
          } else {
            this.stopMusicSubsystems(now);
          }
        }
      } else if (wasPure && this.isPlaying) {
        // Switching from Pure into a music mode while playing: gently bloom music in
        this.clearModeMorphTimer();
        if (this.musicBusGain) {
          this.musicBusGain.gain.cancelScheduledValues(now);
          this.musicBusGain.gain.setValueAtTime(0.0001, now);
        }
        this.startMusicSubsystems(now);
        if (this.musicBusGain) {
          const targetMusicGain = Math.pow(clamp(music.volume, 0, 1), 1.25) * 0.88;
          this.musicBusGain.gain.cancelScheduledValues(now);
          this.musicBusGain.gain.setValueAtTime(0.0001, now);
          smoothParam(this.musicBusGain.gain, targetMusicGain, now, 0.22);
        }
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
        if (this.modeMorphTimer === null) {
          this.applyLiveMusicAndNeuralParams(now, 0.055);
        }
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
        }
      }
    }

    this.syncPureMeanderTimer();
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
  setSleepFadeGain(multiplier: number): void {
    const next = clamp(multiplier, 0, 1);
    if (Math.abs(next - this.sleepFadeMultiplier) < 0.002) return;
    this.sleepFadeMultiplier = next;
    if (this.ctx && this.sleepFadeGain) {
      smoothParam(this.sleepFadeGain.gain, next, this.ctx.currentTime, 0.35);
    }
  }

  private applyMasterWarmthFilters(now: number, tau: number): void {
    if (!this.masterWarmLowShelf || !this.masterWarmHighShelf) return;
    const tilt = clamp(this.masterWarmthTilt, -1, 1);
    // Warm (-1): +2.8 dB low warmth, -4.8 dB silky high roll-off
    // Crisp (+1): -1.8 dB tidy low-end, +3.2 dB open air
    const lowDb = tilt < 0 ? -tilt * 2.8 : -tilt * 1.8;
    const highDb = tilt < 0 ? tilt * 4.8 : tilt * 3.2;
    smoothParam(this.masterWarmLowShelf.gain, lowDb, now, tau);
    smoothParam(this.masterWarmHighShelf.gain, highDb, now, tau);
  }

  /**
   * Master Ear-Warmth Tilt (`-1` Warm velvet roll-off .. `0` Neutral .. `+1` Crisp open air).
   */
  setMasterWarmth(tilt: number): void {
    const next = clamp(tilt, -1, 1);
    this.masterWarmthTilt = next;
    if (this.ctx) {
      this.applyMasterWarmthFilters(this.ctx.currentTime, 0.07);
    }
  }

  /**
   * Updates detected physical audio output route ('headphones' vs 'speakers') from native iOS/macOS
   * so 'auto' binaural delivery can cleanly engage speaker-safe Isochronic pulses.
   */
  setAudioOutputRoute(route: AudioOutputRoute): void {
    if (route === this.audioOutputRoute) return;
    this.audioOutputRoute = route;
    this.binaural?.setOutputRoute(route);
    this.emitTelemetry();
  }

  /**
   * Instant click-free live A/B bypass toggle for the 3-band Neural AM DSP rack.
   */
  setNeuralBypass(bypassed: boolean): void {
    this.neuralBypass = Boolean(bypassed);
    this.neuralDsp?.setBypass(this.neuralBypass);
  }

  /**
   * Gentle harmonic singing-bowl chime for Pomodoro & countdown transitions.
   * Works smoothly both while audio is playing and while paused.
   */
  triggerChime(kind: 'focus-end' | 'break-end' = 'focus-end'): void {
    let ctx: AudioContext;
    try {
      ctx = this.ensureGraph();
    } catch {
      return;
    }

    if (!this.chimeBus) return;
    this.clearSuspendTimer();

    const playBowl = (): void => {
      if (!this.ctx || !this.chimeBus) return;
      const now = this.ctx.currentTime + 0.02;
      const chimeLevel = Math.max(0.35, clamp(this.config.masterVolume, 0, 1)) * 0.45;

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
          osc.onended = () => {
            osc.disconnect();
            env.disconnect();
            if (p.ratio === 1.0) {
              panner.disconnect();
            }
          };
        }
      };

      if (kind === 'break-end') {
        scheduleTone(440, 0, 2.7, 0.85, -0.18);
        scheduleTone(659.25, 0.24, 3.1, 0.78, 0.18);
      } else {
        scheduleTone(528, 0, 3.8, 0.95, 0);
        scheduleTone(264, 0.06, 4.1, 0.48, -0.1);
      }

      if (!this.isPlaying) {
        this.suspendTimer = setTimeout(() => {
          this.suspendTimer = null;
          if (!this.isPlaying && this.ctx && this.ctx.state === 'running') {
            void this.ctx.suspend();
          }
        }, 4400);
      }
    };

    if (ctx.state !== 'running') {
      void ctx.resume().then(playBowl).catch(() => {
        // Ignore resume failure if triggered outside gesture
      });
    } else {
      playBowl();
    }
  }

  /**
   * Returns curated Sone Pressings loaded from `/pressings/manifest.json`.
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
    const id = this.activePressingId;
    if (!id) {
      const wasStreaming = this.pressingStreaming;
      this.pressingStreaming = false;
      this.pressingsPlayer?.stop(0.35);
      if (wasStreaming) {
        this.syncSourceGainsAndHarmony();
      }
      return;
    }

    if (!this.isPlaying || !this.pressingsPlayer || this.isPureMode()) {
      return;
    }

    const track = this.pressingsPlayer.getTracks().find((t) => t.id === id);
    if (!track) {
      this.pressingStreaming = false;
      this.pressingsPlayer.stop(0.35);
      this.syncSourceGainsAndHarmony();
      return;
    }

    void this.pressingsPlayer.play(track, 0.55).then((ok) => {
      if (this.activePressingId !== id || !this.isPlaying || this.isPureMode()) return;
      this.pressingStreaming = ok;
      this.syncSourceGainsAndHarmony();
    });
  }

  private syncSourceGainsAndHarmony(): void {
    const { music } = this.config;
    const { ambientGain, lofiGain } = this.getEffectiveSourceMixGains();
    this.ambientSynth?.update(
      music.keyIndex,
      music.brightness,
      ambientGain,
      music.ambientChapter,
      music.melodyEnabled
    );
    this.lofiSynth?.update(music.keyIndex, music.bpm, music.brightness, lofiGain, {
      drumsEnabled: music.drumsEnabled,
      lofiGroove: music.lofiGroove,
      lofiTimbre: music.lofiTimbre,
      melodyEnabled: music.melodyEnabled,
    });
    this.syncHarmonicLockAndNotify();
  }

  /**
   * Plays an ultra-quiet (-26 dB to -22 dB) tactile pen-and-paper micro-foley cue.
   * Safe no-op when AudioContext is not running (never wakes suspended contexts unexpectedly).
   */
  playUiFoley(kind: UiFoleyKind): void {
    if (!this.ctx || this.ctx.state !== 'running' || !this.chimeBus) return;
    synthUiFoley(this.ctx, this.chimeBus, kind, this.config.masterVolume);
  }

  /**
   * Silky `>>` skip crossfade: dips musicBusGain over 140 ms -> swaps variation -> blooms back
   * over 260 ms while keeping Velvet Binaural Beats and Atmosphere 100% uninterrupted.
   */
  nextVariation(): void {
    if (this.isPureMode()) return;
    this.clearSkipTimer();

    if (this.ctx && this.isPlaying && this.musicBusGain) {
      const now = this.ctx.currentTime;
      const gainParam = this.musicBusGain.gain;
      const targetMusicGain =
        Math.pow(clamp(this.config.music.volume, 0, 1), 1.25) * 0.88;
      const dipLevel = targetMusicGain * 0.06;

      gainParam.cancelScheduledValues(now);
      gainParam.setValueAtTime(gainParam.value, now);
      gainParam.linearRampToValueAtTime(dipLevel, now + 0.14);

      this.skipTimer = setTimeout(() => {
        this.skipTimer = null;
        this.harmonyBrain.jumpToFreshWorld(this.config.mode);
        this.ambientSynth?.nextVariation();
        this.lofiSynth?.nextVariation();
        if (this.ctx && this.isPlaying && this.musicBusGain) {
          const swapNow = this.ctx.currentTime;
          const bloomTarget =
            Math.pow(clamp(this.config.music.volume, 0, 1), 1.25) * 0.88;
          this.musicBusGain.gain.cancelScheduledValues(swapNow);
          this.musicBusGain.gain.setValueAtTime(this.musicBusGain.gain.value, swapNow);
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

  getTelemetry(): AudioTelemetry {
    const harmony = this.getActiveHarmony();

    let leftEarHz: number;
    let rightEarHz: number;
    let activeCarrierHz: number;
    let activeBeatHz: number;
    let activeDeliveryMode: 'binaural' | 'isochronic';

    if (this.binaural) {
      const state = this.binaural.getState();
      leftEarHz = state.leftEarHz;
      rightEarHz = state.rightEarHz;
      activeCarrierHz = state.activeCarrierHz;
      activeBeatHz = state.activeBeatHz;
      activeDeliveryMode = state.activeDeliveryMode;
    } else {
      const effectiveBeat = this.sessionArc.active
        ? this.sessionArc.currentBeatHz
        : this.config.binaural.beatHz;
      activeBeatHz = clamp(effectiveBeat, 1, 45);
      activeCarrierHz = this.config.binaural.harmonicLock
        ? computeHarmonicCarrierHz(harmony.rootHz, 140, 240)
        : clamp(this.config.binaural.carrierHz, 100, 350);
      const deliverySetting = this.config.binaural.deliveryMode ?? 'auto';
      activeDeliveryMode =
        deliverySetting === 'binaural' || deliverySetting === 'isochronic'
          ? deliverySetting
          : this.audioOutputRoute === 'speakers'
            ? 'isochronic'
            : 'binaural';
      leftEarHz =
        activeDeliveryMode === 'isochronic'
          ? activeCarrierHz
          : Math.max(40, activeCarrierHz - activeBeatHz * 0.5);
      rightEarHz =
        activeDeliveryMode === 'isochronic'
          ? activeCarrierHz
          : activeCarrierHz + activeBeatHz * 0.5;
    }

    return {
      isPlaying: this.isPlaying,
      leftEarHz,
      rightEarHz,
      activeCarrierHz,
      activeBeatHz,
      activeDeliveryMode,
      audioOutputRoute: this.audioOutputRoute,
      musicalRootHz: harmony.rootHz,
      currentChordName: harmony.chordName,
      sampleKitLoaded: this.sampleLoader?.isLoaded() ?? false,
      macroPhaseLabel: this.macroPhaseLabel,
      sessionArc: { ...this.sessionArc },
      leftAnalyser: this.leftAnalyser,
      rightAnalyser: this.rightAnalyser,
      masterAnalyser: this.masterAnalyser,
    };
  }

  subscribeTelemetry(cb: (t: AudioTelemetry) => void): () => void {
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
    const snapshot = this.getTelemetry();
    for (const cb of this.telemetrySubscribers) {
      cb(snapshot);
    }
  }

  dispose(): void {
    this.startSequence++;
    this.isPlaying = false;
    this.easeInUntilTime = 0;
    this.sessionArcProgress = null;
    this.sessionArcDurationSec = 0;
    this.refreshSessionArc();
    this.clearSuspendTimer();
    this.clearSkipTimer();

    this.clock?.dispose();
    this.clock = null;

    this.pressingsPlayer?.dispose();
    this.pressingsPlayer = null;
    this.activePressingId = null;
    this.pressingStreaming = false;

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
    this.mixMasterGain?.disconnect();
    this.sleepFadeGain?.disconnect();
    this.masterWarmLowShelf?.disconnect();
    this.masterWarmHighShelf?.disconnect();
    this.masterComfort?.dispose();
    this.chimeBus?.disconnect();
    this.limiter?.disconnect();
    this.stereoSplitter?.disconnect();
    this.leftAnalyser?.disconnect();
    this.rightAnalyser?.disconnect();
    this.masterAnalyser?.disconnect();

    this.musicSumGain = null;
    this.musicBusGain = null;
    this.noiseBusGain = null;
    this.mixMasterGain = null;
    this.sleepFadeGain = null;
    this.masterWarmLowShelf = null;
    this.masterWarmHighShelf = null;
    this.masterComfort = null;
    this.chimeBus = null;
    this.limiter = null;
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
      void ctx.close();
    }

    this.emitTelemetry();
    this.telemetrySubscribers.clear();
    this.keepAliveLoopSubscribers.clear();
  }
}

export const audioEngine = new OpenBrainAudioEngine();
