import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { postNativeHaptic } from '../native/macBridge';

export interface RotaryInkDialProps {
  label: string;
  leftLabel: string;
  rightLabel: string;
  /** Continuous normalized value in [0, 1]; 0.5 is the 12-o'clock balance origin */
  value: number;
  onChange: (nextValue: number) => void;
  ariaLabel?: string;
  className?: string;
}

const VB_X = 10;
const VB_Y = 10;
const VB_W = 164;
const VB_H = 142;
const CX = 92;
const CY = 84;
const CENTER_X_FRAC = (CX - VB_X) / VB_W;
const CENTER_Y_FRAC = (CY - VB_Y) / VB_H;
const RAIL_R = 35;
const INNER_R = 21;
const NEEDLE_INNER_R = 12;
const TEXT_R = 60;
const MAX_ANGLE_DEG = 130;
const TICK_COUNT = 11;
const DETENT_ANGLE_DEG = 5;
const BOTTOM_GAP_ANGLE_DEG = 145;
const ANTI_WRAP_JUMP_DEG = 165;
const IOS_HOME_GUARD_PX = 32;
const TOUCH_HOLD_ARM_MS = 85;
const TOUCH_DRAG_RANGE_PX = 136;
const TOUCH_CENTER_DETENT_HALF = 0.024;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function snapTheta(thetaDeg: number): number {
  const clamped = clamp(thetaDeg, -MAX_ANGLE_DEG, MAX_ANGLE_DEG);
  return Math.abs(clamped) <= DETENT_ANGLE_DEG ? 0 : clamped;
}

function thetaToValue(thetaDeg: number): number {
  if (thetaDeg === 0) return 0.5;
  return clamp(0.5 + thetaDeg / (2 * MAX_ANGLE_DEG), 0, 1);
}

function getPointerPolar(
  svgEl: SVGSVGElement,
  clientX: number,
  clientY: number,
): { rawTheta: number; dist: number } {
  const rect = svgEl.getBoundingClientRect();
  const centerX = rect.left + rect.width * CENTER_X_FRAC;
  const centerY = rect.top + rect.height * CENTER_Y_FRAC;
  const vx = clientX - centerX;
  const vy = clientY - centerY;
  const dist = Math.hypot(vx, vy);
  // Clock-angle: 0° = 12 o'clock, -90° = 9 o'clock, +90° = 3 o'clock, ±180° = 6 o'clock
  const rawTheta = (Math.atan2(vx, -vy) * 180) / Math.PI;
  return { rawTheta, dist };
}

function smoothstep(x: number): number {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
}

function toXY(thetaDeg: number, r: number): { x: number; y: number } {
  const rad = ((thetaDeg - 90) * Math.PI) / 180;
  return {
    x: CX + Math.cos(rad) * r,
    y: CY + Math.sin(rad) * r,
  };
}

function describeArc(startDeg: number, endDeg: number, r: number): string {
  const delta = endDeg - startDeg;
  if (Math.abs(delta) < 0.01) return '';
  const start = toXY(startDeg, r);
  const end = toXY(endDeg, r);
  const largeArc = Math.abs(delta) > 180 ? 1 : 0;
  const sweep = delta > 0 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} ${sweep} ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

function getCharWeight(ch: string): number {
  if (ch === 'i' || ch === 'l' || ch === '-' || ch === 'I') return 0.72;
  if (ch === 'm' || ch === 'w' || ch === 'M' || ch === 'W') return 1.18;
  return 1.0;
}

interface CurvedGlyph {
  ch: string;
  angleDeg: number;
  x: number;
  y: number;
}

/**
 * Lays out characters along a symmetric side arc with optical character-weight
 * spacing, centered cleanly inside [-116..-44] (left) or [+44..+116] (right).
 */
