import { Pause, Play } from 'lucide-react';
import type { TimerState } from '../hooks/useTimer';
import type { CelestialState } from '../lighting/celestial';
import { MODE_META, type AudioMixConfig, type AudioTelemetry } from '../types/audio';
import { CompactCapillaryWave } from './CompactCapillaryWave';

interface MiniSlipPiPProps {
  config: AudioMixConfig;
  telemetry: AudioTelemetry;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onNextVariation: () => void;
  timerState: TimerState;
  onTimerToggle: () => void;
  celestial: CelestialState;
}

/**
 * Compact 364x116px cotton-paper Floating Mini-Slip rendered inside Document PiP.
 * Transparent root lets the live circadian lighting & procedural cotton rag fibers
 * copied onto pipWindow.document.body shine through without double-applying washes.
 */
export function MiniSlipPiP({
  config,
  telemetry,
  isPlaying,
  onTogglePlay,
  onNextVariation,
  timerState,
  onTimerToggle,
}: MiniSlipPiPProps) {
  const isPureMode = config.mode === 'pure';
  const isTimed = timerState.mode !== 'infinite';
  const modeName = MODE_META[config.mode].name;

  return (
    <div
      className="relative w-full h-full min-h-[110px] px-4 py-3 flex items-center justify-between gap-2.5 bg-transparent text-[var(--ink)] select-none"
      style={{ colorScheme: 'only light' }}
    >
      {/* Left: 40px concentric Play/Pause seal + hand-inked >> Skip (hidden in Pure mode) */}
      <div className="relative z-10 flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onTogglePlay}
          aria-label={isPlaying ? 'Pause' : 'Play'}
          style={{
            appearance: 'none',
            WebkitAppearance: 'none',
            forcedColorAdjust: 'none',
          }}
          className={`sone-tactile relative inline-flex items-center justify-center w-10 h-10 rounded-full shrink-0 bg-transparent border cursor-pointer transition-colors ${
            isPlaying
              ? 'border-[var(--accent)]/70 text-[var(--accent)]'
              : 'border-[var(--rule-strong)] text-[var(--ink)] hover:border-[var(--accent)]/60 hover:text-[var(--accent)]'
          }`}
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-[3.5px] rounded-full border border-dashed border-[var(--accent)]/35"
          />
          {isPlaying ? (
            <Pause className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
          ) : (
            <Play
              className="h-3.5 w-3.5 fill-current translate-x-[1px]"
              aria-hidden="true"
            />
          )}
        </button>

        {!isPureMode ? (
          <button
            type="button"
            onClick={onNextVariation}
            disabled={!isPlaying}
            aria-label="Next variation"
            title="Next variation"
            style={{
              appearance: 'none',
              WebkitAppearance: 'none',
            }}
            className={`sone-tactile ink-multiply inline-flex items-center justify-center w-7 h-7 rounded-full border-0 bg-transparent text-[var(--ink-muted)] hover:text-[var(--accent)] cursor-pointer transition-opacity duration-300 ${
              isPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'
            }`}
          >
            <svg
              viewBox="0 0 28 24"
              className="h-4 w-5 overflow-visible"
              fill="currentColor"
              aria-hidden="true"
            >
              <g filter="url(#ink-bleed)">
                <path
                  d="M 4.2 5.4 C 6.8 7.5 10.6 9.8 13.6 11.9 C 10.7 14.3 7.1 16.7 4.4 18.8 C 4.9 14.6 4.8 9.6 4.2 5.4 Z"
                  opacity="0.22"
                />
                <path
                  d="M 13.8 5.2 C 16.6 7.4 20.5 9.9 23.8 12.1 C 20.4 14.4 16.8 16.8 14.0 18.9 C 14.5 14.7 14.4 9.4 13.8 5.2 Z"
                  opacity="0.22"
                />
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

      {/* Center: Full capillary-bleed Sanctuary sine wave floating across cotton rag paper */}
      <div className="relative z-10 flex-1 min-w-0 flex items-center overflow-visible">
        <CompactCapillaryWave
          config={config}
          telemetry={telemetry}
          isPlaying={isPlaying}
          amplitudeScale={0.24}
          bleedScale={0.9}
          interactive={false}
          className="pointer-events-none w-full h-[76px] -my-3 block"
        />
      </div>

      {/* Right: Active mode name + quiet timer readout (∞ when untimed, clickable MM:SS when timed) */}
      <div className="relative z-10 flex flex-col items-end gap-1 shrink-0">
        <span className="ink-multiply font-display text-[15px] leading-none text-[var(--accent)]">
          {modeName}
        </span>

        {isTimed ? (
          <button
            type="button"
            onClick={onTimerToggle}
            title="Click to hold or resume timer"
            aria-label={timerState.isRunning ? 'Hold timer' : 'Resume timer'}
            style={{
              appearance: 'none',
              WebkitAppearance: 'none',
            }}
            className="sone-tactile inline-flex items-center gap-1.5 px-1 py-0.5 rounded-[2px] border-0 bg-transparent cursor-pointer transition-colors hover:bg-[var(--accent-wash)]"
          >
            <span
              aria-hidden="true"
              className={`w-[5px] h-[5px] rounded-full shrink-0 transition-colors duration-300 ${
                timerState.isRunning
                  ? timerState.mode === 'pomodoro' && timerState.phase === 'work'
                    ? 'bg-[var(--vermilion)]'
                    : 'bg-[var(--accent)]'
                  : 'bg-[var(--ink-faint)] opacity-60'
              }`}
            />
            <span
              className={`font-mono-tech text-[13px] leading-none tracking-tight ${
                timerState.isRunning
                  ? 'text-[var(--ink)] font-bold'
                  : 'text-[var(--ink-muted)]'
              }`}
            >
              {timerState.formattedTime}
            </span>
          </button>
        ) : (
          <span
            aria-label="Continuous playback"
            className="font-mono-tech text-[12px] leading-none text-[var(--ink-faint)]"
          >
            ∞
          </span>
        )}
      </div>
    </div>
  );
}
