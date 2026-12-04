import { useRef, type MutableRefObject } from 'react';
import { Pause, Play, RotateCcw, SkipForward } from 'lucide-react';
import { Button } from '@ui-sdk/react/button';
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control';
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
  type SoundSourceMode,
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
  onSoundSourceChange: (source: SoundSourceMode) => void;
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
}

export type IntensityLevel = 'subtle' | 'balanced' | 'strong';

const HERO_MODES: MentalMode[] = ['focus', 'adhd-beta', 'adhd-gamma', 'relax'];

const MODE_MICRO_WAVES: Record<
  MentalMode,
  { primary: string; secondary: string }
> = {
  // Padded cleanly inside viewBox="0 0 56 26" (x: 7..49, y: 6.8..19.2) for zero WebKit clipping
  // Calm, balanced even sine wave (1.5 poised cycles) + gentle harmonic echo
  focus: {
    primary:
      'M 7 13 C 11.2 7.4, 16.4 7.4, 20.8 13 C 25.2 18.6, 30.4 18.6, 34.8 13 C 39.0 8.0, 44.2 8.4, 49 13',
    secondary:
      'M 9.5 13 C 17 9.8, 23.5 16.2, 31 13 C 38 10.3, 43 15.3, 46.5 13',
  },
  // Kinetic rhythmic double-crest cadence (2 taut energetic peaks with brisk valley)
  'adhd-beta': {
    primary:
      'M 7 13.2 C 10.5 13.2, 13.2 6.8, 17.2 6.8 C 21.0 6.8, 23.6 18.8, 27.8 18.8 C 32.0 18.8, 34.6 6.8, 38.4 6.8 C 42.4 6.8, 45.2 13.2, 49 13.2',
    secondary:
      'M 9.5 13 C 14.5 9.4, 19.5 16.5, 28 13 C 36.5 9.5, 41.5 16.4, 46.5 13',
  },
  // Fine, crisp high-frequency harmonic ripple (3.5 delicate tight oscillations tapering at ends)
  'adhd-gamma': {
    primary:
      'M 7 13 C 8.5 10.6, 11.5 10.6, 13 13 C 14.5 17.6, 17.5 17.6, 19 13 C 20.5 7.4, 23.5 7.4, 25 13 C 26.5 18.8, 29.5 18.8, 31 13 C 32.5 7.6, 35.5 7.6, 37 13 C 38.5 17.2, 41.5 17.2, 43 13 C 44.5 10.8, 47.5 10.8, 49 13',
    secondary:
      'M 9.5 13 C 15.5 9.7, 22 16.3, 28 13 C 34 9.7, 40.5 16.3, 46.5 13',
  },
  // Wide, unhurried low-amplitude horizon swell (single gentle breath arc)
  relax: {
    primary:
      'M 7 14.5 C 16 14.5, 20.5 8.6, 28 8.6 C 35.5 8.6, 40 14.5, 49 14.5',
    secondary:
      'M 10 14.4 C 19 16.8, 37 16.8, 46 14.4',
  },
};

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

type TimerChipId = '25' | '50' | '90' | 'infinite';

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

