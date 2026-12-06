import type { MentalMode, SessionArcPhase, SessionArcState } from '../types/audio';
import { clamp } from './utils';

function roundTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

function cosineEase(u: number): number {
  const t = clamp(u, 0, 1);
  return 0.5 - 0.5 * Math.cos(t * Math.PI);
}

/**
 * Computes the organic neuro-acoustic Brainwave Session Arc state across a timed session:
 * - Entry (`Settling in`): gentle cosine ramp from calm Alpha (10 Hz) into the mode's target frequency.
 * - Sustain (`Deep flow`): steady hold at the user's target beat frequency.
 * - Landing (`Easing out`): gentle cosine descent back toward calm Alpha (or 6.5 Hz Theta for Drift)
 *   right before the session completes with the singing-bowl chime.
 */
export function computeSessionArc(
  mode: MentalMode,
  targetBeatHz: number,
  progress: number | null,
  totalDurationSec: number,
  sleepDescent = false
): SessionArcState {
  const safeTarget = clamp(targetBeatHz, 1, 45);
  const roundedTarget = roundTenth(safeTarget);

  if (
    mode === 'pure' ||
    progress === null ||
    !Number.isFinite(progress) ||
    !Number.isFinite(totalDurationSec) ||
    totalDurationSec <= 0
  ) {
    return {
      active: false,
      phase: 'idle',
      phaseLabel: '',
      progress: 0,
      currentBeatHz: roundedTarget,
      targetBeatHz: roundedTarget,
      entryBeatHz: roundedTarget,
    };
  }

  const p = clamp(progress, 0, 1);

  // Bedside Sleep Descent: continuously eases brainwave beat frequency down to 2.5 Hz Delta
  if (sleepDescent) {
    const startHz = Math.min(safeTarget, 10);
    const deltaTargetHz = 2.5;
    const rawBeatHz =
      startHz + (deltaTargetHz - startHz) * cosineEase(Math.min(1, p / 0.82));
    const phase: SessionArcPhase =
      p < 0.25 ? 'entry' : p < 0.78 ? 'sustain' : 'landing';
    const phaseLabel =
      p < 0.25 ? 'Winding down' : p < 0.78 ? 'Delta drift' : 'Fading to rest';
    return {
      active: true,
      phase,
      phaseLabel,
      progress: p,
      currentBeatHz: roundTenth(clamp(rawBeatHz, 1, 45)),
      targetBeatHz: deltaTargetHz,
      entryBeatHz: roundTenth(startHz),
    };
  }
  const entryFrac = clamp(
    Math.min(180, totalDurationSec * 0.14) / totalDurationSec,
    0.06,
    0.18
  );
  const landingFrac = clamp(
    Math.min(120, totalDurationSec * 0.1) / totalDurationSec,
    0.05,
    0.14
  );

  const entryBeatHz = mode === 'relax' ? Math.max(safeTarget, 10) : 10;
  const landingBeatHz = mode === 'relax' ? Math.min(safeTarget, 6.5) : 10;

  let phase: SessionArcPhase;
  let phaseLabel: string;
  let rawBeatHz: number;

  if (p < entryFrac) {
    phase = 'entry';
    phaseLabel = 'Settling in';
    rawBeatHz =
      entryBeatHz + (safeTarget - entryBeatHz) * cosineEase(p / entryFrac);
  } else if (p > 1 - landingFrac) {
    phase = 'landing';
    phaseLabel = 'Easing out';
    const u = (p - (1 - landingFrac)) / landingFrac;
    rawBeatHz = safeTarget + (landingBeatHz - safeTarget) * cosineEase(u);
  } else {
    phase = 'sustain';
    phaseLabel = 'Deep flow';
    rawBeatHz = safeTarget;
  }

  return {
    active: true,
    phase,
    phaseLabel,
    progress: p,
    currentBeatHz: roundTenth(clamp(rawBeatHz, 1, 45)),
    targetBeatHz: roundedTarget,
    entryBeatHz: roundTenth(entryBeatHz),
  };
}
