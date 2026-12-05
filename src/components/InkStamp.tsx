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
 * Unique Wave-Etched Japanese Hanko / Acoustic Woodblock Seal.
 * Every completed session mints a permanent, non-repeating stamp from its seed
 * and exact frozen 24-point wave signature.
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
  const pigment = timerMode === 'pomodoro' ? 'var(--rust)' : 'var(--accent)';
  const pipCount = durationSec > 3600 ? 3 : durationSec > 1800 ? 2 : 1;
  const ordinalText =
    typeof cycleNumber === 'number' && cycleNumber > 0
      ? String(cycleNumber).padStart(2, '0')
      : null;

  const geometry = useMemo(() => {
    const rand = mulberry32(seed);
    const cx = 32;
    const cy = 32;
    const rBase = 25.4;

    // Seeded Fourier ring perturbation for hand-carved woodblock irregularity
    const a2 = 0.45 + rand() * 0.65;
    const a3 = 0.35 + rand() * 0.55;
    const a5 = 0.2 + rand() * 0.38;
    const p2 = rand() * Math.PI * 2;
    const p3 = rand() * Math.PI * 2;
    const p5 = rand() * Math.PI * 2;

    const ringCount = 36;
    const ringPoints: { x: number; y: number }[] = [];
    for (let i = 0; i < ringCount; i++) {
      const theta = (i / ringCount) * Math.PI * 2;
      const r =
        rBase +
        a2 * Math.cos(2 * theta + p2) +
        a3 * Math.cos(3 * theta + p3) +
        a5 * Math.cos(5 * theta + p5);
      ringPoints.push({
        x: cx + Math.cos(theta) * r,
        y: cy + Math.sin(theta) * r,
      });
    }

    // 1-2 natural tiny dry-ink grain gaps along the carved outer ring
    const gapCount = rand() > 0.42 ? 2 : 1;
    const gap1 = Math.floor(rand() * ringCount);
    const gap2 = (gap1 + 11 + Math.floor(rand() * 14)) % ringCount;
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

    // Delicate inner broken woodblock echo arc
    const innerStart = Math.floor(rand() * ringCount);
    const innerPts: { x: number; y: number }[] = [];
    for (let k = 0; k < 14; k++) {
      const theta = ((innerStart + k) / ringCount) * Math.PI * 2;
      const r = 21.8 + 0.35 * Math.sin(3 * theta + p3);
      innerPts.push({
        x: cx + Math.cos(theta) * r,
        y: cy + Math.sin(theta) * r,
      });
    }
    const innerEchoPath = buildSmoothSvgPath(innerPts);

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
      const x = 11.5 + u * 41;
      const env = Math.sin(u * Math.PI);
      const shapedEnv = Math.pow(Math.max(0, env), 0.55);
      const sample = Math.max(-1, Math.min(1, rawWave[i]));
      const y = cy + sample * 8.4 * shapedEnv;
      wavePts.push({ x, y });
      ghostPts.push({
        x,
        y: cy + sample * 5.2 * shapedEnv + 1.35 * Math.cos(u * Math.PI * 3 + p2),
      });
    }

    const rotationDeg = (rand() - 0.5) * 9.5;

    return {
      ringSegments,
      innerEchoPath,
      wavePath: buildSmoothSvgPath(wavePts),
      ghostWavePath: buildSmoothSvgPath(ghostPts),
      rotationDeg,
    };
  }, [seed, waveSignature, mode]);

  // Carved upper-arc duration pips (1: <=30m, 2: <=60m, 3: >60m)
  const pipAngles =
    pipCount === 1
      ? [-Math.PI / 2]
      : pipCount === 2
        ? [-Math.PI / 2 - 0.22, -Math.PI / 2 + 0.22]
        : [-Math.PI / 2 - 0.36, -Math.PI / 2, -Math.PI / 2 + 0.36];

  const mins = Math.max(1, Math.round(durationSec / 60));
  const label = `${MODE_META[mode].name} ${mins}m${timerMode === 'pomodoro' ? ' Pomodoro' : ''} seal${ordinalText ? ` ${ordinalText}` : ''}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      role="img"
      aria-label={label}
      className={`ink-multiply shrink-0 overflow-visible ${
        fresh ? 'animate-[sone-stamp-press_500ms_cubic-bezier(0.22,1,0.36,1)]' : ''
      } ${className}`}
      style={{ color: pigment }}
    >
      <g
        transform={`rotate(${geometry.rotationDeg.toFixed(2)} 32 32)`}
        filter="url(#ink-bleed)"
      >
        {/* Organic hand-carved broken outer ring */}
        {geometry.ringSegments.map((seg, i) => (
          <path
            key={i}
            d={seg}
            stroke="currentColor"
            strokeWidth="2.35"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.88"
          />
        ))}

        {/* Subtle dry-brush inner echo arc */}
        <path
          d={geometry.innerEchoPath}
          stroke="currentColor"
          strokeWidth="0.85"
          strokeLinecap="round"
          opacity="0.28"
        />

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

        {/* Upper inner-arc duration pips */}
        {pipAngles.map((theta, idx) => {
          const px = 32 + Math.cos(theta) * 16.5;
          const py = 32 + Math.sin(theta) * 16.5;
          return (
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
            y="50.6"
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
