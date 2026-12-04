import type { CelestialState } from '../lighting/celestial';
import { MODE_META, type MentalMode } from '../types/audio';

export interface MediaArtworkOptions {
  mode: MentalMode;
  isPlaying: boolean;
  celestial: CelestialState;
  waveSignature?: number[];
}

export interface DynamicFaviconOptions {
  isPlaying: boolean;
  celestial: CelestialState;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function drawDampedSineMark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  scale: number,
  arcColor: string,
  waveColor: string,
  waveAlpha: number,
  waveLineWidth: number,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Open calligraphic resonance arc
  ctx.beginPath();
  ctx.moveTo(10.6, 2.5);
  ctx.bezierCurveTo(6.4, 6.1, 6.4, 13.9, 10.6, 17.5);
  ctx.strokeStyle = arcColor;
  ctx.globalAlpha = 0.28;
  ctx.lineWidth = 0.95;
  ctx.stroke();

  // Asymmetric damped sine curve
  ctx.beginPath();
  ctx.moveTo(1.5, 10);
  ctx.bezierCurveTo(4.2, 2.4, 7.6, 2.4, 10.6, 10);
  ctx.bezierCurveTo(13.0, 16.0, 15.8, 16.0, 18.2, 10);
  ctx.bezierCurveTo(20.0, 6.2, 22.0, 6.2, 23.6, 10);
  ctx.bezierCurveTo(24.7, 11.9, 25.8, 11.7, 26.8, 10);
  ctx.strokeStyle = waveColor;
  ctx.globalAlpha = waveAlpha;
  ctx.lineWidth = waveLineWidth;
  ctx.stroke();

  ctx.restore();
}

/**
 * Generates a crisp 512x512 cotton-paper album cover PNG data URL for
 * navigator.mediaSession.metadata.artwork matching the live circadian paper & mode.
 */
