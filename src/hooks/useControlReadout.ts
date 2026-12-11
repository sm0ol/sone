import { useEffect, useRef, useState } from 'react';

// Leave the value visible briefly after the user's finger lifts.
export function useControlReadout() {
  const [isGrabbed, setIsGrabbed] = useState(false);
  const [recent, setRecent] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  function flashValue() {
    window.clearTimeout(timer.current);
    setRecent(true);
    timer.current = window.setTimeout(() => setRecent(false), 950);
  }

  function grab(active: boolean) {
    setIsGrabbed(active);
    if (!active) flashValue();
  }

  return { isGrabbed, grab, flashValue, showValue: isGrabbed || recent };
}
