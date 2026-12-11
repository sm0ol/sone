// The native engine and the worklet report music separately from noise and
// tones. The master scope still controls how much of the whole mix is visible.
export function createMusicResponse() {
  return {
    bass: 0, body: 0, presence: 0, air: 0,
    impulse: new Float32Array(6),
    strike: new Float32Array(6),
    trail: new Float32Array(6),
    level: 0, sounding: 1,
    fallback: new Float32Array(4),
  };
}

type Response = ReturnType<typeof createMusicResponse>;

// Older hosts and the legacy Web Audio graph supply just PCM. Use the same
// broad frequency regions, with no invented note events between samples.
function estimateBands(samples: Float32Array, out: Float32Array) {
  let bass = 0, mid = 0, high = 0;
  out.fill(0);
  for (let i = 0; i < samples.length; ++i) {
    const s = samples[i];
    bass += 0.021 * (s - bass);
    mid += 0.072 * (s - mid);
    high += 0.23 * (s - high);
    out[0] += bass * bass;
    out[1] += (mid - bass) ** 2;
    out[2] += (high - mid) ** 2;
    out[3] += (s - high) ** 2;
  }
  for (let i = 0; i < 4; i++) out[i] = Math.sqrt(out[i] / Math.max(1, samples.length));
  return out;
}

function compress(value: number, knee: number) {
  return value / (value + knee);
}

export function followMusic(
  r: Response, samples: Float32Array, meters: Float32Array | undefined,
  masterRms: number, elapsedMs: number,
) {
  const bands = meters ?? estimateBands(samples, r.fallback);
  const rise = 1 - Math.exp(-elapsedMs / 95);
  const fall = 1 - Math.exp(-elapsedMs / 280);
  const follow = (old: number, next: number) => old + (next - old) * (next > old ? rise : fall);
  r.bass = follow(r.bass, compress(bands[0], 0.038));
  r.body = follow(r.body, compress(bands[1], 0.024));
  r.presence = follow(r.presence, compress(bands[2], 0.016));
  r.air = follow(r.air, compress(bands[3], 0.009));
  r.level = (r.bass + r.body + r.presence + r.air) * 0.25;
  r.sounding = follow(r.sounding, Math.min(1, masterRms * 105));

  // A fast impression followed by a slower ink trail. A chord can excite
  // several registers at once, even when the total output level barely moves.
  const attack = 1 - Math.exp(-elapsedMs / 50);
  const bend = 1 - Math.exp(-elapsedMs / 55);
  const release = 1 - Math.exp(-elapsedMs / 170);
  const linger = 1 - Math.exp(-elapsedMs / 185);
  for (let i = 0; i < 6; i++) {
    const target = compress(meters?.[4 + i] ?? 0, 0.16);
    r.impulse[i] += (target - r.impulse[i]) * (target > r.impulse[i] ? attack : release);
    r.strike[i] += (r.impulse[i] - r.strike[i]) * bend;
    r.trail[i] += (r.strike[i] - r.trail[i]) * linger;
  }
}

// Each pitch bends a different part of the line. Bass notes are broad,
// high notes leave a narrower mark. The echo opens out as the strike fades.
export function noteShape(values: Float32Array, u: number, echo = false) {
  let y = 0;
  for (let i = 0; i < 5; i++) {
    if (values[i] < 0.001) continue;
    const d = (u - (0.19 + 0.155 * i)) * (7 + i * 1.65) * (echo ? 0.73 : 1);
    const d2 = d * d;
    if (d2 < 10) y += values[i] * (1 - 1.75 * d2) * Math.exp(-d2);
  }
  return y;
}