export function SanctuaryView({
  config,
  telemetry,
  isPlaying,
  onTogglePlay,
  onSelectMode,
  onNextVariation,
  onSoundSourceChange,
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
}: SanctuaryViewProps) {
  const intensity = getIntensityLevel(config);
  const timerChip = getTimerChipValue(timerState);
  const isPomodoro = timerState.mode === 'pomodoro';
  const sessionArc = telemetry.sessionArc;
  const arcInflections = getArcInflections(timerState.totalSec);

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
  const anyAtmoOn = brownOn || rainOn || vinylOn;

  // Exact Adjacency Rule: Divider A only if Brown && Rain; Divider B only if Rain && Vinyl
  const showDividerBrownRain = brownOn && rainOn;
  const showDividerRainVinyl = rainOn && vinylOn;

  const handleTimerChip = (val: string | null) => {
    if (!val) return;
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

  const renderAtmoSliderCell = (key: AtmosphereKey, label: string, on: boolean) => {
    const level = config.noise[key];
    if (!on) {
      return <div className="min-h-[3rem]" aria-hidden="true" />;
    }
    return (
      <div className="min-h-[3rem] flex flex-col justify-center gap-1 px-1 sm:px-1.5 min-w-0">
        <div className="flex items-center justify-between gap-1">
          <span className="font-mono-tech text-[0.625rem] uppercase tracking-[0.08em] text-[var(--ink-faint)] truncate">
            {label}
          </span>
          <span className="font-mono-tech text-[0.6875rem] text-[var(--ink)] shrink-0">
            {Math.round(level * 100)}%
          </span>
        </div>
        <Slider
          value={Math.max(0.02, level)}
          min={0.02}
          max={1}
          step={0.01}
          onValueChange={(val) => {
            if (typeof val === 'number' && Number.isFinite(val)) {
              handleAtmosphereLevel(key, val);
            }
          }}
        >
          <SliderControl>
            <SliderTrack>
              <SliderIndicator />
              <SliderThumb aria-label={`${label} Atmosphere Level`} />
            </SliderTrack>
          </SliderControl>
        </Slider>
      </div>
    );
  };

  return (
    <main className="mx-auto w-full max-w-[820px] flex-1 px-4 sm:px-8 pt-6 sm:pt-9 pb-6 sm:pb-8 flex flex-col justify-between gap-6 sm:gap-8">
      {/* Top Focus Block */}
      <div className="flex flex-col gap-5 sm:gap-7">
        {/* 1. Organic Mode Signatures (4 bespoke Micro-Waves above Steady / Pulse / Lucid / Drift) + Whisper Cue */}
        <div className="flex flex-col items-center gap-2.5">
          <nav
            aria-label="Mental Mode"
            className="flex flex-nowrap sm:flex-wrap items-end justify-center gap-x-4 sm:gap-x-10"
          >
            {HERO_MODES.map((modeId) => {
              const active = config.mode === modeId;
              const meta = MODE_META[modeId];
              const wave = MODE_MICRO_WAVES[modeId];
              return (
                <button
                  key={modeId}
                  type="button"
                  aria-pressed={active}
                  data-active={active ? 'true' : 'false'}
                  data-playing={isPlaying ? 'true' : 'false'}
                  onClick={() => onSelectMode(modeId)}
                  className={`mode-sig-btn appearance-none flex flex-col items-center gap-1.5 px-1 py-0.5 cursor-pointer bg-transparent border-0 transition-colors ${
                    active
                      ? 'text-[var(--accent)] font-medium'
                      : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
                  }`}
                >
                  <svg
                    width="56"
                    height="26"
                    viewBox="0 0 56 26"
                    fill="none"
                    aria-hidden="true"
                    className="mode-microwave ink-multiply w-[46px] sm:w-[54px] h-[20px] sm:h-[24px] overflow-hidden shrink-0"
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
                  <span className="ink-multiply font-display text-[21px] sm:text-[25px] leading-none">
                    {meta.name}
                  </span>
                </button>
              );
            })}
          </nav>

          <p
            key={config.mode}
            className="font-display italic text-[14px] leading-snug text-center text-[var(--ink-faint)] m-0 animate-[sone-cue-fade_360ms_ease]"
          >
            {MODE_META[config.mode].cue}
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

        {/* 3. Centered Hero Play CTA + Symmetrical Editorial Session Timer */}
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

          {/* Symmetrical Editorial Timer Bar directly below */}
          <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-2.5 pt-1 max-w-full">
            <div className="flex items-center gap-2.5">
              {isPomodoro ? (
                <span
                  className={`font-mono-tech text-[0.6875rem] uppercase tracking-[0.1em] px-1.5 py-0.5 border rounded-[2px] ${
                    timerState.phase === 'work'
                      ? 'border-[var(--accent)] text-[var(--accent)] bg-[var(--accent-wash)]'
                      : 'border-[var(--ink-muted)] text-[var(--ink-muted)]'
                  }`}
                >
                  {timerState.phase === 'work' ? 'Work' : 'Break'}
                </span>
              ) : null}

              <span
                className="ink-multiply font-mono-tech text-xl tracking-tight text-[var(--ink)] min-w-[4.5rem] text-center"
                aria-live="off"
              >
                {timerState.formattedTime}
              </span>

              <div className="flex items-center gap-1.5">
                <Button
                  onClick={onTimerToggle}
                  aria-label={
                    timerState.isRunning ? 'Pause timer' : 'Start timer'
                  }
                  className={`h-7 px-2.5 text-xs ${
                    timerState.isRunning
                      ? 'border-[var(--accent)] text-[var(--accent)] bg-[var(--accent-wash)]'
                      : ''
                  }`}
                >
                  {timerState.isRunning ? 'Pause' : 'Start'}
                </Button>
                <Button
                  onClick={onTimerReset}
                  aria-label="Reset timer"
                  className="h-7 w-7 px-0"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </Button>
                {isPomodoro ? (
                  <Button
                    onClick={onSkipPhase}
                    aria-label="Skip Pomodoro phase"
                    title="Skip to next phase"
                    className="h-7 w-7 px-0"
                  >
                    <SkipForward className="h-3.5 w-3.5" />
                  </Button>
                ) : null}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <SegmentedControl
                value={timerChip}
                onValueChange={handleTimerChip}
                aria-label="Session Duration"
              >
                <SegmentedControlIndicator />
                <SegmentedControlItem value="25" className="h-7 px-2 text-xs">
                  25m
                </SegmentedControlItem>
                <SegmentedControlItem value="50" className="h-7 px-2 text-xs">
                  50m
                </SegmentedControlItem>
                <SegmentedControlItem value="90" className="h-7 px-2 text-xs">
                  90m
                </SegmentedControlItem>
                <SegmentedControlItem
                  value="infinite"
                  className="h-7 px-2 text-xs"
                >
                  ∞
                </SegmentedControlItem>
              </SegmentedControl>

              <button
                type="button"
                aria-pressed={isPomodoro}
                onClick={() =>
                  onTimerModeChange(isPomodoro ? 'countdown' : 'pomodoro')
                }
                className={`appearance-none h-7 px-2 font-mono-tech text-[0.7rem] border rounded-[2px] cursor-pointer transition-colors ${
                  isPomodoro
                    ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--paper)]'
                    : 'border-[var(--rule)] bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)] hover:border-[var(--ink)]'
                }`}
              >
                Pomodoro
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

        {/* 4. Quiet Controls Strip — Soundscape, Intensity, Atmosphere (with per-item sliders + smudge dividers), Volume */}
        <section
          aria-label="Soundscape Controls"
          className="flex flex-col gap-6"
        >
          {/* Row 1: Soundscape & Intensity */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-10 gap-y-5">
            <div className="flex flex-col gap-2">
              <span className="font-mono-tech text-[0.6875rem] uppercase tracking-[0.12em] text-[var(--ink-faint)]">
                Soundscape
              </span>
              <SegmentedControl<SoundSourceMode>
                value={config.music.source}
                onValueChange={(next) => {
                  if (next) onSoundSourceChange(next);
                }}
                aria-label="Soundscape"
                className="w-full grid grid-cols-3"
              >
                <SegmentedControlIndicator />
                <SegmentedControlItem value="ambient">
                  Ambient
                </SegmentedControlItem>
                <SegmentedControlItem value="hybrid">Hybrid</SegmentedControlItem>
                <SegmentedControlItem value="lofi">Lo-Fi</SegmentedControlItem>
              </SegmentedControl>
            </div>

            <div className="flex flex-col gap-2">
              <span className="font-mono-tech text-[0.6875rem] uppercase tracking-[0.12em] text-[var(--ink-faint)]">
                Intensity
              </span>
              <SegmentedControl<IntensityLevel>
                value={intensity}
                onValueChange={(next) => {
                  if (next) onIntensityChange(next);
                }}
                aria-label="Focus Intensity"
                className="w-full grid grid-cols-3"
              >
                <SegmentedControlIndicator />
                <SegmentedControlItem value="subtle">Subtle</SegmentedControlItem>
                <SegmentedControlItem value="balanced">
                  Balanced
                </SegmentedControlItem>
                <SegmentedControlItem value="strong">Strong</SegmentedControlItem>
              </SegmentedControl>
            </div>
          </div>

          {/* Row 2: Atmosphere (8 cols) + Volume (4 cols) */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-x-8 gap-y-5 items-start">
            {/* Atmosphere 3-column toggles + per-column sliders + conditional ink smudge dividers */}
            <div className="sm:col-span-8 flex flex-col gap-2.5">
              <span className="font-mono-tech text-[0.6875rem] uppercase tracking-[0.12em] text-[var(--ink-faint)]">
                Atmosphere
              </span>

              <div className="grid grid-cols-3 border border-[var(--rule)] rounded-[2px] overflow-hidden">
                {ATMOSPHERE_ITEMS.map((item, idx) => {
                  const active = config.noise[item.key] > 0.005;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        toggleAtmosphere(item.key, item.defaultLevel)
                      }
                      className={`appearance-none h-[1.875rem] font-mono-tech text-xs cursor-pointer transition-colors border-0 ${
                        idx > 0 ? 'border-l border-[var(--rule)]' : ''
                      } ${
                        active
                          ? 'bg-[var(--accent)] text-[var(--paper)]'
                          : 'bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-deep)]'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>

              {/* Per-Atmosphere Sliders Row (reserved height when any layer is active) */}
              {anyAtmoOn ? (
                <div
                  className="grid grid-cols-[1fr_10px_1fr_10px_1fr] sm:grid-cols-[1fr_14px_1fr_14px_1fr] items-center pt-0.5"
                  aria-label="Atmosphere Layer Levels"
                >
                  {renderAtmoSliderCell('brown', 'Brown', brownOn)}

                  {showDividerBrownRain ? (
                    <VerticalInkSmudgeDivider seedVariant={0} />
                  ) : (
                    <div aria-hidden="true" />
                  )}

                  {renderAtmoSliderCell('rain', 'Rain', rainOn)}

                  {showDividerRainVinyl ? (
                    <VerticalInkSmudgeDivider seedVariant={1} />
                  ) : (
                    <div aria-hidden="true" />
                  )}

                  {renderAtmoSliderCell('vinyl', 'Vinyl', vinylOn)}
                </div>
              ) : null}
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
              <div className="pt-0.5">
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
