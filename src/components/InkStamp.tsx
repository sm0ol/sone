import { useMemo } from 'react';
import { MODE_META, type MentalMode, type TimerMode } from '../types/audio';

export interface InkStampProps {
  seed: number;
  waveSignature?: number[];
  mode: MentalMode;
  durationSec: number;
  timerMode?: TimerMode;
  cycleNumber?: number;
  size?: number;
  fresh?: boolean;
  className?: string;
}

function mulberry32(seed: number): () => number {
  let a = (seed >>> 0) || 1337;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildSmoothSvgPath(points: { x: number; y: number }[]): string {
  if (points.length < 2) return '';
  let d = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const mx = (points[i].x + points[i + 1].x) * 0.5;
    const my = (points[i].y + points[i + 1].y) * 0.5;
    d += ` Q ${points[i].x.toFixed(2)} ${points[i].y.toFixed(2)}, ${mx.toFixed(2)} ${my.toFixed(2)}`;
  }
  const last = points[points.length - 1];
  d += ` L ${last.x.toFixed(2)} ${last.y.toFixed(2)}`;
  return d;
}

function synthesizeFallbackWave(seed: number, mode: MentalMode): number[] {
  const rand = mulberry32(seed ^ 0x9e3779b9);
  const baseFreq =
    mode === 'pure'
      ? 0.9
      : mode === 'adhd-gamma'
        ? 3.4
        : mode === 'adhd-beta'
          ? 2.6
          : mode === 'relax'
            ? 1.5
            : 2.1;
  const p1 = rand() * Math.PI * 2;
  const p2 = rand() * Math.PI * 2;
  const harmonic = 0.25 + rand() * 0.35;
  const out: number[] = [];
  for (let i = 0; i < 24; i++) {
    const u = i / 23;
    const s =
      Math.sin(u * Math.PI * 2 * baseFreq + p1) * 0.72 +
      Math.sin(u * Math.PI * 2 * (baseFreq * 1.65) + p2) * harmonic;
    out.push(Math.max(-1, Math.min(1, s)));
  }
  return out;
}

/**
 * Computes a point on a superellipse ("squircle") for hand-carved Pomodoro Hanko frames.
 * Exponent n=4.6 gives classic Japanese woodblock square seals with soft carved corners.
 */
function superellipsePoint(
  theta: number,
  cx: number,
  cy: number,
  radius: number,
  exp = 4.6,
): { x: number; y: number } {
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const p = 2 / exp;
  return {
    x: cx + Math.sign(c) * Math.pow(Math.abs(c), p) * radius,
    y: cy + Math.sign(s) * Math.pow(Math.abs(s), p) * radius,
  };
}

/**
 * Unique Wave-Etched Japanese Hanko / Acoustic Woodblock Seal.
 * - Pomodoro (`timerMode === 'pomodoro'`): Vermilion-rust (`--rust`) carved square Hanko stamp.
 * - Standard / Continuous (`timerMode !== 'pomodoro'`): Forest-pine (`--accent`) circular botanical
 *   crest that progressively builds up concentric rings & compass ticks across Tier I / II / III.
 */
