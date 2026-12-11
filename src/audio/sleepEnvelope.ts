import type { TimerState } from '../hooks/useTimer';

// A held timer freezes its envelope. A completed timer stays silent until reset or replay.
export function sleepEnvelope(
  timer: Pick<TimerState, 'mode' | 'isRunning' | 'totalSec' | 'progress'>,
  enabled: boolean,
) {
  if (!enabled || timer.mode !== 'countdown' || timer.totalSec <= 0) {
    return { gain: 1, remainingSec: 0, windowSec: 0 };
  }
  const windowSec = Math.min(180, Math.max(20, Math.round(timer.totalSec / 4)));
  const remainingSec = Math.max(0, (1 - timer.progress) * timer.totalSec);
  const u = Math.min(1, remainingSec / windowSec);
  const gain = (0.5 - 0.5 * Math.cos(Math.PI * u)) ** 1.45;
  return { gain, remainingSec, windowSec: timer.isRunning ? windowSec : 0 };
}
