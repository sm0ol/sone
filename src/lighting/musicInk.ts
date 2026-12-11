import { getContinuousDepth, getSoundscapeBalance, type AudioMixConfig } from '../types/audio';
import { inkContour, updateInkWeights } from './atmosphereInk';
import { createMusicResponse, noteShape } from './musicResponse';

const TAU = 2 * Math.PI;

export function createMusicInk(mix: AudioMixConfig) {
  const layers = { ...mix.noise };
  // A quiet atmosphere should add only a trace to the music.
  updateInkWeights(layers, mix.noise, Infinity, 1);
  return {
    layers,
    live: createMusicResponse(),
    weights: {
      relax: Number(mix.mode === 'relax'),
      focus: Number(mix.mode === 'focus'),
      'adhd-beta': Number(mix.mode === 'adhd-beta'),
      'adhd-gamma': Number(mix.mode === 'adhd-gamma'),
    },
    phase: 0, swell: 0, rhythm: 0, energy: 0.22,
    depth: getContinuousDepth(mix),
    balance: getSoundscapeBalance(mix),
  };
}

type MusicInk = ReturnType<typeof createMusicInk>;
const modes = ['relax', 'focus', 'adhd-beta', 'adhd-gamma'] as const;

export function advanceMusicInk(
  ink: MusicInk, mix: AudioMixConfig, energy: number, elapsedMs: number,
) {
  // Crossfade silhouettes, including when a second selection interrupts a fade.
  const blend = 1 - Math.exp(-elapsedMs / 260);
  for (const mode of modes) {
    const weight = ink.weights[mode];
    const next = weight + (Number(mode === mix.mode) - weight) * blend;
    ink.weights[mode] = next < 0.0005 ? 0 : next;
  }
  updateInkWeights(ink.layers, mix.noise, elapsedMs, 1);
  ink.depth += (getContinuousDepth(mix) - ink.depth) * blend;
  ink.balance += (getSoundscapeBalance(mix) - ink.balance) * blend;

  // Integrate speed rather than setting position from the newest packet.
  // A crescendo gives the wave momentum without disrupting its direction.
  const responseMs = energy > ink.energy ? 260 : 720;
  ink.energy += (energy - ink.energy) * (1 - Math.exp(-elapsedMs / responseMs));
  const seconds = elapsedMs / 1000;
  const beatHz = mix.binaural.enabled ? mix.binaural.beatHz : 8;
  ink.phase += seconds * (0.41 + 0.56 * ink.live.level);
  ink.swell += seconds * (0.22 + Math.min(40, beatHz) * 0.007) * (0.67 + ink.live.bass);
  // One long accent every eight beats.
  ink.rhythm += seconds * TAU * mix.music.bpm / (8 * 60);
}

export function musicContour(ink: MusicInk, u: number): number {
  const x = (u - 0.5) * TAU;
  const { weights: w, phase: t, swell, rhythm, balance, depth, energy } = ink;
  const detail = 0.28 + 0.52 * balance + 0.2 * energy;
  let y = 0;

  if (w.relax) {
    // Drift: a broad tide folding back on itself. The smaller current runs
    // upstream, so the shoulder of the swell slowly rises and dissolves.
    const tide = 1.22 * x - t + 0.58 * Math.sin(x + swell);
    const current = 0.24 * Math.sin(2.55 * x + 0.8 * t + 0.7);
    y += w.relax * (0.7 * Math.cos(tide) + current
      + detail * 0.16 * Math.sin(4.3 * x - 0.7 * t + 1.2 * current));
  }
  if (w.focus) {
    // Steady: a standing wave. The two sides trade height around a fixed
    // central crossing while a fine thread travels through the lobes.
    const arch = Math.sin(2.12 * x + 0.58 * Math.sin(1.82 * x) * Math.cos(1.32 * t));
    const lift = 0.59 + 0.3 * Math.sin(1.25 * x + 1.3 * t);
    y += w.focus * (arch * lift
      + detail * 0.23 * Math.sin(x) * Math.cos(5.3 * x - 1.6 * t));
  }
  if (w['adhd-beta']) {
    // Pulse: pairs of attacks and softer afterbeats separated by quiet ink.
    const beat = 2.05 * x - 0.53 * t;
    const accent = Math.cos(rhythm - 0.5 * beat) + ink.live.strike[5];
    const main = (0.5 + 0.5 * Math.cos(beat + 0.83)) ** 6;
    const reply = (0.5 + 0.5 * Math.cos(beat - 1.05)) ** 7;
    const pair = main * (1 + 0.17 * accent) + reply * (0.52 + 0.4 * detail - 0.18 * accent);
    y += w['adhd-beta'] * (pair - 0.42 + 0.15 * Math.sin(beat + swell)
      + 0.09 * Math.sin(3 * beat + 0.4 * rhythm));
  }
  if (w['adhd-gamma']) {
    // Lucid: fine ripples radiate both ways from a slowly shifting center.
    // Interference gathers them into bright pockets with space in between.
    const offset = x - 0.22 * Math.sin(swell);
    const r = Math.sqrt(offset * offset + 0.045);
    const envelope = 0.55 + 0.34 * Math.cos(2.45 * r + 0.85 * t);
    y += w['adhd-gamma'] * (envelope * Math.sin(5.7 * r - 1.24 * t)
      + detail * 0.19 * Math.cos(9.4 * r + t));
  }

  const { live } = ink;
  const { bass, body, presence, air, strike, level, sounding } = live;
  const atmosphere = inkContour(ink.layers, u, t * 0.78);
  // Keep the mode's direction, but let the balance of frequencies reshape
  // its crests. Sustained phrases open the whole line, attacks bend it locally.
  const foundation = 0.50 * bass * Math.cos(x * 1.15 - swell)
    + 0.31 * body * Math.sin(x * 2.4 + t);
  const texture = 0.23 * presence * Math.cos(x * 4.3 - 1.3 * t)
    + 0.18 * air * Math.sin(x * 8.2 + 0.9 * t);
  const hit = 0.78 * noteShape(strike, u)
    + 0.43 * strike[5] * Math.sin(3.2 * x - t) * Math.exp(-0.37 * x * x);
  const size = 0.39 + 0.16 * depth + 0.19 * energy + 0.62 * level;
  const line = y * size + foundation + texture + hit + 0.37 * atmosphere;
  // Leave headroom when a full chord, bass and several layers coincide.
  return sounding * (Math.abs(line) < 0.85 ? line
    : Math.sign(line) * (0.85 + 0.48 * Math.tanh((Math.abs(line) - 0.85) / 0.48)));
}

export function musicEcho(ink: MusicInk, u: number): number {
  const x = (u - 0.5) * TAU;
  const { weights: w, phase: t, swell, rhythm } = ink;
  let y = 0;
  if (w.relax) y += w.relax * Math.cos(1.35 * x + swell + 1.2);
  if (w.focus) y -= w.focus * Math.sin(2.12 * x) * (0.68 - 0.32 * Math.sin(1.25 * x + 1.3 * t));
  if (w['adhd-beta']) y += w['adhd-beta'] * Math.sin(2.05 * x - 0.53 * t - 0.6) * (0.7 + 0.3 * Math.cos(rhythm));
  if (w['adhd-gamma']) y += w['adhd-gamma'] * Math.cos(3.1 * x + swell) * Math.cos(1.4 * x - t);
  const { level, trail, sounding } = ink.live;
  return sounding * (y * (0.18 + 0.1 * ink.depth + 0.36 * level)
    - 0.62 * noteShape(trail, u, true) + 0.26 * trail[5] * Math.cos(2.4 * x - t));
}
