import type { NeuralDspConfig } from '../types/audio';
import { clamp, FadeRetirement, resetParamAutomation, smoothParam, startSine, stopSource } from './utils';

const LOW_CROSSOVER_HZ = 1200; // < 1.2 kHz: 100% CLEAN (velvety Rhodes fundamentals, chords, bass & kick — zero jitter/vibrato)
const HIGH_CROSSOVER_HZ = 5500; // > 5.5 kHz: 100% CLEAN airy highs (hats, air, sparkle)
const BUTTERWORTH_Q = Math.SQRT1_2; // Cascaded pair forms phase-coherent Linkwitz-Riley LR4 crossover

const MAX_MUSIC_MOD_INDEX = 0.24; // Subtle, silky upper-harmonic AM (40% NEL ~7.6%, 75% ~16.7%, 100% = 24% max)
const SPATIAL_PHASE_RAD = (32 * Math.PI) / 180; // Subtle 32 deg L/R modulation phase stagger

/**
 * Transparent 3-Band Neural AM Phase-Locking Rack (v2.2).
 *
 * Phase-coherent 3-band Linkwitz-Riley (LR4) music crossover — ZERO modulated noise:
 * - Low Band (< 1.2 kHz): 100% CLEAN & unmodulated (with 5.5 kHz allpass phase match) so Rhodes piano,
 *   warm chords, sub-bass, and kick stay completely velvety smooth with zero vibrato or jitter.
 * - Upper-Harmonic Presence Band (1.2 kHz – 5.5 kHz): subtle pure-sine AM capped at 24% depth with
 *   perceptual curve (`depth^1.25`), exact RMS loudness normalization, 32° L/R phase stagger, and 0.12 Hz spatial drift.
 * - Air Band (> 5.5 kHz): 100% CLEAN & unmodulated so hi-hats and shimmer stay airy and silky.
 * - Instant click-free `setBypass(bypassed)` wet/dry crossfade for live A/B comparison.
 */
export class NeuralDspRack {
  private readonly ctx: AudioContext;
  private readonly inputNode: GainNode;
  private readonly outputNode: GainNode;

  // Live A/B bypass crossfade gains
  private readonly wetSumNode: GainNode;
  private readonly wetOutputGain: GainNode;
  private readonly dryBypassGain: GainNode;

  // 1. Low Band (< 1.2 kHz) LR4 low-pass + 5.5 kHz phase-matching allpass (clean, unmodulated)
  private readonly lowLp1: BiquadFilterNode;
  private readonly lowLp2: BiquadFilterNode;
  private readonly lowPhaseMatch: BiquadFilterNode;

  // 2. Upper Band (>= 1.2 kHz) LR4 high-pass split into Presence (1.2–5.5 kHz) and Air (> 5.5 kHz)
  private readonly upperHp1: BiquadFilterNode;
  private readonly upperHp2: BiquadFilterNode;

  // 3. Upper-Harmonic Presence Band (1.2 kHz – 5.5 kHz, subtle pure-sine AM <= 24%)
  private readonly midLp1: BiquadFilterNode;
  private readonly midLp2: BiquadFilterNode;
  private readonly midSplitter: ChannelSplitterNode;
  private readonly midLeftVca: GainNode;
  private readonly midRightVca: GainNode;
  private readonly midMerger: ChannelMergerNode;
  private readonly midPanner: StereoPannerNode;

  // 4. Air Band (> 5.5 kHz, clean unmodulated)
  private readonly airHp1: BiquadFilterNode;
  private readonly airHp2: BiquadFilterNode;

  // Pure-sine quadrature AM LFO pair (cosine 0 deg & sine 90 deg) for smooth click-free L/R phase stagger
  private readonly musicLeftCosDepth: GainNode;
  private readonly musicRightCosDepth: GainNode;
  private readonly musicRightSinDepth: GainNode;

  // Dual-irrational slow spatial pan drift on Presence Band only (zero 8.33s periodic ping-pong)
  private readonly panLfoADepth: GainNode;
  private readonly panLfoBDepth: GainNode;

