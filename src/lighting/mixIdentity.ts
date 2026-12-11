import {
  ATMOSPHERE_KEYS, getSoundscapeBalance, type AtmosphereKey, type AudioMixConfig,
} from '../types/audio';
import { STROKE_POINTS, encodePrint } from './printCodec';
import { decodeMixFromHash, encodeMixToHash, mixKey } from '../storage/durability';
import { inkContour, updateInkWeights } from './atmosphereInk';
import { createMusicInk, musicContour, musicEcho } from './musicInk';

const layers: Record<AtmosphereKey, string> = {
  brown: 'brown noise', pink: 'pink noise', white: 'white noise',
  rain: 'rain', vinyl: 'vinyl crackle', fire: 'fire', wind: 'wind',
  waves: 'ocean waves', thunder: 'thunder', bowl: 'singing bowl',
};

function musicLabel(mix: AudioMixConfig) {
  const { music } = mix;
  if (mix.mode === 'pure' || !music.volume) return '';
  if (music.palette && music.palette !== 'auto') {
    return {
      tide: 'strings and harp', felt: 'felt piano and cello', hearth: 'Rhodes and bass',
      lattice: 'marimba and kalimba', ember: 'nylon guitar', halo: 'analog synths',
      nocturne: 'drone and strings',
    }[music.palette];
  }
  const balance = getSoundscapeBalance(mix);
  if (balance >= 0.5 && music.lofiTimbre && music.lofiTimbre !== 'auto') {
    return music.lofiTimbre === 'dusty-rhodes' ? 'dusty Rhodes' : music.lofiTimbre.replaceAll('-', ' ');
  }
  if (balance < 0.5 && music.ambientChapter && music.ambientChapter !== 'auto') {
    return music.ambientChapter.replaceAll('-', ' ');
  }
  const lofi = music.drumsEnabled ? 'lo-fi beats' : 'lo-fi chords';
  return balance === 0 ? 'ambient music' : balance === 1 ? lofi : 'ambient lo-fi';
}

export function describeMix(mix: AudioMixConfig, full = false) {
  const parts: string[] = [];
  const music = musicLabel(mix);
  if (music) parts.push(music);
  const active = ATMOSPHERE_KEYS.filter(k => mix.noise[k] > 0)
    .sort((a, b) => mix.noise[b] - mix.noise[a]);
  for (const key of active) {
    const level = mix.noise[key];
    const soft = level < 0.15 && level < mix.noise[active[0]];
    parts.push(soft ? 'soft ' + layers[key] : layers[key]);
  }
  if (mix.mode !== 'pure' && mix.binaural.enabled && mix.binaural.volume) {
    parts.push(`${mix.binaural.beatHz} Hz`);
  }
  if (!parts.length) return 'All layers down';
  const line = (full ? parts : parts.slice(0, 3)).join(', ');
  return line[0].toUpperCase() + line.slice(1);
}

// Print a still from the same contours as the live wave. The mix chooses
// the phase, so renaming or favoriting a slip never redraws its impression.
export function mixSamples(mix: AudioMixConfig) {
  return samplesFromKey(mixKey(mix));
}

export function samplesFromKey(key: string) {
  // Use the same precision as a restored link, even mid-drag.
  const mix = decodeMixFromHash(key);
  if (!mix) throw new Error('Invalid mix impression key');
  let seed = 2166136261;
  for (const ch of key) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619);
  const ink = createMusicInk(mix);
  ink.phase = (seed >>> 0) / 2 ** 32 * Math.PI * 2;
  ink.swell = ink.phase * 1.7;
  ink.rhythm = ink.phase * 2.3;
  const atmosphereOnly = mix.mode === 'pure' || !mix.music.volume;
  if (atmosphereOnly) updateInkWeights(ink.layers, mix.noise, Infinity);
  const bytes = new Uint8ClampedArray(STROKE_POINTS * 2);
  for (let i = 0; i < STROKE_POINTS; i++) {
    const u = i / (STROKE_POINTS - 1);
    const taper = Math.sin(Math.PI * u) ** 0.65;
    const stroke = atmosphereOnly ? inkContour(ink.layers, u, ink.phase) : musicContour(ink, u);
    const echo = atmosphereOnly ? inkContour(ink.layers, u, ink.phase + 0.85) * 0.52 : musicEcho(ink, u);
    const scale = atmosphereOnly ? 32 : 52;
    bytes[i] = 128 - 127 * scale * stroke * taper / 44;
    bytes[i + STROKE_POINTS] = 128 - 127 * scale * echo * taper / 44;
  }
  return new Uint8Array(bytes.buffer);
}

export function mixImpression(mix: AudioMixConfig) {
  const bytes = mixSamples(mix);
  return [0, STROKE_POINTS].map(offset => {
    let path = '';
    for (let i = 0; i < STROKE_POINTS; i++) {
      const y = 44 + (bytes[offset + i] - 128) * 44 / 127;
      path += (i ? 'L' : 'M') + i + ' ' + y.toFixed(1);
    }
    return path;
  });
}

// Sharing the sky preserves the time and mode only. The Lab shares a full
// mix in the fragment, which is never sent to the preview renderer.
export function shareMixUrl(mix: AudioMixConfig, skyMinutes?: number) {
  const url = new URL('https://sone.audio/');
  url.searchParams.set('mode', mix.mode);
  url.searchParams.set('print', encodePrint(mixSamples(mix)));
  if (skyMinutes === undefined) url.hash = encodeMixToHash(mix);
  else url.searchParams.set('m', String(skyMinutes));
  return url.href;
}
