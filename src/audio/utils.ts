export interface KeyDefinition {
  index: number;
  name: string;
  shortName: string;
  /** Tonic MIDI note in octave 3 (48..55) */
  rootMidi: number;
  /** Tonic frequency in Hz (octave 3) */
  rootHz: number;
  /** Semitone offsets for 5-note pentatonic scale */
  pentatonic: readonly number[];
  /** Semitone offsets for 7-note diatonic scale */
  scale: readonly number[];
}

/**
 * Butterworth Q for Web Audio `lowpass` / `highpass` BiquadFilterNodes.
 *
 * For these two types the Web Audio spec reads Q in dB (alpha = sin(w0) / (2 * 10^(Q/20))).
 * Butterworth (no resonant peak) is linear Q = 1/sqrt(2), which is 20*log10(0.7071) = -3.0103 dB.
 * A value of `Math.SQRT1_2` here gives linear Q 1.085 (+0.7 dB peak); never use positive Q on
 * Butterworth LP/HP filters. Other types (peaking, bandpass, allpass, notch) keep linear Q.
 */
export const BUTTERWORTH_Q_DB = -3.0103;

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function normalizeKeyIndex(keyIndex: number): number {
  const rounded = Number.isFinite(keyIndex) ? Math.round(keyIndex) : 0;
  return ((rounded % 4) + 4) % 4;
}

export const KEY_DEFINITIONS: readonly KeyDefinition[] = [
  {
    index: 0,
    name: 'C minor',
    shortName: 'Cm',
    rootMidi: 48, // C3 (~130.81 Hz)
    rootHz: midiToHz(48),
    pentatonic: [0, 3, 5, 7, 10],
    scale: [0, 2, 3, 5, 7, 8, 10],
  },
  {
    index: 1,
    name: 'D minor',
    shortName: 'Dm',
    rootMidi: 50, // D3 (~146.83 Hz)
    rootHz: midiToHz(50),
    pentatonic: [0, 3, 5, 7, 10],
    scale: [0, 2, 3, 5, 7, 8, 10],
  },
  {
    index: 2,
    name: 'F major',
    shortName: 'Fmaj',
    rootMidi: 53, // F3 (~174.61 Hz)
    rootHz: midiToHz(53),
    pentatonic: [0, 2, 4, 7, 9],
    scale: [0, 2, 4, 5, 7, 9, 11],
  },
  {
    index: 3,
    name: 'G minor',
    shortName: 'Gm',
    rootMidi: 55, // G3 (~196.00 Hz)
    rootHz: midiToHz(55),
    pentatonic: [0, 3, 5, 7, 10],
    scale: [0, 2, 3, 5, 7, 8, 10],
  },
] as const;

export function getKeyDefinition(keyIndex: number): KeyDefinition {
  return KEY_DEFINITIONS[normalizeKeyIndex(keyIndex)];
}

/**
 * Finds the octave of `rootHz` inside [minHz, maxHz] (default 140–240 Hz).
 * Because 240/140 < 2, pitch classes like C (130.81 Hz / 261.63 Hz) straddle the range;
 * for those, snaps to the pure 3rd harmonic / perfect fifth (rootHz * 1.5) inside [minHz, maxHz]
 * (e.g. C -> G3 196.22 Hz) so the carrier remains maximally consonant and strictly in-range.
 */
export function computeHarmonicCarrierHz(
  rootHz: number,
  minHz = 140,
  maxHz = 240
): number {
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

  const octaveMatch = shiftIntoRange(safeRoot);
  if (octaveMatch !== null) {
    return octaveMatch;
  }

  const fifthMatch = shiftIntoRange(safeRoot * 1.5);
  if (fifthMatch !== null) {
    return fifthMatch;
  }

  return clamp(safeRoot, minHz, maxHz);
}

const smoothedTargets = new WeakMap<AudioParam, number>();

/** Invalidate a previous smooth target before replacing automation on the same param. */
export function resetParamAutomation(param: AudioParam, now: number, value = param.value): void {
  smoothedTargets.delete(param);
  param.cancelScheduledValues(now);
  param.setValueAtTime(value, now);
}

/**
 * Click-free exponential approach parameter ramp via setTargetAtTime.
 */
