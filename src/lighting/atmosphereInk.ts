import { ATMOSPHERE_KEYS, type NoiseMixerConfig } from '../types/audio';

const TAU = Math.PI * 2;

// Keep one set of weights per canvas. A fader changes the contour gradually,
// without restarting the wave or changing the phase of the other layers.
export function updateInkWeights(
  weights: NoiseMixerConfig, levels: NoiseMixerConfig, elapsedMs: number,
  normalizationFloor = 0.08,
) {
  let sum = 0;
  for (const key of ATMOSPHERE_KEYS) sum += levels[key];
  const amount = 1 - Math.exp(-elapsedMs / 145);
  for (const key of ATMOSPHERE_KEYS) {
    const target = levels[key] / Math.max(normalizationFloor, sum);
    const next = weights[key] + (target - weights[key]) * amount;
    weights[key] = next < 0.0005 ? 0 : next;
  }
}

// Spatial detail stays coherent from frame to frame. The narrow marks in
// rain and fire appear and recede in place rather than flickering randomly.
export function inkContour(w: NoiseMixerConfig, u: number, phase: number): number {
  const x = u * TAU;
  let y = 0;
  if (w.brown) {
    y += w.brown * (1.08 * Math.sin(1.15 * x - phase) + 0.22 * Math.sin(2.3 * x - phase * 0.7));
  }
  if (w.pink) {
    y += w.pink * (0.55 * Math.sin(2.1 * x + phase) + 0.25 * Math.sin(6.2 * x - phase)
      + 0.12 * Math.sin(15 * x + 2 * phase) + 0.06 * Math.cos(32 * x));
  }
  if (w.white) {
    y += w.white * (0.21 * Math.sin(23 * x + phase) + 0.19 * Math.cos(47 * x - phase)
      + 0.14 * Math.sin(63 * x + 2 * phase));
  }
  if (w.rain) {
    const drops = Math.pow(Math.max(0, Math.sin(12 * x + 1.9 * Math.sin(3 * x))), 10);
    y += w.rain * (0.24 * Math.sin(3 * x - phase) + drops * (0.63 + 0.47 * Math.cos(7 * x + phase * 4)));
  }
  if (w.vinyl) {
    const groove = x * 9 - phase * 1.4;
    y += w.vinyl * (0.44 * Math.sin(groove) + 0.09 * Math.sin(3 * groove + 0.6 * phase));
  }
  if (w.fire) {
    const spark = Math.max(0, Math.cos(4 * x + 2 * Math.sin(x) - phase));
    y += w.fire * (0.4 * Math.sin(2.6 * x + phase) + spark ** 6 * Math.sin(31 * x + phase * 4) * 0.76);
  }
  if (w.wind) {
    const gust = Math.sin(1.5 * x - phase);
    y += w.wind * (0.62 * gust + 0.24 * Math.sin(4 * x + 2 * gust - phase * 1.3));
  }
  if (w.waves) {
    const tide = 2.7 * x - 1.5 * phase;
    y += w.waves * (0.88 * Math.sin(tide) + 0.34 * Math.sin(2 * tide + 0.8) + 0.12 * Math.sin(3 * tide));
  }
  if (w.thunder) {
    const roll = 0.5 + 0.5 * Math.cos(x - phase * 0.8);
    y += w.thunder * roll * (Math.sin(2 * x - phase) + 0.36 * Math.sin(7 * x - 3 * phase));
  }
  if (w.bowl) {
    const radius = Math.abs(x - Math.PI);
    y += w.bowl * Math.cos(radius * 7 - phase * 2) * Math.exp(-radius * 0.72);
  }
  return y;
}
