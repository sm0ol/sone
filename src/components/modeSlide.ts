import { useRef, useState, type PointerEvent } from 'react';
import { postNativeHaptic } from '../native/macBridge';
import type { MentalMode } from '../types/audio';

type Bounds = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;

// Equal-width buttons, with the gutters split between adjacent targets.
// A small dead band prevents a resting thumb from chattering at a boundary.
export function slideIndex(
  bounds: Bounds, centers: number[], x: number, y: number, previous: number,
): number {
  if (x < bounds.left || x > bounds.right || y < bounds.top - 10 || y > bounds.bottom + 10) return -1;
  let next = 0;
  while (next + 1 < centers.length && x >= (centers[next] + centers[next + 1]) / 2) next++;
  if (previous >= 0 && Math.abs(previous - next) === 1 &&
      Math.abs(x - (centers[previous] + centers[next]) / 2) < 4) return previous;
  return next;
}

export function useModeSlide(modes: readonly MentalMode[], select: (mode: MentalMode) => void) {
  const [preview, setPreview] = useState<MentalMode | null>(null);
  const gesture = useRef<{ id: number; bounds: Bounds; centers: number[]; index: number } | null>(null);
  const handled = useRef(false);

  function cancel() {
    gesture.current = null;
    setPreview(null);
  }

  function update(e: PointerEvent<HTMLElement>, finish = false) {
    const drag = gesture.current;
    if (!drag || e.pointerId !== drag.id) return;
    const index = slideIndex(drag.bounds, drag.centers, e.clientX, e.clientY, drag.index);
    if (finish) {
      cancel();
      if (index >= 0) select(modes[index]);
    } else if (index !== drag.index) {
      drag.index = index;
      setPreview(modes[index] ?? null);
      if (index >= 0) postNativeHaptic('tick');
    }
  }

  return {
    preview,
    // A captured release may be followed by a compatibility click on the
    // starting button. Keyboard and assistive clicks always have detail 0.
    shouldHandleClick: (detail: number) => detail === 0 || !handled.current,
    handlers: {
      onPointerDown(e: PointerEvent<HTMLElement>) {
        if (!e.isPrimary || e.button !== 0) return;
        handled.current = e.pointerType === 'touch' || e.pointerType === 'pen';
        if (!handled.current) return;
        const row = e.currentTarget;
        const bounds = row.getBoundingClientRect();
        const centers = Array.from(row.children, button => {
          const rect = button.getBoundingClientRect();
          return (rect.left + rect.right) / 2;
        });
        const index = slideIndex(bounds, centers, e.clientX, e.clientY, -1);
        row.setPointerCapture(e.pointerId);
        gesture.current = { id: e.pointerId, bounds, centers, index };
        setPreview(modes[index] ?? null);
        postNativeHaptic('prepare');
      },
      onPointerMove: (e: PointerEvent<HTMLElement>) => update(e),
      onPointerUp: (e: PointerEvent<HTMLElement>) => update(e, true),
      onPointerCancel: cancel,
      onLostPointerCapture: (e: PointerEvent<HTMLElement>) => {
        if (e.currentTarget === e.target && gesture.current?.id === e.pointerId) cancel();
      },
    },
  };
}
