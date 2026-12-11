import { useEffect, useState } from 'react';
import { isHostHidden, subscribeHostVisibility } from '../native/macBridge';

export const LISTENING_DELAY_SECONDS = 10;
const SETTLE_DELAY = LISTENING_DELAY_SECONDS * 1000;
const SETTING = 'sone:settle-controls';

export function useListeningView(playingOnHome: boolean) {
  const [enabled, setEnabled] = useState(() => {
    try { return localStorage.getItem(SETTING) !== 'off'; }
    catch { return true; }
  });
  const [settled, setSettled] = useState(false);

  useEffect(() => {
    if (!playingOnHome || !enabled) return;
    const pointers = new Set<number>();
    let timer: number | undefined;
    let lastInput = performance.now();
    let resting = false;

    // One pending timer even during a continuous stream of pointer moves.
    const settle = () => {
      timer = undefined;
      if (isHostHidden() || pointers.size) return;
      const remaining = SETTLE_DELAY - (performance.now() - lastInput);
      if (remaining > 0) {
        timer = window.setTimeout(settle, remaining);
      } else {
        resting = true;
        setSettled(true);
      }
    };
    const wake = () => {
      if (resting) {
        resting = false;
        setSettled(false);
      }
      lastInput = performance.now();
      if (timer === undefined && !isHostHidden()) {
        timer = window.setTimeout(settle, SETTLE_DELAY);
      }
    };
    const reset = () => {
      pointers.clear();
      window.clearTimeout(timer);
      timer = undefined;
      wake();
    };
    const pointer = (e: PointerEvent) => {
      if (e.type === 'pointerdown') pointers.add(e.pointerId);
      else pointers.delete(e.pointerId);
      wake();
    };
    const events = ['pointermove', 'keydown', 'focusin', 'scroll', 'wheel'] as const;
    const touches = ['pointerdown', 'pointerup', 'pointercancel'] as const;
    const capture = { capture: true, passive: true };
    for (const event of events) window.addEventListener(event, wake, capture);
    for (const event of touches) window.addEventListener(event, pointer, capture);
    window.addEventListener('blur', reset);
    const unsubscribe = subscribeHostVisibility(reset);
    wake();
    return () => {
      window.clearTimeout(timer);
      for (const event of events) window.removeEventListener(event, wake, capture);
      for (const event of touches) window.removeEventListener(event, pointer, capture);
      window.removeEventListener('blur', reset);
      unsubscribe();
      setSettled(false);
    };
  }, [enabled, playingOnHome]);

  function toggle(next: boolean) {
    setEnabled(next);
    try { localStorage.setItem(SETTING, next ? 'on' : 'off'); }
    catch { /* The in-memory preference still applies. */ }
  }
  return { enabled, toggle, settled: enabled && playingOnHome && settled };
}
