import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';

export interface VerticalInkFaderProps {
  label: string;
  /** Normalized level in [0, 1] */
  value: number;
  onChange: (next: number) => void;
  /** Optional click handler on bottom label (e.g. toggle channel on/off or mute/restore) */
  onToggle?: () => void;
  /** 'accent' = forest ink (Atmosphere), 'ink' = carbon ink (Master Volume) */
  tone?: 'accent' | 'ink';
  /** Show the 5.5px status pip beside the bottom label (defaults true for accent channels with onToggle) */
  showPip?: boolean;
  ariaLabel?: string;
  className?: string;
}

const GRADUATION_TICKS = Array.from({ length: 9 }, (_, idx) => ({
  idx,
  pct: (idx / 8) * 100,
  isMajor: idx === 0 || idx === 4 || idx === 8,
}));

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Tactile letterpress vertical channel fader matching RotaryInkDial's Acoustic Print
 * grammar: 9 horizontal graduation ticks, 1px center rail, capillary ink rise from 0%,
 * paper-masked rectangular fader shoe, and zero percentage readouts.
 */
export function VerticalInkFader({
  label,
  value,
  onChange,
  onToggle,
  tone = 'accent',
  showPip,
  ariaLabel,
  className = '',
}: VerticalInkFaderProps) {
  const clampedValue = clamp(value, 0, 1);
  const [displayVal, setDisplayVal] = useState<number>(clampedValue);

  const targetValRef = useRef<number>(clampedValue);
  const displayValRef = useRef<number>(clampedValue);
  const isDraggingRef = useRef<boolean>(false);
  const rafIdRef = useRef<number>(0);
  const lastFrameMsRef = useRef<number>(0);
  const activePointerIdRef = useRef<number | null>(null);

  targetValRef.current = clampedValue;

  // Lightweight interruptible rAF interpolator (0% idle CPU once settled)
  useEffect(() => {
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reducedMotion) {
      displayValRef.current = clampedValue;
      setDisplayVal(clampedValue);
      return;
    }

    if (Math.abs(displayValRef.current - clampedValue) < 0.0008) {
      if (displayValRef.current !== clampedValue) {
        displayValRef.current = clampedValue;
        setDisplayVal(clampedValue);
      }
      return;
    }

    const step = (now: number) => {
      const dt =
        lastFrameMsRef.current === 0
          ? 16.67
          : Math.min(40, Math.max(1, now - lastFrameMsRef.current));
      lastFrameMsRef.current = now;

      const target = targetValRef.current;
      const current = displayValRef.current;
      const diff = target - current;

      if (Math.abs(diff) < 0.0008) {
        displayValRef.current = target;
        setDisplayVal(target);
        rafIdRef.current = 0;
        lastFrameMsRef.current = 0;
        return;
      }

      const baseFactor = isDraggingRef.current ? 0.34 : 0.15;
      const frameFactor = 1 - Math.pow(1 - baseFactor, dt / 16.67);
      const next = current + diff * frameFactor;
      displayValRef.current = next;
      setDisplayVal(next);
      rafIdRef.current = window.requestAnimationFrame(step);
    };

    if (rafIdRef.current === 0) {
      lastFrameMsRef.current = 0;
      rafIdRef.current = window.requestAnimationFrame(step);
    }
  }, [clampedValue]);

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== 0) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = 0;
      }
    };
  }, []);

  const updateFromClientY = (el: HTMLDivElement, clientY: number) => {
    const rect = el.getBoundingClientRect();
    if (rect.height <= 0) return;
    let next = clamp(1 - (clientY - rect.top) / rect.height, 0, 1);
    // Clean snap to mute when dragging all the way to the bottom stop
    if (next < 0.015) next = 0;
    onChange(next);
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const el = event.currentTarget;
    el.setPointerCapture(event.pointerId);
    activePointerIdRef.current = event.pointerId;
    isDraggingRef.current = true;
    updateFromClientY(el, event.clientY);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== event.pointerId) return;
    updateFromClientY(event.currentTarget, event.clientY);
  };

  const handlePointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== event.pointerId) return;
    activePointerIdRef.current = null;
    isDraggingRef.current = false;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore if capture already released
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    let next: number | null = null;
    if (event.key === 'ArrowUp' || event.key === 'ArrowRight') {
      next = clamp(clampedValue + 0.05, 0, 1);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') {
      next = clamp(clampedValue - 0.05, 0, 1);
    } else if (event.key === 'Home') {
      next = 0;
    } else if (event.key === 'End') {
      next = 1;
    }

    if (next !== null) {
      event.preventDefault();
      if (next < 0.015) next = 0;
      onChange(next);
    }
  };

  const isActive = clampedValue > 0.005;
  const hasInkRise = displayVal > 0.005;
  const risePct = `${(displayVal * 100).toFixed(2)}%`;
  const riseColorVar = tone === 'accent' ? 'var(--accent)' : 'var(--ink)';
  const shouldShowPip = showPip ?? (tone === 'accent' && Boolean(onToggle));

  return (
    <div className={`flex flex-col items-center select-none ${className}`}>
      {/* Vertical Fader Track (112px tall, generous 44px touch target) */}
      <div
        role="slider"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label={ariaLabel ?? `${label} level`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(clampedValue * 100)}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onKeyDown={handleKeyDown}
        style={{ touchAction: 'none' }}
        className="relative w-[44px] h-[112px] cursor-ns-resize outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] focus-visible:outline-offset-2 rounded-[2px]"
      >
        {/* 9 Horizontal Graduation Ticks (0%..100%) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 ink-multiply"
        >
          {GRADUATION_TICKS.map((tick) => (
            <span
              key={tick.idx}
              style={{ bottom: `${tick.pct}%` }}
              className={`absolute left-1/2 -translate-x-1/2 translate-y-1/2 h-px bg-[var(--ink)] ${
                tick.isMajor
                  ? 'w-[16px] opacity-[0.34]'
                  : 'w-[9px] opacity-[0.17]'
              }`}
            />
          ))}
        </div>

        {/* 1px Center Vertical Rail */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-px bg-[var(--ink)] opacity-[0.24] ink-multiply"
        />

        {/* Capillary Ink Rise from Bottom (0% -> displayVal) */}
        {hasInkRise ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 ink-multiply"
            style={{ height: risePct }}
          >
            {/* Soft capillary soak pass */}
            <span
              className="absolute inset-y-0 left-1/2 -translate-x-1/2 w-[5px] rounded-full"
              style={{
                backgroundColor: riseColorVar,
                opacity: 0.13,
              }}
            />
            {/* Crisp 1.8px primary ink rise */}
            <span
              className="absolute inset-y-0 left-1/2 -translate-x-1/2 w-[1.8px] rounded-full"
              style={{
                backgroundColor: riseColorVar,
                opacity: 0.92,
              }}
            />
          </div>
        ) : null}

        {/* Letterpress Rectangular Fader Cap (22x7px, paper-masked with 1px center groove) */}
        <span
          aria-hidden="true"
          style={{
            bottom: risePct,
            borderWidth: '1.25px',
          }}
          className={`pointer-events-none absolute left-1/2 -translate-x-1/2 translate-y-1/2 w-[22px] h-[7px] rounded-[1.5px] bg-[var(--paper)] flex items-center justify-center transition-colors ${
            isActive
              ? 'border-[var(--ink)]'
              : 'border-[var(--ink-faint)]'
          }`}
        >
          <span
            className="w-[12px] h-px rounded-full"
            style={{
              backgroundColor: isActive ? riseColorVar : 'var(--ink-faint)',
            }}
          />
        </span>
      </div>

      {/* Bottom Channel Label (baseline-aligned across all 4 faders) */}
      <div className="mt-2.5 h-4 flex items-center justify-center">
        {onToggle ? (
          <button
            type="button"
            aria-pressed={isActive}
            onClick={onToggle}
            className="appearance-none group inline-flex items-center justify-center bg-transparent border-0 p-0 cursor-pointer transition-colors"
          >
            <span
              className={`relative font-mono-tech text-[11.5px] leading-none transition-colors ${
                isActive
                  ? 'text-[var(--ink)]'
                  : 'text-[var(--ink-faint)] group-hover:text-[var(--ink)]'
              }`}
            >
              {shouldShowPip ? (
                <span
                  aria-hidden="true"
                  className={`absolute -left-2.5 top-1/2 -translate-y-[62%] w-[5px] h-[5px] rounded-full border shrink-0 transition-colors ${
                    isActive
                      ? tone === 'accent'
                        ? 'border-[var(--accent)] bg-[var(--accent)]'
                        : 'border-[var(--ink)] bg-[var(--ink)]'
                      : 'border-[var(--ink-faint)] bg-transparent group-hover:border-[var(--ink)]'
                  }`}
                />
              ) : null}
              {label}
            </span>
          </button>
        ) : (
          <span className="font-mono-tech text-[11.5px] leading-none text-[var(--ink)]">
            {label}
          </span>
        )}
      </div>
    </div>
  );
}
