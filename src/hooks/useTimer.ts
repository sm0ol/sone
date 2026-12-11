import { useCallback, useEffect, useRef, useState } from 'react';
import type { TimerMode } from '../types/audio';

export type TimerPhase = 'work' | 'break';

export interface TimerCompletionInfo {
  mode: TimerMode;
  phase: TimerPhase;
  durationSec: number;
}

export interface UseTimerOptions {
  onComplete?: (info: TimerCompletionInfo) => void;
  onPomodoroPhaseChange?: (nextPhase: TimerPhase, minutes: number) => void;
}

export interface TimerState {
  mode: TimerMode;
  phase: TimerPhase;
  isRunning: boolean;
  durationMinutes: number;
  breakMinutes: number;
  totalSec: number;
  remainingSec: number;
  elapsedSec: number;
  progress: number;
  completedCycles: number;
  formattedTime: string;
}

export interface TimerResumeSnapshot {
  mode: TimerMode;
  phase: TimerPhase;
  durationMinutes: number;
  breakMinutes: number;
  remainingSec: number;
  completedCycles?: number;
  running: boolean;
  held: boolean;
}

export interface UseTimerResult {
  restore: (snapshot: TimerResumeSnapshot) => void;
  state: TimerState;
  setTimerMode: (mode: TimerMode) => void;
  setDurationMinutes: (minutes: number) => void;
  setBreakMinutes: (minutes: number) => void;
  start: () => void;
  pause: () => void;
  toggle: () => void;
  reset: () => void;
  skipPhase: () => void;
}

interface InternalTimerEngine {
  mode: TimerMode;
  phase: TimerPhase;
  isRunning: boolean;
  durationMinutes: number;
  breakMinutes: number;
  completedCycles: number;
  anchorWallMs: number | null;
  accumulatedMs: number;
}

const DEFAULT_DURATION_MINUTES = 25;
const DEFAULT_BREAK_MINUTES = 5;
const LONG_BREAK_MINUTES = 15;
const TICK_INTERVAL_MS = 250;
const TIMER_TITLE_SUFFIX = '  Sone';

export function formatTimerSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getPhaseTargetSec({
  mode, phase, durationMinutes, breakMinutes, completedCycles,
}: Pick<InternalTimerEngine, 'mode' | 'phase' | 'durationMinutes' | 'breakMinutes' | 'completedCycles'>): number {
  if (mode === 'infinite') return 0;
  const isBreak = mode === 'pomodoro' && phase === 'break';
  const longBreak = isBreak && completedCycles > 0 && completedCycles % 4 === 0;
  const minutes = isBreak ? breakMinutes : durationMinutes;
  return Math.max(longBreak ? LONG_BREAK_MINUTES : 1, Math.round(minutes)) * 60;
}

function buildTimerState(
  engine: InternalTimerEngine,
  nowMs: number,
): TimerState {
  const totalSec = getPhaseTargetSec(engine);
  const liveElapsedMs =
    engine.isRunning && engine.anchorWallMs !== null
      ? engine.accumulatedMs + Math.max(0, nowMs - engine.anchorWallMs)
      : engine.accumulatedMs;

  if (engine.mode === 'infinite') {
    const elapsedSec = Math.floor(liveElapsedMs / 1000);
    return {
      mode: engine.mode,
      phase: engine.phase,
      isRunning: engine.isRunning,
      durationMinutes: engine.durationMinutes,
      breakMinutes: engine.breakMinutes,
      totalSec: 0,
      remainingSec: 0,
      elapsedSec,
      progress: 0,
      completedCycles: engine.completedCycles,
      formattedTime: formatTimerSeconds(elapsedSec),
    };
  }

  const targetMs = totalSec * 1000;
  const clampedElapsedMs = Math.min(targetMs, liveElapsedMs);
  const remainingMs = Math.max(0, targetMs - clampedElapsedMs);
  const remainingSec = Math.ceil(remainingMs / 1000);
  const elapsedSec = Math.min(totalSec, Math.floor(clampedElapsedMs / 1000));
  const progress =
    targetMs > 0 ? Math.min(1, Math.max(0, clampedElapsedMs / targetMs)) : 0;

  return {
    mode: engine.mode,
    phase: engine.phase,
    isRunning: engine.isRunning,
    durationMinutes: engine.durationMinutes,
    breakMinutes: engine.breakMinutes,
    totalSec,
    remainingSec,
    elapsedSec,
    progress,
    completedCycles: engine.completedCycles,
    formattedTime: formatTimerSeconds(remainingSec),
  };
}

