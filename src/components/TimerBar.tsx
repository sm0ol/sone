import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  Share2,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { Button } from '@ui-sdk/react/button';
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control';
import { Separator } from '@ui-sdk/react/separator';
import {
  Slider,
  SliderControl,
  SliderIndicator,
  SliderThumb,
  SliderTrack,
} from '@ui-sdk/react/slider';
import type { TimerState } from '../hooks/useTimer';
import type { CelestialState } from '../lighting/celestial';
import type { TimerMode } from '../types/audio';
import { CelestialControl } from './CelestialControl';
import { TaperedRule } from './CottonPaperCanvas';
import { SoneMark } from './SoneMark';

export type SoneViewMode = 'sanctuary' | 'lab';

interface SoneHeaderProps {
  isPlaying: boolean;
  viewMode: SoneViewMode;
  onViewModeChange: (mode: SoneViewMode) => void;
  presetCount: number;
  onOpenVault: () => void;
  onShareUrl: () => void;
  shareCopied: boolean;
  showExtendedControls?: boolean;
  celestial: CelestialState;
  liveClock: boolean;
  onLiveClockChange: (live: boolean) => void;
  onMinutesChange: (minutes: number) => void;
  pipSupported?: boolean;
  pipOpen?: boolean;
  onTogglePiP?: () => void;
}