export function smoothParam(
  param: AudioParam,
  target: number,
  now: number,
  timeConstant = 0.05
): void {
  const safeTarget = Number.isFinite(target) ? target : 0;
  if (smoothedTargets.get(param) === safeTarget) return;
  param.setTargetAtTime(safeTarget, now, Math.max(0.005, timeConstant));
  smoothedTargets.set(param, safeTarget);
}

/** One cancellable retirement per branch, with an immediate path for suspend/dispose. */
export class FadeRetirement {
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly retire: () => void) {}

  schedule(ms: number): void {
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      this.retire();
    }, ms);
  }

  cancel(): void {
    if (this.timer === undefined) return;
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  finish(): void {
    this.cancel();
    this.retire();
  }
}

export function startSine(ctx: AudioContext, frequency: number, dest: AudioNode, now: number): OscillatorNode {
  const osc = ctx.createOscillator();
  osc.frequency.setValueAtTime(frequency, now);
  osc.connect(dest);
  osc.start(now);
  return osc;
}

export function stopSource(source: AudioScheduledSourceNode): void {
  source.stop();
  source.disconnect();
}

/** Tracks finite voices that can also be retired immediately once their bus is muted. */
export class ScheduledVoices {
  private readonly voices = new Map<AudioScheduledSourceNode, () => void>();

  track(primary: AudioScheduledSourceNode, cleanup: () => void, ...companions: AudioScheduledSourceNode[]): void {
    const release = () => {
      primary.onended = null;
      this.voices.delete(primary);
      cleanup();
    };
    this.voices.set(primary, () => {
      primary.stop();
      for (const source of companions) source.stop();
      release();
    });
    primary.onended = release;
  }

  stop(): void {
    for (const release of this.voices.values()) release();
  }
}

/**
 * Pre-allocated fixed stereo panner bank (default 9 lanes across [-0.64, +0.64]).
 * Eliminates tens of thousands of per-note StereoPannerNode + setTimeout disconnect allocations
 * during multi-hour sessions, keeping GC jitter and WebKit memory strictly flat.
 */
export interface StereoPannerPool {
  pick: (pan: number) => StereoPannerNode;
  dispose: () => void;
}

export function createStereoPannerPool(
  ctx: AudioContext,
  dest: AudioNode,
  maxSpread = 0.64,
  laneCount = 9
): StereoPannerPool {
  const count = Math.max(3, laneCount);
  const panners: StereoPannerNode[] = [];
  for (let i = 0; i < count; i++) {
    const pan = -maxSpread + (2 * maxSpread * i) / (count - 1);
    const node = ctx.createStereoPanner();
    node.pan.value = pan;
    node.connect(dest);
    panners.push(node);
  }

  return {
    pick(pan: number): StereoPannerNode {
      const norm = clamp((pan + maxSpread) / (2 * maxSpread), 0, 1);
      const idx = Math.round(norm * (panners.length - 1));
      return panners[idx];
    },
    dispose(): void {
      for (const p of panners) {
        p.disconnect();
      }
      panners.length = 0;
    },
  };
}

/**
 * Generates a warm, silky stereo algorithmic convolution reverb impulse response in memory
 * with natural early-reflection diffusion taps and progressively darkened late tail
 * (zero metallic comb ringing over multi-hour sessions).
 */
