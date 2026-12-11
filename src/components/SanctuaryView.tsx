import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { RotateCcw, SkipForward } from 'lucide-react';
import type { TimerState } from '../hooks/useTimer';
import {
  ATMOSPHERE_CATALOG,
  ATMOSPHERE_KEYS,
  DEFAULT_NOISE_TONE,
  DEFAULT_PINNED_ATMOSPHERES,
  MODE_META,
  getContinuousDepth,
  getSoundscapeBalance,
  type AtmosphereKey,
  type AudioMixConfig,
  type AudioTelemetry,
  type FocusSessionRecord,
  type MentalMode,
  type NoiseMixerConfig,
  type TimerMode,
} from '../types/audio';
import { useModeSlide } from './modeSlide';
import { BinauralVisualizer } from './BinauralVisualizer';
import { ConcentricPlaySeal } from './ConcentricPlaySeal';
import { TaperedRule } from './CottonPaperCanvas';
import { InkStamp } from './InkStamp';
import { RotaryInkDial } from './RotaryInkDial';
import { VerticalInkFader } from './VerticalInkFader';

interface SanctuaryViewProps {
  config: AudioMixConfig;
  telemetry: AudioTelemetry;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onSelectMode: (mode: MentalMode) => void;
  onNextVariation: () => void;
  onSoundscapeBalanceChange: (balance: number) => void;
  onDepthChange: (depth: number) => void;
  onNoiseWarmthChange: (warmth: number) => void;
  onNoiseMotionChange: (motion: number) => void;
  onIntensityChange?: (level: IntensityLevel) => void;
  onNoiseChange: (patch: Partial<NoiseMixerConfig>) => void;
  pinnedAtmospheres?: readonly AtmosphereKey[];
  onMasterVolumeChange: (volume: number) => void;
  timerState: TimerState;
  timerHeld?: boolean;
  onTimerModeChange: (mode: TimerMode) => void;
  onDurationChange: (minutes: number) => void;
  onTimerToggle: () => void;
  onTimerReset: () => void;
  onSkipPhase: () => void;
  sleepFadeEnabled?: boolean;
  onToggleSleepFade?: (enabled: boolean) => void;
  onOpenLab: () => void;
  onOpenAbout?: () => void;
  showLabLink?: boolean;
  hideSealsLink?: boolean;
  completedSessions: FocusSessionRecord[];
  completedPomodoros: number;
  freshStampKey?: number | null;
  onOpenLedger: () => void;
  waveSnapshotRef?: MutableRefObject<(() => number[]) | null>;
  /** True while another surface covers this view, so the wave can stop. */
  waveOccluded?: boolean;
  loadedMix?: { name?: string } | null;
}

export type IntensityLevel = 'subtle' | 'balanced' | 'strong';

/** Strictly ordered left-to-right from 0 Hz stillness -> 40 Hz lucid */
const HERO_MODES: MentalMode[] = [
  'pure',
  'relax',
  'focus',
  'adhd-beta',
  'adhd-gamma',
];

/**
 * Pure-SVG sculptural micro-wave signatures padded safely inside viewBox="0 0 64 28"
 * (x: 7..57, y: 6.6..21.2) so even 4.2px outer bleed strokes never clip on WebKit.
 */
const MODE_MICRO_WAVES: Record<
  MentalMode,
  { primary: string; secondary: string }
> = {
  // Pure: whisper-calm organic horizon line with delicate mist echo beneath
  pure: {
    primary: 'M 7 14.4 C 21 13.8, 43 13.8, 57 14.4',
    secondary: 'M 12 16.6 C 24 16.3, 40 16.3, 52 16.6',
  },
  // Drift: wide, unhurried horizon swell
  relax: {
    primary:
      'M 7 15.8 C 18 15.8, 23 8.8, 32 8.8 C 41 8.8, 46 15.8, 57 15.8',
    secondary:
      'M 10.5 15.6 C 21 18.8, 43 18.8, 53.5 15.6',
  },
  // Steady: poised symmetric 1.5-cycle sine
  focus: {
    primary:
      'M 7 14 C 12 7.2, 18.2 7.2, 23.6 14 C 29 20.8, 35.2 20.8, 40.4 14 C 45.4 7.8, 51.4 8.2, 57 14',
    secondary:
      'M 10 14 C 19 10.2, 27 17.8, 36 14 C 44 10.8, 50 16.6, 54 14',
  },
  // Pulse: kinetic double-crest peaks with brisk central valley
  'adhd-beta': {
    primary:
      'M 7 14.2 C 11.2 14.2, 14.4 6.6, 19.2 6.6 C 23.8 6.6, 26.8 21.2, 32 21.2 C 37.2 21.2, 40.2 6.6, 44.8 6.6 C 49.6 6.6, 52.8 14.2, 57 14.2',
    secondary:
      'M 10 14 C 16 9.8, 22 18.2, 32 14 C 42 9.8, 48 18.2, 54 14',
  },
  // Lucid: fine, crisp high-frequency tapered harmonic ripple
  'adhd-gamma': {
    primary:
      'M 7 14 C 8.8 11.2, 12.2 11.2, 14.1 14 C 16.0 19.4, 19.4 19.4, 21.3 14 C 23.2 7.2, 26.6 7.2, 28.4 14 C 30.3 21.0, 33.7 21.0, 35.6 14 C 37.5 7.4, 40.9 7.4, 42.7 14 C 44.6 19.0, 48.0 19.0, 49.9 14 C 51.8 11.4, 55.1 11.4, 57 14',
    secondary:
      'M 10 14 C 17 10.2, 25 17.8, 32 14 C 39 10.2, 47 17.8, 54 14',
  },
};

