import type {
  AudioOutputRoute,
  BinauralConfig,
  BinauralDeliveryMode,
  BinauralToneStyle,
} from '../types/audio';
import { clamp, computeHarmonicCarrierHz, smoothParam } from './utils';

export interface BinauralStateSnapshot {
  leftEarHz: number;
  rightEarHz: number;
  activeCarrierHz: number;
  activeBeatHz: number;
  activeDeliveryMode: 'binaural' | 'isochronic';
  audioOutputRoute: AudioOutputRoute;
}

const VELVET_SUB_GAIN = 0.126; // -18 dB stereo-isolated sub-octave warmth bed
const VELVET_MASK_GAIN = 0.024; // Whisper-soft stereo-decorrelated 300-540 Hz pink-velvet cushion
const VELVET_LP_HZ = 560; // Warm low-pass roll-off per ear
const PURE_LP_HZ = 18000; // Wide-open transparent pass-through in Pure Sine mode
const VELVET_BREATH_DEPTH_A = 0.032; // +/- 3.2% slow breath at 0.043 Hz (23.3s)
const VELVET_BREATH_DEPTH_B = 0.022; // +/- 2.2% irrational companion breath at 0.067 Hz (14.9s)
const AUTO_TUCK_GAIN = 0.7943; // ~ -2 dB gentle tuck during quiet or pure-ambient playback
const ISO_VELVET_DEPTH = 0.34; // Smooth speaker-safe pulse (0.32..1.0)
const ISO_PURE_DEPTH = 0.44; // Crisp speaker-safe pulse (0.12..1.0)
const CARRIER_DRIFT_INTERVAL_SEC = 320; // Rotate consonant harmonic carrier anchor every ~5.3 min

/**
 * Generates an uncorrelated mono seamless pink-noise buffer (Voss-McCartney / Paul Kellet filter)
 * with equal-power loop crossfade so each ear's Velvet cushion is 100% independent (zero L/R bleed).
 */
function createIndependentPinkBuffer(
  ctx: AudioContext,
  durationSec: number,
  seed: number
): AudioBuffer {
  const sr = ctx.sampleRate;
  const loopLen = Math.max(sr, Math.floor(sr * durationSec));
  const fadeLen = Math.min(Math.floor(sr * 0.25), Math.floor(loopLen * 0.12));
  const totalLen = loopLen + fadeLen;
  const raw = new Float32Array(totalLen);

  let s = seed | 0;
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;

  for (let i = 0; i < totalLen; i++) {
    s = (Math.imul(1664525, s) + 1013904223) | 0;
    const white = (s >>> 0) / 2147483648 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.96900 * b2 + white * 0.1538520;
    b3 = 0.86650 * b3 + white * 0.3104856;
    b4 = 0.55000 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.0168980;
    const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
    b6 = white * 0.115926;
    raw[i] = clamp(pink, -1, 1);
  }

  const buffer = ctx.createBuffer(1, loopLen, sr);
  const out = buffer.getChannelData(0);
  for (let i = 0; i < loopLen; i++) {
    if (i < fadeLen) {
      const t = i / fadeLen;
      out[i] = raw[i] * Math.sin(t * Math.PI * 0.5) + raw[loopLen + i] * Math.cos(t * Math.PI * 0.5);
    } else {
      out[i] = raw[i];
    }
  }
  return buffer;
}

/**
 * Computes pure consonant harmonic carrier anchors (root, perfect 5th 3:2, perfect 4th 4:3)
 * inside [minHz, maxHz] so multi-hour Velvet sessions can gently refresh the basilar membrane
 * band every ~5 minutes while preserving exact beatHz and musical consonance.
 */
function computeConsonantCarrierAnchors(
  rootHz: number,
  minHz = 140,
  maxHz = 240
): number[] {
  const safeRoot = rootHz > 10 && Number.isFinite(rootHz) ? rootHz : 196;
  const shiftIntoRange = (freq: number): number | null => {
    let f = freq;
    let guard = 0;
    while (f < minHz && guard < 12) {
      f *= 2;
      guard++;
    }
    while (f > maxHz && guard < 24) {
      f *= 0.5;
      guard++;
    }
    return f >= minHz && f <= maxHz ? f : null;
  };

  const ratios = [1.0, 1.5, 4 / 3];
  const anchors: number[] = [];
  for (const r of ratios) {
    const f = shiftIntoRange(safeRoot * r);
    if (f !== null && !anchors.some((a) => Math.abs(a - f) < 2.0)) {
      anchors.push(f);
    }
  }
  if (anchors.length === 0) {
    anchors.push(computeHarmonicCarrierHz(safeRoot, minHz, maxHz));
  }
  return anchors;
}

