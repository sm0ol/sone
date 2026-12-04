import type { BinauralConfig, BinauralToneStyle } from '../types/audio';
import { clamp, computeHarmonicCarrierHz, smoothParam } from './utils';

export interface BinauralStateSnapshot {
  leftEarHz: number;
  rightEarHz: number;
  activeCarrierHz: number;
  activeBeatHz: number;
}

const VELVET_SUB_GAIN = 0.126; // -18 dB stereo-isolated sub-octave warmth bed
const VELVET_LP_HZ = 520; // Warm low-pass roll-off per ear
const PURE_LP_HZ = 18000; // Wide-open transparent pass-through in Pure Sine mode
const VELVET_BREATH_DEPTH = 0.04; // +/- 4% gentle amplitude drift at 0.06 Hz
const AUTO_TUCK_GAIN = 0.7943; // ~ -2 dB gentle tuck during quiet or pure-ambient playback

/**
 * First-class true-stereo Binaural Beats synthesis engine (v2 with Velvet Comfort Mode).
 *
 * Strictly isolates Left (ch 0) and Right (ch 1) oscillators + per-ear sub-octave harmonics
 * + per-ear filters through a discrete ChannelMergerNode(2) so there is ZERO stereo bleed
 * in both 'pure' and 'velvet' tone styles.
 *
 * Left Ear  = carrierHz - beatHz / 2  (+ optional -18 dB L/2 sub-octave in Velvet mode)
 * Right Ear = carrierHz + beatHz / 2  (+ optional -18 dB R/2 sub-octave in Velvet mode)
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

  // Per-ear mono sum & warm low-pass filter (strictly 1 channel each before merger)
  private readonly leftChannelGain: GainNode;
  private readonly rightChannelGain: GainNode;
  private readonly leftFilter: BiquadFilterNode;
  private readonly rightFilter: BiquadFilterNode;

  // Strict discrete stereo merger
  private readonly merger: ChannelMergerNode;

  // Ultra-slow 0.06 Hz velvet breathing drift (applied equally to L & R without mixing)
  private readonly breathGain: GainNode;
  private readonly breathLfo: OscillatorNode;
  private readonly breathLfoDepth: GainNode;

  // Master binaural output gain
  private readonly outputGain: GainNode;

  private started = false;
  private disposed = false;
  private active = false;
  private autoTuck = false;

  private config: BinauralConfig = {
    enabled: true,
    beatHz: 14,
    carrierHz: 196,
    harmonicLock: true,
    toneStyle: 'velvet',
    volume: 0.34,
  };

  private musicalRootHz = 130.81278265;
  private snapshot: BinauralStateSnapshot = {
    leftEarHz: 189,
    rightEarHz: 203,
    activeCarrierHz: 196,
    activeBeatHz: 14,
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

    // Stereo breathing VCA (multiplies L and R independently with zero cross-bleed)
    this.breathGain = ctx.createGain();
    this.breathGain.gain.value = 1;
    this.breathGain.channelCount = 2;
    this.breathGain.channelCountMode = 'explicit';
    this.breathGain.channelInterpretation = 'speakers';

    this.breathLfo = ctx.createOscillator();
    this.breathLfo.type = 'sine';
    this.breathLfo.frequency.value = 0.06;

    this.breathLfoDepth = ctx.createGain();
    this.breathLfoDepth.gain.value = VELVET_BREATH_DEPTH;

    this.breathLfo.connect(this.breathLfoDepth);
    this.breathLfoDepth.connect(this.breathGain.gain);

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
    this.leftChannelGain.connect(this.leftFilter);
    this.leftFilter.connect(this.merger, 0, 0);

    // Wire strictly isolated Right channel -> merger input 1
    this.rightOsc.connect(this.rightChannelGain);
    this.rightSubOsc.connect(this.rightSubGain);
    this.rightSubGain.connect(this.rightChannelGain);
    this.rightChannelGain.connect(this.rightFilter);
    this.rightFilter.connect(this.merger, 0, 1);

    // Wire stereo merger -> breathGain -> outputGain
    this.merger.connect(this.breathGain);
    this.breathGain.connect(this.outputGain);
  }

  get output(): AudioNode {
    return this.outputGain;
  }

  getState(): BinauralStateSnapshot {
    return { ...this.snapshot };
  }

  start(config: BinauralConfig, musicalRootHz: number, autoTuck = false): void {
    if (this.disposed) return;

    this.config = { ...config, toneStyle: config.toneStyle ?? 'velvet' };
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
      this.breathLfo.start(now);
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
    this.config = { ...config, toneStyle: config.toneStyle ?? 'velvet' };
    if (musicalRootHz !== undefined && Number.isFinite(musicalRootHz)) {
      this.musicalRootHz = musicalRootHz;
    }
    if (autoTuck !== undefined) {
      this.autoTuck = autoTuck;
    }
    this.applyParameters(0.055);
  }

  setMusicalRootHz(musicalRootHz: number): void {
    if (this.disposed || !Number.isFinite(musicalRootHz)) return;
    if (Math.abs(musicalRootHz - this.musicalRootHz) < 0.01) return;
    this.musicalRootHz = musicalRootHz;
    // Gentle 0.075s glide when harmonic lock follows a key/root change
    this.applyParameters(0.075);
  }

  private computeFrequencies(): BinauralStateSnapshot {
    const activeBeatHz = clamp(this.config.beatHz, 1, 45);
    const activeCarrierHz = this.config.harmonicLock
      ? computeHarmonicCarrierHz(this.musicalRootHz, 140, 240)
      : clamp(this.config.carrierHz, 100, 350);

    const leftEarHz = Math.max(40, activeCarrierHz - activeBeatHz * 0.5);
    const rightEarHz = activeCarrierHz + activeBeatHz * 0.5;

    this.snapshot = {
      leftEarHz,
      rightEarHz,
      activeCarrierHz,
      activeBeatHz,
    };

    return this.snapshot;
  }

  private applyParameters(timeConstant: number): void {
    const { leftEarHz, rightEarHz } = this.computeFrequencies();
    const now = this.ctx.currentTime;
    const style: BinauralToneStyle = this.config.toneStyle ?? 'velvet';
    const isVelvet = style === 'velvet';

    // Smoothly ramp primary and sub-octave oscillators (strictly L/2 and R/2)
    smoothParam(this.leftOsc.frequency, leftEarHz, now, timeConstant);
    smoothParam(this.rightOsc.frequency, rightEarHz, now, timeConstant);
    smoothParam(this.leftSubOsc.frequency, leftEarHz * 0.5, now, timeConstant);
    smoothParam(this.rightSubOsc.frequency, rightEarHz * 0.5, now, timeConstant);

    // Velvet comfort layer parameters
    const subGain = isVelvet ? VELVET_SUB_GAIN : 0;
    const lpCutoff = isVelvet ? VELVET_LP_HZ : PURE_LP_HZ;
    const breathDepth = isVelvet ? VELVET_BREATH_DEPTH : 0;

    smoothParam(this.leftSubGain.gain, subGain, now, 0.07);
    smoothParam(this.rightSubGain.gain, subGain, now, 0.07);
    smoothParam(this.leftFilter.frequency, lpCutoff, now, 0.07);
    smoothParam(this.rightFilter.frequency, lpCutoff, now, 0.07);
    smoothParam(this.breathLfoDepth.gain, breathDepth, now, 0.08);

    // Musical gain curve with gentle ~2 dB auto-tuck during quiet or pure-ambient listening
    const normVol = clamp(this.config.volume, 0, 1);
    const tuckMul = this.autoTuck ? AUTO_TUCK_GAIN : 1;
    // Slight compensation (~0.96) when sub-bed is on so Pure <-> Velvet feels equal in loudness
    const styleNorm = isVelvet ? 0.96 : 1.0;
    const targetGain =
      this.active && this.config.enabled
        ? 0.25 * Math.pow(normVol, 1.4) * tuckMul * styleNorm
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
        this.breathLfo.stop();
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
    this.leftChannelGain.disconnect();
    this.rightChannelGain.disconnect();
    this.leftFilter.disconnect();
    this.rightFilter.disconnect();
    this.merger.disconnect();
    this.breathLfo.disconnect();
    this.breathLfoDepth.disconnect();
    this.breathGain.disconnect();
    this.outputGain.disconnect();
  }
}