type TimerChipId = '25' | '50' | '90' | 'infinite';

const TIMER_DURATION_OPTIONS: readonly { id: TimerChipId; label: string }[] = [
  { id: 'infinite', label: '∞' },
  { id: '25', label: '25m' },
  { id: '50', label: '50m' },
  { id: '90', label: '90m' },
];

function getArcInflections(totalDurationSec: number): {
  entryPct: number;
  landingStartPct: number;
} {
  if (totalDurationSec <= 0) {
    return { entryPct: 12, landingStartPct: 92 };
  }
  const entryFrac = Math.max(
    0.06,
    Math.min(0.18, Math.min(180, totalDurationSec * 0.14) / totalDurationSec),
  );
  const landingFrac = Math.max(
    0.05,
    Math.min(0.14, Math.min(120, totalDurationSec * 0.1) / totalDurationSec),
  );
  return {
    entryPct: entryFrac * 100,
    landingStartPct: (1 - landingFrac) * 100,
  };
}

function formatArcCadence(
  mode: MentalMode,
  arc: AudioTelemetry['sessionArc'],
): string {
  if (arc.phase === 'entry') {
    return `${arc.currentBeatHz.toFixed(1)} → ${arc.targetBeatHz.toFixed(1)} Hz`;
  }
  if (arc.phase === 'landing') {
    const landingEndHz =
      mode === 'relax' ? Math.min(arc.targetBeatHz, 6.5) : 10;
    return `${arc.currentBeatHz.toFixed(1)} → ${landingEndHz.toFixed(1)} Hz`;
  }
  return `${arc.currentBeatHz.toFixed(1)} Hz`;
}

function getTimerChipValue(state: TimerState): TimerChipId | null {
  if (state.mode === 'infinite') return 'infinite';
  if (state.durationMinutes === 25) return '25';
  if (state.durationMinutes === 50) return '50';
  if (state.durationMinutes === 90) return '90';
  return null;
}