/**
 * First-class true-stereo Binaural Beats synthesis engine (Phase 4 Next-Gen Velvet Entrainment).
 *
 * Strictly isolates Left (ch 0) and Right (ch 1) oscillators + per-ear sub-octave harmonics
 * + per-ear uncorrelated pink-velvet warmth cushions + per-ear filters through a discrete
 * ChannelMergerNode(2) so there is > 68 dB stereo isolation with zero L/R crosstalk.
 *
 * - Velvet Pink-Masked Halo: whisper-soft stereo-decorrelated 300-540 Hz pink cushion softens
 *   pure-sine clinical edge without bleeding into the 140-240 Hz carrier band.
 * - Consonant Carrier-Interval Drift: in Velvet + Harmonic Lock mode, softly rotates across pure
 *   consonant anchors (root, 5th, 4th inside 140-240 Hz) every ~5.3 minutes to prevent cochlear
 *   habituation over 8-hour sessions while keeping beatHz 100% locked.
 * - Dual-Irrational Breathing LFOs (`0.043 Hz` + `0.067 Hz`) eliminate periodic amplitude pulsing.
 */
export class BinauralEngine {
  private readonly ctx: AudioContext;

  // Primary pure sine oscillators (strictly isolated L/R)
  private readonly leftOsc: OscillatorNode;
  private readonly rightOsc: OscillatorNode;

  // Velvet sub-octave harmonic bed oscillators (strictly isolated L/2 and R/2)
  private readonly leftSubOsc: OscillatorNode;
  private readonly rightSubOsc: OscillatorNode;
  private readonly leftSubGain: GainNode;
  private readonly rightSubGain: GainNode;

  // Strictly isolated uncorrelated L/R pink-velvet warmth cushion (300-540 Hz)
  private readonly leftMaskSrc: AudioBufferSourceNode;
  private readonly rightMaskSrc: AudioBufferSourceNode;
  private readonly leftMaskHp1: BiquadFilterNode;
  private readonly leftMaskHp2: BiquadFilterNode;
  private readonly rightMaskHp1: BiquadFilterNode;
  private readonly rightMaskHp2: BiquadFilterNode;
  private readonly leftMaskGain: GainNode;
  private readonly rightMaskGain: GainNode;

  // Per-ear mono sum & warm low-pass filter (strictly 1 channel each before merger)
  private readonly leftChannelGain: GainNode;
  private readonly rightChannelGain: GainNode;
  private readonly leftFilter: BiquadFilterNode;
  private readonly rightFilter: BiquadFilterNode;

  // Strict discrete stereo merger
  private readonly merger: ChannelMergerNode;

  // Dual-irrational organic velvet breathing drift (applied equally to L & R without mixing)
  private readonly breathGain: GainNode;
  private readonly breathLfoA: OscillatorNode;
  private readonly breathLfoADepth: GainNode;
  private readonly breathLfoB: OscillatorNode;
  private readonly breathLfoBDepth: GainNode;

  // Speaker-safe Isochronic pulse VCA (transparent 1.0 in binaural mode; velvety sine pulse on speakers)
  private readonly isoGain: GainNode;
  private readonly isoLfo: OscillatorNode;
  private readonly isoLfoDepth: GainNode;

  // Master binaural output gain
  private readonly outputGain: GainNode;

  private started = false;
  private disposed = false;
  private active = false;
  private autoTuck = false;
  private outputRoute: AudioOutputRoute = 'headphones';
  private carrierDriftSlot = 0;

  private config: BinauralConfig = {
    enabled: true,
    beatHz: 14,
    carrierHz: 196,
    harmonicLock: true,
    toneStyle: 'velvet',
    deliveryMode: 'auto',
    volume: 0.34,
  };

  private musicalRootHz = 130.81278265;
  private snapshot: BinauralStateSnapshot = {
    leftEarHz: 189,
    rightEarHz: 203,
    activeCarrierHz: 196,
    activeBeatHz: 14,
    activeDeliveryMode: 'binaural',
    audioOutputRoute: 'headphones',
  };