  private started = false;
  private wetConnected = false;
  private restoringWet = false;
  private readonly cosWave: PeriodicWave;
  private readonly sinWave: PeriodicWave;
  private modulation: [OscillatorNode, OscillatorNode] | null = null;
  private motion: [OscillatorNode, OscillatorNode] | null = null;
  private readonly wetRetirement = new FadeRetirement(() => this.disconnectWet());
  private readonly modulationRetirement = new FadeRetirement(() => this.retireModulation());
  private readonly motionRetirement = new FadeRetirement(() => this.retireMotion());
  private disposed = false;
  private bypassed = false;
  private evolutionDepthScale = 1.0;
  private evolutionRateOffsetHz = 0;
  private arcRateOverrideHz: number | null = null;

  private config: NeuralDspConfig = {
    enabled: true,
    modRateHz: 14,
    depth: 0.42,
    spatialMotion: true,
  };

  constructor(ctx: AudioContext) {
    this.ctx = ctx;

    this.inputNode = ctx.createGain();
    this.inputNode.channelCount = 2;
    this.inputNode.channelCountMode = 'explicit';

    this.outputNode = ctx.createGain();
    this.outputNode.channelCount = 2;
    this.outputNode.channelCountMode = 'explicit';

    // Wet/Dry bypass crossfade buses
    this.wetSumNode = ctx.createGain();
    this.wetSumNode.channelCount = 2;
    this.wetSumNode.channelCountMode = 'explicit';

    this.wetOutputGain = ctx.createGain();
    this.wetOutputGain.gain.value = 1;
    this.wetOutputGain.channelCount = 2;
    this.wetOutputGain.channelCountMode = 'explicit';

    this.dryBypassGain = ctx.createGain();
    this.dryBypassGain.gain.value = 0;
    this.dryBypassGain.channelCount = 2;
    this.dryBypassGain.channelCountMode = 'explicit';

    // 1. Low Band (< 1.2 kHz, clean) + 5.5 kHz allpass for flat 3-band summation
    this.lowLp1 = ctx.createBiquadFilter();
    this.lowLp1.type = 'lowpass';
    this.lowLp1.frequency.value = LOW_CROSSOVER_HZ;
    this.lowLp1.Q.value = BUTTERWORTH_Q;

    this.lowLp2 = ctx.createBiquadFilter();
    this.lowLp2.type = 'lowpass';
    this.lowLp2.frequency.value = LOW_CROSSOVER_HZ;
    this.lowLp2.Q.value = BUTTERWORTH_Q;

    this.lowPhaseMatch = ctx.createBiquadFilter();
    this.lowPhaseMatch.type = 'allpass';
    this.lowPhaseMatch.frequency.value = HIGH_CROSSOVER_HZ;
    this.lowPhaseMatch.Q.value = BUTTERWORTH_Q;

    // 2. Upper Band (>= 1.2 kHz)
    this.upperHp1 = ctx.createBiquadFilter();
    this.upperHp1.type = 'highpass';
    this.upperHp1.frequency.value = LOW_CROSSOVER_HZ;
    this.upperHp1.Q.value = BUTTERWORTH_Q;

    this.upperHp2 = ctx.createBiquadFilter();
    this.upperHp2.type = 'highpass';
    this.upperHp2.frequency.value = LOW_CROSSOVER_HZ;
    this.upperHp2.Q.value = BUTTERWORTH_Q;

    // 3. Upper-Harmonic Presence Band (1.2 kHz – 5.5 kHz)
    this.midLp1 = ctx.createBiquadFilter();
    this.midLp1.type = 'lowpass';
    this.midLp1.frequency.value = HIGH_CROSSOVER_HZ;
    this.midLp1.Q.value = BUTTERWORTH_Q;

    this.midLp2 = ctx.createBiquadFilter();
    this.midLp2.type = 'lowpass';
    this.midLp2.frequency.value = HIGH_CROSSOVER_HZ;
    this.midLp2.Q.value = BUTTERWORTH_Q;

    this.midSplitter = ctx.createChannelSplitter(2);
    this.midLeftVca = ctx.createGain();
    this.midRightVca = ctx.createGain();
    this.midLeftVca.gain.value = 1;
    this.midRightVca.gain.value = 1;

    this.midMerger = ctx.createChannelMerger(2);
    this.midPanner = ctx.createStereoPanner();
    this.midPanner.pan.value = 0;

    // 4. Air Band (> 5.5 kHz, clean unmodulated)
    this.airHp1 = ctx.createBiquadFilter();
    this.airHp1.type = 'highpass';
    this.airHp1.frequency.value = HIGH_CROSSOVER_HZ;
    this.airHp1.Q.value = BUTTERWORTH_Q;

    this.airHp2 = ctx.createBiquadFilter();
    this.airHp2.type = 'highpass';
    this.airHp2.frequency.value = HIGH_CROSSOVER_HZ;
    this.airHp2.Q.value = BUTTERWORTH_Q;

    // Pure smooth quadrature sine/cosine waves (zero extra harmonics)
    this.cosWave = ctx.createPeriodicWave(
      new Float32Array([0, 1]),
      new Float32Array([0, 0]),
      { disableNormalization: true }
    );
    this.sinWave = ctx.createPeriodicWave(
      new Float32Array([0, 0]),
      new Float32Array([0, 1]),
      { disableNormalization: true }
    );

    this.musicLeftCosDepth = ctx.createGain();
    this.musicLeftCosDepth.gain.value = 0;
    this.musicRightCosDepth = ctx.createGain();
    this.musicRightCosDepth.gain.value = 0;
    this.musicRightSinDepth = ctx.createGain();
    this.musicRightSinDepth.gain.value = 0;

    // Dual-irrational spatial pan drift (0.083 Hz + 0.137 Hz)
    this.panLfoADepth = ctx.createGain();
    this.panLfoADepth.gain.value = 0;

    this.panLfoBDepth = ctx.createGain();
    this.panLfoBDepth.gain.value = 0;

    // Wire Dry Bypass path
    this.inputNode.connect(this.dryBypassGain);
    this.dryBypassGain.connect(this.outputNode);

    // Wire Low Band (< 1.2 kHz, clean)
    this.lowLp1.connect(this.lowLp2);
    this.lowLp2.connect(this.lowPhaseMatch);
    this.lowPhaseMatch.connect(this.wetSumNode);

    // Wire Upper Band (>= 1.2 kHz) -> Presence & Air
    this.upperHp1.connect(this.upperHp2);

    // Wire Presence Band (1.2 kHz – 5.5 kHz, subtle AM)
    this.upperHp2.connect(this.midLp1);
    this.midLp1.connect(this.midLp2);
    this.midLp2.connect(this.midSplitter);
    this.midSplitter.connect(this.midLeftVca, 0);
    this.midSplitter.connect(this.midRightVca, 1);
    this.midLeftVca.connect(this.midMerger, 0, 0);
    this.midRightVca.connect(this.midMerger, 0, 1);
    this.midMerger.connect(this.midPanner);
    this.midPanner.connect(this.wetSumNode);

    // Wire Air Band (> 5.5 kHz, clean unmodulated)
    this.upperHp2.connect(this.airHp1);
    this.airHp1.connect(this.airHp2);
    this.airHp2.connect(this.wetSumNode);

    // Wire Wet Sum -> outputNode
    this.wetSumNode.connect(this.wetOutputGain);
    this.wetOutputGain.connect(this.outputNode);

    // Wire pure-sine quadrature AM LFOs to Presence Band Left & Right VCAs
    this.musicLeftCosDepth.connect(this.midLeftVca.gain);
    this.musicRightCosDepth.connect(this.midRightVca.gain);
    this.musicRightSinDepth.connect(this.midRightVca.gain);

    // Wire dual-irrational slow stereo drift LFOs to Presence Band StereoPanner
    this.panLfoADepth.connect(this.midPanner.pan);
    this.panLfoBDepth.connect(this.midPanner.pan);
  }