export function InkStamp({
  seed,
  waveSignature,
  mode,
  durationSec,
  timerMode,
  cycleNumber,
  size = 28,
  fresh = false,
  className = '',
}: InkStampProps) {
  const isPomodoro = timerMode === 'pomodoro';
  const pigment = isPomodoro ? 'var(--vermilion)' : 'var(--accent)';
  // Standard seals progressively build up across duration / continuous chain tiers:
  // Tier 1 (< 40m): 1 ring; Tier 2 (40m..74m): 2 rings; Tier 3 (75m+): 3 rings + compass ticks
  const tier: 1 | 2 | 3 =
    durationSec >= 4500 ? 3 : durationSec >= 2400 ? 2 : 1;
  const pipCount = tier;
  const ordinalText =
    typeof cycleNumber === 'number' && cycleNumber > 0
      ? String(cycleNumber).padStart(2, '0')
      : null;

  const geometry = useMemo(() => {
    const rand = mulberry32(seed);
    const cx = 32;
    const cy = 32;
    const rBase = isPomodoro ? 24.4 : 25.4;

    // Seeded Fourier ring perturbation for hand-carved woodblock irregularity
    const a2 = 0.42 + rand() * 0.58;
    const a3 = 0.3 + rand() * 0.48;
    const a5 = 0.18 + rand() * 0.34;
    const p2 = rand() * Math.PI * 2;
    const p3 = rand() * Math.PI * 2;
    const p5 = rand() * Math.PI * 2;

    const ringCount = 40;
    const ringPoints: { x: number; y: number }[] = [];
    for (let i = 0; i < ringCount; i++) {
      const theta = (i / ringCount) * Math.PI * 2;
      const perturb =
        a2 * Math.cos(2 * theta + p2) +
        a3 * Math.cos(3 * theta + p3) +
        a5 * Math.cos(5 * theta + p5);
      if (isPomodoro) {
        ringPoints.push(
          superellipsePoint(theta, cx, cy, rBase + perturb * 0.62, 4.8),
        );
      } else {
        const r = rBase + perturb;
        ringPoints.push({
          x: cx + Math.cos(theta) * r,
          y: cy + Math.sin(theta) * r,
        });
      }
    }

    // 1-2 natural tiny dry-ink grain gaps along the carved outer frame
    const gapCount = rand() > 0.42 ? 2 : 1;
    const gap1 = Math.floor(rand() * ringCount);
    const gap2 = (gap1 + 13 + Math.floor(rand() * 14)) % ringCount;
    const gapIndices = new Set<number>([gap1]);
    if (gapCount === 2) gapIndices.add(gap2);

    const ringSegments: string[] = [];
    let currentSeg: { x: number; y: number }[] = [];
    for (let i = 0; i <= ringCount; i++) {
      const idx = i % ringCount;
      if (gapIndices.has(idx)) {
        if (currentSeg.length >= 2) {
          ringSegments.push(buildSmoothSvgPath(currentSeg));
        }
        currentSeg = [];
      } else {
        currentSeg.push(ringPoints[idx]);
      }
    }
    if (currentSeg.length >= 2) {
      ringSegments.push(buildSmoothSvgPath(currentSeg));
    }

    // Inner carved woodblock echo (solid dry-ink segments, zero dashes or mechanical notches)
    const innerStart = Math.floor(rand() * ringCount);
    const innerSegments: string[] = [];
    if (isPomodoro) {
      const segA: { x: number; y: number }[] = [];
      const segB: { x: number; y: number }[] = [];
      for (let k = 0; k < 17; k++) {
        const theta = ((innerStart + k) / ringCount) * Math.PI * 2;
        const perturb = 0.28 * Math.cos(2 * theta + p2);
        segA.push(superellipsePoint(theta, cx, cy, 20.6 + perturb, 4.8));
      }
      for (let k = 0; k < 14; k++) {
        const theta = ((innerStart + 21 + k) / ringCount) * Math.PI * 2;
        const perturb = 0.24 * Math.sin(3 * theta + p3);
        segB.push(superellipsePoint(theta, cx, cy, 20.6 + perturb, 4.8));
      }
      innerSegments.push(buildSmoothSvgPath(segA), buildSmoothSvgPath(segB));
    } else if (tier >= 2) {
      const segA: { x: number; y: number }[] = [];
      const segB: { x: number; y: number }[] = [];
      for (let k = 0; k < 21; k++) {
        const theta = ((innerStart + k) / ringCount) * Math.PI * 2;
        const r = 21.4 + 0.36 * Math.sin(3 * theta + p3);
        segA.push({ x: cx + Math.cos(theta) * r, y: cy + Math.sin(theta) * r });
      }
      for (let k = 0; k < 13; k++) {
        const theta = ((innerStart + 24 + k) / ringCount) * Math.PI * 2;
        const r = 21.4 + 0.32 * Math.cos(2 * theta + p2);
        segB.push({ x: cx + Math.cos(theta) * r, y: cy + Math.sin(theta) * r });
      }
      innerSegments.push(buildSmoothSvgPath(segA), buildSmoothSvgPath(segB));
    } else {
      const segA: { x: number; y: number }[] = [];
      for (let k = 0; k < 19; k++) {
        const theta = ((innerStart + k) / ringCount) * Math.PI * 2;
        const r = 21.4 + 0.32 * Math.sin(3 * theta + p3);
        segA.push({ x: cx + Math.cos(theta) * r, y: cy + Math.sin(theta) * r });
      }
      innerSegments.push(buildSmoothSvgPath(segA));
    }

    // Tier 3 Standard Seals gain a third delicate solid inner harmonic ring
    let tier3InnerPath = '';
    if (!isPomodoro && tier === 3) {
      const t3Pts: { x: number; y: number }[] = [];
      for (let k = 0; k <= 25; k++) {
        const theta = ((innerStart + 6 + k) / ringCount) * Math.PI * 2;
        const r = 17.9 + 0.26 * Math.cos(4 * theta + p2);
        t3Pts.push({
          x: cx + Math.cos(theta) * r,
          y: cy + Math.sin(theta) * r,
        });
      }
      tier3InnerPath = buildSmoothSvgPath(t3Pts);
    }

    // Etched horizontal session wave signature bisecting the seal
    const rawWave =
      waveSignature && waveSignature.length >= 6
        ? waveSignature.slice(0, 24)
        : synthesizeFallbackWave(seed, mode);
    const n = rawWave.length;
    const wavePts: { x: number; y: number }[] = [];
    const ghostPts: { x: number; y: number }[] = [];
    for (let i = 0; i < n; i++) {
      const u = i / Math.max(1, n - 1);
      const x = 12 + u * 40;
      const env = Math.sin(u * Math.PI);
      const shapedEnv = Math.pow(Math.max(0, env), 0.55);
      const sample = Math.max(-1, Math.min(1, rawWave[i]));
      const y = cy + sample * 8.2 * shapedEnv;
      wavePts.push({ x, y });
      ghostPts.push({
        x,
        y: cy + sample * 5.0 * shapedEnv + 1.35 * Math.cos(u * Math.PI * 3 + p2),
      });
    }

    const rotationDeg = (rand() - 0.5) * (isPomodoro ? 6.5 : 9.5);

    return {
      ringSegments,
      innerSegments,
      tier3InnerPath,
      wavePath: buildSmoothSvgPath(wavePts),
      ghostWavePath: buildSmoothSvgPath(ghostPts),
      rotationDeg,
    };
  }, [seed, waveSignature, mode, isPomodoro, tier]);

  // Carved upper-arc tier/duration pips
  const pipAngles =
    pipCount === 1
      ? [-Math.PI / 2]
      : pipCount === 2
        ? [-Math.PI / 2 - 0.24, -Math.PI / 2 + 0.24]
        : [-Math.PI / 2 - 0.38, -Math.PI / 2, -Math.PI / 2 + 0.38];

  const mins = Math.max(1, Math.round(durationSec / 60));
  const kindLabel = isPomodoro
    ? 'Pomodoro'
    : timerMode === 'infinite'
      ? 'Continuous Standard'
      : 'Standard';
  const label = `${MODE_META[mode].name} ${mins}m ${kindLabel} seal${ordinalText ? ` ${ordinalText}` : ''}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      role="img"
      aria-label={label}
      className={`ink-multiply shrink-0 overflow-visible ${
        fresh
          ? 'sone-stamp-fresh animate-[sone-stamp-press_500ms_cubic-bezier(0.22,1,0.36,1)]'
          : ''
      } ${className}`}
      style={{ color: pigment }}
    >
      <g
        transform={`rotate(${geometry.rotationDeg.toFixed(2)} 32 32)`}
        filter="url(#ink-bleed)"
      >
        {/* Organic hand-carved broken outer ring (square Hanko for Pomodoro, circular crest for Standard) */}
        {geometry.ringSegments.map((seg, i) => (
          <path
            key={i}
            d={seg}
            stroke="currentColor"
            strokeWidth={isPomodoro ? '2.45' : '2.3'}
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.88"
          />
        ))}

        {/* Solid dry-ink carved inner woodblock echo (grows across Standard tiers & Pomodoro) */}
        {geometry.innerSegments.map((seg, i) => (
          <path
            key={`inner-${i}`}
            d={seg}
            stroke="currentColor"
            strokeWidth={isPomodoro ? '0.95' : tier >= 2 ? '1.1' : '0.95'}
            strokeLinecap="round"
            opacity={isPomodoro ? (i === 0 ? '0.38' : '0.32') : tier >= 2 ? (i === 0 ? '0.50' : '0.44') : '0.34'}
          />
        ))}

        {/* Tier III Standard Seal: third solid inner carved ring */}
        {!isPomodoro && tier === 3 ? (
          <path
            d={geometry.tier3InnerPath}
            stroke="currentColor"
            strokeWidth="0.85"
            strokeLinecap="round"
            opacity="0.32"
          />
        ) : null}

        {/* Faint harmonic ghost wave */}
        <path
          d={geometry.ghostWavePath}
          stroke="currentColor"
          strokeWidth="0.85"
          strokeLinecap="round"
          opacity="0.32"
        />

        {/* Primary frozen session wave bisecting the seal */}
        <path
          d={geometry.wavePath}
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity="0.95"
        />

        {/* Upper inner-arc tier / duration pips */}
        {pipAngles.map((theta, idx) => {
          const rPip = isPomodoro ? 15.8 : 16.5;
          const px = 32 + Math.cos(theta) * rPip;
          const py = 32 + Math.sin(theta) * rPip;
          return isPomodoro ? (
            <rect
              key={idx}
              x={(px - 1.35).toFixed(2)}
              y={(py - 1.35).toFixed(2)}
              width="2.7"
              height="2.7"
              rx="0.5"
              fill="currentColor"
              opacity="0.86"
            />
          ) : (
            <ellipse
              key={idx}
              cx={px.toFixed(2)}
              cy={py.toFixed(2)}
              rx="1.35"
              ry="1.75"
              fill="currentColor"
              opacity="0.86"
              transform={`rotate(${(((theta + Math.PI / 2) * 180) / Math.PI).toFixed(1)} ${px.toFixed(2)} ${py.toFixed(2)})`}
            />
          );
        })}

        {/* Crisp micro ordinal number in lower inner arc */}
        {ordinalText ? (
          <text
            x="32"
            y="50.4"
            textAnchor="middle"
            fill="currentColor"
            opacity="0.88"
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: '8.5px',
              fontWeight: 700,
              letterSpacing: '0.06em',
            }}
          >
            {ordinalText}
          </text>
        ) : null}
      </g>
    </svg>
  );
}