  constructor(ctx: AudioContext) {
    this.ctx = ctx;

    this.leftOsc = ctx.createOscillator();
    this.leftOsc.type = 'sine';

    this.rightOsc = ctx.createOscillator();
    this.rightOsc.type = 'sine';

    this.leftSubOsc = ctx.createOscillator();
    this.leftSubOsc.type = 'sine';

    this.rightSubOsc = ctx.createOscillator();
    this.rightSubOsc.type = 'sine';

    this.leftSubGain = ctx.createGain();
    this.leftSubGain.gain.value = VELVET_SUB_GAIN;
    this.leftSubGain.channelCount = 1;
    this.leftSubGain.channelCountMode = 'explicit';

    this.rightSubGain = ctx.createGain();
    this.rightSubGain.gain.value = VELVET_SUB_GAIN;
    this.rightSubGain.channelCount = 1;
    this.rightSubGain.channelCountMode = 'explicit';

    // Independent mutually-prime pink-velvet cushions (7.1s L, 8.3s R)
    this.leftMaskSrc = ctx.createBufferSource();
    this.leftMaskSrc.buffer = createIndependentPinkBuffer(ctx, 7.1, 0x31415926);
    this.leftMaskSrc.loop = true;

    this.rightMaskSrc = ctx.createBufferSource();
    this.rightMaskSrc.buffer = createIndependentPinkBuffer(ctx, 8.3, 0x27182818);
    this.rightMaskSrc.loop = true;

    const makeMaskHp = (): BiquadFilterNode => {
      const f = ctx.createBiquadFilter();
      f.type = 'highpass';
      f.frequency.value = 310;
      f.Q.value = Math.SQRT1_2;
      f.channelCount = 1;
      f.channelCountMode = 'explicit';
      return f;
    };

    this.leftMaskHp1 = makeMaskHp();
    this.leftMaskHp2 = makeMaskHp();
    this.rightMaskHp1 = makeMaskHp();
    this.rightMaskHp2 = makeMaskHp();

    this.leftMaskGain = ctx.createGain();
    this.leftMaskGain.gain.value = VELVET_MASK_GAIN;
    this.leftMaskGain.channelCount = 1;
    this.leftMaskGain.channelCountMode = 'explicit';

    this.rightMaskGain = ctx.createGain();
    this.rightMaskGain.gain.value = VELVET_MASK_GAIN;
    this.rightMaskGain.channelCount = 1;
    this.rightMaskGain.channelCountMode = 'explicit';

    // Explicit mono channel gains & warm filters before merger (strict L/R separation)
    this.leftChannelGain = ctx.createGain();
    this.leftChannelGain.gain.value = 1;
    this.leftChannelGain.channelCount = 1;
    this.leftChannelGain.channelCountMode = 'explicit';

    this.rightChannelGain = ctx.createGain();
    this.rightChannelGain.gain.value = 1;
    this.rightChannelGain.channelCount = 1;
    this.rightChannelGain.channelCountMode = 'explicit';

    this.leftFilter = ctx.createBiquadFilter();
    this.leftFilter.type = 'lowpass';
    this.leftFilter.frequency.value = VELVET_LP_HZ;
    this.leftFilter.Q.value = 0.55;
    this.leftFilter.channelCount = 1;
    this.leftFilter.channelCountMode = 'explicit';

    this.rightFilter = ctx.createBiquadFilter();
    this.rightFilter.type = 'lowpass';
    this.rightFilter.frequency.value = VELVET_LP_HZ;
    this.rightFilter.Q.value = 0.55;
    this.rightFilter.channelCount = 1;
    this.rightFilter.channelCountMode = 'explicit';

    // ChannelMergerNode(2): input 0 -> strictly Left (ch 0), input 1 -> strictly Right (ch 1)
    this.merger = ctx.createChannelMerger(2);
    this.merger.channelCount = 1;
    this.merger.channelCountMode = 'explicit';
    this.merger.channelInterpretation = 'discrete';

    // Dual-irrational stereo breathing VCA (multiplies L and R independently with zero cross-bleed)
    this.breathGain = ctx.createGain();
    this.breathGain.gain.value = 1;
    this.breathGain.channelCount = 2;
    this.breathGain.channelCountMode = 'explicit';
    this.breathGain.channelInterpretation = 'speakers';

    this.breathLfoA = ctx.createOscillator();
    this.breathLfoA.type = 'sine';
    this.breathLfoA.frequency.value = 0.043;

    this.breathLfoADepth = ctx.createGain();
    this.breathLfoADepth.gain.value = VELVET_BREATH_DEPTH_A;

    this.breathLfoB = ctx.createOscillator();
    this.breathLfoB.type = 'sine';
    this.breathLfoB.frequency.value = 0.067;

    this.breathLfoBDepth = ctx.createGain();
    this.breathLfoBDepth.gain.value = VELVET_BREATH_DEPTH_B;

    this.breathLfoA.connect(this.breathLfoADepth);
    this.breathLfoADepth.connect(this.breathGain.gain);
    this.breathLfoB.connect(this.breathLfoBDepth);
    this.breathLfoBDepth.connect(this.breathGain.gain);

    // Speaker-safe Isochronic pulse VCA
    this.isoGain = ctx.createGain();
    this.isoGain.gain.value = 1;
    this.isoGain.channelCount = 2;
    this.isoGain.channelCountMode = 'explicit';
    this.isoGain.channelInterpretation = 'speakers';

    this.isoLfo = ctx.createOscillator();
    this.isoLfo.type = 'sine';
    this.isoLfo.frequency.value = 14;

    this.isoLfoDepth = ctx.createGain();
    this.isoLfoDepth.gain.value = 0;

    this.isoLfo.connect(this.isoLfoDepth);
    this.isoLfoDepth.connect(this.isoGain.gain);

    // Master stereo output gain
    this.outputGain = ctx.createGain();
    this.outputGain.gain.value = 0;
    this.outputGain.channelCount = 2;
    this.outputGain.channelCountMode = 'explicit';
    this.outputGain.channelInterpretation = 'speakers';

    // Wire strictly isolated Left channel -> merger input 0
    this.leftOsc.connect(this.leftChannelGain);
    this.leftSubOsc.connect(this.leftSubGain);
    this.leftSubGain.connect(this.leftChannelGain);
    this.leftMaskSrc.connect(this.leftMaskHp1);
    this.leftMaskHp1.connect(this.leftMaskHp2);
    this.leftMaskHp2.connect(this.leftMaskGain);
    this.leftMaskGain.connect(this.leftChannelGain);
    this.leftChannelGain.connect(this.leftFilter);
    this.leftFilter.connect(this.merger, 0, 0);

    // Wire strictly isolated Right channel -> merger input 1
    this.rightOsc.connect(this.rightChannelGain);
    this.rightSubOsc.connect(this.rightSubGain);
    this.rightSubGain.connect(this.rightChannelGain);
    this.rightMaskSrc.connect(this.rightMaskHp1);
    this.rightMaskHp1.connect(this.rightMaskHp2);
    this.rightMaskHp2.connect(this.rightMaskGain);
    this.rightMaskGain.connect(this.rightChannelGain);
    this.rightChannelGain.connect(this.rightFilter);
    this.rightFilter.connect(this.merger, 0, 1);

    // Wire stereo merger -> breathGain -> isoGain -> outputGain
    this.merger.connect(this.breathGain);
    this.breathGain.connect(this.isoGain);
    this.isoGain.connect(this.outputGain);
  }

