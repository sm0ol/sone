import type { TimerMode } from '../types/audio';

export const STANDARD_SEAL_GOAL_SEC = 25 * 60;

export function completionAction(mode: TimerMode, sleepFade: boolean) {
  if (mode === 'infinite') return 'record';
  if (mode === 'countdown' && sleepFade) return 'stop';
  return 'alert';
}

// Continuous seals store cumulative milestones for the artwork (25m, 50m, 75m...).
// Credit only the newly earned interval, including for previously saved sessions.
export function creditedSeconds(mode: TimerMode | undefined, duration: number) {
  return mode === 'infinite' ? Math.min(STANDARD_SEAL_GOAL_SEC, duration) : duration;
}

export function followsPlayback(mode: TimerMode, held: boolean) {
  return mode !== 'infinite' && !held;
}
