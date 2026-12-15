import { useRef } from 'react';
import type { TimerPhase } from '../hooks/useTimer';
import type { MentalMode, TimerMode } from '../types/audio';

export interface ConcentricPlaySealProps {
  isPlaying: boolean;
  mode?: MentalMode;
  timerMode: TimerMode;
  timerPhase: TimerPhase;
  timerRunning: boolean;
  timerHeld: boolean;
  /** Session progress in [0, 1] */
  progress: number;
  onTogglePlay: () => void;
}

const CX = 56;
const CY = 56;
const BEZEL_R = 46;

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

interface RingProfile {
  a2: number;
  a3: number;
  a4: number;
  p2: number;
  p3: number;
  p4: number;
}

function makeRingProfile(seed: number, wobble: number): RingProfile {
  const rand = mulberry32(seed);
  return {
    a2: (0.48 + rand() * 0.35) * wobble,
    a3: (0.34 + rand() * 0.28) * wobble,
    a4: (0.16 + rand() * 0.18) * wobble,
    p2: rand() * Math.PI * 2,
    p3: rand() * Math.PI * 2,
    p4: rand() * Math.PI * 2,
  };
}

function organicPoint(
  deg: number,
  rBase: number,
  profile: RingProfile,
): { x: number; y: number } {
  const rad = ((deg - 90) * Math.PI) / 180;
  const perturb =
    profile.a2 * Math.cos(2 * rad + profile.p2) +
    profile.a3 * Math.cos(3 * rad + profile.p3) +
    profile.a4 * Math.cos(4 * rad + profile.p4);
  const r = rBase + perturb;
  return {
    x: CX + Math.cos(rad) * r,
    y: CY + Math.sin(rad) * r,
  };
}

function buildSmoothPath(pts: { x: number; y: number }[], closed: boolean): string {
  if (pts.length < 2) return '';
  const list = closed ? [...pts, pts[0], pts[1]] : pts;
  let d = `M ${list[0].x.toFixed(2)} ${list[0].y.toFixed(2)}`;
  const end = closed ? pts.length : pts.length - 1;
  for (let i = 1; i < end; i++) {
    const mx = (list[i].x + list[i + 1].x) * 0.5;
    const my = (list[i].y + list[i + 1].y) * 0.5;
    d += ` Q ${list[i].x.toFixed(2)} ${list[i].y.toFixed(2)}, ${mx.toFixed(2)} ${my.toFixed(2)}`;
  }
  if (closed) {
    const last = pts[pts.length - 1];
    const first = pts[0];
    const mx = (last.x + first.x) * 0.5;
    const my = (last.y + first.y) * 0.5;
    d += ` Q ${last.x.toFixed(2)} ${last.y.toFixed(2)}, ${mx.toFixed(2)} ${my.toFixed(2)} Z`;
  } else {
    const last = pts[pts.length - 1];
    d += ` L ${last.x.toFixed(2)} ${last.y.toFixed(2)}`;
  }
  return d;
}

function sampleOrganicArc(
  startDeg: number,
  spanDeg: number,
  rBase: number,
  profile: RingProfile,
  steps = 64,
): { x: number; y: number }[] {
  const count = Math.max(4, Math.round((steps * Math.abs(spanDeg)) / 360));
  const pts: { x: number; y: number }[] = [];
  for (let i = 0; i <= count; i++) {
    const deg = startDeg + (spanDeg * i) / count;
    pts.push(organicPoint(deg, rBase, profile));
  }
  return pts;
}

// Restrained Whisper Organic profiles (±0.45–0.48px) — poised letterpress rings without wobble
const BEZEL_PROFILE = makeRingProfile(3011, 0.48);
const INNER_PROFILE = makeRingProfile(4120, 0.45);
const ECHO_PROFILE = makeRingProfile(4120, 0.35);

const FULL_BEZEL_PATH = buildSmoothPath(
  sampleOrganicArc(0, 360, BEZEL_R, BEZEL_PROFILE, 64).slice(0, -1),
  true,
);
const INFINITE_HALO_PATH = buildSmoothPath(
  sampleOrganicArc(0, 360, 38.2, INNER_PROFILE, 52).slice(0, -1),
  true,
);
const INNER_RING_PATH = buildSmoothPath(
  sampleOrganicArc(0, 360, 31, INNER_PROFILE, 56).slice(0, -1),
  true,
);
const INNER_ECHO_PATH = buildSmoothPath(
  sampleOrganicArc(0, 360, 26.2, ECHO_PROFILE, 48).slice(0, -1),
  true,
);

const BEZEL_ORIGIN = organicPoint(0, BEZEL_R, BEZEL_PROFILE);

const CARDINAL_TICKS = [0, 90, 180, 270].map((deg, i) => {
  const p1 = organicPoint(deg, 43.2, BEZEL_PROFILE);
  const p2 = organicPoint(deg, 48.8, BEZEL_PROFILE);
  return {
    i,
    x1: p1.x,
    y1: p1.y,
    x2: p2.x,
    y2: p2.y,
  };
});

