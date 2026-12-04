import { useEffect, useRef, useState, type RefObject } from 'react';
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

function SunGlyph({ className = 'h-3.5 w-3.5' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      className={`${className} shrink-0 ink-multiply`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="2.8" />
      <line x1="8" y1="1.6" x2="8" y2="3.2" />
      <line x1="8" y1="12.8" x2="8" y2="14.4" />
      <line x1="1.6" y1="8" x2="3.2" y2="8" />
      <line x1="12.8" y1="8" x2="14.4" y2="8" />
      <line x1="3.5" y1="3.5" x2="4.6" y2="4.6" />
      <line x1="11.4" y1="11.4" x2="12.5" y2="12.5" />
      <line x1="12.5" y1="3.5" x2="11.4" y2="4.6" />
      <line x1="4.6" y1="11.4" x2="3.5" y2="12.5" />
    </svg>
  );
}

function MoonGlyph({ className = 'h-3.5 w-3.5' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      className={`${className} shrink-0 ink-multiply`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M10.8 2.6a5.4 5.4 0 1 0 2.6 9.8A4.6 4.6 0 0 1 10.8 2.6Z" />
    </svg>
  );
}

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