  get output(): AudioNode {
    return this.outputGain;
  }

  getState(): BinauralStateSnapshot {
    return { ...this.snapshot };
  }

  start(config: BinauralConfig, musicalRootHz: number, autoTuck = false): void {
    if (this.disposed) return;

    this.config = {
      ...config,
      toneStyle: config.toneStyle ?? 'velvet',
      deliveryMode: config.deliveryMode ?? 'auto',
    };
    this.musicalRootHz = musicalRootHz;
    this.autoTuck = autoTuck;
    this.active = true;

    const { leftEarHz, rightEarHz } = this.computeFrequencies();
    const now = this.ctx.currentTime;

    if (!this.started) {
      this.leftOsc.frequency.setValueAtTime(leftEarHz, now);
      this.rightOsc.frequency.setValueAtTime(rightEarHz, now);
      this.leftSubOsc.frequency.setValueAtTime(leftEarHz * 0.5, now);
      this.rightSubOsc.frequency.setValueAtTime(rightEarHz * 0.5, now);
      this.outputGain.gain.setValueAtTime(0, now);

      this.leftOsc.start(now);
      this.rightOsc.start(now);
      this.leftSubOsc.start(now);
      this.rightSubOsc.start(now);
      this.leftMaskSrc.start(now);
      this.rightMaskSrc.start(now);
      this.breathLfoA.start(now);
      this.breathLfoB.start(now);
      this.isoLfo.start(now);
      this.started = true;
    }

    this.applyParameters(0.06);
  }