function isSameTimerState(a: TimerState, b: TimerState): boolean {
  return (
    a.mode === b.mode &&
    a.phase === b.phase &&
    a.isRunning === b.isRunning &&
    a.durationMinutes === b.durationMinutes &&
    a.breakMinutes === b.breakMinutes &&
    a.totalSec === b.totalSec &&
    a.remainingSec === b.remainingSec &&
    a.elapsedSec === b.elapsedSec &&
    a.completedCycles === b.completedCycles &&
    a.formattedTime === b.formattedTime
  );
}

// Only used when a new web process attaches to a still-playing native session.
export function restoreTimerEngine(snapshot: TimerResumeSnapshot, now: number): InternalTimerEngine {
  const { mode, phase, durationMinutes, breakMinutes, remainingSec, held } = snapshot;
  const completedCycles = snapshot.completedCycles ?? 0;
  const total = getPhaseTargetSec({ ...snapshot, completedCycles });
  const isRunning = snapshot.running && mode !== 'infinite' && !held;
  return {
    mode, phase, durationMinutes, breakMinutes, isRunning,
    anchorWallMs: isRunning ? now : null,
    accumulatedMs: Math.max(0, total - Math.max(0, remainingSec)) * 1000,
    completedCycles,
  };
}

export function useTimer(opts: UseTimerOptions = {}): UseTimerResult {
  const onCompleteRef = useRef(opts.onComplete);
  const onPomodoroPhaseChangeRef = useRef(opts.onPomodoroPhaseChange);

  useEffect(() => {
    onCompleteRef.current = opts.onComplete;
    onPomodoroPhaseChangeRef.current = opts.onPomodoroPhaseChange;
  }, [opts.onComplete, opts.onPomodoroPhaseChange]);

  const engineRef = useRef<InternalTimerEngine>({
    mode: 'infinite',
    phase: 'work',
    isRunning: false,
    durationMinutes: DEFAULT_DURATION_MINUTES,
    breakMinutes: DEFAULT_BREAK_MINUTES,
    completedCycles: 0,
    anchorWallMs: null,
    accumulatedMs: 0,
  });

  const [state, setState] = useState<TimerState>(() =>
    buildTimerState(engineRef.current, Date.now()),
  );

  const commitState = useCallback((nowMs: number) => {
    const next = buildTimerState(engineRef.current, nowMs);
    setState((prev) => (isSameTimerState(prev, next) ? prev : next));
  }, []);

  const restore = useCallback((snapshot: TimerResumeSnapshot) => {
    const now = Date.now();
    engineRef.current = restoreTimerEngine(snapshot, now);
    commitState(now);
  }, [commitState]);

  const tick = useCallback(() => {
    const engine = engineRef.current;
    if (!engine.isRunning || engine.anchorWallMs === null) {
      return;
    }

    const now = Date.now();
    const elapsedMs = engine.accumulatedMs + Math.max(0, now - engine.anchorWallMs);

    if (engine.mode === 'infinite') {
      commitState(now);
      return;
    }

    const targetSec = getPhaseTargetSec(engine);
    const targetMs = targetSec * 1000;

    if (elapsedMs >= targetMs) {
      const finishedMode = engine.mode;
      const finishedPhase = engine.phase;

      if (engine.mode === 'pomodoro') {
        if (finishedPhase === 'work') {
          engine.completedCycles += 1;
        }
        const nextPhase: TimerPhase =
          finishedPhase === 'work' ? 'break' : 'work';
        engine.phase = nextPhase;
        engine.accumulatedMs = 0;
        engine.anchorWallMs = now;
        engine.isRunning = true;

        commitState(now);
        onCompleteRef.current?.({
          mode: finishedMode,
          phase: finishedPhase,
          durationSec: targetSec,
        });
        onPomodoroPhaseChangeRef.current?.(nextPhase, getPhaseTargetSec(engine) / 60);
      } else {
        engine.accumulatedMs = targetMs;
        engine.anchorWallMs = null;
        engine.isRunning = false;

        commitState(now);
        onCompleteRef.current?.({
          mode: finishedMode,
          phase: finishedPhase,
          durationSec: targetSec,
        });
      }
      return;
    }

    commitState(now);
  }, [commitState]);

  useEffect(() => {
    if (!state.isRunning) {
      return;
    }

    const id = window.setInterval(tick, TICK_INTERVAL_MS);
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        tick();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [state.isRunning, tick]);

  const savedBaseTitleRef = useRef<string | null>(null);

  useEffect(() => {
    if (typeof document === 'undefined') {
      return;
    }
    const isTimedRunning = state.isRunning && state.mode !== 'infinite';
    if (isTimedRunning) {
      if (!document.title.endsWith(TIMER_TITLE_SUFFIX)) {
        savedBaseTitleRef.current = document.title;
      }
      document.title = `${state.formattedTime}${TIMER_TITLE_SUFFIX}`;
    } else if (
      savedBaseTitleRef.current &&
      document.title.endsWith(TIMER_TITLE_SUFFIX)
    ) {
      document.title = savedBaseTitleRef.current;
    }
  }, [state.isRunning, state.mode, state.formattedTime]);

  useEffect(() => {
    return () => {
      if (
        typeof document !== 'undefined' &&
        savedBaseTitleRef.current &&
        document.title.endsWith(TIMER_TITLE_SUFFIX)
      ) {
        document.title = savedBaseTitleRef.current;
      }
    };
  }, []);

  const start = useCallback(() => {
    const engine = engineRef.current;
    if (engine.isRunning) {
      return;
    }
    const now = Date.now();
    // If a countdown already completed, restart cleanly from full duration
    if (engine.mode === 'countdown') {
      const targetMs = getPhaseTargetSec(engine) * 1000;
      if (engine.accumulatedMs >= targetMs) {
        engine.accumulatedMs = 0;
      }
    }
    engine.isRunning = true;
    engine.anchorWallMs = now;
    commitState(now);
  }, [commitState]);

  const pause = useCallback(() => {
    const engine = engineRef.current;
    if (!engine.isRunning) {
      return;
    }
    const now = Date.now();
    if (engine.anchorWallMs !== null) {
      // A native sleep deadline can stop playback before the next web tick.
      // Finalize the elapsed countdown instead of leaving it paused at 00:00.
      if (engine.mode === 'countdown' &&
          engine.accumulatedMs + now - engine.anchorWallMs >= engine.durationMinutes * 60_000) {
        tick();
        return;
      }
      engine.accumulatedMs += Math.max(0, now - engine.anchorWallMs);
    }
    engine.anchorWallMs = null;
    engine.isRunning = false;
    commitState(now);
  }, [commitState, tick]);

  const toggle = useCallback(() => {
    if (engineRef.current.isRunning) {
      pause();
    } else {
      start();
    }
  }, [pause, start]);

  const reset = useCallback(() => {
    const engine = engineRef.current;
    engine.isRunning = false;
    engine.phase = 'work';
    engine.anchorWallMs = null;
    engine.accumulatedMs = 0;
    commitState(Date.now());
  }, [commitState]);

  const setTimerMode = useCallback(
    (mode: TimerMode) => {
      const engine = engineRef.current;
      engine.mode = mode;
      engine.completedCycles = 0;
      engine.phase = 'work';
      engine.isRunning = false;
      engine.anchorWallMs = null;
      engine.accumulatedMs = 0;
      commitState(Date.now());
    },
    [commitState],
  );

  const setDurationMinutes = useCallback(
    (minutes: number) => {
      const clamped = Math.min(180, Math.max(1, Math.round(minutes)));
      const engine = engineRef.current;
      const now = Date.now();
      engine.durationMinutes = clamped;
      if (!engine.isRunning && engine.phase === 'work') {
        engine.accumulatedMs = 0;
      } else if (engine.isRunning && engine.anchorWallMs !== null) {
        const targetMs = clamped * 60 * 1000;
        const currentElapsed =
          engine.accumulatedMs + Math.max(0, now - engine.anchorWallMs);
        if (engine.phase === 'work' && currentElapsed >= targetMs) {
          engine.accumulatedMs = Math.max(0, targetMs - 1000);
          engine.anchorWallMs = now;
        }
      }
      commitState(now);
    },
    [commitState],
  );

  const setBreakMinutes = useCallback(
    (minutes: number) => {
      const clamped = Math.min(60, Math.max(1, Math.round(minutes)));
      const engine = engineRef.current;
      const now = Date.now();
      engine.breakMinutes = clamped;
      if (!engine.isRunning && engine.phase === 'break') {
        engine.accumulatedMs = 0;
      }
      commitState(now);
    },
    [commitState],
  );

  const skipPhase = useCallback(() => {
    const engine = engineRef.current;
    const now = Date.now();
    if (engine.mode === 'pomodoro') {
      const nextPhase: TimerPhase = engine.phase === 'work' ? 'break' : 'work';
      engine.phase = nextPhase;
      engine.accumulatedMs = 0;
      engine.anchorWallMs = engine.isRunning ? now : null;
      commitState(now);
      onPomodoroPhaseChangeRef.current?.(nextPhase, getPhaseTargetSec(engine) / 60);
      return;
    }

    engine.accumulatedMs = 0;
    engine.anchorWallMs = engine.isRunning ? now : null;
    commitState(now);
  }, [commitState]);

  return {
    state,
    restore,
    setTimerMode,
    setDurationMinutes,
    setBreakMinutes,
    start,
    pause,
    toggle,
    reset,
    skipPhase,
  };
}
