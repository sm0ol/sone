import { useRef, useState, type MutableRefObject } from 'react';
import { Pause, Play, RotateCcw, SkipForward } from 'lucide-react';
import {
  Slider,
  SliderControl,
  SliderIndicator,
  SliderThumb,
  SliderTrack,
} from '@ui-sdk/react/slider';
import type { TimerState } from '../hooks/useTimer';
import {
  MODE_META,
  type AudioMixConfig,
  type AudioTelemetry,
  type FocusSessionRecord,
  type MentalMode,
  type NoiseMixerConfig,
  type TimerMode,
} from '../types/audio';
import { BinauralVisualizer } from './BinauralVisualizer';
import { TaperedRule, VerticalInkSmudgeDivider } from './CottonPaperCanvas';
import { InkStamp } from './InkStamp';

interface SanctuaryViewProps {
  config: AudioMixConfig;
  telemetry: AudioTelemetry;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onSelectMode: (mode: MentalMode) => void;
  onNextVariation: () => void;
  onSoundscapeBalanceChange: (balance: number) => void;
  onIntensityChange: (level: IntensityLevel) => void;
  onNoiseChange: (patch: Partial<NoiseMixerConfig>) => void;
  onMasterVolumeChange: (volume: number) => void;
  timerState: TimerState;
  onTimerModeChange: (mode: TimerMode) => void;
  onDurationChange: (minutes: number) => void;
  onTimerToggle: () => void;
  onTimerReset: () => void;
  onSkipPhase: () => void;
  onOpenLab: () => void;
  showLabLink?: boolean;
  completedSessions: FocusSessionRecord[];
  completedPomodoros: number;
  freshStampKey?: number | null;
  onOpenLedger: () => void;
  waveSnapshotRef?: MutableRefObject<(() => number[]) | null>;
  notificationsAvailable?: boolean;
  notificationsEnabled?: boolean;
  onToggleNotifications?: () => void;
}

export type IntensityLevel = 'subtle' | 'balanced' | 'strong';

/** Strictly ordered left-to-right from calmest -> sharpest frequency */
const HERO_MODES: MentalMode[] = ['relax', 'focus', 'adhd-beta', 'adhd-gamma'];

/**
 * Pure-SVG sculptural micro-wave signatures padded safely inside viewBox="0 0 64 28"
 * (x: 7..57, y: 6.6..21.2) so even 4.2px outer bleed strokes never clip on WebKit.
 */
const MODE_MICRO_WAVES: Record<
  MentalMode,
  { primary: string; secondary: string }
> = {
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
  { id: '25', label: '25m' },
  { id: '50', label: '50m' },
  { id: '90', label: '90m' },
  { id: 'infinite', label: '∞' },
];

const INTENSITY_STOPS: readonly {
  id: IntensityLevel;
  label: string;
  diameterPx: number;
}[] = [
  { id: 'subtle', label: 'Subtle', diameterPx: 8 },
  { id: 'balanced', label: 'Balanced', diameterPx: 10 },
  { id: 'strong', label: 'Strong', diameterPx: 12 },
];

type AtmosphereKey = 'brown' | 'rain' | 'vinyl';