  get input(): AudioNode {
    return this.inputNode;
  }

  get output(): AudioNode {
    return this.outputNode;
  }

  start(config: NeuralDspConfig): void {
    if (this.disposed) return;
    this.config = { ...config };

    if (!this.started) {
      this.started = true;
      this.applyBypass(0.02);
    }
    this.applyParameters();
  }

  update(config: NeuralDspConfig): void {
    if (this.disposed) return;
    this.config = { ...config };
    this.applyParameters();
  }

  /**
   * Smoothly zeroes modulation and spatial pan drift (used by Pure mode power-down).
   */
  stop(immediate = false): void {
    if (this.disposed) return;
    if (this.started) {
      this.started = false;
      this.applyParameters();
      if (this.wetConnected) this.wetRetirement.schedule(320);
    }
    if (immediate) this.wetRetirement.finish();
  }

  /**
   * Click-free live A/B bypass comparison (raw untouched music vs Neural AM).
   */
  setBypass(bypassed: boolean): void {
    if (this.disposed || this.bypassed === bypassed) return;
    this.bypassed = bypassed;
    if (!this.started) return;
    this.applyBypass(0.018);
    if (!bypassed) this.applyParameters();
  }

  isBypassed(): boolean {
    return this.bypassed;
  }

  private applyBypass(tau: number): void {
    const now = this.ctx.currentTime;
    let crossfadeTime = now;
    if (this.bypassed) {
      if (this.wetConnected) this.wetRetirement.schedule(150);
    } else {
      this.wetRetirement.cancel();
      if (!this.wetConnected) {
        this.inputNode.connect(this.lowLp1);
        this.inputNode.connect(this.upperHp1);
        this.wetConnected = true;
        if (this.restoringWet) crossfadeTime += 0.025;
      }
    }
    resetParamAutomation(this.wetOutputGain.gain, now);
    resetParamAutomation(this.dryBypassGain.gain, now);
    smoothParam(this.wetOutputGain.gain, this.bypassed ? 0 : 1, crossfadeTime, tau);
    smoothParam(this.dryBypassGain.gain, this.bypassed ? 1 : 0, crossfadeTime, tau);
  }