export function SanctuaryView({
  config,
  telemetry,
  isPlaying,
  onTogglePlay,
  onSelectMode,
  onNextVariation,
  onSoundscapeBalanceChange,
  onDepthChange,
  onNoiseWarmthChange,
  onNoiseMotionChange,
  onNoiseChange,
  pinnedAtmospheres = DEFAULT_PINNED_ATMOSPHERES,
  onMasterVolumeChange,
  timerState,
  timerHeld = false,
  onTimerModeChange,
  onDurationChange,
  onTimerToggle,
  onTimerReset,
  onSkipPhase,
  sleepFadeEnabled = false,
  onToggleSleepFade,
  onOpenLab,
  onOpenAbout,
  showLabLink = true,
  hideSealsLink = false,
  completedSessions,
  completedPomodoros,
  freshStampKey = null,
  onOpenLedger,
  waveSnapshotRef,
  waveOccluded = false,
  loadedMix,
}: SanctuaryViewProps) {
  const [hoveredMode, setHoveredMode] = useState<MentalMode | null>(null);
  const [selection, setSelection] = useState(0);
  const [captionVisible, setCaptionVisible] = useState(true);

  // Native and keyboard selections change config.mode. Tapping the already
  // selected wave should also bring its caption back for another look.
  useEffect(() => {
    setCaptionVisible(true);
    const timeout = window.setTimeout(() => setCaptionVisible(false), 1600);
    return () => window.clearTimeout(timeout);
  }, [config.mode, selection, loadedMix]);

  const isPureMode = config.mode === 'pure';
  const noiseTone = config.noiseTone ?? DEFAULT_NOISE_TONE;
  const depthValue = getContinuousDepth(config);
  const timerChip = getTimerChipValue(timerState);
  const isTimed = timerState.mode !== 'infinite';
  const isPomodoro = timerState.mode === 'pomodoro';
  const isCountdown = timerState.mode === 'countdown';
  const sleepActive = isCountdown && sleepFadeEnabled;
  const isHeldVisual =
    timerHeld ||
    (isPlaying && !timerState.isRunning && timerState.progress > 0);
  const sessionArc = telemetry.sessionArc;
  const arcInflections = getArcInflections(timerState.totalSec);
  const soundscapeBalance = getSoundscapeBalance(config);

  function selectMode(mode: MentalMode) {
    setHoveredMode(null);
    setSelection(n => n + 1);
    onSelectMode(mode);
  }
  const slide = useModeSlide(HERO_MODES, selectMode);
  const preview = slide.preview ?? hoveredMode;
  const captionMode = preview ?? config.mode;
  const isHoverPreview = preview !== null && preview !== config.mode;

  // Remember all 10 atmosphere layers' and master volume's last non-zero level across off/on toggles
  const lastAtmoLevelsRef = useRef<Record<AtmosphereKey, number>>({
    brown:
      config.noise.brown > 0.005
        ? config.noise.brown
        : ATMOSPHERE_CATALOG.brown.defaultLevel,
    pink:
      config.noise.pink > 0.005
        ? config.noise.pink
        : ATMOSPHERE_CATALOG.pink.defaultLevel,
    white:
      config.noise.white > 0.005
        ? config.noise.white
        : ATMOSPHERE_CATALOG.white.defaultLevel,
    rain:
      config.noise.rain > 0.005
        ? config.noise.rain
        : ATMOSPHERE_CATALOG.rain.defaultLevel,
    vinyl:
      config.noise.vinyl > 0.005
        ? config.noise.vinyl
        : ATMOSPHERE_CATALOG.vinyl.defaultLevel,
    fire:
      config.noise.fire > 0.005
        ? config.noise.fire
        : ATMOSPHERE_CATALOG.fire.defaultLevel,
    wind:
      config.noise.wind > 0.005
        ? config.noise.wind
        : ATMOSPHERE_CATALOG.wind.defaultLevel,
    waves:
      config.noise.waves > 0.005
        ? config.noise.waves
        : ATMOSPHERE_CATALOG.waves.defaultLevel,
    thunder:
      config.noise.thunder > 0.005
        ? config.noise.thunder
        : ATMOSPHERE_CATALOG.thunder.defaultLevel,
    bowl:
      config.noise.bowl > 0.005
        ? config.noise.bowl
        : ATMOSPHERE_CATALOG.bowl.defaultLevel,
  });
  const lastVolumeRef = useRef<number>(
    config.masterVolume > 0.005 ? config.masterVolume : 0.78,
  );

  for (const key of ATMOSPHERE_KEYS) {
    const level = config.noise[key] ?? 0;
    if (level > 0.005) {
      lastAtmoLevelsRef.current[key] = level;
    }
  }
  if (config.masterVolume > 0.005) {
    lastVolumeRef.current = config.masterVolume;
  }

  const pinnedAtmosphereItems = pinnedAtmospheres
    .slice(0, 3)
    .map((key) => ATMOSPHERE_CATALOG[key]);

  const faderBankMobileLayoutClass =
    pinnedAtmosphereItems.length === 3
      ? 'grid grid-cols-[1fr_1fr_1fr_1px_1fr] max-w-[360px]'
      : pinnedAtmosphereItems.length === 2
        ? 'grid grid-cols-[1fr_1fr_1px_1fr] max-w-[290px]'
        : pinnedAtmosphereItems.length === 1
          ? 'grid grid-cols-[1fr_1px_1fr] max-w-[210px]'
          : 'flex items-center justify-center gap-5 max-w-[280px]';

  const handleTimerChip = (val: TimerChipId) => {
    if (val === 'infinite') {
      onTimerModeChange('infinite');
      return;
    }
    const mins = Number(val);
    if (!Number.isFinite(mins)) return;
    if (isPureMode && isPomodoro) onTimerModeChange('countdown');
    onDurationChange(mins);
  };

  const toggleAtmosphere = (key: AtmosphereKey, fallbackLevel: number) => {
    const current = config.noise[key];
    if (current > 0.005) {
      lastAtmoLevelsRef.current[key] = current;
      onNoiseChange({ [key]: 0 });
    } else {
      const restore = Math.max(
        0.04,
        lastAtmoLevelsRef.current[key] || fallbackLevel,
      );
      onNoiseChange({ [key]: restore });
    }
  };

  const handleAtmosphereLevel = (key: AtmosphereKey, nextLevel: number) => {
    const clamped = Math.max(0, Math.min(1, nextLevel));
    if (clamped > 0.005) {
      lastAtmoLevelsRef.current[key] = clamped;
    }
    onNoiseChange({ [key]: clamped });
  };

  const toggleMasterVolume = () => {
    if (config.masterVolume > 0.005) {
      lastVolumeRef.current = config.masterVolume;
      onMasterVolumeChange(0);
    } else {
      onMasterVolumeChange(Math.max(0.15, lastVolumeRef.current || 0.78));
    }
  };

  return (
    <main
      className={`mx-auto w-full max-w-[820px] flex-1 px-4 sm:px-8 pt-6 sm:pt-9 flex flex-col justify-between gap-6 sm:gap-8 ${
        hideSealsLink ? 'pb-12 sm:pb-8' : 'pb-10 sm:pb-8'
      }`}
    >
      {/* Top Focus Block */}
      <div className="flex flex-col gap-5 sm:gap-7">
        {/* 1. Wordless Frequency-Ordered Micro-Wave Selector (Pure -> Drift -> Steady -> Pulse -> Lucid) */}
        <div className="flex flex-col items-center gap-2">
          <nav
            aria-label="Mental Mode"
            {...slide.handlers}
            data-sliding={slide.preview !== null}
            style={{ touchAction: 'pan-y pinch-zoom', WebkitTouchCallout: 'none', userSelect: 'none' }}
            className="flex flex-nowrap items-center justify-center gap-x-3 sm:gap-x-9"
          >
            {HERO_MODES.map((modeId) => {
              const active = config.mode === modeId;
              const meta = MODE_META[modeId];
              const wave = MODE_MICRO_WAVES[modeId];
              const accessibleLabel = `${meta.name} — ${meta.cue}`;
              return (
                <button
                  key={modeId}
                  type="button"
                  aria-label={accessibleLabel}
                  aria-pressed={active}
                  data-active={(slide.preview ?? config.mode) === modeId ? 'true' : 'false'}
                  data-playing={isPlaying ? 'true' : 'false'}
                  onClick={event => {
                    if (slide.shouldHandleClick(event.detail)) selectMode(modeId);
                  }}
                  onPointerEnter={(event) => {
                    if (event.pointerType === 'mouse') setHoveredMode(modeId);
                  }}
                  onPointerLeave={() =>
                    setHoveredMode((prev) => (prev === modeId ? null : prev))
                  }
                  onFocus={(event) => {
                    if (event.currentTarget.matches(':focus-visible')) setHoveredMode(modeId);
                  }}
                  onBlur={() =>
                    setHoveredMode((prev) => (prev === modeId ? null : prev))
                  }
                  className="mode-sig-btn appearance-none flex flex-col items-center gap-1.5 px-0.5 sm:px-1 py-1 cursor-pointer bg-transparent border-0"
                >
                  <svg
                    width="64"
                    height="28"
                    viewBox="0 0 64 28"
                    fill="none"
                    aria-hidden="true"
                    className="mode-microwave ink-multiply w-[48px] sm:w-[64px] h-[28px] overflow-hidden shrink-0"
                  >
                    {/* Pure-SVG 3-layer capillary ink soak (zero CSS blur -> zero iOS Safari seam) */}
                    <path
                      d={wave.primary}
                      stroke="currentColor"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="mode-microwave-bleed-outer"
                    />
                    <path
                      d={wave.primary}
                      stroke="currentColor"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="mode-microwave-bleed-mid"
                    />
                    <path
                      d={wave.secondary}
                      stroke="currentColor"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="mode-microwave-secondary"
                    />
                    <path
                      d={wave.primary}
                      stroke="currentColor"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="mode-microwave-primary"
                    />
                  </svg>
                </button>
              );
            })}
          </nav>

          {/* Single quiet editorial caption for hovered or active mode */}
          <p
            aria-hidden="true"
            data-visible={captionVisible || preview !== null}
            className="sone-mode-caption min-h-[1.75rem] flex items-baseline justify-center gap-x-2 gap-y-0.5 text-center m-0"
          >
            <span
              className={`ink-multiply font-display text-[17px] leading-none transition-colors ${
                isHoverPreview
                  ? 'text-[var(--ink)]'
                  : 'text-[var(--accent)] font-medium'
              }`}
            >
              {MODE_META[captionMode].name}
            </span>
            <span
              aria-hidden="true"
              className="font-display text-[14px] text-[var(--ink-faint)]"
            >
              —
            </span>
            <span className="font-display italic text-[14px] leading-snug text-[var(--ink-muted)] truncate">
              {(!isHoverPreview && loadedMix?.name) || MODE_META[captionMode].cue}
            </span>
          </p>
        </div>

        {/* 2. Organic Spilled Ink <-> Coalescing 1px Forest Sine Wave (Floating freely on cotton paper) */}
        <BinauralVisualizer
          config={config}
          telemetry={telemetry}
          isPlaying={isPlaying}
          variant="sanctuary"
          onTogglePlay={onTogglePlay}
          waveSnapshotRef={waveSnapshotRef}
          occluded={waveOccluded}
        />

        {/* 3. Brainwave Session Arc (fixed-height slot above Play Seal — zero layout shift) + Concentric Play Seal + Preset Row */}
        <section
          aria-label="Playback and Session Timer"
          className="flex flex-col items-center gap-4"
        >
          {/* Fixed-height Brainwave Session Arc Thread — balanced optical bridge between wave & Play Seal */}
          <div
            aria-label="Brainwave Session Arc"
            aria-hidden={isPureMode || !sessionArc.active}
            className={`pointer-events-none select-none max-w-[360px] w-full h-[24px] -mt-9 sm:-mt-10 mb-2 sm:mb-2.5 flex flex-col justify-center gap-1.5 transition-opacity duration-500 ease-out ${
              !isPureMode && sessionArc.active
                ? 'opacity-100'
                : 'opacity-0'
            }`}
          >
            <div className="flex items-baseline justify-between gap-3 font-mono-tech text-xs leading-none text-[var(--ink-faint)]">
              <span>{sessionArc.phaseLabel}</span>
              <span>{formatArcCadence(config.mode, sessionArc)}</span>
            </div>
            <div className="relative w-full h-[5px] flex items-center">
              <div className="w-full h-px bg-[var(--rule)]" />
              <div
                className="absolute left-0 top-1/2 -translate-y-1/2 h-px bg-[var(--accent)] transition-[width] duration-300"
                style={{
                  width: `${(Math.max(0, Math.min(1, sessionArc.progress)) * 100).toFixed(2)}%`,
                }}
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 -translate-y-1/2 w-px h-[3px] bg-[var(--ink-faint)] opacity-65"
                style={{ left: `${arcInflections.entryPct.toFixed(2)}%` }}
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 -translate-y-1/2 w-px h-[3px] bg-[var(--ink-faint)] opacity-65"
                style={{
                  left: `${arcInflections.landingStartPct.toFixed(2)}%`,
                }}
              />
            </div>
          </div>

          {/* Symmetrical 3-Column Transport Row: Play Seal locked dead-center with 0.00px horizontal shift */}
          <div className="grid grid-cols-[1fr_auto_1fr] items-center w-full">
            <div aria-hidden="true" />

            <ConcentricPlaySeal
              isPlaying={isPlaying}
              mode={config.mode}
              timerMode={timerState.mode}
              timerPhase={timerState.phase}
              timerRunning={timerState.isRunning}
              timerHeld={timerHeld}
              progress={timerState.progress}
              onTogglePlay={onTogglePlay}
            />

            <div className="sone-secondary justify-self-start pl-4 sm:pl-5">
              {!isPureMode ? (
                <button
                  type="button"
                  onClick={onNextVariation}
                  disabled={!isPlaying}
                  tabIndex={isPlaying ? 0 : -1}
                  aria-label="Next variation"
                  title="Next variation"
                  aria-hidden={!isPlaying}
                  className={`btn-ink-skip ${
                    isPlaying
                      ? 'opacity-100'
                      : 'opacity-0 pointer-events-none'
                  }`}
                >
                  <svg
                    viewBox="0 0 28 24"
                    className="h-5 w-6 overflow-visible"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <g filter="url(#ink-bleed)">
                      {/* Soft capillary outer ink halo */}
                      <path
                        d="M 4.2 5.4 C 6.8 7.5 10.6 9.8 13.6 11.9 C 10.7 14.3 7.1 16.7 4.4 18.8 C 4.9 14.6 4.8 9.6 4.2 5.4 Z"
                        opacity="0.22"
                      />
                      <path
                        d="M 13.8 5.2 C 16.6 7.4 20.5 9.9 23.8 12.1 C 20.4 14.4 16.8 16.8 14.0 18.9 C 14.5 14.7 14.4 9.4 13.8 5.2 Z"
                        opacity="0.22"
                      />
                      {/* Hand-inked slightly irregular double chevrons */}
                      <path
                        d="M 5.0 6.3 C 7.5 8.1 10.3 10.1 12.8 12.0 C 10.2 13.9 7.6 15.9 5.2 17.8 C 5.5 14.2 5.4 9.8 5.0 6.3 Z"
                        opacity="0.88"
                      />
                      <path
                        d="M 14.6 6.1 C 17.2 8.0 20.1 10.1 22.8 12.0 C 20.0 14.0 17.3 16.0 14.8 17.9 C 15.1 14.3 15.0 9.6 14.6 6.1 Z"
                        opacity="0.88"
                      />
                    </g>
                  </svg>
                </button>
              ) : null}
            </div>
          </div>

          {/* Smoothly Collapsible Readout Row (ZERO duplicate Start/Pause button — tap digits to hold/resume!) */}
          <div
            aria-hidden={!isTimed}
            className={`grid w-full transition-[grid-template-rows,opacity] duration-300 ease-out ${
              isTimed
                ? 'grid-rows-[1fr] opacity-100'
                : 'grid-rows-[0fr] opacity-0 pointer-events-none'
            }`}
          >
            <div className="overflow-hidden">
              <div className="flex items-center justify-center gap-3 pb-0.5">
                {isHeldVisual ? (
                  <button
                    type="button"
                    onClick={onTimerToggle}
                    tabIndex={isTimed ? 0 : -1}
                    aria-label="Resume held session timer"
                    title="Tap to resume clock"
                    className={`appearance-none bg-transparent border-0 p-0 cursor-pointer font-mono-tech text-xs uppercase tracking-[0.08em] opacity-80 hover:opacity-100 underline underline-offset-4 decoration-dashed transition-opacity ${
                      isPomodoro
                        ? 'text-[var(--vermilion)]'
                        : 'text-[var(--accent)]'
                    }`}
                  >
                    Held
                  </button>
                ) : isPomodoro ? (
                  <span
                    className={`font-mono-tech text-xs uppercase tracking-[0.08em] font-bold ${
                      timerState.phase === 'work'
                        ? 'text-[var(--vermilion)]'
                        : 'text-[var(--accent)]'
                    }`}
                  >
                    {timerState.phase === 'work' ? 'Work' : 'Break'}
                  </span>
                ) : sleepFadeEnabled ? (
                  <span className="font-mono-tech text-xs uppercase tracking-[0.08em] text-[var(--accent)]">
                    Sleep
                  </span>
                ) : null}

                <button
                  type="button"
                  onClick={onTimerToggle}
                  tabIndex={isTimed ? 0 : -1}
                  aria-label={
                    timerState.isRunning
                      ? 'Hold session timer'
                      : 'Resume session timer'
                  }
                  title={
                    timerState.isRunning
                      ? 'Tap to hold clock (audio keeps playing)'
                      : 'Tap to resume clock'
                  }
                  className={`appearance-none ink-multiply font-mono-tech text-[23px] leading-none tracking-tight text-[var(--ink)] bg-transparent border-0 border-b border-dashed border-[var(--rule)] hover:border-[var(--ink-muted)] pb-0.5 px-0.5 cursor-pointer transition-opacity ${
                    isHeldVisual ? 'opacity-55' : 'opacity-100'
                  }`}
                >
                  {timerState.formattedTime}
                </button>

                <button
                  type="button"
                  onClick={onTimerReset}
                  tabIndex={isTimed ? 0 : -1}
                  aria-label="Reset timer"
                  title="Reset timer"
                  className="appearance-none inline-flex items-center justify-center bg-transparent border-0 p-1 text-[var(--ink-faint)] hover:text-[var(--ink)] cursor-pointer transition-colors"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                </button>

                {isPomodoro ? (
                  <button
                    type="button"
                    onClick={onSkipPhase}
                    tabIndex={isTimed ? 0 : -1}
                    aria-label="Skip Pomodoro phase"
                    title="Skip to next phase"
                    className="appearance-none inline-flex items-center justify-center bg-transparent border-0 p-1 text-[var(--ink-faint)] hover:text-[var(--ink)] cursor-pointer transition-colors"
                  >
                    <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                ) : isCountdown && !isPureMode && onToggleSleepFade ? (
                  <button
                    type="button"
                    aria-pressed={sleepFadeEnabled}
                    tabIndex={isTimed ? 0 : -1}
                    onClick={() => onToggleSleepFade(!sleepFadeEnabled)}
                    title="Silently fade out and ease into 2.5 Hz Delta with no wake-up chime"
                    className={`sone-tactile appearance-none inline-flex items-center gap-1.5 bg-transparent border-0 px-0.5 py-0.5 font-mono-tech text-xs leading-none cursor-pointer transition-colors ${
                      sleepFadeEnabled
                        ? 'text-[var(--accent)] font-bold'
                        : 'text-[var(--ink-faint)] hover:text-[var(--ink)]'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`w-[5px] h-[5px] rounded-full border transition-colors ${
                        sleepFadeEnabled
                          ? 'border-[var(--accent)] bg-[var(--accent)]'
                          : 'border-[var(--ink-faint)] bg-transparent'
                      }`}
                    />
                    <span>Sleep fade</span>
                  </button>
                ) : null}
              </div>
            </div>
          </div>

          {/* Single-Baseline Preset Selector Row: ∞  25m  50m  90m  |  ● Pomodoro (or ● Sleep fade in Pure) */}
          <div className="sone-secondary flex flex-wrap items-start justify-center gap-x-4 sm:gap-x-5 gap-y-2 max-w-full">
            <div
              role="group"
              aria-label="Session Duration"
              className="flex items-start gap-3.5 sm:gap-4"
            >
              {TIMER_DURATION_OPTIONS.map((opt) => {
                const selected = timerChip === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      if (isPureMode && opt.id !== 'infinite' && !sleepFadeEnabled) {
                        onToggleSleepFade?.(true);
                      }
                      handleTimerChip(opt.id);
                    }}
                    className={`sone-tactile appearance-none relative flex flex-col items-center gap-1 bg-transparent border-0 px-0.5 pt-0.5 pb-0.5 font-mono-tech text-xs leading-none cursor-pointer ${
                      selected
                        ? 'text-[var(--accent)] font-bold'
                        : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
                    }`}
                  >
                    <span>{opt.label}</span>
                    <span
                      aria-hidden="true"
                      className={`w-[3px] h-[3px] rounded-full bg-[var(--accent)] transition-opacity ${
                        selected ? 'opacity-100' : 'opacity-0'
                      }`}
                    />
                  </button>
                );
              })}
            </div>

            {/* Delicate fading vertical hairline */}
            <span
              aria-hidden="true"
              className="w-px h-3.5 shrink-0 mt-0.5 ink-multiply"
              style={{
                backgroundImage:
                  'linear-gradient(180deg, transparent, var(--rule) 22%, var(--rule) 78%, transparent)',
              }}
            />

            {isPureMode ? (
              <button
                type="button"
                aria-pressed={sleepActive}
                onClick={() => {
                  const next = !sleepActive;
                  onToggleSleepFade?.(next);
                  if (next && !isCountdown) handleTimerChip('50');
                }}
                title="Silently fade out over the final minutes with no wake-up chime"
                className={`sone-tactile appearance-none inline-flex items-center gap-1.5 bg-transparent border-0 px-0.5 pt-0.5 pb-0.5 font-mono-tech text-xs leading-none cursor-pointer ${
                  sleepActive
                    ? 'text-[var(--accent)] font-bold'
                    : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`w-[6px] h-[6px] rounded-full border transition-colors ${
                    sleepActive
                      ? 'border-[var(--accent)] bg-[var(--accent)]'
                      : 'border-[var(--ink-faint)] bg-transparent'
                  }`}
                />
                <span>Sleep fade</span>
              </button>
            ) : (
              <div className="inline-flex items-start gap-2.5">
                <button
                  type="button"
                  aria-pressed={isPomodoro}
                  onClick={() =>
                    onTimerModeChange(isPomodoro ? 'countdown' : 'pomodoro')
                  }
                  className={`sone-tactile appearance-none inline-flex items-center gap-1.5 bg-transparent border-0 px-0.5 pt-0.5 pb-0.5 font-mono-tech text-xs leading-none cursor-pointer ${
                    isPomodoro
                      ? 'text-[var(--vermilion)] font-bold'
                      : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`w-[6px] h-[6px] rounded-full border transition-colors ${
                      isPomodoro
                        ? 'border-[var(--vermilion)] bg-[var(--vermilion)]'
                        : 'border-[var(--ink-faint)] bg-transparent'
                    }`}
                  />
                  <span>Pomodoro</span>
                </button>

                {isPomodoro ? (
                  <span
                    aria-label={`Pomodoro cycle ${(timerState.completedCycles % 4) + 1} of 4`}
                    className="inline-flex items-center gap-1 pt-[5px]"
                  >
                    {[0, 1, 2, 3].map((idx) => {
                      const completedInBlock = timerState.completedCycles % 4;
                      const isDone = idx < completedInBlock;
                      const isCurrent = idx === completedInBlock;
                      return (
                        <span
                          key={idx}
                          aria-hidden="true"
                          className={`w-[4px] h-[4px] rounded-full border transition-colors ${
                            isDone
                              ? 'border-[var(--vermilion)] bg-[var(--vermilion)]'
                              : isCurrent
                                ? 'border-[var(--vermilion)] bg-[var(--vermilion)]/35'
                                : 'border-[var(--rule)] bg-transparent'
                          }`}
                        />
                      );
                    })}
                  </span>
                ) : null}
              </div>
            )}
          </div>
        </section>

        <TaperedRule />

        {/* 4. Unified Analog Studio Strip (Rotary Ink Dials + Vertical Ink Faders) */}
        <section
          aria-label="Soundscape Controls"
          className="sone-secondary flex flex-col md:flex-row md:items-center md:justify-center gap-7 md:gap-5 lg:gap-7 py-1"
        >
          {/* Rotary Ink Dials (Pure Bedside Warmth & Motion OR Focus Soundscape & Depth) */}
          <div className="grid grid-cols-2 gap-2 sm:gap-10 md:gap-3 lg:gap-5 items-start justify-items-center max-w-[560px] md:max-w-none w-full md:w-auto mx-auto md:mx-0">
            {isPureMode ? (
              <>
                <RotaryInkDial
                  label="Warmth"
                  leftLabel="Deep"
                  rightLabel="Bright"
                  value={noiseTone.warmth}
                  onChange={onNoiseWarmthChange}
                  ariaLabel="Atmosphere warmth from Deep to Bright"
                  className="w-full md:w-[154px] lg:w-[168px]"
                />
                <RotaryInkDial
                  label="Motion"
                  leftLabel="Still"
                  rightLabel="Drift"
                  value={noiseTone.motion}
                  onChange={onNoiseMotionChange}
                  ariaLabel="Atmosphere motion from Still to Drift"
                  className="w-full md:w-[154px] lg:w-[168px]"
                />
              </>
            ) : (
              <>
                <RotaryInkDial
                  label="Soundscape"
                  leftLabel="Ambient"
                  rightLabel="Lo-Fi"
                  value={soundscapeBalance}
                  onChange={onSoundscapeBalanceChange}
                  ariaLabel="Soundscape balance from Ambient to Lo-Fi"
                  className="w-full md:w-[154px] lg:w-[168px]"
                />
                <RotaryInkDial
                  label="Depth"
                  leftLabel="Subtle"
                  rightLabel="Strong"
                  value={depthValue}
                  onChange={onDepthChange}
                  ariaLabel="Focus depth from Subtle to Strong"
                  className="w-full md:w-[154px] lg:w-[168px]"
                />
              </>
            )}
          </div>

          {/* Fading Vertical Hairline Divider: [Dials] | [Faders] (Desktop md+) */}
          <div
            aria-hidden="true"
            className="hidden md:block w-px h-[126px] shrink-0 ink-multiply"
            style={{
              backgroundImage:
                'linear-gradient(180deg, transparent, var(--rule) 14%, var(--rule) 86%, transparent)',
            }}
          />

          {/* Vertical Ink Fader Bank: 0..3 Pinned Atmospheres | Volume */}
          <div
            aria-label="Atmosphere and Volume Faders"
            className={`${faderBankMobileLayoutClass} items-center justify-items-center w-full mx-auto md:flex md:items-center md:gap-3.5 lg:gap-5 md:w-auto md:max-w-none md:mx-0`}
          >
            {pinnedAtmosphereItems.length === 0 ? (
              <button
                type="button"
                onClick={onOpenLab}
                className="appearance-none bg-transparent border-0 px-1 py-2 font-mono-tech text-xs text-[var(--ink-faint)] hover:text-[var(--ink)] cursor-pointer underline-offset-4 hover:underline transition-colors text-center max-w-[110px] leading-snug"
              >
                Pin sounds in The Lab
              </button>
            ) : (
              pinnedAtmosphereItems.map((item) => (
                <VerticalInkFader
                  key={item.key}
                  label={item.shortLabel}
                  value={config.noise[item.key] ?? 0}
                  onChange={(next) => handleAtmosphereLevel(item.key, next)}
                  onToggle={() => toggleAtmosphere(item.key, item.defaultLevel)}
                  tone="accent"
                  ariaLabel={`${item.label} atmosphere level`}
                />
              ))
            )}

            {/* Fading Vertical Hairline Divider: [Atmosphere] | [Volume] */}
            <div
              aria-hidden="true"
              className="w-px h-[112px] md:h-[126px] shrink-0 ink-multiply"
              style={{
                backgroundImage:
                  'linear-gradient(180deg, transparent, var(--rule) 14%, var(--rule) 86%, transparent)',
              }}
            />

            <VerticalInkFader
              label="Volume"
              value={config.masterVolume}
              onChange={onMasterVolumeChange}
              onToggle={toggleMasterVolume}
              tone="ink"
              showPip={false}
              ariaLabel="Master volume"
            />
          </div>
        </section>
      </div>

      {/* 5. Quiet Colophon Stamp Margin + Subtle Editorial Footer */}
      <footer className="sone-secondary flex flex-col gap-4 pt-2">
        {!hideSealsLink && completedSessions.length > 0 ? (
          <div className="flex justify-center">
            <button
              type="button"
              onClick={onOpenLedger}
              aria-label="Open Session Ledger and Collected Acoustic Seals"
              className="appearance-none group max-w-full inline-flex flex-wrap items-center justify-center gap-x-3.5 gap-y-2 px-2 sm:px-3 py-1.5 bg-transparent border-0 cursor-pointer rounded-[2px] transition-colors"
            >
              <span className="inline-flex flex-wrap items-center justify-center gap-2">
                {completedSessions
                  .slice(0, 7)
                  .reverse()
                  .map((session, idx, arr) => {
                    const seed =
                      typeof session.stampSeed === 'number' &&
                      Number.isFinite(session.stampSeed)
                        ? session.stampSeed >>> 0
                        : ((session.endedAt || session.startedAt || 1) ^
                            ((idx + 1) * 2654435761)) >>>
                          0;
                    const ordinal =
                      session.cycleNumber ??
                      completedSessions.length - (arr.length - 1 - idx);
                    const isFresh =
                      freshStampKey !== null &&
                      session.endedAt === freshStampKey;
                    return (
                      <InkStamp
                        key={session.id ?? `${session.endedAt}-${idx}`}
                        seed={seed}
                        waveSignature={session.waveSignature}
                        mode={session.mode}
                        durationSec={session.durationSec}
                        timerMode={session.timerMode}
                        cycleNumber={ordinal}
                        size={28}
                        fresh={isFresh}
                      />
                    );
                  })}
              </span>

              <span className="inline-flex items-baseline gap-4 font-mono-tech text-xs text-[var(--ink-faint)] group-hover:text-[var(--ink)] transition-colors">
                <span>
                  {completedSessions.length}{' '}
                  {completedSessions.length === 1 ? 'session' : 'sessions'}
                </span>
                {completedPomodoros > 0 ? (
                  <span className="text-[var(--vermilion)] opacity-85 group-hover:opacity-100">
                    {completedPomodoros}{' '}
                    {completedPomodoros === 1 ? 'pomodoro' : 'pomodoros'}
                  </span>
                ) : null}
              </span>
            </button>
          </div>
        ) : null}

        <TaperedRule />
        <div
          className={`flex flex-wrap items-center gap-x-5 gap-y-2 font-mono-tech text-xs text-center leading-relaxed ${
            showLabLink ? 'justify-between' : 'justify-center'
          }`}
        >
          <span className="text-[var(--ink-faint)]">
            Headphones recommended for binaural audio
          </span>
          {!hideSealsLink && completedSessions.length === 0 ? (
            <button
              type="button"
              onClick={onOpenLedger}
              aria-label="Preview Specimen Seals and Session Ledger"
              className="appearance-none inline-flex items-center gap-1.5 text-[var(--ink-faint)] hover:text-[var(--ink)] bg-transparent border-0 p-0 cursor-pointer underline-offset-4 hover:underline transition-colors"
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 20 20"
                fill="none"
                aria-hidden="true"
                className="ink-multiply shrink-0 opacity-70"
              >
                <path
                  d="M 10 2.4 A 7.6 7.6 0 1 1 3.6 14.1"
                  stroke="currentColor"
                  strokeWidth="1.2"
                  strokeLinecap="round"
                />
                <path
                  d="M 4.5 10.2 C 6.6 7.2, 8.8 7.2, 10.2 10.2 C 11.6 13.0, 13.5 13.0, 15.5 10.2"
                  stroke="currentColor"
                  strokeWidth="1.1"
                  strokeLinecap="round"
                />
              </svg>
              <span>Seals</span>
            </button>
          ) : null}
          {onOpenAbout ? (
            <a
              href="/about"
              onClick={(e) => {
                if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                  e.preventDefault();
                  onOpenAbout();
                }
              }}
              className="text-[var(--ink-faint)] hover:text-[var(--ink)] underline-offset-4 hover:underline transition-colors"
            >
              About
            </a>
          ) : null}
          {showLabLink ? (
            <button
              type="button"
              onClick={onOpenLab}
              className="text-[var(--ink-muted)] hover:text-[var(--ink)] bg-transparent border-0 p-0 cursor-pointer underline-offset-4 hover:underline"
            >
              Open Audio Lab [L]
            </button>
          ) : null}
        </div>
      </footer>
    </main>
  );
}