export function createReverbImpulseResponse(
  ctx: AudioContext,
  durationSec = 3.2,
  decay = 2.6,
  lowpassHz = 4400
): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(2, length, sampleRate);
  const preDelaySamples = Math.floor(sampleRate * 0.016);
  const attackSamples = Math.floor(sampleRate * 0.032);

  // 1-pole low-pass coefficient for velvety high-frequency damping
  const rc = 1 / (2 * Math.PI * clamp(lowpassHz, 600, 14000));
  const dt = 1 / sampleRate;
  const alpha = dt / (rc + dt);

  // Gentle decorrelated stereo early reflection tap offsets (ms)
  const earlyTapsL = [19, 31, 47, 67, 89];
  const earlyTapsR = [23, 37, 53, 73, 97];

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lpState = 0;
    let lpState2 = 0;
    let seed = ch === 0 ? 0x243f6a88 : 0x85a308d3;

    for (let i = 0; i < length; i++) {
      if (i < preDelaySamples) {
        data[i] = 0;
        continue;
      }

      // Fast LCG pseudo-random in [-1, 1] with gentle Velvet-style density taper
      seed = (Math.imul(1664525, seed) + 1013904223) | 0;
      const white = (seed >>> 0) / 2147483648 - 1;

      const idx = i - preDelaySamples;
      const frac = idx / Math.max(1, length - preDelaySamples);
      const envDecay = Math.pow(1 - frac, decay);
      // Smooth sine-squared bloom avoids abrupt reverb onset transients
      const envAttack =
        idx < attackSamples
          ? Math.sin((idx / attackSamples) * Math.PI * 0.5)
          : 1;

      // Dual-pole progressive damping so late tail loses harsh 3-6 kHz energy smoothly
      const timeAlpha = alpha * (1 - 0.72 * frac);
      lpState += timeAlpha * (white - lpState);
      lpState2 += timeAlpha * 1.15 * (lpState - lpState2);
      data[i] = lpState2 * envDecay * envAttack * 0.92;
    }

    // Soft diffuse early reflections for intimate wooden-room depth
    const taps = ch === 0 ? earlyTapsL : earlyTapsR;
    for (let t = 0; t < taps.length; t++) {
      const center = Math.floor((taps[t] / 1000) * sampleRate);
      const amp = 0.12 * Math.pow(0.76, t) * (t % 2 === 0 ? 1 : -1);
      for (let k = -3; k <= 3; k++) {
        const idx = center + k;
        if (idx >= preDelaySamples && idx < length) {
          const w = 1 - Math.abs(k) / 4;
          data[idx] += amp * w * 0.35;
        }
      }
    }
  }

  return buffer;
}

/**
 * Modulated lush reverb send stage:
 * High-pass (clears <200 Hz mud) -> subtle dual-LFO stereo micro-chorus diffusion
 * (eliminates static convolver ringing like Valhalla/Lexicon halls) -> ConvolverNode -> wetGain.
 */
export interface ModulatedReverbBus {
  input: AudioNode;
  wetGain: GainNode;
  start: (now: number) => void;
  stop: () => void;
  dispose: () => void;
}

export function createModulatedReverbBus(
  ctx: AudioContext,
  opts: {
    durationSec: number;
    decay: number;
    lowpassHz: number;
    highpassHz?: number;
    initialWet?: number;
    modDepthSec?: number;
  }
): ModulatedReverbBus {
  const input = ctx.createGain();
  input.channelCount = 2;
  input.channelCountMode = 'explicit';

  const sendHp = ctx.createBiquadFilter();
  sendHp.type = 'highpass';
  sendHp.frequency.value = opts.highpassHz ?? 220;
  sendHp.Q.value = BUTTERWORTH_Q_DB;

  // Dual-channel asynchronous micro-pitch diffusion before the convolver
  const splitter = ctx.createChannelSplitter(2);
  const delayL = ctx.createDelay(0.05);
  const delayR = ctx.createDelay(0.05);
  delayL.delayTime.value = 0.014;
  delayR.delayTime.value = 0.019;

  const depth = opts.modDepthSec ?? 0.0009;
  const depthL = ctx.createGain();
  depthL.gain.value = depth;
  const depthR = ctx.createGain();
  depthR.gain.value = depth * 1.15;

  depthL.connect(delayL.delayTime);
  depthR.connect(delayR.delayTime);

  const merger = ctx.createChannelMerger(2);

  const convolver = ctx.createConvolver();
  convolver.buffer = createReverbImpulseResponse(
    ctx,
    opts.durationSec,
    opts.decay,
    opts.lowpassHz
  );

  // Subtle post-tail warmth trim so high-frequency reverb haze never builds up
  const tailDamp = ctx.createBiquadFilter();
  tailDamp.type = 'lowpass';
  tailDamp.frequency.value = opts.lowpassHz;
  tailDamp.Q.value = 0.55;

  const wetGain = ctx.createGain();
  wetGain.gain.value = opts.initialWet ?? 0.5;
  wetGain.channelCount = 2;
  wetGain.channelCountMode = 'explicit';

  sendHp.connect(splitter);
  splitter.connect(delayL, 0);
  splitter.connect(delayR, 1);
  delayL.connect(merger, 0, 0);
  delayR.connect(merger, 0, 1);
  merger.connect(convolver);
  convolver.connect(tailDamp);
  tailDamp.connect(wetGain);

  let lfos: [OscillatorNode, OscillatorNode] | null = null;
  let disposed = false;
  function stop(): void {
    if (!lfos) return;
    input.disconnect(sendHp);
    for (const lfo of lfos) stopSource(lfo);
    lfos = null;
  }

  return {
    input,
    wetGain,
    start(now: number): void {
      if (disposed || lfos) return;
      input.connect(sendHp);
      lfos = [startSine(ctx, 0.17, depthL, now), startSine(ctx, 0.23, depthR, now)];
    },
    stop,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      stop();
      input.disconnect();
      sendHp.disconnect();
      splitter.disconnect();
      delayL.disconnect();
      delayR.disconnect();
      depthL.disconnect();
      depthR.disconnect();
      merger.disconnect();
      convolver.disconnect();
      tailDamp.disconnect();
      wetGain.disconnect();
    },
  };
}