  private disconnectWet(): void {
    if (this.wetConnected) {
      this.inputNode.disconnect(this.lowLp1);
      this.inputNode.disconnect(this.upperHp1);
      this.wetConnected = false;
      this.restoringWet = true;
    }
    this.modulationRetirement.finish();
    this.motionRetirement.finish();
  }

  private retireModulation(): void {
    this.modulation?.forEach(stopSource);
    this.modulation = null;
  }

  private retireMotion(): void {
    this.motion?.forEach(stopSource);
    this.motion = null;
  }

  private startModulation(now: number, rate: number): [OscillatorNode, OscillatorNode] {
    const cos = this.ctx.createOscillator();
    const sin = this.ctx.createOscillator();
    cos.setPeriodicWave(this.cosWave);
    sin.setPeriodicWave(this.sinWave);
    cos.frequency.setValueAtTime(rate, now);
    sin.frequency.setValueAtTime(rate, now);
    cos.connect(this.musicLeftCosDepth);
    cos.connect(this.musicRightCosDepth);
    sin.connect(this.musicRightSinDepth);
    cos.start(now);
    sin.start(now);
    return [cos, sin];
  }

  /**
   * Non-mutating Brainwave Session Arc rate lock (pass null to restore user config modRateHz).
   */
  setSessionArcRate(rateHz: number | null): void {
    if (this.disposed) return;
    const next = rateHz !== null && Number.isFinite(rateHz) ? clamp(rateHz, 2.5, 36) : null;
    if (next === this.arcRateOverrideHz) return;
    this.arcRateOverrideHz = next;
    if (this.started) {
      this.applyParameters(0.35);
    }
  }

  /**
   * Called slowly (~2 Hz) by the Macro-Director across multi-hour sessions.
   * Adds subtle organic AM depth breathing (0.84x..1.08x) and tiny in-band micro-rate drift
   * (+/- 0.22 Hz) to prevent cortical habituation and break rigid mechanical tempo-grid locks.
   */
  stepEvolution(elapsedSec: number): void {
    if (this.disposed || !this.started || this.bypassed || !this.config.enabled) return;
    const t = Math.max(0, Number.isFinite(elapsedSec) ? elapsedSec : 0);
    const depthWave = 0.6 * Math.sin(t * 0.037) + 0.4 * Math.cos(t * 0.021);
    const nextScale = 0.96 + depthWave * 0.12; // 0.84 .. 1.08
    const rateWave = Math.sin(t * 0.053);
    const maxDrift = Math.min(0.24, this.config.modRateHz * 0.02);
    const nextOffset = rateWave * maxDrift;

    if (
      Math.abs(nextScale - this.evolutionDepthScale) < 0.008 &&
      Math.abs(nextOffset - this.evolutionRateOffsetHz) < 0.015
    ) {
      return;
    }

    this.evolutionDepthScale = nextScale;
    this.evolutionRateOffsetHz = nextOffset;
    this.applyParameters(0.6);
  }