/**
 * Whisper Organic Concentric Play Seal (104x104, viewBox 0 0 112 112).
 * Pairs a poised, subtly letterpress-organic inner audio seal (r≈31) with an outer
 * organic chrono bezel (r≈46) and four quiet cardinal hairlines, retiring dashed halos.
 */
export function ConcentricPlaySeal({
  isPlaying,
  mode,
  timerMode,
  timerPhase,
  timerRunning,
  timerHeld,
  progress,
  onTogglePlay,
}: ConcentricPlaySealProps) {
  const prevTimerModeRef = useRef<TimerMode>(timerMode);
  const prevPlayingRef = useRef<boolean>(isPlaying);
  const prevModeRef = useRef<MentalMode | undefined>(mode);
  const writeKeyRef = useRef<number>(0);
  const bloomKeyRef = useRef<number>(0);
  const glyphKeyRef = useRef<number>(0);

  if (prevTimerModeRef.current !== timerMode) {
    const prev = prevTimerModeRef.current;
    if (
      (prev === 'infinite' && timerMode !== 'infinite') ||
      (prev === 'countdown' && timerMode === 'pomodoro')
    ) {
      writeKeyRef.current += 1;
    }
    prevTimerModeRef.current = timerMode;
  }

  if (prevPlayingRef.current !== isPlaying) {
    prevPlayingRef.current = isPlaying;
    bloomKeyRef.current += 1;
    glyphKeyRef.current += 1;
  }

  if (mode !== undefined && prevModeRef.current !== mode) {
    prevModeRef.current = mode;
    bloomKeyRef.current += 1;
  }

  const writeKey = writeKeyRef.current;
  const shouldAnimateBezel = writeKey > 0;
  const bloomKey = bloomKeyRef.current;
  const glyphKey = glyphKeyRef.current;
  const sealColor = isPlaying ? 'var(--accent)' : 'var(--ink)';
  const isTimed = timerMode !== 'infinite';
  const bezelColor =
    timerMode === 'pomodoro' && timerPhase === 'work'
      ? 'var(--vermilion)'
      : 'var(--accent)';
  const clampedProgress = Math.max(0, Math.min(1, progress));
  const isHeldVisual =
    timerHeld || (isPlaying && !timerRunning && clampedProgress > 0);

  const progressDeg = Math.min(359.6, clampedProgress * 360);
  const hasProgressArc = isTimed && clampedProgress > 0.002;
  const progressPts = hasProgressArc
    ? sampleOrganicArc(0, progressDeg, BEZEL_R, BEZEL_PROFILE, 64)
    : [];
  const progressArcPath = hasProgressArc ? buildSmoothPath(progressPts, false) : '';
  const progressTip =
    hasProgressArc && progressPts.length > 0
      ? progressPts[progressPts.length - 1]
      : null;

  return (
    <button
      type="button"
      onClick={onTogglePlay}
      data-playing={isPlaying ? 'true' : 'false'}
      aria-label={isPlaying ? 'Pause' : 'Play'}
      title="Play / Pause (Space)"
      style={{
        appearance: 'none',
        WebkitAppearance: 'none',
        forcedColorAdjust: 'none',
      }}
      className="sone-seal-btn relative inline-flex items-center justify-center w-[104px] h-[104px] rounded-full bg-transparent border-0 p-0 cursor-pointer select-none outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] focus-visible:outline-offset-4"
    >
      <svg
        width="104"
        height="104"
        viewBox="0 0 112 112"
        fill="none"
        aria-hidden="true"
        className="ink-multiply w-[104px] h-[104px] overflow-visible"
      >
        <g filter="url(#ink-bleed)">
          {/* Pure Listening (∞): Quiet solid hairline organic halo (no dashes) */}
          {!isTimed ? (
            <path
              d={INFINITE_HALO_PATH}
              stroke="var(--ink)"
              strokeWidth="0.85"
              opacity="0.18"
            />
          ) : (
            /* Outer Concentric Organic Bezel (r≈46): written clockwise onto cotton paper */
            <g data-chrono-bezel="">
              <g key={shouldAnimateBezel ? `bezel-${writeKey}` : 'bezel-initial'}>
                <path
                  d={FULL_BEZEL_PATH}
                  pathLength={100}
                  stroke="var(--ink)"
                  strokeWidth="0.95"
                  opacity="0.24"
                  className={shouldAnimateBezel ? 'sone-bezel-write' : undefined}
                />

                {shouldAnimateBezel ? (
                  <path
                    d={FULL_BEZEL_PATH}
                    pathLength={100}
                    stroke={bezelColor}
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    className="sone-bezel-nib-trail"
                  />
                ) : null}

                {/* 4 Quiet Cardinal Hairlines blooming clockwise */}
                {CARDINAL_TICKS.map((tick) => (
                  <g
                    key={tick.i}
                    className={shouldAnimateBezel ? 'sone-bezel-tick-bloom' : undefined}
                    style={
                      shouldAnimateBezel
                        ? { animationDelay: `${tick.i * 150}ms` }
                        : undefined
                    }
                  >
                    <line
                      x1={tick.x1.toFixed(2)}
                      y1={tick.y1.toFixed(2)}
                      x2={tick.x2.toFixed(2)}
                      y2={tick.y2.toFixed(2)}
                      stroke="var(--ink)"
                      strokeWidth="0.95"
                      strokeLinecap="round"
                      opacity="0.34"
                    />
                  </g>
                ))}
              </g>

              {/* Live Session Progress Arc OR poised 12-o'clock origin dot */}
              {hasProgressArc && progressTip ? (
                <g data-chrono-progress="">
                  <path
                    d={progressArcPath}
                    stroke={bezelColor}
                    strokeWidth="5"
                    strokeLinecap="round"
                    opacity={isHeldVisual ? '0.08' : '0.13'}
                  />
                  <path
                    d={progressArcPath}
                    stroke={bezelColor}
                    strokeWidth="2.0"
                    strokeLinecap="round"
                    strokeDasharray={isHeldVisual ? '3.5 3.5' : undefined}
                    opacity={isHeldVisual ? '0.58' : '0.92'}
                  />
                  {isHeldVisual ? (
                    <circle
                      cx={progressTip.x.toFixed(2)}
                      cy={progressTip.y.toFixed(2)}
                      r="2.4"
                      fill="var(--paper)"
                      stroke={bezelColor}
                      strokeWidth="1.4"
                      style={{ mixBlendMode: 'normal' }}
                    />
                  ) : (
                    <circle
                      cx={progressTip.x.toFixed(2)}
                      cy={progressTip.y.toFixed(2)}
                      r="2.5"
                      fill={bezelColor}
                    />
                  )}
                </g>
              ) : (
                <circle
                  key={shouldAnimateBezel ? `origin-${writeKey}` : 'origin-initial'}
                  cx={BEZEL_ORIGIN.x.toFixed(2)}
                  cy={BEZEL_ORIGIN.y.toFixed(2)}
                  r="2.4"
                  fill={bezelColor}
                  className={shouldAnimateBezel ? 'sone-bezel-origin-dot' : undefined}
                />
              )}
            </g>
          )}

          {/* Inner Letterpress Audio Seal (r≈31) */}
          <g
            style={{
              color: sealColor,
              transition: 'color 260ms ease',
            }}
          >
            <path className="sone-seal-impression" d={INNER_RING_PATH} fill="currentColor" />
            {bloomKey > 0 ? (
              <path
                key={`bloom-${bloomKey}`}
                d={INNER_RING_PATH}
                stroke="currentColor"
                strokeWidth="1.6"
                fill="none"
                className="sone-seal-bloom-ring pointer-events-none"
              />
            ) : null}

            {/* Soft capillary halo */}
            <path
              d={INNER_RING_PATH}
              stroke="currentColor"
              strokeWidth="4.2"
              style={{
                opacity: isPlaying ? 0.13 : 0.07,
                transition: 'opacity 320ms ease',
              }}
            />
            {/* Crisp closed organic ink ring */}
            <path
              d={INNER_RING_PATH}
              stroke="currentColor"
              strokeWidth="1.65"
              style={{
                opacity: isPlaying ? 0.92 : 0.68,
                transition: 'opacity 320ms ease',
              }}
            />
            {/* Delicate solid inner alignment contour (replaces dashed inner ring) */}
            <path
              d={INNER_ECHO_PATH}
              stroke="currentColor"
              strokeWidth="0.7"
              opacity="0.18"
            />

            {/* Soft-corner letterpress Play Triangle / Pause Bars */}
            <g
              key={glyphKey > 0 ? `glyph-${glyphKey}` : 'glyph-initial'}
              className={glyphKey > 0 ? 'sone-seal-glyph' : undefined}
            >
              {isPlaying ? (
                <g fill="currentColor" opacity="0.93">
                  <rect x="49.2" y="47.4" width="4.2" height="17.2" rx="1.6" />
                  <rect x="58.6" y="47.4" width="4.2" height="17.2" rx="1.6" />
                </g>
              ) : (
                <path
                  d="M 51.2 47.2 L 64.4 55.2 Q 65.5 56.0 64.4 56.8 L 51.2 64.8 Q 50.0 65.5 50.0 64.1 L 50.0 47.9 Q 50.0 46.5 51.2 47.2 Z"
                  fill="currentColor"
                  opacity="0.92"
                />
              )}
            </g>
          </g>
        </g>
      </svg>
    </button>
  );
}