function layoutCurvedWord(
  word: string,
  side: 'left' | 'right',
): CurvedGlyph[] {
  const chars = Array.from(word);
  if (chars.length === 0) return [];

  const weights = chars.map(getCharWeight);
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);

  // Compute optical span bounded cleanly within [46deg .. 72deg] centered at ±80deg
  const idealSpan = clamp((totalWeight - 0.75) * 12.2, 46, 72);
  const centerAbs = 80;
  const minAbs = Math.max(44, centerAbs - idealSpan * 0.5);
  const maxAbs = Math.min(116, centerAbs + idealSpan * 0.5);
  const startDeg = side === 'left' ? -maxAbs : minAbs;
  const endDeg = side === 'left' ? -minAbs : maxAbs;

  if (chars.length === 1) {
    const mid = (startDeg + endDeg) * 0.5;
    const pos = toXY(mid, TEXT_R);
    return [{ ch: chars[0], angleDeg: mid, x: pos.x, y: pos.y }];
  }

  // Cumulative center-of-glyph positions weighted by character width
  const centers: number[] = [];
  let accum = 0;
  for (let i = 0; i < chars.length; i += 1) {
    centers.push(accum + weights[i] * 0.5);
    accum += weights[i];
  }
  const firstCenter = centers[0];
  const spanWeight = Math.max(0.001, centers[centers.length - 1] - firstCenter);

  return chars.map((ch, idx) => {
    const frac = (centers[idx] - firstCenter) / spanWeight;
    const angleDeg = startDeg + (endDeg - startDeg) * frac;
    const pos = toXY(angleDeg, TEXT_R);
    return { ch, angleDeg, x: pos.x, y: pos.y };
  });
}

const OUTER_TICKS = Array.from({ length: TICK_COUNT }, (_, idx) => {
  const frac = idx / (TICK_COUNT - 1);
  const angleDeg = -MAX_ANGLE_DEG + frac * (MAX_ANGLE_DEG * 2);
  const isMajor = idx === 0 || idx === Math.floor(TICK_COUNT / 2) || idx === TICK_COUNT - 1;
  const p1 = toXY(angleDeg, 41);
  const p2 = toXY(angleDeg, isMajor ? 48.5 : 46);
  return { angleDeg, isMajor, x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y };
});

const GUIDE_RAIL_PATH = describeArc(-MAX_ANGLE_DEG, MAX_ANGLE_DEG, RAIL_R);
const LEFT_WORD_HIT_PATH = describeArc(-120, -40, TEXT_R);
const RIGHT_WORD_HIT_PATH = describeArc(40, 120, TEXT_R);

/**
 * Museum-grade SVG rotary ink dial with 12-o'clock balance origin (0 ink at 0.5),
 * bidirectional capillary ink sweep, and curved side labels that gradually
 * ink-bold letter-by-letter as the needle turns past each glyph.
 */