  private applyParameters(tau = 0.055): void {
    const now = this.ctx.currentTime;

    const baseRate = this.arcRateOverrideHz ?? this.config.modRateHz;
    const rate = clamp(baseRate + this.evolutionRateOffsetHz, 1, 40);
    if (this.bypassed || (!this.started && !this.wetConnected)) return;
    const enabled = this.started && this.config.enabled;
    const depth = enabled ? clamp(this.config.depth, 0, 1) : 0;

    // Smooth perceptual curve with organic multi-minute breathing, strictly capped <= 24% max
    const m = clamp(
      Math.pow(depth, 1.25) * MAX_MUSIC_MOD_INDEX * this.evolutionDepthScale,
      0,
      MAX_MUSIC_MOD_INDEX
    );
    // Exact RMS loudness normalization for pure sine/cosine AM: RMS(base*(1 + m*cos(wt))) = 1.0
    const baseGain = 1 / Math.sqrt(1 + 0.5 * m * m);
    const modAmp = baseGain * m;

    const useSpatial = enabled && this.config.spatialMotion;
    const phaseOffset = useSpatial ? SPATIAL_PHASE_RAD : 0;

    if (depth > 0) {
      this.modulationRetirement.cancel();
      this.modulation ??= this.startModulation(now, rate);
    } else if (this.modulation) {
      this.modulationRetirement.schedule(340);
    }
    if (this.modulation) {
      smoothParam(this.modulation[0].frequency, rate, now, tau);
      smoothParam(this.modulation[1].frequency, rate, now, tau);
    }

    if (useSpatial) {
      this.motionRetirement.cancel();
      this.motion ??= [
        startSine(this.ctx, 0.083, this.panLfoADepth, now),
        startSine(this.ctx, 0.137, this.panLfoBDepth, now),
      ];
    } else if (this.motion) {
      this.motionRetirement.schedule(460);
    }

    smoothParam(this.midLeftVca.gain, baseGain, now, tau);
    smoothParam(this.midRightVca.gain, baseGain, now, tau);
    smoothParam(this.musicLeftCosDepth.gain, modAmp, now, tau);
    smoothParam(this.musicRightCosDepth.gain, modAmp * Math.cos(phaseOffset), now, tau);
    smoothParam(this.musicRightSinDepth.gain, modAmp * Math.sin(phaseOffset), now, tau);

    // Dual-irrational stereo pan drift on Presence Band only (combined swing <= +/- 0.18)
    smoothParam(this.panLfoADepth.gain, useSpatial ? 0.11 : 0, now, 0.08);
    smoothParam(this.panLfoBDepth.gain, useSpatial ? 0.07 : 0, now, 0.08);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    this.wetRetirement.finish();

    this.inputNode.disconnect();
    this.wetSumNode.disconnect();
    this.wetOutputGain.disconnect();
    this.dryBypassGain.disconnect();
    this.lowLp1.disconnect();
    this.lowLp2.disconnect();
    this.lowPhaseMatch.disconnect();
    this.upperHp1.disconnect();
    this.upperHp2.disconnect();
    this.midLp1.disconnect();
    this.midLp2.disconnect();
    this.midSplitter.disconnect();
    this.midLeftVca.disconnect();
    this.midRightVca.disconnect();
    this.midMerger.disconnect();
    this.midPanner.disconnect();
    this.airHp1.disconnect();
    this.airHp2.disconnect();
    this.musicLeftCosDepth.disconnect();
    this.musicRightCosDepth.disconnect();
    this.musicRightSinDepth.disconnect();
    this.panLfoADepth.disconnect();
    this.panLfoBDepth.disconnect();
    this.outputNode.disconnect();
  }
}
