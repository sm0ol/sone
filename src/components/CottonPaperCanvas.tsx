import { useEffect, useRef } from 'react';
import type {
  CelestialBeam,
  CelestialState,
  RgbTuple,
} from '../lighting/celestial';

const TILE_SIZE = 420;

interface CachedPaperMasks {
  grain: Float32Array;
  warmShift: Float32Array;
  wispShadowMask: HTMLCanvasElement;
  wispBodyMask: HTMLCanvasElement;
  tintCanvas: HTMLCanvasElement;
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

let cachedMasks: CachedPaperMasks | null = null;

/**
 * Pre-bakes deterministic 420x420 cotton grain + seamless offscreen fiber alpha masks
 * ONCE on mount so directional shadow shifting composites in < 1.5ms at 60fps.
 */
function getCachedPaperMasks(): CachedPaperMasks {
  if (cachedMasks) return cachedMasks;

  const rand = mulberry32(20260412);
  const total = TILE_SIZE * TILE_SIZE;
  const grain = new Float32Array(total);
  const warmShift = new Float32Array(total);

  for (let i = 0; i < total; i++) {
    grain[i] = (rand() - 0.5) * 14;
    warmShift[i] = (rand() - 0.5) * 2.5;
  }

  const wispShadowMask = document.createElement('canvas');
  wispShadowMask.width = TILE_SIZE;
  wispShadowMask.height = TILE_SIZE;
  const sCtx = wispShadowMask.getContext('2d');

  const wispBodyMask = document.createElement('canvas');
  wispBodyMask.width = TILE_SIZE;
  wispBodyMask.height = TILE_SIZE;
  const bCtx = wispBodyMask.getContext('2d');

  const tintCanvas = document.createElement('canvas');
  tintCanvas.width = TILE_SIZE;
  tintCanvas.height = TILE_SIZE;

  if (sCtx && bCtx) {
    sCtx.lineCap = 'round';
    bCtx.lineCap = 'round';

    // 360 hair-thin, gracefully curled cotton fibers (4-14px) baked into seamless offscreen masks
    for (let i = 0; i < 360; i++) {
      const x0 = rand() * TILE_SIZE;
      const y0 = rand() * TILE_SIZE;
      const length = 4 + rand() * 10;
      const angle = rand() * Math.PI * 2;
      const curve = (rand() - 0.5) * length * 0.92;

      const x1 = x0 + Math.cos(angle) * length;
      const y1 = y0 + Math.sin(angle) * length;
      const cx = (x0 + x1) * 0.5 - Math.sin(angle) * curve;
      const cy = (y0 + y1) * 0.5 + Math.cos(angle) * curve;

      const shadowWidth = 0.42 + rand() * 0.36;
      const bodyWidth = shadowWidth * 0.85;
      const maskDensity = 0.55 + rand() * 0.45;

      sCtx.strokeStyle = `rgba(38, 36, 32, ${maskDensity.toFixed(3)})`;
      sCtx.lineWidth = shadowWidth;
      bCtx.strokeStyle = `rgba(38, 36, 32, ${(maskDensity * 0.85).toFixed(3)})`;
      bCtx.lineWidth = bodyWidth;

      for (let ox = -TILE_SIZE; ox <= TILE_SIZE; ox += TILE_SIZE) {
        for (let oy = -TILE_SIZE; oy <= TILE_SIZE; oy += TILE_SIZE) {
          if (
            x0 + ox < -22 ||
            x0 + ox > TILE_SIZE + 22 ||
            y0 + oy < -22 ||
            y0 + oy > TILE_SIZE + 22
          ) {
            continue;
          }
          sCtx.beginPath();
          sCtx.moveTo(x0 + ox, y0 + oy);
          sCtx.quadraticCurveTo(cx + ox, cy + oy, x1 + ox, y1 + oy);
          sCtx.stroke();

          bCtx.beginPath();
          bCtx.moveTo(x0 + ox, y0 + oy);
          bCtx.quadraticCurveTo(cx + ox, cy + oy, x1 + ox, y1 + oy);
          bCtx.stroke();
        }
      }
    }

    // 75 subtle organic cotton pulp flecks baked into the shadow mask
    for (let i = 0; i < 75; i++) {
      const x = rand() * TILE_SIZE;
      const y = rand() * TILE_SIZE;
      const rx = 0.45 + rand() * 0.65;
      const ry = 0.35 + rand() * 0.48;
      const rot = rand() * Math.PI * 2;
      const density = 0.38 + rand() * 0.4;
      sCtx.fillStyle = `rgba(38, 36, 32, ${density.toFixed(3)})`;
      sCtx.beginPath();
      sCtx.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
      sCtx.fill();
    }
  }

  cachedMasks = {
    grain,
    warmShift,
    wispShadowMask,
    wispBodyMask,
    tintCanvas,
  };
  return cachedMasks;
}

function tintMask(
  tintCanvas: HTMLCanvasElement,
  mask: HTMLCanvasElement,
  rgb: RgbTuple,
) {
  const tCtx = tintCanvas.getContext('2d');
  if (!tCtx) return;
  tCtx.globalCompositeOperation = 'source-over';
  tCtx.clearRect(0, 0, TILE_SIZE, TILE_SIZE);
  tCtx.drawImage(mask, 0, 0);
  tCtx.globalCompositeOperation = 'source-in';
  tCtx.fillStyle = `rgb(${Math.round(rgb.r)}, ${Math.round(rgb.g)}, ${Math.round(rgb.b)})`;
  tCtx.fillRect(0, 0, TILE_SIZE, TILE_SIZE);
  tCtx.globalCompositeOperation = 'source-over';
}

function drawWrappedImage(
  ctx: CanvasRenderingContext2D,
  source: HTMLCanvasElement,
  dx: number,
  dy: number,
) {
  const ox = ((dx % TILE_SIZE) + TILE_SIZE) % TILE_SIZE;
  const oy = ((dy % TILE_SIZE) + TILE_SIZE) % TILE_SIZE;

  ctx.drawImage(source, ox, oy);
  if (ox !== 0) ctx.drawImage(source, ox - TILE_SIZE, oy);
  if (oy !== 0) ctx.drawImage(source, ox, oy - TILE_SIZE);
  if (ox !== 0 && oy !== 0) {
    ctx.drawImage(source, ox - TILE_SIZE, oy - TILE_SIZE);
  }
}

function renderConvexCottonTile(
  canvas: HTMLCanvasElement,
  masks: CachedPaperMasks,
  celestial: CelestialState,
): string | null {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const {
    paperBaseRgb,
    convexBodyRgb,
    fiberShadowRgb,
    shadowDx,
    shadowDy,
    shadowAlpha,
    grazing,
  } = celestial;

  // 1. Paint crisp 1x1px cotton grain substrate
  const imageData = ctx.createImageData(TILE_SIZE, TILE_SIZE);
  const data = imageData.data;
  const { grain, warmShift } = masks;
  const total = TILE_SIZE * TILE_SIZE;
  const toothScale = 0.96 + grazing * 0.14;
  const baseR = paperBaseRgb.r;
  const baseG = paperBaseRgb.g;
  const baseB = paperBaseRgb.b;

  for (let i = 0; i < total; i++) {
    const g = grain[i] * toothScale;
    const w = warmShift[i];
    const p = i * 4;
    data[p] = Math.max(1, Math.min(254, Math.round(baseR + g + w)));
    data[p + 1] = Math.max(1, Math.min(254, Math.round(baseG + g)));
    data[p + 2] = Math.max(1, Math.min(254, Math.round(baseB + g - w)));
    data[p + 3] = 255;
  }
  ctx.putImageData(imageData, 0, 0);

  // 2. Composite directional micro-shadows shifted by (shadowDx, shadowDy)
  // Swings cleanly down-right at Rise -> short straight-down at Zenith -> down-left at Set!
  tintMask(masks.tintCanvas, masks.wispShadowMask, fiberShadowRgb);
  ctx.save();
  ctx.globalAlpha = shadowAlpha;
  drawWrappedImage(ctx, masks.tintCanvas, shadowDx, shadowDy);
  ctx.restore();

  // 3. Composite convex cotton pulp body at (0, 0) in a paper-matched tone (ZERO white lint!)
  tintMask(masks.tintCanvas, masks.wispBodyMask, convexBodyRgb);
  ctx.save();
  ctx.globalAlpha = 0.45;
  ctx.drawImage(masks.tintCanvas, 0, 0);
  ctx.restore();

  return canvas.toDataURL('image/png');
}

interface BackgroundStack {
  backgroundImage: string;
  backgroundRepeat: string;
  backgroundSize: string;
}

/**
 * Stacks all active circadian light, shaft, and penumbra gradients directly
 * on `<html>` above the repeating 420x420 cotton paper tile.
 * Zero `position: fixed` full-screen divs -> zero iOS 26 Safari Liquid Glass
 * bottom-bar seam and zero fixed-layer scroll compositing lag.
 */
function buildCircadianBackgroundLayers(
  celestial: CelestialState,
  cottonDataUrl: string | null,
): BackgroundStack {
  const images: string[] = [];
  const repeats: string[] = [];
  const sizes: string[] = [];

  const pushBeam = (beam: CelestialBeam) => {
    if (beam.weight <= 0.005) return;

    const lightXPct = (beam.lightX * 100).toFixed(1);
    const lightYPct = (beam.lightY * 100).toFixed(1);
    const oppXPct = ((1 - beam.lightX) * 100).toFixed(1);
    const beamRx = (58 + beam.arcHeight * 44).toFixed(1);
    const beamRy = (54 + beam.arcHeight * 38).toFixed(1);
    const angleDeg = beam.lightAngleDeg.toFixed(1);
    const shaftAnchorX = ((0.12 + 0.76 * beam.arcProgress) * 100).toFixed(1);
    const shaftWidthPct = (34 + beam.arcHeight * 24).toFixed(1);

    images.push(
      `radial-gradient(ellipse ${shaftWidthPct}% 62% at ${shaftAnchorX}% 16%, ${beam.shaftRgba} 0%, ${beam.glowSecondaryRgba} 44%, transparent 74%)`,
      `radial-gradient(ellipse ${beamRx}% ${beamRy}% at ${lightXPct}% ${lightYPct}%, ${beam.glowRgba} 0%, ${beam.glowSecondaryRgba} 46%, transparent 80%)`,
      `linear-gradient(${angleDeg}deg, ${beam.diagonalLitRgba} 0%, transparent 45%, ${beam.penumbraRgba} 100%)`,
      `radial-gradient(ellipse 76% 72% at ${oppXPct}% 108%, ${beam.penumbraRgba} 0%, transparent 72%)`,
    );
    repeats.push('no-repeat', 'no-repeat', 'no-repeat', 'no-repeat');
    sizes.push('100% 100%', '100% 100%', '100% 100%', '100% 100%');
  };

  pushBeam(celestial.sunBeam);
  pushBeam(celestial.moonBeam);

  if (cottonDataUrl) {
    images.push(`url(${cottonDataUrl})`);
    repeats.push('repeat');
    sizes.push(`${TILE_SIZE}px ${TILE_SIZE}px`);
  }

  return {
    backgroundImage: images.length > 0 ? images.join(', ') : 'none',
    backgroundRepeat: repeats.length > 0 ? repeats.join(', ') : 'repeat',
    backgroundSize: sizes.length > 0 ? sizes.join(', ') : 'auto',
  };
}

function applyRootBackground(
  celestial: CelestialState,
  cottonDataUrl: string | null,
): void {
  const stack = buildCircadianBackgroundLayers(celestial, cottonDataUrl);
  const htmlStyle = document.documentElement.style;
  htmlStyle.backgroundImage = stack.backgroundImage;
  htmlStyle.backgroundRepeat = stack.backgroundRepeat;
  htmlStyle.backgroundSize = stack.backgroundSize;
  htmlStyle.backgroundColor = celestial.paperBase;

  document.body.style.backgroundImage = 'none';
  document.body.style.backgroundColor = 'transparent';
}

interface CottonPaperCanvasProps {
  celestial: CelestialState;
}

export function CottonPaperCanvas({ celestial }: CottonPaperCanvasProps) {
  const tileCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cottonDataUrlRef = useRef<string | null>(null);
  const lastRenderMsRef = useRef<number>(0);
  const pendingTimerRef = useRef<number | null>(null);
  const latestCelestialRef = useRef<CelestialState>(celestial);

  latestCelestialRef.current = celestial;

  // Apply dynamic circadian CSS custom properties, stacked root gradients & theme-color immediately
  useEffect(() => {
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty('--paper', celestial.paperBase);
    rootStyle.setProperty('--paper-deep', celestial.paperDeep);
    rootStyle.setProperty('--paper-elevated', celestial.paperElevated);
    rootStyle.setProperty('--ink', celestial.ink);
    rootStyle.setProperty('--ink-muted', celestial.inkMuted);
    rootStyle.setProperty('--ink-faint', celestial.inkFaint);
    rootStyle.setProperty('--rule', celestial.rule);
    rootStyle.setProperty('--accent', celestial.accent);
    rootStyle.setProperty('--accent-wash', celestial.accentWash);
    rootStyle.setProperty('--rust', celestial.rust);
    rootStyle.setProperty('--rust-wash', celestial.rustWash);

    applyRootBackground(celestial, cottonDataUrlRef.current);
    document.body.style.color = celestial.ink;

    const themeMeta = document.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]',
    );
    if (themeMeta) {
      themeMeta.content = celestial.paperBase;
    }
  }, [celestial]);

  // Fast (~40ms) offscreen-mask compositing so fiber shadows visibly swing as you scrub time!
  useEffect(() => {
    if (!tileCanvasRef.current) {
      const c = document.createElement('canvas');
      c.width = TILE_SIZE;
      c.height = TILE_SIZE;
      tileCanvasRef.current = c;
    }

    const applyTile = (state: CelestialState) => {
      const canvas = tileCanvasRef.current;
      if (!canvas) return;
      const dataUrl = renderConvexCottonTile(
        canvas,
        getCachedPaperMasks(),
        state,
      );
      if (!dataUrl) return;
      cottonDataUrlRef.current = dataUrl;
      applyRootBackground(latestCelestialRef.current, dataUrl);
      lastRenderMsRef.current = performance.now();
    };

    const elapsed = performance.now() - lastRenderMsRef.current;
    if (lastRenderMsRef.current === 0 || elapsed >= 40) {
      if (pendingTimerRef.current !== null) {
        window.clearTimeout(pendingTimerRef.current);
        pendingTimerRef.current = null;
      }
      applyTile(celestial);
    } else if (pendingTimerRef.current === null) {
      pendingTimerRef.current = window.setTimeout(() => {
        pendingTimerRef.current = null;
        applyTile(latestCelestialRef.current);
      }, 40 - elapsed);
    }
  }, [
    celestial.paperBase,
    celestial.shadowDx,
    celestial.shadowDy,
    celestial.shadowAlpha,
  ]);

  useEffect(() => {
    return () => {
      if (pendingTimerRef.current !== null) {
        window.clearTimeout(pendingTimerRef.current);
      }
    };
  }, []);

  return (
    /* Hidden SVG ink physics filters for Lab / ChapterRule consumers */
    <svg
      width="0"
      height="0"
      className="pointer-events-none absolute"
      aria-hidden="true"
    >
      <defs>
          <filter id="ink-bleed" x="-5%" y="-5%" width="110%" height="110%">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.04"
              numOctaves="2"
              seed="7"
              result="noise"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="noise"
              scale="0.55"
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
          <filter id="ink-rule" x="-2%" y="-50%" width="104%" height="200%">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.025"
              numOctaves="2"
              seed="13"
              result="noise"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="noise"
              scale="0.9"
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
          <filter id="ink-smudge" x="-40%" y="-8%" width="180%" height="116%">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.065 0.032"
              numOctaves="3"
              seed="29"
              result="smudgeNoise"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="smudgeNoise"
              scale="2.1"
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        </defs>
      </svg>
  );
}

