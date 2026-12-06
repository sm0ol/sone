import type { NeuralDspConfig } from '../types/audio';
import { clamp, smoothParam } from './utils';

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
  private readonly lfoCos: OscillatorNode;
  private readonly lfoSin: OscillatorNode;
  private readonly musicLeftCosDepth: GainNode;
  private readonly musicRightCosDepth: GainNode;
  private readonly musicRightSinDepth: GainNode;

  // Dual-irrational slow spatial pan drift on Presence Band only (zero 8.33s periodic ping-pong)
  private readonly panLfoA: OscillatorNode;
  private readonly panLfoADepth: GainNode;
  private readonly panLfoB: OscillatorNode;
  private readonly panLfoBDepth: GainNode;

  private started = false;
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
    const cosWave = ctx.createPeriodicWave(
      new Float32Array([0, 1]),
      new Float32Array([0, 0]),
      { disableNormalization: true }
    );
    const sinWave = ctx.createPeriodicWave(
      new Float32Array([0, 0]),
      new Float32Array([0, 1]),
      { disableNormalization: true }
    );

    this.lfoCos = ctx.createOscillator();
    this.lfoCos.setPeriodicWave(cosWave);
    this.lfoCos.frequency.value = 14;

    this.lfoSin = ctx.createOscillator();
    this.lfoSin.setPeriodicWave(sinWave);
    this.lfoSin.frequency.value = 14;

    this.musicLeftCosDepth = ctx.createGain();
    this.musicLeftCosDepth.gain.value = 0;
    this.musicRightCosDepth = ctx.createGain();
    this.musicRightCosDepth.gain.value = 0;
    this.musicRightSinDepth = ctx.createGain();
    this.musicRightSinDepth.gain.value = 0;

    // Dual-irrational spatial pan drift (0.083 Hz + 0.137 Hz)
    this.panLfoA = ctx.createOscillator();
    this.panLfoA.type = 'sine';
    this.panLfoA.frequency.value = 0.083;

    this.panLfoADepth = ctx.createGain();
    this.panLfoADepth.gain.value = 0;

    this.panLfoB = ctx.createOscillator();
    this.panLfoB.type = 'sine';
    this.panLfoB.frequency.value = 0.137;

    this.panLfoBDepth = ctx.createGain();
    this.panLfoBDepth.gain.value = 0;

    // Wire Dry Bypass path
    this.inputNode.connect(this.dryBypassGain);
    this.dryBypassGain.connect(this.outputNode);

    // Wire Low Band (< 1.2 kHz, clean)
    this.inputNode.connect(this.lowLp1);
    this.lowLp1.connect(this.lowLp2);
    this.lowLp2.connect(this.lowPhaseMatch);
    this.lowPhaseMatch.connect(this.wetSumNode);

    // Wire Upper Band (>= 1.2 kHz) -> Presence & Air
    this.inputNode.connect(this.upperHp1);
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
    this.lfoCos.connect(this.musicLeftCosDepth);
    this.musicLeftCosDepth.connect(this.midLeftVca.gain);
    this.lfoCos.connect(this.musicRightCosDepth);
    this.musicRightCosDepth.connect(this.midRightVca.gain);
    this.lfoSin.connect(this.musicRightSinDepth);
    this.musicRightSinDepth.connect(this.midRightVca.gain);

    // Wire dual-irrational slow stereo drift LFOs to Presence Band StereoPanner
    this.panLfoA.connect(this.panLfoADepth);
    this.panLfoADepth.connect(this.midPanner.pan);
    this.panLfoB.connect(this.panLfoBDepth);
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

    const now = this.ctx.currentTime;
    if (!this.started) {
      const rate = clamp(config.modRateHz, 1, 40);
      this.lfoCos.frequency.setValueAtTime(rate, now);
      this.lfoSin.frequency.setValueAtTime(rate, now);
      // Start both quadrature LFOs at the exact same timestamp to lock phase permanently
      this.lfoCos.start(now);
      this.lfoSin.start(now);
      this.panLfoA.start(now);
      this.panLfoB.start(now);
      this.started = true;
    }

    this.applyParameters();
    this.applyBypass(0.02);
  }

  update(config: NeuralDspConfig): void {
    if (this.disposed) return;
    this.config = { ...config };
    this.applyParameters();
  }

  /**
   * Smoothly zeroes modulation and spatial pan drift (used by Pure mode power-down).
   */
  stop(): void {
    if (this.disposed) return;
    this.config = {
      ...this.config,
      enabled: false,
      depth: 0,
      spatialMotion: false,
    };
    this.applyParameters();
  }

  /**
   * Instant click-free live A/B bypass comparison (raw untouched music vs 1.2–5.5 kHz Neural AM).
   */
  setBypass(bypassed: boolean): void {
    if (this.disposed) return;
    this.bypassed = Boolean(bypassed);
    this.applyBypass(0.018);
  }

  isBypassed(): boolean {
    return this.bypassed;
  }

  private applyBypass(tau: number): void {
    const now = this.ctx.currentTime;
    smoothParam(this.wetOutputGain.gain, this.bypassed ? 0 : 1, now, tau);
    smoothParam(this.dryBypassGain.gain, this.bypassed ? 1 : 0, now, tau);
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
    if (this.disposed || !this.started || !this.config.enabled) return;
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
    const depth = this.config.enabled ? clamp(this.config.depth, 0, 1) : 0;

    // Smooth perceptual curve with organic multi-minute breathing, strictly capped <= 24% max
    const m = clamp(
      Math.pow(depth, 1.25) * MAX_MUSIC_MOD_INDEX * this.evolutionDepthScale,
      0,
      MAX_MUSIC_MOD_INDEX
    );
    // Exact RMS loudness normalization for pure sine/cosine AM: RMS(base*(1 + m*cos(wt))) = 1.0
    const baseGain = 1 / Math.sqrt(1 + 0.5 * m * m);
    const modAmp = baseGain * m;

    const useSpatial = this.config.enabled && this.config.spatialMotion;
    const phaseOffset = useSpatial ? SPATIAL_PHASE_RAD : 0;

    // Synchronously update both LFOs to preserve exact quadrature phase lock
    smoothParam(this.lfoCos.frequency, rate, now, tau);
    smoothParam(this.lfoSin.frequency, rate, now, tau);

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

    if (this.started) {
      try {
        this.lfoCos.stop();
        this.lfoSin.stop();
        this.panLfoA.stop();
        this.panLfoB.stop();
      } catch {
        // Already stopped
      }
    }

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
    this.lfoCos.disconnect();
    this.lfoSin.disconnect();
    this.musicLeftCosDepth.disconnect();
    this.musicRightCosDepth.disconnect();
    this.musicRightSinDepth.disconnect();
    this.panLfoA.disconnect();
    this.panLfoADepth.disconnect();
    this.panLfoB.disconnect();
    this.panLfoBDepth.disconnect();
    this.outputNode.disconnect();
  }
}
