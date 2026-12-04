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
  param.setTargetAtTime(safeTarget, now, Math.max(0.005, timeConstant));
}

/**
 * Generates a warm, silky stereo algorithmic convolution reverb impulse response in memory.
 */
export function createReverbImpulseResponse(
  ctx: AudioContext,
  durationSec = 3.2,
  decay = 2.6,
  lowpassHz = 4800
): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(2, length, sampleRate);
  const preDelaySamples = Math.floor(sampleRate * 0.012);
  const attackSamples = Math.floor(sampleRate * 0.018);

  // 1-pole low-pass coefficient for velvety high-frequency damping
  const rc = 1 / (2 * Math.PI * clamp(lowpassHz, 600, 14000));
  const dt = 1 / sampleRate;
  const alpha = dt / (rc + dt);

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lpState = 0;
    // Slight deterministic offset in stereo decorrelation
    let seed = ch === 0 ? 0x243f6a88 : 0x85a308d3;

    for (let i = 0; i < length; i++) {
      if (i < preDelaySamples) {
        data[i] = 0;
        continue;
      }

      // Fast LCG pseudo-random in [-1, 1] for consistent, crisp reverb density
      seed = (Math.imul(1664525, seed) + 1013904223) | 0;
      const white = (seed >>> 0) / 2147483648 - 1;

      const idx = i - preDelaySamples;
      const envDecay = Math.pow(1 - idx / (length - preDelaySamples), decay);
      const envAttack = idx < attackSamples ? idx / attackSamples : 1;

      // Progressive damping over time so late tail is warmer than early reflections
      const timeAlpha = alpha * (1 - 0.65 * (idx / length));
      lpState += timeAlpha * (white - lpState);
      data[i] = lpState * envDecay * envAttack * 0.85;
    }
  }

  return buffer;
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
    Math.floor(sampleRate * 0.35),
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
