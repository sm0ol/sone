import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { useControlReadout } from '../hooks/useControlReadout';
import { postNativeHaptic } from '../native/macBridge';

export interface VerticalInkFaderProps {
  label?: string;
  /** Normalized level in [0, 1] */
  value: number;
  onChange: (next: number, continuing: boolean) => void;
  /** Optional click handler on bottom label (e.g. toggle channel on/off or mute/restore) */
  onToggle?: () => void;
  /** 'accent' = forest ink (Atmosphere), 'ink' = carbon ink (Master Volume) */
  tone?: 'accent' | 'ink';
  /** Show the 5.5px status pip beside the bottom label (defaults true for accent channels with onToggle) */
  showPip?: boolean;
  /** Show the temporary floating percentage readout above the track while adjusting */
  showReadout?: boolean;
  ariaLabel?: string;
  className?: string;
}

const GRADUATION_TICKS = Array.from({ length: 9 }, (_, idx) => ({
  idx,
  pct: (idx / 8) * 100,
  isMajor: idx === 0 || idx === 4 || idx === 8,
}));

const IOS_HOME_GUARD_PX = 32;
const CAP_GRAB_RADIUS_PX = 22;
const TOUCH_HOLD_ARM_MS = 160;
const TOUCH_STATIONARY_MAX_PX = 6;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Tactile letterpress vertical channel fader matching RotaryInkDial's Acoustic Print
 * grammar: 9 horizontal graduation ticks, 1px center rail, capillary ink rise from 0%,
 * paper-masked rectangular fader shoe, and a temporary level readout.
 */
