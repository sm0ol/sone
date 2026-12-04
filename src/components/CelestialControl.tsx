import { memo, useEffect, useRef, useState, type RefObject } from 'react';
import {
  Slider,
  SliderControl,
  SliderIndicator,
  SliderThumb,
  SliderTrack,
} from '@ui-sdk/react/slider';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import {
  CELESTIAL_PRESETS,
  formatMinutesHHMM,
  type CelestialState,
} from '../lighting/celestial';

interface CelestialControlProps {
  celestial: CelestialState;
  liveClock: boolean;
  onLiveClockChange: (live: boolean) => void;
  onMinutesChange: (minutes: number) => void;
  compact?: boolean;
  disabled?: boolean;
  iconSlotRef?: RefObject<HTMLSpanElement | null>;
  hideIcon?: boolean;
  iconScale?: number;
  onOpenChange?: (open: boolean) => void;
}

const SUN_RAY_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315] as const;
const SUN_BASE_CORE_R = 2.8;
const SUN_BASE_RAY_INNER = 4.8;
const SUN_BASE_RAY_OUTER = 6.4;

/**
 * Pure SVG path generator for a continuous lunar phase cycle across t in [0, 1]:
 *   t = 0.0 -> Left Crescent (-18deg)
 *   t = 0.5 -> Exact upright Full Moon (0deg)
 *   t = 1.0 -> Right Crescent (+18deg)
 */
export function buildMoonPhasePath(t: number): string {
  const clamped = Math.max(0, Math.min(1, t));
  const R = 5.2;
  const crescentRx = 2.8;

  if (clamped <= 0.5) {
    const u = clamped * 2;
    const s = -crescentRx + (R + crescentRx) * u;
    const terminator =
      Math.abs(s) < 0.06
        ? 'L 8 2.8 Z'
        : `A ${Math.abs(s).toFixed(3)} ${R} 0 0 ${s < 0 ? 1 : 0} 8 2.8 Z`;
    return `M 8 2.8 A ${R} ${R} 0 0 0 8 13.2 ${terminator}`;
  }

  const v = (clamped - 0.5) * 2;
  const s = -R + (R + crescentRx) * v;
  const terminator =
    Math.abs(s) < 0.06
      ? 'L 8 2.8 Z'
      : `A ${Math.abs(s).toFixed(3)} ${R} 0 0 ${s < 0 ? 1 : 0} 8 2.8 Z`;
  return `M 8 2.8 A ${R} ${R} 0 0 1 8 13.2 ${terminator}`;
}

/**
 * Pure 120fps DOM/SVG flight-frame updater for the floating Sun/Moon glyph.
 * Zero React re-renders per scroll frame.
 */
export function applyCelestialFlightFrame(
  root: HTMLElement | null,
  body: 'sun' | 'moon',
  progress: number,
  reducedMotion: boolean,
): void {
  if (!root) return;
  const t = Math.max(0, Math.min(1, progress));

  if (body === 'moon') {
    const moonPath = root.querySelector<SVGPathElement>('[data-moon-phase]');
    if (!moonPath) return;
    const effectiveT = reducedMotion ? (t >= 0.5 ? 1 : 0) : t;
    const tiltDeg = -18 + 36 * effectiveT;
    moonPath.setAttribute('d', buildMoonPhasePath(effectiveT));
    moonPath.setAttribute('transform', `rotate(${tiltDeg.toFixed(2)} 8 8)`);
    return;
  }

  // Sun shining animation: 0 at both t=0 and t=1, peaks mid-flight at t=0.5
  const env = reducedMotion ? 0 : Math.sin(t * Math.PI);
  const rotDeg = reducedMotion ? 0 : t * 45;

  const core = root.querySelector<SVGCircleElement>('[data-sun-core]');
  if (core) {
    core.setAttribute('r', (SUN_BASE_CORE_R + 0.28 * env).toFixed(3));
  }

  const raysGroup = root.querySelector<SVGGElement>('[data-sun-rays]');
  if (raysGroup) {
    raysGroup.setAttribute('transform', `rotate(${rotDeg.toFixed(2)} 8 8)`);
  }

  const rInner = SUN_BASE_RAY_INNER + 0.25 * env;
  const shimmerWave = Math.sin(t * Math.PI * 2);

  for (let i = 0; i < SUN_RAY_ANGLES.length; i += 1) {
    const ray = root.querySelector<SVGLineElement>(`[data-sun-ray="${i}"]`);
    if (!ray) continue;
    const angleRad = (SUN_RAY_ANGLES[i] * Math.PI) / 180;
    const isCardinal = i % 2 === 0;
    const shimmer = isCardinal ? shimmerWave : -shimmerWave;
    const rOuter = SUN_BASE_RAY_OUTER + env * (1.25 + 0.55 * shimmer);
    const cos = Math.cos(angleRad);
    const sin = Math.sin(angleRad);

    ray.setAttribute('x1', (8 + cos * rInner).toFixed(3));
    ray.setAttribute('y1', (8 + sin * rInner).toFixed(3));
    ray.setAttribute('x2', (8 + cos * rOuter).toFixed(3));
    ray.setAttribute('y2', (8 + sin * rOuter).toFixed(3));
  }
}