  stop(): void {
    if (this.disposed) return;
    this.active = false;
    const now = this.ctx.currentTime;
    smoothParam(this.outputGain.gain, 0, now, 0.045);
  }

  update(config: BinauralConfig, musicalRootHz?: number, autoTuck?: boolean): void {
    if (this.disposed) return;
    this.config = {
      ...config,
      toneStyle: config.toneStyle ?? 'velvet',
      deliveryMode: config.deliveryMode ?? 'auto',
    };
    if (musicalRootHz !== undefined && Number.isFinite(musicalRootHz)) {
      this.musicalRootHz = musicalRootHz;
    }
    if (autoTuck !== undefined) {
      this.autoTuck = autoTuck;
    }
    this.applyParameters(0.055);
  }

  setOutputRoute(route: AudioOutputRoute): void {
    if (this.disposed || route === this.outputRoute) return;
    this.outputRoute = route;
    this.applyParameters(0.14);
  }

  setMusicalRootHz(musicalRootHz: number, glideSec = 0.075): void {
    if (this.disposed || !Number.isFinite(musicalRootHz)) return;
    if (Math.abs(musicalRootHz - this.musicalRootHz) < 0.01) return;
    this.musicalRootHz = musicalRootHz;
    // Smooth glide when harmonic lock follows a key/root change or pivot-chord modulation
    this.applyParameters(clamp(glideSec, 0.04, 1.5));
  }

  /**
   * Called slowly (~2 Hz) by the Macro-Director across multi-hour sessions.
   * Gently rotates consonant harmonic carrier anchors (root / 5th / 4th inside 140-240 Hz)
   * every ~5.3 minutes in Velvet + Harmonic Lock mode to prevent cochlear habituation
   * while preserving exact beatHz.
   */
  stepEvolution(elapsedSec: number): void {
    if (this.disposed || !this.active || !this.started) return;
    const safeSec = Math.max(0, Number.isFinite(elapsedSec) ? elapsedSec : 0);
    const nextSlot = Math.floor(safeSec / CARRIER_DRIFT_INTERVAL_SEC);
    if (nextSlot === this.carrierDriftSlot) return;
    this.carrierDriftSlot = nextSlot;

    if ((this.config.toneStyle ?? 'velvet') === 'velvet' && this.config.harmonicLock) {
      // Ultra-smooth 2.2s glide to next consonant harmonic interval anchor
      this.applyParameters(2.2);
    }
  }

  private resolveDeliveryMode(): 'binaural' | 'isochronic' {
    const mode: BinauralDeliveryMode = this.config.deliveryMode ?? 'auto';
    if (mode === 'binaural' || mode === 'isochronic') return mode;
    return this.outputRoute === 'speakers' ? 'isochronic' : 'binaural';
  }

  private computeFrequencies(): BinauralStateSnapshot {
    const activeBeatHz = clamp(this.config.beatHz, 1, 45);
    const isVelvet = (this.config.toneStyle ?? 'velvet') === 'velvet';

    let activeCarrierHz: number;
    if (this.config.harmonicLock) {
      if (isVelvet) {
        const anchors = computeConsonantCarrierAnchors(this.musicalRootHz, 140, 240);
        activeCarrierHz = anchors[this.carrierDriftSlot % anchors.length];
      } else {
        activeCarrierHz = computeHarmonicCarrierHz(this.musicalRootHz, 140, 240);
      }
    } else {
      activeCarrierHz = clamp(this.config.carrierHz, 100, 350);
    }

    const activeDeliveryMode = this.resolveDeliveryMode();

    const leftEarHz =
      activeDeliveryMode === 'isochronic'
        ? activeCarrierHz
        : Math.max(40, activeCarrierHz - activeBeatHz * 0.5);
    const rightEarHz =
      activeDeliveryMode === 'isochronic'
        ? activeCarrierHz
        : activeCarrierHz + activeBeatHz * 0.5;

    this.snapshot = {
      leftEarHz,
      rightEarHz,
      activeCarrierHz,
      activeBeatHz,
      activeDeliveryMode,
      audioOutputRoute: this.outputRoute,
    };

    return this.snapshot;
  }

