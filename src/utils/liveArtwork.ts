import type { CelestialBeam, CelestialState } from '../lighting/celestial';
import { STROKE_POINTS } from '../lighting/printCodec';

export interface MediaArtworkOptions {
  samples: Uint8Array;
  isPlaying: boolean;
  celestial: CelestialState;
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

/**
 * Draws Sone's unified circular timepiece-sine emblem (outer faint circle,
 * inner dotted ring, vermilion 12-o'clock origin bead, secondary ghost wave,
 * and dual-pass capillary damped-sine wave) centered at (cx, cy).
 */
function drawSoneEmblemMark(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  ink: string,
  waveColor: string,
  rust: string,
  isPlaying: boolean,
): void {
  const scale = radius / 14.5;
  ctx.save();
  ctx.translate(cx - 18 * scale, cy - 18 * scale);
  ctx.scale(scale, scale);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Outer faint timepiece circle
  ctx.beginPath();
  ctx.arc(18, 18, 14.5, 0, Math.PI * 2);
  ctx.strokeStyle = ink;
  ctx.globalAlpha = isPlaying ? 0.28 : 0.2;
  ctx.lineWidth = 0.78;
  ctx.stroke();

  // Inner dotted alignment ring
  ctx.beginPath();
  ctx.setLineDash([1.15, 2.25]);
  ctx.arc(18, 18, 12.2, 0, Math.PI * 2);
  ctx.strokeStyle = waveColor;
  ctx.globalAlpha = isPlaying ? 0.34 : 0.22;
  ctx.lineWidth = 0.65;
  ctx.stroke();
  ctx.setLineDash([]);

  // Vermilion 12-o'clock origin bead
  ctx.beginPath();
  ctx.arc(18, 3.5, 1.25, 0, Math.PI * 2);
  ctx.fillStyle = rust;
  ctx.globalAlpha = isPlaying ? 0.92 : 0.78;
  ctx.fill();

  // Secondary harmonic ghost wave
  ctx.beginPath();
  ctx.moveTo(4.4, 18);
  ctx.bezierCurveTo(9.2, 14.0, 13.4, 14.0, 18.0, 18);
  ctx.bezierCurveTo(22.4, 21.6, 26.8, 21.6, 31.6, 18);
  ctx.strokeStyle = waveColor;
  ctx.globalAlpha = isPlaying ? 0.3 : 0.22;
  ctx.lineWidth = 0.72;
  ctx.stroke();

  // Primary capillary damped-sine wave (soft capillary soak + crisp core)
  const tracePrimary = () => {
    ctx.beginPath();
    ctx.moveTo(3.6, 18);
    ctx.bezierCurveTo(5.8, 10.2, 8.6, 10.2, 11.2, 18);
    ctx.bezierCurveTo(13.8, 25.4, 16.4, 25.4, 19.0, 18);
    ctx.bezierCurveTo(21.4, 11.8, 23.8, 11.8, 26.2, 18);
    ctx.bezierCurveTo(28.2, 22.2, 30.2, 21.6, 32.4, 18);
  };

  tracePrimary();
  ctx.strokeStyle = waveColor;
  ctx.globalAlpha = isPlaying ? 0.14 : 0.16;
  ctx.lineWidth = 2.9;
  ctx.stroke();

  tracePrimary();
  ctx.strokeStyle = waveColor;
  ctx.globalAlpha = isPlaying ? 0.96 : 0.78;
  ctx.lineWidth = 1.45;
  ctx.stroke();

  ctx.restore();
}

function paintCelestialBeamWash(
  ctx: CanvasRenderingContext2D,
  size: number,
  beam: CelestialBeam,
): void {
  if (beam.weight <= 0.002) return;

  // Radial window-light glow from live celestial source position
  const gx = beam.lightX * size;
  const gy = beam.lightY * size;
  const rad = ctx.createRadialGradient(gx, gy, size * 0.04, gx, gy, size * 1.18);
  rad.addColorStop(0, beam.glowRgba);
  rad.addColorStop(0.46, beam.glowSecondaryRgba);
  rad.addColorStop(0.84, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, size, size);

  // Directional lit-corner -> opposite-corner penumbra gradient
  const radAngle = ((beam.lightAngleDeg - 90) * Math.PI) / 180;
  const half = size * 0.5;
  const dx = Math.cos(radAngle) * half;
  const dy = Math.sin(radAngle) * half;
  const lin = ctx.createLinearGradient(
    half - dx,
    half - dy,
    half + dx,
    half + dy,
  );
  lin.addColorStop(0, beam.diagonalLitRgba);
  lin.addColorStop(0.5, 'rgba(255, 255, 255, 0)');
  lin.addColorStop(1, beam.penumbraRgba);
  ctx.fillStyle = lin;
  ctx.fillRect(0, 0, size, size);
}

function tracePrint(ctx: CanvasRenderingContext2D, samples: Uint8Array, offset = 0) {
  ctx.beginPath();
  for (let i = 0; i < STROKE_POINTS; i++) {
    const x = 42 + 428 * i / (STROKE_POINTS - 1);
    const y = 316 + (samples[offset + i] - 128) * 0.9;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
}

/**
 * Generates an iconic, slimmed-down 512x512 full-bleed cotton-paper album cover
 * for iOS Lock Screen & Dynamic Island: tactile circadian cotton rag texture +
 * "Sone" EB Garamond wordmark + large sculptural wave of the current mix.
 */
export function generateMediaArtworkDataUrl({
  samples,
  isPlaying,
  celestial,
}: MediaArtworkOptions): string {
  if (typeof document === 'undefined') return '';

  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // 1. Full-bleed live circadian cotton paper base (no outer border frame)
  ctx.fillStyle = celestial.paperBase;
  ctx.fillRect(0, 0, size, size);

  // 2. Directional circadian window light & opposite-corner penumbra wash
  paintCelestialBeamWash(ctx, size, celestial.moonBeam);
  paintCelestialBeamWash(ctx, size, celestial.sunBeam);

  // 3. Clearly visible cotton rag tooth (multi-tone warm/cool grain + 260 curled cotton fibers)
  const rand = mulberry32(20260412);
  const { r: sr, g: sg, b: sb } = celestial.fiberShadowRgb;
  const { r: br, g: bg, b: bb } = celestial.convexBodyRgb;

  // Fine paper tooth speckles (scaled for Lock Screen & Dynamic Island legibility)
  for (let i = 0; i < 2400; i++) {
    const gx = rand() * size;
    const gy = rand() * size;
    const gw = 1 + rand() * 2.2;
    const gh = 1 + rand() * 1.8;
    const isShadow = rand() > 0.44;
    if (isShadow) {
      const a = (0.04 + rand() * 0.055).toFixed(3);
      ctx.fillStyle = `rgba(${sr}, ${sg}, ${sb}, ${a})`;
    } else {
      const a = (0.14 + rand() * 0.14).toFixed(3);
      ctx.fillStyle = `rgba(${br}, ${bg}, ${bb}, ${a})`;
    }
    ctx.fillRect(gx, gy, gw, gh);
  }

  // ~260 deterministic curled cotton fibers casting real directional micro-shadows
  const castDx = celestial.shadowDx * 1.75;
  const castDy = celestial.shadowDy * 1.75;
  ctx.lineCap = 'round';
  for (let i = 0; i < 260; i++) {
    const x0 = rand() * size;
    const y0 = rand() * size;
    const len = 11 + rand() * 24;
    const angle = rand() * Math.PI * 2;
    const curve = (rand() - 0.5) * len * 0.85;
    const x1 = x0 + Math.cos(angle) * len;
    const y1 = y0 + Math.sin(angle) * len;
    const cx = (x0 + x1) * 0.5 - Math.sin(angle) * curve;
    const cy = (y0 + y1) * 0.5 + Math.cos(angle) * curve;
    const w = 0.85 + rand() * 0.85;

    // Directional fiber micro-shadow (alpha ~0.10-0.16)
    const shadowAlpha = (0.1 + rand() * 0.06).toFixed(3);
    ctx.strokeStyle = `rgba(${sr}, ${sg}, ${sb}, ${shadowAlpha})`;
    ctx.lineWidth = w * 1.05;
    ctx.beginPath();
    ctx.moveTo(x0 + castDx, y0 + castDy);
    ctx.quadraticCurveTo(cx + castDx, cy + castDy, x1 + castDx, y1 + castDy);
    ctx.stroke();

    // Paper-matched convex cotton fiber body (zero bright white lint)
    const bodyAlpha = (0.28 + rand() * 0.22).toFixed(3);
    ctx.strokeStyle = `rgba(${br}, ${bg}, ${bb}, ${bodyAlpha})`;
    ctx.lineWidth = w * 0.9;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(cx, cy, x1, y1);
    ctx.stroke();
  }

  // 4. Clean "Sone" EB Garamond wordmark centered above center (no icon above)
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = celestial.ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '400 84px "EB Garamond", Georgia, serif';
  ctx.fillText('Sone', size * 0.5, 134);
  ctx.restore();

  // 5. Large, bold, centered sculptural wave of the current mix (x: 42..470, y ~ 316)
  const waveColor = isPlaying ? celestial.accent : celestial.ink;

  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = waveColor;

  if (isPlaying) {
    // Soft capillary outer & mid soak strokes
    tracePrint(ctx, samples);
    ctx.lineWidth = 18;
    ctx.globalAlpha = 0.08;
    ctx.stroke();

    tracePrint(ctx, samples);
    ctx.lineWidth = 12.5;
    ctx.globalAlpha = 0.14;
    ctx.stroke();

    // Secondary ghost twin wave
    tracePrint(ctx, samples, STROKE_POINTS);
    ctx.lineWidth = 4.5;
    ctx.globalAlpha = 0.28;
    ctx.stroke();

    // Bold primary wave in deep forest ink
    tracePrint(ctx, samples);
    ctx.lineWidth = 9.5;
    ctx.globalAlpha = 0.94;
    ctx.stroke();
  } else {
    // Wider soft capillary-bled multiply soak in warm carbon ink when paused
    tracePrint(ctx, samples);
    ctx.lineWidth = 26;
    ctx.globalAlpha = 0.11;
    ctx.stroke();

    tracePrint(ctx, samples);
    ctx.lineWidth = 17;
    ctx.globalAlpha = 0.17;
    ctx.stroke();

    // Secondary ghost twin wave
    tracePrint(ctx, samples, STROKE_POINTS);
    ctx.lineWidth = 5;
    ctx.globalAlpha = 0.24;
    ctx.stroke();

    // Softly soaked core primary wave
    tracePrint(ctx, samples);
    ctx.lineWidth = 8.5;
    ctx.globalAlpha = 0.72;
    ctx.stroke();
  }

  ctx.restore();

  try {
    return canvas.toDataURL('image/png');
  } catch {
    return '';
  }
}

let lastTouchIconPhaseKey: string | null = null;

/**
 * Renders a 64x64 cotton-paper canvas favicon and (only on sky phase change)
 * a 180x180 full-bleed circadian cotton-paper apple-touch-icon.
 */
export function updateDynamicFavicon({
  isPlaying,
  celestial,
}: DynamicFaviconOptions): void {
  if (typeof document === 'undefined') return;
  const isDarkSky = celestial.body === 'moon';

  // 1. 64x64 Browser Favicon
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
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

    ctx.strokeStyle = celestial.rule;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.save();
    ctx.globalCompositeOperation = isDarkSky ? 'source-over' : 'multiply';
    drawSoneEmblemMark(
      ctx,
      size * 0.5,
      size * 0.5,
      23,
      celestial.ink,
      isPlaying ? celestial.accent : celestial.ink,
      celestial.vermilion,
      isPlaying,
    );
    ctx.restore();

    try {
      const dataUrl = canvas.toDataURL('image/png');
      if (dataUrl) {
        let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
        if (!link) {
          link = document.createElement('link');
          link.rel = 'icon';
          document.head.appendChild(link);
        }
        link.type = 'image/png';
        link.href = dataUrl;
      }
    } catch {
      // Ignore canvas serialization errors
    }
  }

  // 2. 180x180 Full-Bleed apple-touch-icon: only re-render when the sky phase changes
  // (iOS reads apple-touch-icon once at Add-to-Home-Screen; regenerating on Play/Pause wastes CPU)
  const touchKey = `${celestial.phaseLabel}:${celestial.body}`;
  if (touchKey === lastTouchIconPhaseKey) return;
  lastTouchIconPhaseKey = touchKey;

  const touchSize = 180;
  const touchCanvas = document.createElement('canvas');
  touchCanvas.width = touchSize;
  touchCanvas.height = touchSize;
  const tCtx = touchCanvas.getContext('2d');
  if (!tCtx) return;

  tCtx.fillStyle = celestial.paperBase;
  tCtx.fillRect(0, 0, touchSize, touchSize);

  paintCelestialBeamWash(tCtx, touchSize, celestial.moonBeam);
  paintCelestialBeamWash(tCtx, touchSize, celestial.sunBeam);

  // Subtle cotton tooth & fibers scaled for 180x180 Home Screen icon
  const rand = mulberry32(20260418);
  const { r: sr, g: sg, b: sb } = celestial.fiberShadowRgb;
  const { r: br, g: bg, b: bb } = celestial.convexBodyRgb;

  for (let i = 0; i < 420; i++) {
    const gx = rand() * touchSize;
    const gy = rand() * touchSize;
    const isShadow = rand() > 0.45;
    tCtx.fillStyle = isShadow
      ? `rgba(${sr}, ${sg}, ${sb}, ${(0.04 + rand() * 0.045).toFixed(3)})`
      : `rgba(${br}, ${bg}, ${bb}, ${(0.12 + rand() * 0.12).toFixed(3)})`;
    tCtx.fillRect(gx, gy, 1.3, 1.3);
  }

  const castDx = celestial.shadowDx * 1.1;
  const castDy = celestial.shadowDy * 1.1;
  tCtx.lineCap = 'round';
  for (let i = 0; i < 72; i++) {
    const x0 = rand() * touchSize;
    const y0 = rand() * touchSize;
    const len = 6 + rand() * 12;
    const angle = rand() * Math.PI * 2;
    const curve = (rand() - 0.5) * len * 0.85;
    const x1 = x0 + Math.cos(angle) * len;
    const y1 = y0 + Math.sin(angle) * len;
    const cx = (x0 + x1) * 0.5 - Math.sin(angle) * curve;
    const cy = (y0 + y1) * 0.5 + Math.cos(angle) * curve;

    tCtx.strokeStyle = `rgba(${sr}, ${sg}, ${sb}, ${(0.09 + rand() * 0.05).toFixed(3)})`;
    tCtx.lineWidth = 0.8;
    tCtx.beginPath();
    tCtx.moveTo(x0 + castDx, y0 + castDy);
    tCtx.quadraticCurveTo(cx + castDx, cy + castDy, x1 + castDx, y1 + castDy);
    tCtx.stroke();

    tCtx.strokeStyle = `rgba(${br}, ${bg}, ${bb}, ${(0.24 + rand() * 0.18).toFixed(3)})`;
    tCtx.lineWidth = 0.7;
    tCtx.beginPath();
    tCtx.moveTo(x0, y0);
    tCtx.quadraticCurveTo(cx, cy, x1, y1);
    tCtx.stroke();
  }

  // Centered unified circular timepiece-sine Sone emblem
  tCtx.save();
  tCtx.globalCompositeOperation = isDarkSky ? 'source-over' : 'multiply';
  drawSoneEmblemMark(
    tCtx,
    touchSize * 0.5,
    touchSize * 0.5,
    60,
    celestial.ink,
    celestial.accent,
    celestial.vermilion,
    true,
  );
  tCtx.restore();

  try {
    const touchUrl = touchCanvas.toDataURL('image/png');
    if (touchUrl) {
      let touchLink = document.querySelector<HTMLLinkElement>(
        'link[rel="apple-touch-icon"]',
      );
      if (!touchLink) {
        touchLink = document.createElement('link');
        touchLink.rel = 'apple-touch-icon';
        document.head.appendChild(touchLink);
      }
      touchLink.href = touchUrl;
    }
  } catch {
    // Ignore canvas serialization errors
  }
}