export function SoneHeader({
  isPlaying,
  viewMode,
  onViewModeChange,
  presetCount,
  onOpenVault,
  onShareUrl,
  shareCopied,
  showExtendedControls = true,
  celestial,
  liveClock,
  onLiveClockChange,
  onMinutesChange,
  pipSupported = false,
  pipOpen = false,
  onTogglePiP,
}: SoneHeaderProps) {
  const headerRef = useRef<HTMLElement | null>(null);
  const [isScrolledPast, setIsScrolledPast] = useState(false);

  useEffect(() => {
    const headerEl = headerRef.current;
    if (!headerEl) return;

    const updateScrolledPast = () => {
      const rect = headerEl.getBoundingClientRect();
      setIsScrolledPast(rect.bottom <= 4);
    };

    updateScrolledPast();

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (!entry) return;
          setIsScrolledPast(
            !entry.isIntersecting && entry.boundingClientRect.bottom <= 4,
          );
        },
        { threshold: 0 },
      );
      observer.observe(headerEl);
    }

    window.addEventListener('scroll', updateScrolledPast, { passive: true });
    window.addEventListener('resize', updateScrolledPast, { passive: true });

    return () => {
      observer?.disconnect();
      window.removeEventListener('scroll', updateScrolledPast);
      window.removeEventListener('resize', updateScrolledPast);
    };
  }, []);

  const maxWidthClass =
    viewMode === 'sanctuary' ? 'max-w-[820px]' : 'max-w-[1320px]';

  return (
    <>
      <header ref={headerRef} className="w-full relative z-20">
        <div
          className={`mx-auto w-full px-4 sm:px-8 py-3.5 sm:py-4 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 ${maxWidthClass}`}
        >
          <SoneMark isPlaying={isPlaying} />

          <div className="flex items-center gap-2.5 sm:gap-3">
            {showExtendedControls ? (
              <>
                <SegmentedControl<SoneViewMode>
                  value={viewMode}
                  onValueChange={(next) => {
                    if (next) onViewModeChange(next);
                  }}
                  aria-label="Workspace View"
                >
                  <SegmentedControlIndicator />
                  <SegmentedControlItem
                    value="sanctuary"
                    className="h-7 px-3 text-xs"
                  >
                    Sanctuary
                  </SegmentedControlItem>
                  <SegmentedControlItem
                    value="lab"
                    className="h-7 px-3 text-xs"
                  >
                    Lab
                  </SegmentedControlItem>
                </SegmentedControl>

                <Button
                  onClick={onOpenVault}
                  aria-label="Open Library, Saved Mixes and Focus Ledger"
                  className="h-7 px-2.5 text-xs gap-1.5 whitespace-nowrap"
                >
                  <span>Library</span>
                  <span className="font-mono-tech text-[0.6875rem] text-[var(--ink-muted)]">
                    ({presetCount})
                  </span>
                </Button>

                <button
                  type="button"
                  onClick={onShareUrl}
                  aria-label="Copy shareable mix URL"
                  className="inline-flex items-center gap-1.5 h-7 px-2 font-mono-tech text-xs text-[var(--ink-muted)] hover:text-[var(--ink)] bg-transparent border border-transparent hover:border-[var(--rule)] rounded-[2px] cursor-pointer transition-colors whitespace-nowrap"
                >
                  {shareCopied ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-[var(--accent)]" />
                      <span className="text-[var(--accent)]">Copied</span>
                    </>
                  ) : (
                    <>
                      <Share2 className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">Share</span>
                    </>
                  )}
                </button>
              </>
            ) : null}

            <CelestialControl
              celestial={celestial}
              liveClock={liveClock}
              onLiveClockChange={onLiveClockChange}
              onMinutesChange={onMinutesChange}
            />

            {pipSupported && onTogglePiP ? (
              <button
                type="button"
                onClick={onTogglePiP}
                aria-label="Toggle Floating Mini-Slip"
                aria-pressed={pipOpen}
                title="Floating Mini-Slip"
                className={`appearance-none inline-flex items-center justify-center h-7 w-7 rounded-[2px] border bg-transparent cursor-pointer transition-colors ${
                  pipOpen
                    ? 'border-[var(--accent)] text-[var(--accent)] bg-[var(--accent-wash)]'
                    : 'border-transparent text-[var(--ink-faint)] hover:text-[var(--ink)] hover:border-[var(--rule)]'
                }`}
              >
                <PictureInPicture2
                  className="h-3.5 w-3.5"
                  strokeWidth={1.35}
                  aria-hidden="true"
                />
              </button>
            ) : null}
          </div>
        </div>

        <div className={`mx-auto w-full px-4 sm:px-8 ${maxWidthClass}`}>
          <TaperedRule />
        </div>
      </header>

      {/* Scroll-pinned floating minimal Sone mark (left) + clickable Sun/Moon (right): zero bar, zero blur, zero box */}
      <div
        aria-hidden={!isScrolledPast}
        className="fixed left-0 right-0 z-30 pointer-events-none"
        style={{ top: 'calc(env(safe-area-inset-top, 0px) + 10px)' }}
      >
        <div
          className={`mx-auto w-full px-4 sm:px-8 flex items-center justify-between transition-all duration-300 ease-out ${maxWidthClass} ${
            isScrolledPast
              ? 'opacity-100 translate-y-0'
              : 'opacity-0 -translate-y-1.5'
          }`}
        >
          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            aria-label="Scroll to top"
            title="Scroll to top"
            tabIndex={isScrolledPast ? 0 : -1}
            disabled={!isScrolledPast}
            className={`appearance-none inline-flex items-center justify-center w-9 h-9 bg-transparent border-0 cursor-pointer ${
              isScrolledPast ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
          >
            <SoneMark isPlaying={isPlaying} compact />
          </button>

          <div
            className={
              isScrolledPast ? 'pointer-events-auto' : 'pointer-events-none'
            }
          >
            <CelestialControl
              compact
              disabled={!isScrolledPast}
              celestial={celestial}
              liveClock={liveClock}
              onLiveClockChange={onLiveClockChange}
              onMinutesChange={onMinutesChange}
            />
          </div>
        </div>
      </div>
    </>
  );
}

interface TimerBarProps {
  isPlaying: boolean;
  onTogglePlay: () => void;
  masterVolume: number;
  onMasterVolumeChange: (volume: number) => void;
  timerState: TimerState;
  onTimerModeChange: (mode: TimerMode) => void;
  onDurationChange: (minutes: number) => void;
  onTimerToggle: () => void;
  onTimerReset: () => void;
  onSkipPhase: () => void;
  autoRelaxOnBreak: boolean;
  onToggleAutoRelax: () => void;
}

const DURATION_CHIPS = [15, 25, 45, 60] as const;

export function TimerBar({
  isPlaying,
  onTogglePlay,
  masterVolume,
  onMasterVolumeChange,
  timerState,
  onTimerModeChange,
  onDurationChange,
  onTimerToggle,
  onTimerReset,
  onSkipPhase,
  autoRelaxOnBreak,
  onToggleAutoRelax,
}: TimerBarProps) {
  const progressPct = Math.round(timerState.progress * 100);

  return (
    <section
      aria-label="Lab Transport and Session Timer"
      className="mx-auto w-full max-w-[1320px] px-5 sm:px-8 pt-4"
    >
      <div className="paper-module px-4 py-3 flex flex-col gap-2.5">
        <div className="flex flex-wrap xl:flex-nowrap items-center justify-between gap-3">
          {/* Left: Circular Transport + Master Volume */}
          <div className="flex items-center gap-3.5 shrink-0">
            <button
              type="button"
              onClick={onTogglePlay}
              data-playing={isPlaying ? 'true' : 'false'}
              aria-label={isPlaying ? 'Pause audio engine' : 'Start audio engine'}
              className="btn-circle-transport !w-10 !h-10 shrink-0"
            >
              {isPlaying ? (
                <Pause className="h-3.5 w-3.5 fill-current" />
              ) : (
                <Play className="h-3.5 w-3.5 fill-current translate-x-[1px]" />
              )}
            </button>

            <div className="flex flex-col leading-tight">
              <span className="font-mono-tech text-xs text-[var(--ink)]">
                {isPlaying ? 'Playing' : 'Paused'}
              </span>
              <span className="font-mono-tech text-[0.65rem] text-[var(--ink-faint)]">
                [Space]
              </span>
            </div>

            <Separator
              decorative
              orientation="vertical"
              className="hidden sm:block h-6 w-px bg-[var(--rule)]"
            />

            {/* Master Volume */}
            <div className="hidden sm:flex items-center gap-2 w-32">
              <button
                type="button"
                onClick={() =>
                  onMasterVolumeChange(masterVolume > 0.01 ? 0 : 0.78)
                }
                aria-label={
                  masterVolume > 0.01
                    ? 'Mute master volume'
                    : 'Unmute master volume'
                }
                className="text-[var(--ink-muted)] hover:text-[var(--ink)] bg-transparent border-0 p-0 cursor-pointer shrink-0"
              >
                {masterVolume <= 0.01 ? (
                  <VolumeX className="h-3.5 w-3.5 text-[var(--rust)]" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5" />
                )}
              </button>
              <Slider
                value={masterVolume}
                min={0}
                max={1}
                step={0.01}
                onValueChange={(val) => {
                  if (typeof val === 'number' && Number.isFinite(val)) {
                    onMasterVolumeChange(val);
                  }
                }}
                className="flex-1"
              >
                <SliderControl>
                  <SliderTrack>
                    <SliderIndicator />
                    <SliderThumb aria-label="Master Volume" />
                  </SliderTrack>
                </SliderControl>
              </Slider>
              <span className="font-mono-tech text-[0.7rem] text-[var(--ink-muted)] w-8 text-right shrink-0">
                {Math.round(masterVolume * 100)}%
              </span>
            </div>
          </div>

          {/* Right: Session Timer Strip */}
          <div className="flex flex-wrap xl:flex-nowrap items-center justify-between xl:justify-end gap-2.5 w-full xl:w-auto">
            <div className="flex items-center gap-2 shrink-0">
              {timerState.mode === 'pomodoro' ? (
                <span
                  className={`rounded-[2px] px-1.5 py-0.5 font-mono-tech text-[0.65rem] uppercase tracking-[0.08em] border whitespace-nowrap ${
                    timerState.phase === 'work'
                      ? 'bg-[var(--accent-wash)] text-[var(--accent)] border-[var(--accent)]/40'
                      : 'bg-[var(--paper-deep)] text-[var(--ink-muted)] border-[var(--rule)]'
                  }`}
                >
                  {timerState.phase === 'work' ? 'Work' : 'Break'}
                  {timerState.completedCycles > 0
                    ? ` #${timerState.completedCycles + 1}`
                    : ''}
                </span>
              ) : null}

              <span
                className="font-mono-tech text-lg font-bold tracking-tight text-[var(--ink)] min-w-[4rem] text-center"
                aria-live="off"
              >
                {timerState.formattedTime}
              </span>

              <div className="flex items-center gap-1">
                <Button
                  onClick={onTimerToggle}
                  aria-label={
                    timerState.isRunning
                      ? 'Pause session timer'
                      : 'Start session timer'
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
                  aria-label="Reset session timer"
                  className="h-7 w-7 px-0"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </Button>
                {timerState.mode === 'pomodoro' ? (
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

            <Separator
              decorative
              orientation="vertical"
              className="hidden sm:block h-5 w-px bg-[var(--rule)] shrink-0"
            />

            <div className="flex flex-wrap xl:flex-nowrap items-center gap-2">
              <SegmentedControl<TimerMode>
                value={timerState.mode}
                onValueChange={(nextMode) => {
                  if (nextMode) onTimerModeChange(nextMode);
                }}
                aria-label="Timer Mode"
              >
                <SegmentedControlIndicator />
                <SegmentedControlItem
                  value="countdown"
                  className="h-6 px-2 text-[0.7rem]"
                >
                  Timer
                </SegmentedControlItem>
                <SegmentedControlItem
                  value="pomodoro"
                  className="h-6 px-2 text-[0.7rem]"
                >
                  Pomodoro
                </SegmentedControlItem>
                <SegmentedControlItem
                  value="infinite"
                  className="h-6 px-2 text-[0.7rem]"
                >
                  Infinite
                </SegmentedControlItem>
              </SegmentedControl>

              {timerState.mode !== 'infinite' ? (
                <div className="flex items-center gap-1 shrink-0">
                  {DURATION_CHIPS.map((mins) => {
                    const selected = timerState.durationMinutes === mins;
                    return (
                      <button
                        key={mins}
                        type="button"
                        onClick={() => onDurationChange(mins)}
                        className={`rounded-[2px] px-1.5 py-0.5 font-mono-tech text-[0.6875rem] transition-colors cursor-pointer border ${
                          selected
                            ? 'border-[var(--accent)] bg-[var(--accent-wash)] text-[var(--accent)] font-bold'
                            : 'border-[var(--rule)] bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)] hover:border-[var(--ink)]'
                        }`}
                      >
                        {mins}m
                      </button>
                    );
                  })}
                </div>
              ) : null}

              {timerState.mode === 'pomodoro' ? (
                <button
                  type="button"
                  onClick={onToggleAutoRelax}
                  title="Automatically shift audio to Drift mode during Pomodoro breaks"
                  className={`rounded-[2px] px-2 py-0.5 font-mono-tech text-[0.65rem] border whitespace-nowrap transition-colors cursor-pointer ${
                    autoRelaxOnBreak
                      ? 'border-[var(--accent)] bg-[var(--accent-wash)] text-[var(--accent)]'
                      : 'border-[var(--rule)] bg-transparent text-[var(--ink-faint)]'
                  }`}
                >
                  Break→Drift {autoRelaxOnBreak ? 'On' : 'Off'}
                </button>
              ) : null}
            </div>
          </div>
        </div>

        {/* Mobile Volume Row */}
        <div className="flex sm:hidden items-center gap-2.5 pt-1 border-t border-[var(--rule)]">
          <Volume2 className="h-3.5 w-3.5 text-[var(--ink-muted)] shrink-0" />
          <Slider
            value={masterVolume}
            min={0}
            max={1}
            step={0.01}
            onValueChange={(val) => {
              if (typeof val === 'number' && Number.isFinite(val)) {
                onMasterVolumeChange(val);
              }
            }}
            className="flex-1"
          >
            <SliderControl>
              <SliderTrack>
                <SliderIndicator />
                <SliderThumb aria-label="Master Volume" />
              </SliderTrack>
            </SliderControl>
          </Slider>
          <span className="font-mono-tech text-[0.7rem] text-[var(--ink-muted)] w-8 text-right">
            {Math.round(masterVolume * 100)}%
          </span>
        </div>

        {/* Hairline Timer Progress Rail */}
        {timerState.mode !== 'infinite' ? (
          <div className="h-[1px] w-full bg-[var(--rule)] overflow-hidden">
            <div
              className="h-full bg-[var(--accent)] transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        ) : null}
      </div>
    </section>
  );
}