const SunGlyph = memo(function SunGlyph({
  className = 'h-3.5 w-3.5',
}: {
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 16 16"
      className={`${className} shrink-0 ink-multiply overflow-visible`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle data-sun-core="" cx="8" cy="8" r={SUN_BASE_CORE_R} />
      <g data-sun-rays="">
        {SUN_RAY_ANGLES.map((deg, idx) => {
          const rad = (deg * Math.PI) / 180;
          const cos = Math.cos(rad);
          const sin = Math.sin(rad);
          return (
            <line
              key={deg}
              data-sun-ray={idx}
              x1={(8 + cos * SUN_BASE_RAY_INNER).toFixed(3)}
              y1={(8 + sin * SUN_BASE_RAY_INNER).toFixed(3)}
              x2={(8 + cos * SUN_BASE_RAY_OUTER).toFixed(3)}
              y2={(8 + sin * SUN_BASE_RAY_OUTER).toFixed(3)}
            />
          );
        })}
      </g>
    </svg>
  );
});

const MoonGlyph = memo(function MoonGlyph({
  className = 'h-3.5 w-3.5',
  phase = 0,
}: {
  className?: string;
  phase?: number;
}) {
  const clamped = Math.max(0, Math.min(1, phase));
  const tiltDeg = -18 + 36 * clamped;
  return (
    <svg
      viewBox="0 0 16 16"
      className={`${className} shrink-0 ink-multiply overflow-visible`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path
        data-moon-phase=""
        d={buildMoonPhasePath(clamped)}
        transform={`rotate(${tiltDeg.toFixed(2)} 8 8)`}
      />
    </svg>
  );
});

export function CelestialControl({
  celestial,
  liveClock,
  onLiveClockChange,
  onMinutesChange,
  compact = false,
  disabled = false,
  iconSlotRef,
  hideIcon = false,
  iconScale,
  onOpenChange,
}: CelestialControlProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const setOpenState = (next: boolean | ((prev: boolean) => boolean)) => {
    setOpen((prev) => {
      const resolved = typeof next === 'function' ? next(prev) : next;
      if (resolved !== prev) {
        onOpenChange?.(resolved);
      }
      return resolved;
    });
  };

  useEffect(() => {
    if (disabled && open) {
      setOpenState(false);
    }
  }, [disabled, open]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpenState(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpenState(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const timeStr = formatMinutesHHMM(celestial.minutesOfDay);

  return (
    <div
      ref={containerRef}
      className={compact ? 'relative w-3.5 h-3.5' : 'relative'}
    >
      {compact ? (
        <button
          type="button"
          onClick={() => {
            if (!disabled) setOpenState((prev) => !prev);
          }}
          disabled={disabled}
          tabIndex={disabled ? -1 : 0}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label={`Circadian lighting ${timeStr} ${celestial.phaseLabel}`}
          title={`Circadian lighting (${timeStr} ${celestial.phaseLabel})`}
          className={`relative w-3.5 h-3.5 inline-flex items-center justify-center appearance-none bg-transparent border-0 p-0 cursor-pointer transition-colors before:content-[''] before:absolute before:-inset-3 ${
            open
              ? 'text-[var(--ink)]'
              : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
          }`}
        >
          <span
            data-floating-celestial-glyph=""
            className="inline-flex items-center justify-center w-3.5 h-3.5 will-change-transform"
            style={
              typeof iconScale === 'number'
                ? { transform: `scale(${iconScale})` }
                : undefined
            }
          >
            {celestial.body === 'sun' ? <SunGlyph /> : <MoonGlyph />}
          </span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => {
            if (!disabled) setOpenState((prev) => !prev);
          }}
          disabled={disabled}
          tabIndex={disabled ? -1 : 0}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label={`Circadian lighting ${timeStr} ${celestial.phaseLabel}`}
          className={`appearance-none inline-flex items-center gap-2 h-7 px-2.5 font-mono-tech text-xs rounded-[2px] border cursor-pointer transition-colors whitespace-nowrap ${
            open
              ? 'border-[var(--ink)] bg-[var(--paper-elevated)] text-[var(--ink)]'
              : 'border-transparent bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)] hover:border-[var(--rule)]'
          }`}
        >
          <span
            ref={iconSlotRef}
            className="inline-flex items-center justify-center w-3.5 h-3.5 shrink-0"
            style={{ visibility: hideIcon ? 'hidden' : 'visible' }}
          >
            {celestial.body === 'sun' ? <SunGlyph /> : <MoonGlyph />}
          </span>
          <span>{timeStr}</span>
          <span className="text-[var(--ink-faint)]">
            {celestial.phaseLabel}
          </span>
        </button>
      )}

      {open ? (
        <div
          role="dialog"
          aria-label="Circadian Lighting Preview"
          className={`absolute right-0 top-full z-40 w-72 rounded-[2px] border border-[var(--ink)] bg-[var(--paper-elevated)] p-4 flex flex-col gap-3.5 ${
            compact ? 'mt-3' : 'mt-2'
          }`}
        >
          {/* Live Clock Switch */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex flex-col">
              <span className="font-mono-tech text-xs text-[var(--ink)]">
                Live Clock
              </span>
              <span className="font-mono-tech text-[0.65rem] text-[var(--ink-faint)]">
                Local circadian sky
              </span>
            </div>
            <Switch
              checked={liveClock}
              onCheckedChange={(checked) => onLiveClockChange(checked)}
              aria-label="Toggle Live Clock"
            >
              <SwitchThumb />
            </Switch>
          </div>

          {/* 00:00 -> 24:00 Time Scrubber */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-baseline justify-between font-mono-tech text-xs">
              <span className="text-[var(--ink)] font-bold">{timeStr}</span>
              <span className="text-[var(--ink-muted)]">
                {celestial.phaseLabel}
              </span>
            </div>

            <Slider
              value={Math.round(celestial.minutesOfDay)}
              min={0}
              max={1435}
              step={5}
              onValueChange={(nextVal) => {
                if (typeof nextVal === 'number' && Number.isFinite(nextVal)) {
                  if (liveClock) onLiveClockChange(false);
                  onMinutesChange(nextVal);
                }
              }}
            >
              <SliderControl>
                <SliderTrack>
                  <SliderIndicator />
                  <SliderThumb aria-label="Time of Day Lighting Scrubber" />
                </SliderTrack>
              </SliderControl>
            </Slider>

            <div className="flex justify-between font-mono-tech text-[0.625rem] text-[var(--ink-faint)] select-none">
              <span>00:00</span>
              <span>12:00</span>
              <span>24:00</span>
            </div>
          </div>

          {/* 4 Hairline Quick-Jump Presets */}
          <div className="grid grid-cols-4 border border-[var(--rule)] rounded-[2px] overflow-hidden">
            {CELESTIAL_PRESETS.map((preset, idx) => {
              const isSelected =
                !liveClock &&
                Math.abs(celestial.minutesOfDay - preset.minutes) < 10;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    onLiveClockChange(false);
                    onMinutesChange(preset.minutes);
                  }}
                  className={`appearance-none h-7 font-mono-tech text-[0.6875rem] cursor-pointer transition-colors border-0 ${
                    idx > 0 ? 'border-l border-[var(--rule)]' : ''
                  } ${
                    isSelected
                      ? 'bg-[var(--accent)] text-[var(--paper)]'
                      : 'bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-deep)]'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