export function VerticalInkSmudgeDivider({
  seedVariant = 0,
}: {
  seedVariant?: 0 | 1;
}) {
  const offset = seedVariant === 0 ? 0 : 0.4;
  return (
    <div
      className="flex items-center justify-center h-full select-none pointer-events-none"
      data-ink-smudge-divider="true"
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 14 48"
        className="ink-multiply h-12 w-3.5 overflow-visible"
      >
        <g>
          <path
            d={`M ${7.1 + offset} 2.2 C ${9.6 + offset} 11.4, ${8.8 - offset} 22.5, ${9.1 - offset} 34.8 C ${8.4 - offset} 40.2, ${7.4 - offset} 44.3, ${6.9 - offset} 45.8 C ${5.1 - offset} 37.6, ${5.4 + offset} 25.2, ${4.7 + offset} 13.4 C ${5.3 + offset} 7.6, ${6.3 + offset} 4.1, ${7.1 + offset} 2.2 Z`}
            fill="currentColor"
            fillOpacity="0.11"
          />
          <path
            d={`M ${6.95 - offset * 0.5} 5.1 C ${8.5 + offset} 14.8, ${7.7 - offset} 25.6, ${8.15 - offset} 33.4 C ${7.7 + offset * 0.4} 38.6, ${7.35 + offset * 0.5} 41.5, ${7.05 + offset * 0.5} 43.1 C ${5.85 - offset} 34.4, ${6.2 + offset} 23.8, ${5.7 + offset} 15.2 C ${6.1 + offset * 0.3} 10.4, ${6.6 - offset * 0.2} 7.2, ${6.95 - offset * 0.5} 5.1 Z`}
            fill="currentColor"
            fillOpacity="0.21"
          />
          <path
            d={`M ${7.02} 8.2 C ${7.62 + offset} 16.9, ${6.68 - offset} 24.4, ${6.58 - offset} 31.2 C ${6.72} 35.6, ${6.92} 38.4, ${7.04} 40.1 C ${6.56} 32.1, ${7.26} 23.2, ${7.38} 16.4 C ${7.28} 12.6, ${7.12} 10.1, ${7.02} 8.2 Z`}
            fill="currentColor"
            fillOpacity="0.34"
          />
          <circle
            cx={5.25 + offset}
            cy="14.7"
            r="0.62"
            fill="currentColor"
            fillOpacity="0.24"
          />
          <circle
            cx={8.7 - offset}
            cy="24.4"
            r="0.54"
            fill="currentColor"
            fillOpacity="0.22"
          />
          <circle
            cx={5.8 + offset * 0.6}
            cy="33.3"
            r="0.48"
            fill="currentColor"
            fillOpacity="0.18"
          />
        </g>
      </svg>
    </div>
  );
}

export function TaperedRule({ className = '' }: { className?: string }) {
  return <div className={`tapered-rule ${className}`} role="separator" />;
}

export function ChapterRule({ className = '' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 800 6"
      preserveAspectRatio="none"
      className={`svg-chapter-rule ${className}`}
      aria-hidden="true"
    >
      <line
        x1="0"
        y1="3"
        x2="800"
        y2="3"
        stroke="currentColor"
        strokeOpacity="0.24"
        strokeWidth="1"
        filter="url(#ink-rule)"
      />
    </svg>
  );
}
