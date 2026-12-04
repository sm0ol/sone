import { useEffect, useRef } from 'react';
import type { CelestialState, RgbTuple } from '../lighting/celestial';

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

interface CottonPaperCanvasProps {
  celestial: CelestialState;
}

export function CottonPaperCanvas({ celestial }: CottonPaperCanvasProps) {
  const tileCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastRenderMsRef = useRef<number>(0);
  const pendingTimerRef = useRef<number | null>(null);
  const latestCelestialRef = useRef<CelestialState>(celestial);

  latestCelestialRef.current = celestial;

  // Apply dynamic circadian CSS custom properties & theme-color immediately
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

    document.body.style.backgroundColor = celestial.paperBase;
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
      document.body.style.backgroundImage = `url(${dataUrl})`;
      document.body.style.backgroundRepeat = 'repeat';
      document.body.style.backgroundSize = `${TILE_SIZE}px ${TILE_SIZE}px`;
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

  // Unmistakable 60fps sweeping directional light shaft + opposite-corner penumbra falloff
  const lightXPct = (celestial.lightX * 100).toFixed(1);
  const lightYPct = (celestial.lightY * 100).toFixed(1);
  const oppXPct = ((1 - celestial.lightX) * 100).toFixed(1);
  const beamRx = (58 + celestial.arcHeight * 44).toFixed(1);
  const beamRy = (54 + celestial.arcHeight * 38).toFixed(1);
  const angleDeg = celestial.lightAngleDeg.toFixed(1);

  // Rotated elongated diffuse window-light shaft aligned to the exact sun/moon ray:
  // Negative CCW (-35deg) swings bottom right -> top-left to bottom-right at Dawn/Moonrise
  // Positive CW (+35deg) swings bottom left -> top-right to bottom-left at Golden/Moonset
  const shaftRotateDeg = (celestial.lightAngleDeg - 180).toFixed(1);
  const shaftAnchorX = ((0.12 + 0.76 * celestial.arcProgress) * 100).toFixed(1);
  const shaftWidthPct = (34 + celestial.arcHeight * 24).toFixed(1);

  return (
    <>
      {/* Fixed 60fps directional celestial beam, angled window shaft & far-corner penumbra behind content (z-0) */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
        style={{
          backgroundImage: [
            `radial-gradient(ellipse ${beamRx}% ${beamRy}% at ${lightXPct}% ${lightYPct}%, ${celestial.glowRgba} 0%, ${celestial.glowSecondaryRgba} 46%, transparent 80%)`,
            `linear-gradient(${angleDeg}deg, ${celestial.diagonalLitRgba} 0%, transparent 45%, ${celestial.shadowFalloffRgba} 100%)`,
            `radial-gradient(ellipse 76% 72% at ${oppXPct}% 108%, ${celestial.penumbraCornerRgba} 0%, transparent 72%)`,
          ].join(', '),
        }}
      >
        {/* Elongated deeply-feathered diffuse window-light shaft aligned along the celestial ray */}
        <div
          className="absolute -top-[28%] h-[165%] w-[140%]"
          style={{
            left: `calc(${shaftAnchorX}% - 70%)`,
            transformOrigin: '50% 18%',
            transform: `rotate(${shaftRotateDeg}deg)`,
            backgroundImage: `radial-gradient(ellipse ${shaftWidthPct}% 68% at 50% 24%, ${celestial.shaftRgba} 0%, ${celestial.glowSecondaryRgba} 44%, transparent 76%)`,
          }}
        />
      </div>

      {/* Hidden SVG ink physics filters */}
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
    </>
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
        <g filter="url(#ink-smudge)">
          <path
            d={`M ${7 + offset} 2 C ${9.4 + offset} 12, ${9.2 - offset} 36, ${7 - offset} 46 C ${4.8 - offset} 36, ${4.6 + offset} 12, ${7 + offset} 2 Z`}
            fill="currentColor"
            fillOpacity="0.11"
          />
          <path
            d={`M ${7 - offset * 0.5} 5 C ${8.3 + offset} 16, ${8.1 - offset} 32, ${7 + offset * 0.5} 43 C ${5.9 - offset} 32, ${5.8 + offset} 16, ${7 - offset * 0.5} 5 Z`}
            fill="currentColor"
            fillOpacity="0.21"
          />
          <path
            d={`M ${7} 8 C ${7.5 + offset} 18, ${6.5 - offset} 30, ${7} 40 C ${6.6} 30, ${7.4} 18, ${7} 8 Z`}
            fill="currentColor"
            fillOpacity="0.34"
          />
          <circle
            cx={5.4 + offset}
            cy="15"
            r="0.6"
            fill="currentColor"
            fillOpacity="0.24"
          />
          <circle
            cx={8.6 - offset}
            cy="24"
            r="0.55"
            fill="currentColor"
            fillOpacity="0.22"
          />
          <circle
            cx={5.9 - offset}
            cy="33"
            r="0.5"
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