/**
 * Creates a seamless looping stereo AudioBuffer using an equal-power cosine/sine crossfade
 * across the loop boundary so repeated playback never clicks or bumps.
 */
export function createSeamlessStereoBuffer(
  ctx: AudioContext,
  durationSec: number,
  generateChannel: (
    channelIndex: number,
    totalSamples: number,
    sampleRate: number
  ) => Float32Array
): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const loopLength = Math.max(sampleRate, Math.floor(sampleRate * durationSec));
  const fadeSamples = Math.min(
    Math.floor(sampleRate * 0.6),
    Math.floor(loopLength * 0.15)
  );
  const totalSamples = loopLength + fadeSamples;
  const buffer = ctx.createBuffer(2, loopLength, sampleRate);

  for (let ch = 0; ch < 2; ch++) {
    const raw = generateChannel(ch, totalSamples, sampleRate);
    const out = buffer.getChannelData(ch);

    for (let i = 0; i < loopLength; i++) {
      if (i < fadeSamples) {
        const t = i / fadeSamples;
        const fadeIn = Math.sin(t * Math.PI * 0.5);
        const fadeOut = Math.cos(t * Math.PI * 0.5);
        out[i] = raw[i] * fadeIn + raw[loopLength + i] * fadeOut;
      } else {
        out[i] = raw[i];
      }
    }
  }

  return buffer;
}

/**
 * 100% linear (0.000% THD) for |x| <= threshold; C1-smooth hyperbolic ceiling only for rare
 * extreme excursions, mathematically guaranteeing output never exceeds ±ceiling.
 */
export function softLimitCeiling(
  x: number,
  threshold = 0.78,
  ceiling = 0.92
): number {
  const ax = Math.abs(x);
  if (ax <= threshold) return x;
  const head = Math.max(1e-4, ceiling - threshold);
  const shaped = threshold + head * Math.tanh((ax - threshold) / head);
  return x < 0 ? -shaped : shaped;
}

/**
 * Transparent true-peak safety ceiling curve for a 4x-oversampled master WaveShaperNode.
 * Strictly identity (y === x, zero harmonic distortion, zero stereo crosstalk) up to ±threshold,
 * with a C1-smooth asymptotic knee bounded by ±ceiling so digital or inter-sample clipping is impossible.
 */
export function createTransparentSafetyCeilingCurve(
  threshold = 0.8,
  ceiling = 0.93,
  samples = 4097
): Float32Array<ArrayBuffer> {
  const oddSamples = samples % 2 === 1 ? samples : samples + 1;
  const buffer = new ArrayBuffer(oddSamples * 4);
  const curve = new Float32Array(buffer);
  for (let i = 0; i < oddSamples; i++) {
    const x = (i * 2) / (oddSamples - 1) - 1;
    curve[i] = softLimitCeiling(x, threshold, ceiling);
  }
  curve[(oddSamples - 1) / 2] = 0;
  return curve;
}

/**
 * Gentle tanh soft-clipping WaveShaper curve for warm analog saturation.
 */
export function createWarmSaturationCurve(drive = 1.4, samples = 2048): Float32Array<ArrayBuffer> {
  const buffer = new ArrayBuffer(samples * 4);
  const curve = new Float32Array(buffer);
  const norm = Math.tanh(drive);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = Math.tanh(x * drive) / norm;
  }
  return curve;
}