export function RotaryInkDial({
  label,
  leftLabel,
  rightLabel,
  value,
  onChange,
  ariaLabel,
  className = '',
}: RotaryInkDialProps) {
  const clampedValue = clamp(value, 0, 1);
  const [displayVal, setDisplayVal] = useState<number>(clampedValue);
  const [isGrabbed, setIsGrabbed] = useState<boolean>(false);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const targetValRef = useRef<number>(clampedValue);
  const displayValRef = useRef<number>(clampedValue);
  const isDraggingRef = useRef<boolean>(false);
  const touchArmedRef = useRef<boolean>(false);
  const rafIdRef = useRef<number>(0);
  const lastFrameMsRef = useRef<number>(0);

  const dragRef = useRef<{
    pointerId: number;
    pointerType: string;
    startX: number;
    startY: number;
    anchorX: number;
    anchorY: number;
    anchorVal: number;
    lastX: number;
    lastY: number;
    lastTheta: number;
    armed: boolean;
    holdTimerId: number | null;
  } | null>(null);

  const labelTapRef = useRef<{
    x: number;
    y: number;
    cancelled: boolean;
  } | null>(null);

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const lastHapticDetentRef = useRef<number>(Math.round(clampedValue * 20));
  const lastLandmarkRef = useRef<'left' | 'center' | 'right' | null>(
    clampedValue <= 0.004
      ? 'left'
      : clampedValue >= 0.996
        ? 'right'
        : Math.abs(clampedValue - 0.5) <= 0.002
          ? 'center'
          : null,
  );

  const resolveLandmark = (v: number): 'left' | 'center' | 'right' | null => {
    if (v <= 0.004) return 'left';
    if (v >= 0.996) return 'right';
    if (Math.abs(v - 0.5) <= 0.002) return 'center';
    return null;
  };

  const emitDragValue = (nextValue: number) => {
    const landmark = resolveLandmark(nextValue);
    const detent = Math.round(nextValue * 20);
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
    onChangeRef.current(nextValue);
  };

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

      const baseFactor = isDraggingRef.current ? 0.32 : 0.14;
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

  // Prevent iOS Safari scroll ONLY while touch turning is actively armed
  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;
    const onTouchMove = (event: TouchEvent) => {
      if (touchArmedRef.current) {
        event.preventDefault();
      }
    };
    svgEl.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => {
      svgEl.removeEventListener('touchmove', onTouchMove);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== 0) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = 0;
      }
      if (dragRef.current?.holdTimerId !== null && dragRef.current?.holdTimerId !== undefined) {
        window.clearTimeout(dragRef.current.holdTimerId);
      }
      touchArmedRef.current = false;
    };
  }, []);

  const leftGlyphs = useMemo(
    () => layoutCurvedWord(leftLabel, 'left'),
    [leftLabel],
  );
  const rightGlyphs = useMemo(
    () => layoutCurvedWord(rightLabel, 'right'),
    [rightLabel],
  );

  // Clock angle theta in [-130deg .. +130deg], 0deg = 12 o'clock balance
  const theta = (displayVal - 0.5) * 2 * MAX_ANGLE_DEG;
  const absTheta = Math.abs(theta);
  const hasInkArc = absTheta > 0.4;
  const inkArcPath = hasInkArc ? describeArc(0, theta, RAIL_R) : '';
  const turnBlend = clamp(absTheta / 28, 0, 1);

  const needleStart = toXY(theta, NEEDLE_INNER_R);
  const needleEnd = toXY(theta, RAIL_R);

  const clearDragHoldTimer = (
    drag: NonNullable<typeof dragRef.current>,
  ) => {
    if (drag.holdTimerId !== null) {
      window.clearTimeout(drag.holdTimerId);
      drag.holdTimerId = null;
    }
  };

  const applyTouchLinearDrag = (
    drag: NonNullable<typeof dragRef.current>,
    clientX: number,
    clientY: number,
  ) => {
    // Pro-audio relative linear knob turn: drag right/up = clockwise, left/down = counter-clockwise.
    // Eliminates thumb-obscured polar jitter and accidental 6-o'clock wrap jumps on mobile touch.
    const dx = clientX - drag.anchorX;
    const dy = drag.anchorY - clientY; // up is positive
    const combinedDelta = dx + dy * 0.45;
    let nextVal = clamp(drag.anchorVal + combinedDelta / TOUCH_DRAG_RANGE_PX, 0, 1);
    if (Math.abs(nextVal - 0.5) <= TOUCH_CENTER_DETENT_HALF) {
      nextVal = 0.5;
    } else if (nextVal < 0.015) {
      nextVal = 0;
    } else if (nextVal > 0.985) {
      nextVal = 1;
    }
    drag.lastTheta = (nextVal - 0.5) * 2 * MAX_ANGLE_DEG;
    emitDragValue(nextVal);
  };

  const applyDialPolar = (
    svgEl: SVGSVGElement,
    drag: NonNullable<typeof dragRef.current>,
    clientX: number,
    clientY: number,
  ) => {
    const { rawTheta, dist } = getPointerPolar(svgEl, clientX, clientY);

    // Ignore angular jitter right over the center pin
    if (dist < 10) return;

    // Bottom 6-o'clock dead-zone & anti-wrap guard: never flip across left <-> right stops
    if (
      Math.abs(rawTheta) > BOTTOM_GAP_ANGLE_DEG ||
      Math.abs(rawTheta - drag.lastTheta) > ANTI_WRAP_JUMP_DEG
    ) {
      if (Math.abs(drag.lastTheta) < 10) return;
      const sideTheta = drag.lastTheta < 0 ? -MAX_ANGLE_DEG : MAX_ANGLE_DEG;
      if (drag.lastTheta !== sideTheta) {
        drag.lastTheta = sideTheta;
        emitDragValue(thetaToValue(sideTheta));
      }
      return;
    }

    const nextTheta = snapTheta(rawTheta);
    drag.lastTheta = nextTheta;
    emitDragValue(thetaToValue(nextTheta));
  };

  const handleDialPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return;
    const svgEl = event.currentTarget;
    const currentTheta = (clampedValue - 0.5) * 2 * MAX_ANGLE_DEG;
    lastHapticDetentRef.current = Math.round(clampedValue * 20);
    lastLandmarkRef.current = resolveLandmark(clampedValue);

    if (event.pointerType === 'touch') {
      // Ignore touches originating in the bottom iOS Home Indicator swipe zone
      if (
        typeof window !== 'undefined' &&
        window.innerHeight - event.clientY < IOS_HOME_GUARD_PX
      ) {
        return;
      }

      if (dragRef.current) {
        clearDragHoldTimer(dragRef.current);
      }

      const pointerId = event.pointerId;
      const pending: NonNullable<typeof dragRef.current> = {
        pointerId,
        pointerType: 'touch',
        startX: event.clientX,
        startY: event.clientY,
        anchorX: event.clientX,
        anchorY: event.clientY,
        anchorVal: clampedValue,
        lastX: event.clientX,
        lastY: event.clientY,
        lastTheta: currentTheta,
        armed: false,
        holdTimerId: null,
      };

      pending.holdTimerId = window.setTimeout(() => {
        if (dragRef.current !== pending || pending.armed) return;
        pending.holdTimerId = null;
        pending.armed = true;
        pending.anchorX = pending.lastX;
        pending.anchorY = pending.lastY;
        pending.anchorVal = targetValRef.current;
        touchArmedRef.current = true;
        isDraggingRef.current = true;
        setIsGrabbed(true);
        postNativeHaptic('tick');
        try {
          svgEl.setPointerCapture(pointerId);
        } catch {
          // Ignore if pointer already ended
        }
      }, TOUCH_HOLD_ARM_MS);

      dragRef.current = pending;
      return;
    }

    // Desktop mouse / pen: instant tactile click-and-drag
    svgEl.setPointerCapture(event.pointerId);
    isDraggingRef.current = true;
    setIsGrabbed(true);

    const { rawTheta, dist } = getPointerPolar(
      svgEl,
      event.clientX,
      event.clientY,
    );

    if (dist >= 14 && Math.abs(rawTheta) <= BOTTOM_GAP_ANGLE_DEG) {
      const nextTheta = snapTheta(rawTheta);
      dragRef.current = {
        pointerId: event.pointerId,
        pointerType: event.pointerType,
        startX: event.clientX,
        startY: event.clientY,
        anchorX: event.clientX,
        anchorY: event.clientY,
        anchorVal: thetaToValue(nextTheta),
        lastX: event.clientX,
        lastY: event.clientY,
        lastTheta: nextTheta,
        armed: true,
        holdTimerId: null,
      };
      onChange(thetaToValue(nextTheta));
    } else {
      dragRef.current = {
        pointerId: event.pointerId,
        pointerType: event.pointerType,
        startX: event.clientX,
        startY: event.clientY,
        anchorX: event.clientX,
        anchorY: event.clientY,
        anchorVal: clampedValue,
        lastX: event.clientX,
        lastY: event.clientY,
        lastTheta: currentTheta,
        armed: true,
        holdTimerId: null,
      };
    }
  };

  const handleDialPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    drag.lastX = event.clientX;
    drag.lastY = event.clientY;

    if (!drag.armed) {
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      // Clear vertical scroll flick -> cancel arming immediately so page scrolls freely with 0 dial jump
      if (Math.abs(dy) > 9 && Math.abs(dy) >= Math.abs(dx) * 1.2) {
        clearDragHoldTimer(drag);
        dragRef.current = null;
        touchArmedRef.current = false;
        isDraggingRef.current = false;
        return;
      }
      // Clear horizontal turn intent -> arm relative linear knob immediately!
      if (Math.abs(dx) > 6 && Math.abs(dx) > Math.abs(dy) * 1.05) {
        clearDragHoldTimer(drag);
        drag.armed = true;
        drag.anchorX = drag.startX;
        drag.anchorY = drag.startY;
        drag.anchorVal = targetValRef.current;
        touchArmedRef.current = true;
        isDraggingRef.current = true;
        setIsGrabbed(true);
        postNativeHaptic('tick');
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // Ignore if capture unsupported
        }
        applyTouchLinearDrag(drag, event.clientX, event.clientY);
      }
      return;
    }

    if (drag.pointerType === 'touch') {
      applyTouchLinearDrag(drag, event.clientX, event.clientY);
    } else {
      applyDialPolar(event.currentTarget, drag, event.clientX, event.clientY);
    }
  };

  const endDialDrag = (event: ReactPointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    clearDragHoldTimer(drag);
    const wasArmed = drag.armed;
    dragRef.current = null;
    touchArmedRef.current = false;
    isDraggingRef.current = false;
    setIsGrabbed(false);
    if (wasArmed) {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore if capture already released
      }
    }
  };

  const handleLabelPointerDown = (event: ReactPointerEvent<SVGGElement>) => {
    event.stopPropagation();
    if (
      event.pointerType === 'touch' &&
      typeof window !== 'undefined' &&
      window.innerHeight - event.clientY < IOS_HOME_GUARD_PX
    ) {
      labelTapRef.current = { x: event.clientX, y: event.clientY, cancelled: true };
      return;
    }
    labelTapRef.current = {
      x: event.clientX,
      y: event.clientY,
      cancelled: false,
    };
  };

  const handleLabelPointerMove = (event: ReactPointerEvent<SVGGElement>) => {
    const tap = labelTapRef.current;
    if (!tap || tap.cancelled) return;
    if (Math.hypot(event.clientX - tap.x, event.clientY - tap.y) >= 6) {
      tap.cancelled = true;
    }
  };

  const handleLabelClick = (
    event: React.MouseEvent<SVGGElement>,
    targetValue: number,
  ) => {
    event.stopPropagation();
    const tap = labelTapRef.current;
    labelTapRef.current = null;
    if (tap?.cancelled) return;
    postNativeHaptic('detent');
    onChange(targetValue);
  };

  const handleKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    let next: number | null = null;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      next = clamp(clampedValue - 0.05, 0, 1);
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      next = clamp(clampedValue + 0.05, 0, 1);
    } else if (event.key === 'Home') {
      next = 0;
    } else if (event.key === 'End') {
      next = 1;
    } else if (event.key === '0' || event.key === 'Backspace') {
      next = 0.5;
    }

    if (next !== null) {
      event.preventDefault();
      if (Math.abs(next - 0.5) <= 0.01) next = 0.5;
      onChange(next);
    }
  };

  const valueText =
    clampedValue <= 0.04
      ? leftLabel
      : clampedValue >= 0.96
        ? rightLabel
        : `${Math.round((1 - clampedValue) * 100)}% ${leftLabel}, ${Math.round(clampedValue * 100)}% ${rightLabel}`;

  return (
    <div
      className={`flex flex-col items-center gap-0.5 select-none ${className}`}
    >
      <span className="font-mono-tech text-[0.6875rem] uppercase tracking-[0.12em] text-[var(--ink-faint)]">
        {label}
      </span>

      <svg
        ref={svgRef}
        role="slider"
        tabIndex={0}
        aria-label={ariaLabel ?? `${label} dial from ${leftLabel} to ${rightLabel}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(clampedValue * 100)}
        aria-valuetext={valueText}
        viewBox={`${VB_X} ${VB_Y} ${VB_W} ${VB_H}`}
        fill="none"
        onPointerDown={handleDialPointerDown}
        onPointerMove={handleDialPointerMove}
        onPointerUp={endDialDrag}
        onPointerCancel={endDialDrag}
        onDoubleClick={() => {
          postNativeHaptic('detent');
          onChange(0.5);
        }}
        onKeyDown={handleKeyDown}
        style={{ touchAction: 'pan-y' }}
        className="ink-multiply w-full max-w-[216px] h-auto overflow-visible cursor-grab active:cursor-grabbing outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] focus-visible:outline-offset-2 rounded-[2px]"
      >
        {/* 11 Calibrated Outer Hairline Ticks (-130deg .. +130deg) */}
        <g aria-hidden="true">
          {OUTER_TICKS.map((tick) => (
            <line
              key={tick.angleDeg}
              x1={tick.x1.toFixed(2)}
              y1={tick.y1.toFixed(2)}
              x2={tick.x2.toFixed(2)}
              y2={tick.y2.toFixed(2)}
              stroke="var(--ink)"
              strokeWidth={tick.isMajor ? '1.05' : '0.9'}
              strokeLinecap="round"
              opacity={tick.isMajor ? '0.45' : '0.22'}
            />
          ))}
        </g>

        {/* Faint Complete Open Guide Rail (-130deg .. +130deg, r=35) */}
        <path
          d={GUIDE_RAIL_PATH}
          stroke="var(--ink)"
          strokeWidth="1"
          strokeLinecap="round"
          opacity="0.2"
          aria-hidden="true"
        />

        {/* Bidirectional 12-O'Clock Ink Arc (strictly 0 ink at Balance Point 0.5) */}
        {hasInkArc ? (
          <g aria-hidden="true">
            {/* Soft capillary multiply soak pass */}
            <path
              d={inkArcPath}
              stroke="var(--accent)"
              strokeWidth="5.2"
              strokeLinecap="round"
              opacity="0.14"
            />
            {/* Crisp primary ink arc */}
            <path
              d={inkArcPath}
              stroke="var(--accent)"
              strokeWidth="2.1"
              strokeLinecap="round"
              opacity="0.92"
            />
          </g>
        ) : null}

        {/* Inner Dial Face Circle & Pivot */}
        <circle
          cx={CX}
          cy={CY}
          r={INNER_R}
          stroke="var(--ink)"
          strokeWidth="0.9"
          opacity="0.32"
          aria-hidden="true"
        />

        {/* Crisp Needle (r=12 -> r=35) transitioning smoothly from --ink at balance to --accent as turned */}
        <g aria-hidden="true">
          <line
            x1={needleStart.x.toFixed(2)}
            y1={needleStart.y.toFixed(2)}
            x2={needleEnd.x.toFixed(2)}
            y2={needleEnd.y.toFixed(2)}
            stroke="var(--ink)"
            strokeWidth={isGrabbed ? '1.8' : '1.45'}
            strokeLinecap="round"
            opacity={(0.84 * (1 - turnBlend)).toFixed(3)}
          />
          {turnBlend > 0.01 ? (
            <line
              x1={needleStart.x.toFixed(2)}
              y1={needleStart.y.toFixed(2)}
              x2={needleEnd.x.toFixed(2)}
              y2={needleEnd.y.toFixed(2)}
              stroke="var(--accent)"
              strokeWidth={isGrabbed ? '1.9' : '1.55'}
              strokeLinecap="round"
              opacity={(0.94 * turnBlend).toFixed(3)}
            />
          ) : null}

          {/* Center pivot dot */}
          <circle
            cx={CX}
            cy={CY}
            r={isGrabbed ? '2.8' : '2.2'}
            fill="var(--ink)"
            opacity={(0.78 * (1 - turnBlend * 0.65)).toFixed(3)}
          />
          {turnBlend > 0.01 ? (
            <circle
              cx={CX}
              cy={CY}
              r={isGrabbed ? '2.8' : '2.2'}
              fill="var(--accent)"
              opacity={(0.9 * turnBlend).toFixed(3)}
            />
          ) : null}
        </g>

        {/* Left Curved Word (bottom-to-top, top of letters pointing LEFT outward) */}
        <g
          className="cursor-pointer"
          onPointerDown={handleLabelPointerDown}
          onPointerMove={handleLabelPointerMove}
          onClick={(e) => handleLabelClick(e, 0)}
        >
          <title>Set {label} to {leftLabel}</title>
          <path
            d={LEFT_WORD_HIT_PATH}
            stroke="transparent"
            strokeWidth="22"
            strokeLinecap="round"
          />
          {leftGlyphs.map((glyph, idx) => {
            const rawP = clamp((-theta - (-glyph.angleDeg - 14)) / 26, 0, 1);
            const p = smoothstep(rawP);
            const scale = 1 + 0.055 * p;
            return (
              <g
                key={`${leftLabel}-${idx}`}
                transform={`translate(${glyph.x.toFixed(2)}, ${glyph.y.toFixed(2)}) rotate(${glyph.angleDeg.toFixed(2)})`}
              >
                <text
                  fontFamily="var(--font-mono)"
                  fontSize="12"
                  textAnchor="middle"
                  dominantBaseline="central"
                  fill="var(--ink-faint)"
                  opacity={(0.62 - 0.32 * p).toFixed(3)}
                >
                  {glyph.ch}
                </text>
                {p > 0.02 ? (
                  <>
                    <text
                      fontFamily="var(--font-mono)"
                      fontSize="12"
                      textAnchor="middle"
                      dominantBaseline="central"
                      fill="none"
                      stroke="var(--accent)"
                      strokeWidth={(2.2 * p).toFixed(3)}
                      strokeLinejoin="round"
                      opacity={(0.14 * p).toFixed(3)}
                      transform={`scale(${scale.toFixed(4)})`}
                    >
                      {glyph.ch}
                    </text>
                    <text
                      fontFamily="var(--font-mono)"
                      fontSize="12"
                      textAnchor="middle"
                      dominantBaseline="central"
                      fill="var(--accent)"
                      stroke="var(--accent)"
                      strokeWidth={(0.78 * p).toFixed(3)}
                      paintOrder="stroke fill"
                      strokeLinejoin="round"
                      opacity={p.toFixed(3)}
                      transform={`scale(${scale.toFixed(4)})`}
                    >
                      {glyph.ch}
                    </text>
                  </>
                ) : null}
              </g>
            );
          })}
        </g>

        {/* Right Curved Word (top-to-bottom, top of letters pointing RIGHT outward) */}
        <g
          className="cursor-pointer"
          onPointerDown={handleLabelPointerDown}
          onPointerMove={handleLabelPointerMove}
          onClick={(e) => handleLabelClick(e, 1)}
        >
          <title>Set {label} to {rightLabel}</title>
          <path
            d={RIGHT_WORD_HIT_PATH}
            stroke="transparent"
            strokeWidth="22"
            strokeLinecap="round"
          />
          {rightGlyphs.map((glyph, idx) => {
            const rawP = clamp((theta - (glyph.angleDeg - 14)) / 26, 0, 1);
            const p = smoothstep(rawP);
            const scale = 1 + 0.055 * p;
            return (
              <g
                key={`${rightLabel}-${idx}`}
                transform={`translate(${glyph.x.toFixed(2)}, ${glyph.y.toFixed(2)}) rotate(${glyph.angleDeg.toFixed(2)})`}
              >
                <text
                  fontFamily="var(--font-mono)"
                  fontSize="12"
                  textAnchor="middle"
                  dominantBaseline="central"
                  fill="var(--ink-faint)"
                  opacity={(0.62 - 0.32 * p).toFixed(3)}
                >
                  {glyph.ch}
                </text>
                {p > 0.02 ? (
                  <>
                    <text
                      fontFamily="var(--font-mono)"
                      fontSize="12"
                      textAnchor="middle"
                      dominantBaseline="central"
                      fill="none"
                      stroke="var(--accent)"
                      strokeWidth={(2.2 * p).toFixed(3)}
                      strokeLinejoin="round"
                      opacity={(0.14 * p).toFixed(3)}
                      transform={`scale(${scale.toFixed(4)})`}
                    >
                      {glyph.ch}
                    </text>
                    <text
                      fontFamily="var(--font-mono)"
                      fontSize="12"
                      textAnchor="middle"
                      dominantBaseline="central"
                      fill="var(--accent)"
                      stroke="var(--accent)"
                      strokeWidth={(0.78 * p).toFixed(3)}
                      paintOrder="stroke fill"
                      strokeLinejoin="round"
                      opacity={p.toFixed(3)}
                      transform={`scale(${scale.toFixed(4)})`}
                    >
                      {glyph.ch}
                    </text>
                  </>
                ) : null}
              </g>
            );
          })}
        </g>
      </svg>
    </div>
  );
}