  private applyParameters(timeConstant: number): void {
    const { leftEarHz, rightEarHz, activeBeatHz, activeDeliveryMode } =
      this.computeFrequencies();
    const now = this.ctx.currentTime;
    const style: BinauralToneStyle = this.config.toneStyle ?? 'velvet';
    const isVelvet = style === 'velvet';
    const isIsochronic = activeDeliveryMode === 'isochronic';

    // Smoothly ramp primary and sub-octave oscillators (strictly L/2 and R/2)
    smoothParam(this.leftOsc.frequency, leftEarHz, now, timeConstant);
    smoothParam(this.rightOsc.frequency, rightEarHz, now, timeConstant);
    smoothParam(this.leftSubOsc.frequency, leftEarHz * 0.5, now, timeConstant);
    smoothParam(this.rightSubOsc.frequency, rightEarHz * 0.5, now, timeConstant);

    // Speaker-safe Isochronic pulse envelope (transparent 1.0 when in true binaural mode)
    const isoDepth = isIsochronic
      ? isVelvet
        ? ISO_VELVET_DEPTH
        : ISO_PURE_DEPTH
      : 0;
    const isoBase = 1 - isoDepth;
    smoothParam(this.isoLfo.frequency, activeBeatHz, now, timeConstant);
    smoothParam(this.isoGain.gain, isoBase, now, 0.08);
    smoothParam(this.isoLfoDepth.gain, isoDepth, now, 0.08);

    // Velvet comfort layer parameters (sub warmth + uncorrelated pink halo + dual-irrational breath)
    const subGain = isVelvet ? VELVET_SUB_GAIN : 0;
    const maskGain = isVelvet ? VELVET_MASK_GAIN : 0;
    const lpCutoff = isVelvet ? VELVET_LP_HZ : PURE_LP_HZ;
    const breathA = isVelvet ? VELVET_BREATH_DEPTH_A : 0;
    const breathB = isVelvet ? VELVET_BREATH_DEPTH_B : 0;

    smoothParam(this.leftSubGain.gain, subGain, now, 0.07);
    smoothParam(this.rightSubGain.gain, subGain, now, 0.07);
    smoothParam(this.leftMaskGain.gain, maskGain, now, 0.09);
    smoothParam(this.rightMaskGain.gain, maskGain, now, 0.09);
    smoothParam(this.leftFilter.frequency, lpCutoff, now, 0.07);
    smoothParam(this.rightFilter.frequency, lpCutoff, now, 0.07);
    smoothParam(this.breathLfoADepth.gain, breathA, now, 0.08);
    smoothParam(this.breathLfoBDepth.gain, breathB, now, 0.08);

    // Silkier logarithmic gain curve (normVol^1.85) so low settings tuck delicately beneath music
    const normVol = clamp(this.config.volume, 0, 1);
    const tuckMul = this.autoTuck ? AUTO_TUCK_GAIN : 1;
    const styleNorm = isVelvet ? 0.96 : 1.0;
    const isoNorm = isIsochronic ? 1.12 : 1.0;
    const targetGain =
      this.active && this.config.enabled
        ? 0.2 * Math.pow(normVol, 1.85) * tuckMul * styleNorm * isoNorm
        : 0;

    smoothParam(this.outputGain.gain, targetGain, now, timeConstant);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.active = false;

    if (this.started) {
      try {
        this.leftOsc.stop();
        this.rightOsc.stop();
        this.leftSubOsc.stop();
        this.rightSubOsc.stop();
        this.leftMaskSrc.stop();
        this.rightMaskSrc.stop();
        this.breathLfoA.stop();
        this.breathLfoB.stop();
        this.isoLfo.stop();
      } catch {
        // Oscillators may already be stopped
      }
    }

    this.leftOsc.disconnect();
    this.rightOsc.disconnect();
    this.leftSubOsc.disconnect();
    this.rightSubOsc.disconnect();
    this.leftSubGain.disconnect();
    this.rightSubGain.disconnect();
    this.leftMaskSrc.disconnect();
    this.rightMaskSrc.disconnect();
    this.leftMaskHp1.disconnect();
    this.leftMaskHp2.disconnect();
    this.rightMaskHp1.disconnect();
    this.rightMaskHp2.disconnect();
    this.leftMaskGain.disconnect();
    this.rightMaskGain.disconnect();
    this.leftChannelGain.disconnect();
    this.rightChannelGain.disconnect();
    this.leftFilter.disconnect();
    this.rightFilter.disconnect();
    this.merger.disconnect();
    this.breathLfoA.disconnect();
    this.breathLfoADepth.disconnect();
    this.breathLfoB.disconnect();
    this.breathLfoBDepth.disconnect();
    this.breathGain.disconnect();
    this.isoLfo.disconnect();
    this.isoLfoDepth.disconnect();
    this.isoGain.disconnect();
    this.outputGain.disconnect();
  }
}