const ATMOSPHERE_ITEMS: {
  key: AtmosphereKey;
  label: string;
  defaultLevel: number;
}[] = [
  { key: 'brown', label: 'Brown', defaultLevel: 0.24 },
  { key: 'rain', label: 'Rain', defaultLevel: 0.22 },
  { key: 'vinyl', label: 'Vinyl', defaultLevel: 0.2 },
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

function getIntensityLevel(config: AudioMixConfig): IntensityLevel {
  const combined =
    (config.binaural.enabled ? config.binaural.volume : 0) * 0.45 +
    (config.neural.enabled ? config.neural.depth : 0) * 0.55;
  if (combined < 0.34) return 'subtle';
  if (combined < 0.56) return 'balanced';
  return 'strong';
}

function getTimerChipValue(state: TimerState): TimerChipId | null {
  if (state.mode === 'infinite') return 'infinite';
  if (state.durationMinutes === 25) return '25';
  if (state.durationMinutes === 50) return '50';
  if (state.durationMinutes === 90) return '90';
  return null;
}

function getSoundscapeBalance(config: AudioMixConfig): number {
  if (config.music.source === 'ambient') return 0;
  if (config.music.source === 'lofi') return 1;
  return Math.max(0, Math.min(1, config.music.hybridBalance));
}

export function SanctuaryView({
  config,
  telemetry,
  isPlaying,
  onTogglePlay,
  onSelectMode,
  onNextVariation,
  onSoundscapeBalanceChange,
  onIntensityChange,
  onNoiseChange,
  onMasterVolumeChange,
  timerState,
  onTimerModeChange,
  onDurationChange,
  onTimerToggle,
  onTimerReset,
  onSkipPhase,
  onOpenLab,
  showLabLink = true,
  completedSessions,
  completedPomodoros,
  freshStampKey = null,
  onOpenLedger,
  waveSnapshotRef,
  notificationsAvailable = false,
  notificationsEnabled = false,
  onToggleNotifications,
}: SanctuaryViewProps) {
  const [hoveredMode, setHoveredMode] = useState<MentalMode | null>(null);
  const intensity = getIntensityLevel(config);
  const timerChip = getTimerChipValue(timerState);
  const isPomodoro = timerState.mode === 'pomodoro';
  const sessionArc = telemetry.sessionArc;
  const arcInflections = getArcInflections(timerState.totalSec);
  const soundscapeBalance = getSoundscapeBalance(config);

  const captionMode = hoveredMode ?? config.mode;
  const isHoverPreview = hoveredMode !== null && hoveredMode !== config.mode;

  // Remember each atmosphere layer's last non-zero level across off/on toggles
  const lastAtmoLevelsRef = useRef<Record<AtmosphereKey, number>>({
    brown: config.noise.brown > 0.005 ? config.noise.brown : 0.24,
    rain: config.noise.rain > 0.005 ? config.noise.rain : 0.22,
    vinyl: config.noise.vinyl > 0.005 ? config.noise.vinyl : 0.2,
  });

  for (const item of ATMOSPHERE_ITEMS) {
    const level = config.noise[item.key];
    if (level > 0.005) {
      lastAtmoLevelsRef.current[item.key] = level;
    }
  }

  const brownOn = config.noise.brown > 0.005;
  const rainOn = config.noise.rain > 0.005;
  const vinylOn = config.noise.vinyl > 0.005;

  // Exact Adjacency Rule: Divider A only if Brown && Rain; Divider B only if Rain && Vinyl
  const showDividerBrownRain = brownOn && rainOn;
  const showDividerRainVinyl = rainOn && vinylOn;

  const handleTimerChip = (val: TimerChipId) => {
    if (val === 'infinite') {
      onTimerModeChange('infinite');
      return;
    }
    const mins = Number(val);
    if (!Number.isFinite(mins)) return;
    if (timerState.mode === 'infinite') {
      onTimerModeChange('countdown');
    }
    onDurationChange(mins);
  };

  const toggleAtmosphere = (key: AtmosphereKey, fallbackLevel: number) => {
    const current = config.noise[key];
    if (current > 0.005) {
      lastAtmoLevelsRef.current[key] = current;
      onNoiseChange({ [key]: 0 });
    } else {
      const restore = Math.max(
        0.02,
        lastAtmoLevelsRef.current[key] || fallbackLevel,
      );
      onNoiseChange({ [key]: restore });
    }
  };

  const handleAtmosphereLevel = (key: AtmosphereKey, nextLevel: number) => {
    const clamped = Math.max(0.02, Math.min(1, nextLevel));
    lastAtmoLevelsRef.current[key] = clamped;
    onNoiseChange({ [key]: clamped });
  };

  const renderOpenAtmosphereColumn = (
    item: (typeof ATMOSPHERE_ITEMS)[number],
    on: boolean,
  ) => {
    const level = config.noise[item.key];
    return (
      <div className="flex flex-col justify-start gap-1.5 px-1 sm:px-1.5 min-w-0">
        <button
          type="button"
          aria-pressed={on}
          onClick={() => toggleAtmosphere(item.key, item.defaultLevel)}
          className="appearance-none group w-full flex items-center justify-between gap-1.5 bg-transparent border-0 py-0.5 px-0 cursor-pointer text-left"
        >
          <span className="inline-flex items-center gap-1.5 min-w-0">
            <span
              aria-hidden="true"
              className={`w-[6px] h-[6px] rounded-full shrink-0 border transition-colors ${
                on
                  ? 'border-[var(--accent)] bg-[var(--accent)]'
                  : 'border-[var(--ink-faint)] bg-transparent group-hover:border-[var(--ink)]'
              }`}
            />
            <span
              className={`font-mono-tech text-xs truncate transition-colors ${
                on
                  ? 'text-[var(--ink)]'
                  : 'text-[var(--ink-faint)] group-hover:text-[var(--ink)]'
              }`}
            >
              {item.label}
            </span>
          </span>
          {on ? (
            <span className="font-mono-tech text-[0.6875rem] text-[var(--ink-muted)] shrink-0">
              {Math.round(level * 100)}%
            </span>
          ) : null}
        </button>

        <div className="min-h-[1.5rem] flex items-center">
          {on ? (
            <Slider
              value={Math.max(0.02, level)}
              min={0.02}
              max={1}
              step={0.01}
              onValueChange={(val) => {
                if (typeof val === 'number' && Number.isFinite(val)) {
                  handleAtmosphereLevel(item.key, val);
                }
              }}
              className="w-full"
            >
              <SliderControl>
                <SliderTrack>
                  <SliderIndicator />
                  <SliderThumb aria-label={`${item.label} Atmosphere Level`} />
                </SliderTrack>
              </SliderControl>
            </Slider>
          ) : null}
        </div>
      </div>
    );
  };

  return (
    <main className="mx-auto w-full max-w-[820px] flex-1 px-4 sm:px-8 pt-6 sm:pt-9 pb-6 sm:pb-8 flex flex-col justify-between gap-6 sm:gap-8">
      {/* Top Focus Block */}
      <div className="flex flex-col gap-5 sm:gap-7">
        {/* 1. Wordless Frequency-Ordered Micro-Wave Selector (Drift -> Steady -> Pulse -> Lucid) */}
        <div className="flex flex-col items-center gap-2">
          <nav
            aria-label="Mental Mode"
            className="flex flex-nowrap items-center justify-center gap-x-5 sm:gap-x-10"
            onMouseLeave={() => setHoveredMode(null)}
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
                  title={accessibleLabel}
                  aria-pressed={active}
                  data-active={active ? 'true' : 'false'}
                  data-playing={isPlaying ? 'true' : 'false'}
                  onClick={() => onSelectMode(modeId)}
                  onMouseEnter={() => setHoveredMode(modeId)}
                  onMouseLeave={() =>
                    setHoveredMode((prev) => (prev === modeId ? null : prev))
                  }
                  onFocus={() => setHoveredMode(modeId)}
                  onBlur={() =>
                    setHoveredMode((prev) => (prev === modeId ? null : prev))
                  }
                  className="mode-sig-btn appearance-none flex flex-col items-center gap-1.5 px-1 py-1 cursor-pointer bg-transparent border-0"
                >
                  <svg
                    width="64"
                    height="28"
                    viewBox="0 0 64 28"
                    fill="none"
                    aria-hidden="true"
                    className="mode-microwave ink-multiply w-[56px] sm:w-[66px] h-[28px] overflow-hidden shrink-0"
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
            key={captionMode}
            className="min-h-[1.75rem] flex flex-wrap items-baseline justify-center gap-x-2 gap-y-0.5 text-center m-0 animate-[sone-cue-fade_260ms_ease]"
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
            <span className="font-display italic text-[14px] leading-snug text-[var(--ink-muted)]">
              {MODE_META[captionMode].cue}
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
        />

        {/* 3. Centered Hero Play Seal + Quiet Typographic Session Timer Strip */}
        <section
          aria-label="Playback and Session Timer"
          className="flex flex-col items-center gap-5"
        >
          {/* Symmetrical 3-Column Transport Row: Play button locked dead-center with 0.00px horizontal shift */}
          <div className="grid grid-cols-[1fr_auto_1fr] items-center w-full">
            <div aria-hidden="true" />

            <button
              type="button"
              onClick={onTogglePlay}
              data-playing={isPlaying ? 'true' : 'false'}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              title="Play / Pause (Space)"
              className="btn-hero-play"
            >
              {isPlaying ? (
                <Pause className="h-5 w-5 fill-current" aria-hidden="true" />
              ) : (
                <Play
                  className="h-5 w-5 fill-current translate-x-[1.5px]"
                  aria-hidden="true"
                />
              )}
            </button>

            <div className="justify-self-start pl-5">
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
            </div>
          </div>

          {/* Open Typographic Session Timer Strip (Zero boxes, zero segmented bars) */}
          <div className="flex flex-wrap items-center justify-center gap-x-5 sm:gap-x-7 gap-y-2.5 pt-1 max-w-full">
            {/* Left cluster: Phase (if Pomodoro) + 20px tabular readout + bare Start/Pause + bare Reset */}
            <div className="flex items-center gap-3">
              {isPomodoro ? (
                <span
                  className={`font-mono-tech text-[10px] uppercase tracking-[0.12em] ${
                    timerState.phase === 'work'
                      ? 'text-[var(--rust)]'
                      : 'text-[var(--ink-muted)]'
                  }`}
                >
                  {timerState.phase === 'work' ? 'Work' : 'Break'}
                </span>
              ) : null}

              <span
                className="ink-multiply font-mono-tech text-[20px] leading-none tracking-tight text-[var(--ink)] min-w-[4.25rem] text-center"
                aria-live="off"
              >
                {timerState.formattedTime}
              </span>

              <button
                type="button"
                onClick={onTimerToggle}
                aria-label={
                  timerState.isRunning ? 'Pause timer' : 'Start timer'
                }
                className={`appearance-none bg-transparent border-0 px-0.5 py-1 font-mono-tech text-[11px] uppercase tracking-[0.12em] cursor-pointer transition-colors ${
                  timerState.isRunning
                    ? 'text-[var(--accent)] font-bold'
                    : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
                }`}
              >
                {timerState.isRunning ? 'Pause' : 'Start'}
              </button>

              <button
                type="button"
                onClick={onTimerReset}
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
                  aria-label="Skip Pomodoro phase"
                  title="Skip to next phase"
                  className="appearance-none inline-flex items-center justify-center bg-transparent border-0 p-1 text-[var(--ink-faint)] hover:text-[var(--ink)] cursor-pointer transition-colors"
                >
                  <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : null}
            </div>

            {/* Right cluster: Bare inline duration links + Pomodoro vermilion-rust ink toggle */}
            <div className="flex items-center gap-4 sm:gap-5">
              <div
                role="group"
                aria-label="Session Duration"
                className="flex items-center gap-3.5 sm:gap-4"
              >
                {TIMER_DURATION_OPTIONS.map((opt) => {
                  const selected = timerChip === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => handleTimerChip(opt.id)}
                      className={`appearance-none relative flex flex-col items-center gap-1 bg-transparent border-0 px-0.5 pt-1 pb-0.5 font-mono-tech text-xs leading-none cursor-pointer transition-colors ${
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

              <button
                type="button"
                aria-pressed={isPomodoro}
                onClick={() =>
                  onTimerModeChange(isPomodoro ? 'countdown' : 'pomodoro')
                }
                className={`appearance-none inline-flex items-center gap-1.5 bg-transparent border-0 px-0.5 pb-1.5 pt-1 font-mono-tech text-xs leading-none cursor-pointer transition-colors ${
                  isPomodoro
                    ? 'text-[var(--rust)] font-bold'
                    : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`w-[6px] h-[6px] rounded-full border transition-colors ${
                    isPomodoro
                      ? 'border-[var(--rust)] bg-[var(--rust)]'
                      : 'border-[var(--ink-faint)] bg-transparent'
                  }`}
                />
                <span>Pomodoro</span>
              </button>
            </div>
          </div>

          {/* Hairline 1px Brainwave Session Arc Thread (only when timed session arc is active) */}
          {sessionArc.active ? (
            <div
              aria-label="Brainwave Session Arc"
              className="max-w-[360px] w-full flex flex-col gap-1.5 pt-0.5"
            >
              <div className="flex items-baseline justify-between gap-3 font-mono-tech text-[10px] leading-none text-[var(--ink-faint)]">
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
          ) : null}
        </section>

        <TaperedRule />

        {/* 4. De-Boxed Acoustic-Print Controls (Continuous Balance Rail, Ink-Weight Intensity, Open Atmosphere, Volume) */}
        <section
          aria-label="Soundscape Controls"
          className="flex flex-col gap-7"
        >
          {/* Row 1: Continuous Soundscape Balance Rail & Ink-Weight Intensity Scale */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-12 gap-y-7 items-end">
            {/* Continuous Soundscape Balance Rail (Ambient ----●---- Lo-Fi) */}
            <div className="flex flex-col gap-2">
              <div className="grid grid-cols-3 items-baseline font-mono-tech text-[11px] leading-none">
                <button
                  type="button"
                  onClick={() => onSoundscapeBalanceChange(0)}
                  className={`appearance-none justify-self-start bg-transparent border-0 p-0 cursor-pointer transition-colors ${
                    config.music.source === 'ambient'
                      ? 'text-[var(--accent)] font-bold'
                      : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
                  }`}
                >
                  Ambient
                </button>
                <button
                  type="button"
                  onClick={() => onSoundscapeBalanceChange(0.5)}
                  className={`appearance-none justify-self-center bg-transparent border-0 p-0 cursor-pointer transition-colors ${
                    config.music.source === 'hybrid'
                      ? 'text-[var(--accent)] font-bold'
                      : 'text-[var(--ink-faint)] hover:text-[var(--ink)]'
                  }`}
                >
                  Hybrid
                </button>
                <button
                  type="button"
                  onClick={() => onSoundscapeBalanceChange(1)}
                  className={`appearance-none justify-self-end bg-transparent border-0 p-0 cursor-pointer transition-colors ${
                    config.music.source === 'lofi'
                      ? 'text-[var(--accent)] font-bold'
                      : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
                  }`}
                >
                  Lo-Fi
                </button>
              </div>

              <div className="relative py-1">
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-px h-[5px] bg-[var(--ink-faint)] opacity-65 z-0"
                />
                <Slider
                  value={soundscapeBalance}
                  min={0}
                  max={1}
                  step={0.01}
                  onValueChange={(val) => {
                    if (typeof val === 'number' && Number.isFinite(val)) {
                      onSoundscapeBalanceChange(val);
                    }
                  }}
                  className="w-full relative z-10"
                >
                  <SliderControl>
                    <SliderTrack>
                      <SliderIndicator className="!bg-transparent" />
                      <SliderThumb aria-label="Soundscape Balance from Ambient to Lo-Fi" />
                    </SliderTrack>
                  </SliderControl>
                </Slider>
              </div>
            </div>

            {/* Ink-Weight Calibration Intensity (Subtle / Balanced / Strong) */}
            <div className="flex flex-col gap-2">
              <span className="font-mono-tech text-[0.6875rem] uppercase tracking-[0.12em] text-[var(--ink-faint)]">
                Intensity
              </span>

              <div
                role="group"
                aria-label="Focus Intensity"
                className="relative grid grid-cols-3 items-start"
              >
                {/* Continuous 1px hairline calibration rail connecting the 3 ink-weight stops */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute top-[11px] left-[16.667%] right-[16.667%] h-px bg-[var(--rule)]"
                />

                {INTENSITY_STOPS.map((stop) => {
                  const active = intensity === stop.id;
                  return (
                    <button
                      key={stop.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onIntensityChange(stop.id)}
                      className="appearance-none group relative z-10 flex flex-col items-center gap-1.5 bg-transparent border-0 p-0 cursor-pointer"
                    >
                      <span className="relative inline-flex items-center justify-center w-[22px] h-[22px]">
                        {active ? (
                          <span
                            aria-hidden="true"
                            className="absolute w-[18px] h-[18px] rounded-full border border-[var(--accent)]/40"
                          />
                        ) : null}
                        <span
                          aria-hidden="true"
                          style={{
                            width: `${stop.diameterPx}px`,
                            height: `${stop.diameterPx}px`,
                          }}
                          className={`rounded-full border transition-colors ${
                            active
                              ? 'bg-[var(--accent)] border-[var(--accent)]'
                              : 'bg-[var(--paper-elevated)] border-[var(--ink-muted)] group-hover:border-[var(--ink)]'
                          }`}
                        />
                      </span>
                      <span
                        className={`font-mono-tech text-[11px] leading-none transition-colors ${
                          active
                            ? 'text-[var(--accent)] font-bold'
                            : 'text-[var(--ink-faint)] group-hover:text-[var(--ink)]'
                        }`}
                      >
                        {stop.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Row 2: Open Atmosphere Strip (8 cols) + Master Volume (4 cols) */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-x-10 gap-y-6 items-start">
            {/* Open Atmosphere Strip with inline ink pips, hairline sliders & conditional smudge dividers */}
            <div className="sm:col-span-8 flex flex-col gap-2">
              <span className="font-mono-tech text-[0.6875rem] uppercase tracking-[0.12em] text-[var(--ink-faint)]">
                Atmosphere
              </span>

              <div
                className="grid grid-cols-[1fr_10px_1fr_10px_1fr] sm:grid-cols-[1fr_14px_1fr_14px_1fr] items-stretch"
                aria-label="Atmosphere Layers"
              >
                {renderOpenAtmosphereColumn(ATMOSPHERE_ITEMS[0], brownOn)}

                {showDividerBrownRain ? (
                  <VerticalInkSmudgeDivider seedVariant={0} />
                ) : (
                  <div aria-hidden="true" />
                )}

                {renderOpenAtmosphereColumn(ATMOSPHERE_ITEMS[1], rainOn)}

                {showDividerRainVinyl ? (
                  <VerticalInkSmudgeDivider seedVariant={1} />
                ) : (
                  <div aria-hidden="true" />
                )}

                {renderOpenAtmosphereColumn(ATMOSPHERE_ITEMS[2], vinylOn)}
              </div>
            </div>

            {/* Master Volume */}
            <div className="sm:col-span-4 flex flex-col gap-2">
              <div className="flex items-baseline justify-between">
                <span className="font-mono-tech text-[0.6875rem] uppercase tracking-[0.12em] text-[var(--ink-faint)]">
                  Volume
                </span>
                <span className="font-mono-tech text-xs text-[var(--ink)]">
                  {Math.round(config.masterVolume * 100)}%
                </span>
              </div>
              <div className="pt-1.5">
                <Slider
                  value={config.masterVolume}
                  min={0}
                  max={1}
                  step={0.01}
                  onValueChange={(val) => {
                    if (typeof val === 'number' && Number.isFinite(val)) {
                      onMasterVolumeChange(val);
                    }
                  }}
                >
                  <SliderControl>
                    <SliderTrack>
                      <SliderIndicator />
                      <SliderThumb aria-label="Master Volume" />
                    </SliderTrack>
                  </SliderControl>
                </Slider>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* 5. Quiet Colophon Stamp Margin + Subtle Editorial Footer */}
      <footer className="flex flex-col gap-4 pt-2">
        {completedSessions.length > 0 ? (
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

              <span className="inline-flex items-baseline gap-4 font-mono-tech text-[0.7rem] text-[var(--ink-faint)] group-hover:text-[var(--ink)] transition-colors">
                <span>
                  {completedSessions.length}{' '}
                  {completedSessions.length === 1 ? 'session' : 'sessions'}
                </span>
                {completedPomodoros > 0 ? (
                  <span className="text-[var(--rust)] opacity-85 group-hover:opacity-100">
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
          {completedSessions.length === 0 ? (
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
          {notificationsAvailable && onToggleNotifications ? (
            <button
              type="button"
              aria-pressed={notificationsEnabled}
              onClick={onToggleNotifications}
              aria-label={
                notificationsEnabled
                  ? 'Disable session completion notifications'
                  : 'Enable session completion notifications'
              }
              className={`appearance-none inline-flex items-center gap-1.5 bg-transparent border-0 p-0 cursor-pointer underline-offset-4 hover:underline transition-colors ${
                notificationsEnabled
                  ? 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
                  : 'text-[var(--ink-faint)] hover:text-[var(--ink)]'
              }`}
            >
              <span
                aria-hidden="true"
                className={`w-[5px] h-[5px] rounded-full border shrink-0 transition-colors ${
                  notificationsEnabled
                    ? 'bg-[var(--accent)] border-[var(--accent)]'
                    : 'bg-transparent border-[var(--ink-faint)]'
                }`}
              />
              <span>Notify</span>
            </button>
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
