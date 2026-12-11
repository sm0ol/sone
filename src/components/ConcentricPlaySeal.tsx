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
const FULL_BEZEL_PATH = `M ${CX} ${CY - BEZEL_R} A ${BEZEL_R} ${BEZEL_R} 0 1 1 ${(CX - 0.01).toFixed(2)} ${CY - BEZEL_R}`;

function toClockXY(deg: number, r: number): { x: number; y: number } {
  const rad = ((deg - 90) * Math.PI) / 180;
  return {
    x: CX + Math.cos(rad) * r,
    y: CY + Math.sin(rad) * r,
  };
}

function describeClockwiseArcFromTop(deg: number, r: number): string {
  const clamped = Math.max(0.01, Math.min(359.6, deg));
  const end = toClockXY(clamped, r);
  const largeArc = clamped > 180 ? 1 : 0;
  return `M ${CX} ${CY - r} A ${r} ${r} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

const HOUR_TICKS = Array.from({ length: 12 }, (_, i) => {
  const deg = i * 30;
  const isCardinal = i % 3 === 0;
  const p1 = toClockXY(deg, isCardinal ? 42.5 : 44.0);
  const p2 = toClockXY(deg, isCardinal ? 49.5 : 48.2);
  return {
    i,
    isCardinal,
    x1: p1.x,
    y1: p1.y,
    x2: p2.x,
    y2: p2.y,
  };
});

/**
 * Option 1 — The Concentric Escapement Play Seal (104x104, viewBox 0 0 112 112).
 * Pairs a hand-inked woodblock inner audio seal (r=31) with an outer concentric
 * chrono escapement bezel (r=46) that writes itself clockwise onto the cotton
 * page whenever a timed or Pomodoro session is armed.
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
  const progressArcPath = hasProgressArc
    ? describeClockwiseArcFromTop(progressDeg, BEZEL_R)
    : '';
  const progressTip = hasProgressArc ? toClockXY(progressDeg, BEZEL_R) : null;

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
        {/* Pure Listening (∞): Whisper-quiet dotted compass halo */}
        {!isTimed ? (
          <circle
            cx={CX}
            cy={CY}
            r="38"
            stroke="var(--ink)"
            strokeWidth="0.9"
            strokeDasharray="1.8 4.2"
            opacity="0.22"
          />
        ) : (
          /* Outer Concentric Chrono Escapement Bezel (r=46): written clockwise onto the page */
          <g data-chrono-bezel="">
            <g key={writeKey}>
              {/* 1. Hairline Escapement Track written clockwise from 12 o'clock */}
              <path
                d={FULL_BEZEL_PATH}
                pathLength={100}
                stroke="var(--ink)"
                strokeWidth="0.9"
                opacity="0.24"
                className="sone-bezel-write"
              />

              {/* 2. Calligraphic Capillary Writing Nib Trail (soaks & fades as ring finishes) */}
              <path
                d={FULL_BEZEL_PATH}
                pathLength={100}
                stroke={bezelColor}
                strokeWidth="2.4"
                strokeLinecap="round"
                className="sone-bezel-nib-trail"
              />

              {/* 3. 12 Graduated Hour Ticks blooming sequentially clockwise */}
              {HOUR_TICKS.map((tick) => (
                <g
                  key={tick.i}
                  className="sone-bezel-tick-bloom"
                  style={{ animationDelay: `${tick.i * 58}ms` }}
                >
                  <line
                    x1={tick.x1.toFixed(2)}
                    y1={tick.y1.toFixed(2)}
                    x2={tick.x2.toFixed(2)}
                    y2={tick.y2.toFixed(2)}
                    stroke="var(--ink)"
                    strokeWidth={tick.isCardinal ? '1.05' : '0.85'}
                    strokeLinecap="round"
                    opacity={tick.isCardinal ? '0.42' : '0.24'}
                  />
                </g>
              ))}
            </g>

            {/* Live Session Progress Arc OR poised 12-o'clock origin dot */}
            {hasProgressArc && progressTip ? (
              <g data-chrono-progress="">
                {/* Soft capillary soak */}
                <path
                  d={progressArcPath}
                  stroke={bezelColor}
                  strokeWidth="5"
                  strokeLinecap="round"
                  opacity={isHeldVisual ? '0.08' : '0.14'}
                />
                {/* Crisp primary progress ink arc */}
                <path
                  d={progressArcPath}
                  stroke={bezelColor}
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeDasharray={isHeldVisual ? '3.5 3.5' : undefined}
                  opacity={isHeldVisual ? '0.58' : '0.92'}
                />
                {/* Jewel-like tip dot at exact arc end (solid running, hollow held) */}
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
                    r="2.6"
                    fill={bezelColor}
                  />
                )}
              </g>
            ) : (
              <circle
                key={`origin-${writeKey}`}
                cx={CX}
                cy={CY - BEZEL_R}
                r="2.4"
                fill={bezelColor}
                className="sone-bezel-origin-dot"
              />
            )}
          </g>
        )}

        {/* Inner Hand-Inked Woodblock Audio Seal (r=31, closed circle for zero progress ambiguity) */}
        <g
          style={{
            color: sealColor,
            transition: 'color 260ms ease',
          }}
        >
          <circle className="sone-seal-impression" cx={CX} cy={CY} r="31" fill="currentColor" />
          {/* One-shot capillary ink ripple on Play/Pause or Mode change (0% idle CPU) */}
          {bloomKey > 0 ? (
            <circle
              key={`bloom-${bloomKey}`}
              cx={CX}
              cy={CY}
              r="31"
              stroke="currentColor"
              strokeWidth="1.6"
              fill="none"
              className="sone-seal-bloom-ring pointer-events-none"
            />
          ) : null}

          {/* Soft capillary halo */}
          <circle
            cx={CX}
            cy={CY}
            r="31"
            stroke="currentColor"
            strokeWidth="4.4"
            style={{
              opacity: isPlaying ? 0.14 : 0.08,
              transition: 'opacity 320ms ease',
            }}
          />
          {/* Crisp closed woodblock ink ring */}
          <circle
            cx={CX}
            cy={CY}
            r="31"
            stroke="currentColor"
            strokeWidth="1.5"
            style={{
              opacity: isPlaying ? 0.92 : 0.65,
              transition: 'opacity 320ms ease',
            }}
          />
          {/* Delicate inner alignment circle */}
          <circle
            cx={CX}
            cy={CY}
            r="25.5"
            stroke="currentColor"
            strokeWidth="0.9"
            strokeDasharray="1.8 3.2"
            opacity="0.24"
          />

          {/* Crisp Play Triangle / Pause Bars */}
          <g
            key={glyphKey > 0 ? `glyph-${glyphKey}` : 'glyph-initial'}
            className={glyphKey > 0 ? 'sone-seal-glyph' : undefined}
          >
            {isPlaying ? (
              <g fill="currentColor" opacity="0.94">
                <rect x="49.2" y="47.5" width="4.2" height="17" rx="0.9" />
                <rect x="58.6" y="47.5" width="4.2" height="17" rx="0.9" />
              </g>
            ) : (
              <polygon
                points="50,46.8 65.2,56 50,65.2"
                fill="currentColor"
                opacity="0.92"
              />
            )}
          </g>
        </g>
      </svg>
    </button>
  );
}