export function generateMediaArtworkDataUrl({
  mode,
  isPlaying,
  celestial,
  waveSignature,
}: MediaArtworkOptions): string {
  if (typeof document === 'undefined') return '';

  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // 1. Live cotton paper base
  ctx.fillStyle = celestial.paperBase;
  ctx.fillRect(0, 0, size, size);

  // 2. Subtle deterministic paper grain + cotton wisps (zero pure black/white)
  const rand = mulberry32(421988);
  const { r: fr, g: fg, b: fb } = celestial.fiberShadowRgb;
  ctx.fillStyle = `rgba(${fr}, ${fg}, ${fb}, 0.045)`;
  for (let i = 0; i < 650; i++) {
    const gx = rand() * size;
    const gy = rand() * size;
    const gw = 1 + rand() * 2;
    ctx.fillRect(gx, gy, gw, 1);
  }
  ctx.strokeStyle = `rgba(${fr}, ${fg}, ${fb}, 0.075)`;
  ctx.lineWidth = 0.8;
  for (let i = 0; i < 90; i++) {
    const x0 = rand() * size;
    const y0 = rand() * size;
    const len = 8 + rand() * 16;
    const ang = rand() * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(
      x0 + Math.cos(ang) * len * 0.5 + (rand() - 0.5) * 6,
      y0 + Math.sin(ang) * len * 0.5 + (rand() - 0.5) * 6,
      x0 + Math.cos(ang) * len,
      y0 + Math.sin(ang) * len,
    );
    ctx.stroke();
  }

  // 3. Quiet editorial hairline frame
  ctx.strokeStyle = celestial.rule;
  ctx.lineWidth = 1;
  ctx.strokeRect(28.5, 28.5, size - 57, size - 57);

  // 4. Sone damped-sine mark + editorial wordmark at top
  drawDampedSineMark(
    ctx,
    size * 0.5 - 39,
    76,
    2.8,
    celestial.ink,
    isPlaying ? celestial.accent : celestial.ink,
    isPlaying ? 0.96 : 0.66,
    1.25,
  );

  ctx.fillStyle = celestial.ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '400 32px "EB Garamond", Georgia, serif';
  ctx.fillText('Sone', size * 0.5, 160);

  // 5. Center 1px acoustic forest sine wave
  const waveLeft = 64;
  const waveRight = size - 64;
  const waveWidth = waveRight - waveLeft;
  const waveMidY = 272;
  const amp = isPlaying ? 34 : 18;

  const points: { x: number; y: number }[] = [];
  const sampleCount = 72;
  const sig = waveSignature && waveSignature.length >= 6 ? waveSignature : null;
  const cycles =
    mode === 'adhd-gamma'
      ? 3.5
      : mode === 'adhd-beta'
        ? 2.75
        : mode === 'relax'
          ? 1.5
          : 2.15;

  for (let i = 0; i <= sampleCount; i++) {
    const u = i / sampleCount;
    const x = waveLeft + u * waveWidth;
    const env = Math.pow(Math.sin(u * Math.PI), 0.72);
    let normVal: number;
    if (sig) {
      const fIdx = u * (sig.length - 1);
      const lo = Math.floor(fIdx);
      const hi = Math.min(sig.length - 1, lo + 1);
      const frac = fIdx - lo;
      normVal = sig[lo] * (1 - frac) + sig[hi] * frac;
    } else {
      normVal =
        Math.sin(u * Math.PI * 2 * cycles) * 0.76 +
        Math.sin(u * Math.PI * 2 * (cycles * 1.55) + 0.8) * 0.24;
    }
    points.push({ x, y: waveMidY + normVal * amp * env });
  }

  // Secondary quiet baseline rule
  ctx.strokeStyle = celestial.rule;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(waveLeft, waveMidY);
  ctx.lineTo(waveRight, waveMidY);
  ctx.stroke();

  // Primary acoustic forest wave
  ctx.strokeStyle = isPlaying ? celestial.accent : celestial.inkMuted;
  ctx.lineWidth = isPlaying ? 1.8 : 1.4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  for (let i = 0; i < points.length; i++) {
    if (i === 0) ctx.moveTo(points[i].x, points[i].y);
    else ctx.lineTo(points[i].x, points[i].y);
  }
  ctx.stroke();

  // 6. Mode Name & Whisper Cue
  const meta = MODE_META[mode];
  ctx.fillStyle = celestial.ink;
  ctx.font = '400 46px "EB Garamond", Georgia, serif';
  ctx.fillText(meta.name, size * 0.5, 376);

  ctx.fillStyle = celestial.inkMuted;
  ctx.font = 'italic 400 20px "EB Garamond", Georgia, serif';
  ctx.fillText(meta.cue, size * 0.5, 418);

  // Quiet circadian phase colophon
  ctx.fillStyle = celestial.inkFaint;
  ctx.font = '400 13px "Courier Prime", ui-monospace, monospace';
  ctx.fillText(
    `${celestial.phaseLabel.toUpperCase()}   ${isPlaying ? 'PLAYING' : 'PAUSED'}`,
    size * 0.5,
    458,
  );

  try {
    return canvas.toDataURL('image/png');
  } catch {
    return '';
  }
}

/**
 * Renders a 64x64 cotton-paper canvas favicon matching the live circadian sheet
 * and updates <link rel="icon"> cleanly.
 */
export function updateDynamicFavicon({
  isPlaying,
  celestial,
}: DynamicFaviconOptions): void {
  if (typeof document === 'undefined') return;

  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Rounded cotton-paper square matching live celestial sheet
  const r = 12;
  ctx.beginPath();
  ctx.moveTo(r, 0);
  ctx.lineTo(size - r, 0);
  ctx.quadraticCurveTo(size, 0, size, r);
  ctx.lineTo(size, size - r);
  ctx.quadraticCurveTo(size, size, size - r, size);
  ctx.lineTo(r, size);
  ctx.quadraticCurveTo(0, size, 0, size - r);
  ctx.lineTo(0, r);
  ctx.quadraticCurveTo(0, 0, r, 0);
  ctx.closePath();
  ctx.fillStyle = celestial.paperBase;
  ctx.fill();

  // Subtle paper border
  ctx.strokeStyle = celestial.rule;
  ctx.lineWidth = 1;
  ctx.stroke();

  // Damped-sine Sone mark (forest when playing, soft carbon when paused)
  drawDampedSineMark(
    ctx,
    6,
    13,
    1.9,
    celestial.ink,
    isPlaying ? celestial.accent : celestial.ink,
    isPlaying ? 0.96 : 0.65,
    1.4,
  );

  let dataUrl = '';
  try {
    dataUrl = canvas.toDataURL('image/png');
  } catch {
    return;
  }
  if (!dataUrl) return;

  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    document.head.appendChild(link);
  }
  link.type = 'image/png';
  link.href = dataUrl;
}