export function VerticalInkFader({
  label,
  value,
  onChange,
  onToggle,
  tone = 'accent',
  showPip,
  showReadout = true,
  ariaLabel,
  className = '',
}: VerticalInkFaderProps) {
  const clampedValue = clamp(value, 0, 1);
  const [displayVal, setDisplayVal] = useState<number>(clampedValue);
  const { isGrabbed, grab, flashValue, showValue } = useControlReadout();

  const trackRef = useRef<HTMLDivElement | null>(null);
  const targetValRef = useRef<number>(clampedValue);
  const lastEmittedValRef = useRef<number>(clampedValue);
  const displayValRef = useRef<number>(clampedValue);
  const grabOffsetRef = useRef(0);
  const isDraggingRef = useRef<boolean>(false);
  const hasEmittedDragChangeRef = useRef<boolean>(false);
  const touchArmedRef = useRef<boolean>(false);
  const rafIdRef = useRef<number>(0);
  const lastFrameMsRef = useRef<number>(0);
  const activePointerIdRef = useRef<number | null>(null);
  const touchPendingRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastY: number;
    holdTimerId: number | null;
  } | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const lastHapticDetentRef = useRef<number>(Math.round(clampedValue * 20));
  const lastLandmarkRef = useRef<'mute' | 'max' | null>(
    clampedValue <= 0.005 ? 'mute' : clampedValue >= 0.99 ? 'max' : null,
  );

  targetValRef.current = clampedValue;
  lastEmittedValRef.current = clampedValue;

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

      const baseFactor = isDraggingRef.current ? 0.46 : 0.15;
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

  // Prevent iOS Safari scroll ONLY while touch fader drag is armed (direct cap grab or 160ms hold)
  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const onTouchMove = (event: TouchEvent) => {
      if (touchArmedRef.current) {
        event.preventDefault();
      }
    };
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => {
      el.removeEventListener('touchmove', onTouchMove);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== 0) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = 0;
      }
      if (
        touchPendingRef.current?.holdTimerId !== null &&
        touchPendingRef.current?.holdTimerId !== undefined
      ) {
        window.clearTimeout(touchPendingRef.current.holdTimerId);
      }
      touchArmedRef.current = false;
    };
  }, []);

  const clearPendingTouch = () => {
    const pending = touchPendingRef.current;
    if (pending && pending.holdTimerId !== null) {
      window.clearTimeout(pending.holdTimerId);
    }
    touchPendingRef.current = null;
  };

  const updateFromClientY = (el: HTMLDivElement, clientY: number) => {
    const rect = el.getBoundingClientRect();
    if (rect.height <= 8) return;
    const capY = clientY - grabOffsetRef.current;
    let next = clamp((rect.bottom - 4 - capY) / (rect.height - 8), 0, 1);
    // Clean snap to mute when dragging all the way to the bottom stop
    if (next < 0.015) next = 0;
    if (next > 0.985) next = 1;
    if (Math.abs(next - lastEmittedValRef.current) < 1e-6) return;
    const landmark: 'mute' | 'max' | null =
      next === 0 ? 'mute' : next === 1 ? 'max' : null;
    const detent = Math.round(next * 20);
    if (landmark !== null && landmark !== lastLandmarkRef.current) {
      lastLandmarkRef.current = landmark;
      lastHapticDetentRef.current = detent;
      postNativeHaptic('detent');
    } else {
      if (landmark === null) {
        lastLandmarkRef.current = null;
      }
      if (detent !== lastHapticDetentRef.current) {
        lastHapticDetentRef.current = detent;
        postNativeHaptic('tick');
      }
    }
    const continuing = isDraggingRef.current && hasEmittedDragChangeRef.current;
    if (isDraggingRef.current) hasEmittedDragChangeRef.current = true;
    lastEmittedValRef.current = next;
    onChangeRef.current(next, continuing);
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || activePointerIdRef.current !== null || touchPendingRef.current) return;
    const el = event.currentTarget;
    // Match the inset used to draw the shoe. Keep the original grip point
    // throughout a drag so touching the edge doesn't change the mix.
    const rect = el.getBoundingClientRect();
    const capY = rect.bottom - 4 - displayValRef.current * (rect.height - 8);
    const offset = event.clientY - capY;
    const grabbedCap = Math.abs(offset) <= (event.pointerType === 'touch' ? CAP_GRAB_RADIUS_PX : 7);
    grabOffsetRef.current = grabbedCap ? offset : 0;
    hasEmittedDragChangeRef.current = false;
    lastHapticDetentRef.current = Math.round(clampedValue * 20);
    lastLandmarkRef.current =
      clampedValue <= 0.005 ? 'mute' : clampedValue >= 0.99 ? 'max' : null;

    if (event.pointerType === 'touch') {
      // Ignore touches starting in the bottom 32px iOS Home Indicator zone
      if (
        typeof window !== 'undefined' &&
        window.innerHeight - event.clientY < IOS_HOME_GUARD_PX
      ) {
        return;
      }

      if (grabbedCap) {
        // Direct cap grab: arm immediately for crisp vertical slide
        touchArmedRef.current = true;
        activePointerIdRef.current = event.pointerId;
        isDraggingRef.current = true;
        grab(true);
        postNativeHaptic('prepare');
        postNativeHaptic('tick');
        try {
          el.setPointerCapture(event.pointerId);
        } catch {
          // Ignore if capture unsupported
        }
        return;
      }

      // Touched elsewhere on track: require deliberate 160ms stationary hold so page scrolls freely!
      const pointerId = event.pointerId;
      const pending: NonNullable<(typeof touchPendingRef)['current']> = {
        pointerId,
        startX: event.clientX,
        startY: event.clientY,
        lastY: event.clientY,
        holdTimerId: null,
      };
      pending.holdTimerId = window.setTimeout(() => {
        if (touchPendingRef.current !== pending) return;
        pending.holdTimerId = null;
        touchPendingRef.current = null;
        touchArmedRef.current = true;
        activePointerIdRef.current = pointerId;
        isDraggingRef.current = true;
        grab(true);
        postNativeHaptic('tick');
        try {
          el.setPointerCapture(pointerId);
        } catch {
          // Ignore if pointer ended
        }
        updateFromClientY(el, pending.lastY);
      }, TOUCH_HOLD_ARM_MS);
      touchPendingRef.current = pending;
      return;
    }

    // Desktop mouse / pen: instant click-and-drag anywhere on the track
    el.setPointerCapture(event.pointerId);
    activePointerIdRef.current = event.pointerId;
    isDraggingRef.current = true;
    grab(true);
    if (!grabbedCap) updateFromClientY(el, event.clientY);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pending = touchPendingRef.current;
    if (pending && pending.pointerId === event.pointerId) {
      pending.lastY = event.clientY;
      const drift = Math.hypot(
        event.clientX - pending.startX,
        event.clientY - pending.startY,
      );
      if (drift >= TOUCH_STATIONARY_MAX_PX) {
        // Finger moved before 160ms hold -> let iOS Safari scroll page with 0 fader change
        clearPendingTouch();
        touchArmedRef.current = false;
      }
      return;
    }

    if (activePointerIdRef.current !== event.pointerId) return;
    updateFromClientY(event.currentTarget, event.clientY);
  };

  const handlePointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pending = touchPendingRef.current;
    if (pending && pending.pointerId === event.pointerId) {
      const drift = Math.hypot(
        event.clientX - pending.startX,
        event.clientY - pending.startY,
      );
      clearPendingTouch();
      // Quick stationary tap along the track sets the fader cleanly instead of silently dropping!
      if (event.type === 'pointerup' && drift < TOUCH_STATIONARY_MAX_PX) {
        postNativeHaptic('tap');
        flashValue();
        updateFromClientY(event.currentTarget, event.clientY);
      }
    }
    if (activePointerIdRef.current !== event.pointerId) return;
    activePointerIdRef.current = null;
    isDraggingRef.current = false;
    hasEmittedDragChangeRef.current = false;
    touchArmedRef.current = false;
    grab(false);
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
      flashValue();
      if (Math.abs(next - clampedValue) < 1e-6) return;
      postNativeHaptic(next === 0 || next === 1 ? 'detent' : 'tick');
      lastEmittedValRef.current = next;
      onChange(next, event.repeat);
    }
  };

  const isActive = clampedValue > 0.005;
  const hasInkRise = displayVal > 0.005;
  const risePct = `${(displayVal * 100).toFixed(2)}%`;
  const riseColorVar = tone === 'accent' ? 'var(--accent)' : 'var(--ink)';
  const shouldShowPip = showPip ?? (tone === 'accent' && Boolean(onToggle));

  return (
    <div className={`flex flex-col items-center select-none ${className}`}>
      {/* Vertical Fader Track (112px tall by default, generous 44px touch target) */}
      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label={ariaLabel ?? (label ? `${label} level` : 'Volume')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(clampedValue * 100)}
        aria-valuetext={`${Math.round(clampedValue * 100)}%`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onLostPointerCapture={handlePointerEnd}
        onKeyDown={handleKeyDown}
        style={{ touchAction: 'pan-y' }}
        className="relative w-[44px] h-[var(--fader-height,112px)] cursor-ns-resize outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] focus-visible:outline-offset-2 rounded-[2px]"
      >
        {showReadout ? (
          <span aria-hidden="true" data-visible={showValue}
            className="sone-readout font-mono-tech absolute inset-x-0 bottom-full mb-1 text-center text-xs font-bold text-[var(--ink)]">
            {Math.round(clampedValue * 100)}%
          </span>
        ) : null}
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

        {/* Letterpress Rectangular Fader Cap (22x7px, inset cleanly within rail with translucent paper wash) */}
        <span
          aria-hidden="true"
          style={{
            bottom: `calc(4px + ${displayVal.toFixed(4)} * (100% - 8px))`,
            borderWidth: '1.25px',
            transform: isGrabbed
              ? 'translate(-50%, 50%) scale(1.12, 1.16)'
              : 'translate(-50%, 50%) scale(1)',
          }}
          className={`pointer-events-none absolute left-1/2 w-[22px] h-[7px] rounded-[1.5px] bg-[var(--paper-elevated)]/78 flex items-center justify-center transition-[transform,border-color] duration-150 ${
            isGrabbed
              ? tone === 'accent'
                ? 'border-[var(--accent)]'
                : 'border-[var(--ink)]'
              : isActive
                ? 'border-[var(--ink)]'
                : 'border-[var(--ink-faint)]'
          }`}
        >
          <span
            className="w-[12px] h-px rounded-full"
            style={{
              backgroundColor: isActive || isGrabbed ? riseColorVar : 'var(--ink-faint)',
            }}
          />
        </span>
      </div>

      {/* Bottom Channel Label (baseline-aligned across all 4 faders) */}
      {label ? (
        <div className="mt-2.5 h-4 flex items-center justify-center">
          {onToggle ? (
            <button
              type="button"
              aria-pressed={isActive}
              onClick={() => {
                postNativeHaptic('tap');
                flashValue();
                onToggle();
              }}
              className="sone-tactile appearance-none group inline-flex items-center justify-center bg-transparent border-0 p-0 cursor-pointer"
            >
              <span
                className={`relative font-mono-tech text-xs leading-none transition-colors ${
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
            <span className="font-mono-tech text-xs leading-none text-[var(--ink)]">
              {label}
            </span>
          )}
        </div>
      ) : null}
    </div>
  );
}
