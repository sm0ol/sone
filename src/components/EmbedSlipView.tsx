import { useRef, type CSSProperties, type MouseEvent } from 'react';
import { Pause, Play } from 'lucide-react';
import type { TimerState } from '../hooks/useTimer';
import {
  ATMOSPHERE_CATALOG,
  MODE_META,
  type AudioMixConfig,
  type AudioTelemetry,
  type MentalMode,
  type NoiseMixerConfig,
} from '../types/audio';
import { CompactCapillaryWave } from './CompactCapillaryWave';

export interface EmbedSlipViewProps {
  config: AudioMixConfig;
  telemetry: AudioTelemetry;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onSelectMode: (mode: MentalMode) => void;
  onMasterVolumeChange: (volume: number) => void;
  onNoiseChange: (patch: Partial<NoiseMixerConfig>) => void;
  timerState: TimerState;
  onTimerToggle: () => void;
  onCycleTimerPreset: () => void;
}

const EMBED_MODES: readonly MentalMode[] = [
  'pure',
  'relax',
  'focus',
  'adhd-beta',
  'adhd-gamma',
];

/**
 * Compact Notion Study Slip embed view (sone.audio/embed).
 * Renders transparently over Sone's live CottonPaperCanvas and circadian lighting,
 * pairing a 44px concentric Play/Pause seal, 5-mode display selector, WebAudio
 * capillary sine wave, tabular timer cycler, and an adaptive tall-embed shelf.
 */
export function EmbedSlipView({
  config,
  telemetry,
  isPlaying,
  onTogglePlay,
  onSelectMode,
  onMasterVolumeChange,
  onNoiseChange,
  timerState,
  onTimerToggle,
  onCycleTimerPreset,
}: EmbedSlipViewProps) {
  const lastBrownRef = useRef(
    config.noise.brown > 0.01
      ? config.noise.brown
      : ATMOSPHERE_CATALOG.brown.defaultLevel,
  );
  const lastRainRef = useRef(
    config.noise.rain > 0.01
      ? config.noise.rain
      : ATMOSPHERE_CATALOG.rain.defaultLevel,
  );

  if (config.noise.brown > 0.01) lastBrownRef.current = config.noise.brown;
  if (config.noise.rain > 0.01) lastRainRef.current = config.noise.rain;

  const handleTimerClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (event.shiftKey && timerState.mode !== 'infinite') {
      onTimerToggle();
      return;
    }
    onCycleTimerPreset();
  };

  const timerReadout =
    timerState.mode === 'infinite' ? '∞' : timerState.formattedTime;
  const brownActive = config.noise.brown > 0.01;
  const rainActive = config.noise.rain > 0.01;
  const volumePct = Math.round(config.masterVolume * 100);

  return (
    <div className="relative z-10 w-full min-h-[100svh] flex flex-col justify-center px-4 sm:px-5 py-3 bg-transparent text-[var(--ink)] select-none">
      {/* Primary horizontal slip row */}
      <div className="grid grid-cols-[auto_1fr_auto] items-center gap-4 w-full max-w-[760px] mx-auto">
        {/* Left: 44x44 circular Play/Pause concentric seal */}
        <button
          type="button"
          onClick={onTogglePlay}
          aria-label={isPlaying ? 'Pause' : 'Play'}
          style={{
            appearance: 'none',
            WebkitAppearance: 'none',
            forcedColorAdjust: 'none',
          }}
          className={`sone-tactile relative inline-flex items-center justify-center w-11 h-11 rounded-full shrink-0 bg-transparent border cursor-pointer ${
            isPlaying
              ? 'border-[var(--accent)]/70 text-[var(--accent)]'
              : 'border-[var(--rule-strong)] text-[var(--ink)] hover:border-[var(--accent)]/60 hover:text-[var(--accent)]'
          }`}
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-[4px] rounded-full border border-dashed border-[var(--accent)]/35"
          />
          {isPlaying ? (
            <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
          ) : (
            <Play
              className="h-4 w-4 fill-current translate-x-[1px]"
              aria-hidden="true"
            />
          )}
        </button>

        {/* Center: 5-mode editorial selector + live capillary sine wave */}
        <div className="min-w-0 flex flex-col gap-1">
          <div
            role="group"
            aria-label="Mental mode"
            className="relative z-10 flex flex-wrap items-baseline gap-x-3.5 gap-y-0.5"
          >
            {EMBED_MODES.map((modeId) => {
              const active = config.mode === modeId;
              return (
                <button
                  key={modeId}
                  type="button"
                  onClick={() => onSelectMode(modeId)}
                  aria-pressed={active}
                  style={{
                    appearance: 'none',
                    WebkitAppearance: 'none',
                  }}
                  className={`sone-tactile font-display text-[0.98rem] sm:text-[1.05rem] leading-tight bg-transparent border-0 border-b pb-0.5 px-0 cursor-pointer transition-colors ${
                    active
                      ? 'text-[var(--accent)] border-[var(--accent)]'
                      : 'text-[var(--ink-muted)] border-transparent hover:text-[var(--ink)]'
                  }`}
                >
                  {MODE_META[modeId].name}
                </button>
              );
            })}
          </div>

          <CompactCapillaryWave
            config={config}
            telemetry={telemetry}
            isPlaying={isPlaying}
            amplitudeScale={0.23}
            bleedScale={0.68}
            interactive
            onTogglePlay={onTogglePlay}
            className="w-full h-[38px] block"
          />
        </div>

        {/* Right: Tabular timer preset cycler + quiet attribution */}
        <div className="flex flex-col items-end gap-1 shrink-0">
          <button
            type="button"
            onClick={handleTimerClick}
            title="Click to cycle timer (∞, 25m, 50m, 90m)"
            aria-label={`Timer ${timerReadout}. Click to cycle timer presets.`}
            style={{
              appearance: 'none',
              WebkitAppearance: 'none',
            }}
            className="sone-tactile font-mono-tech text-xs sm:text-[0.82rem] leading-none text-[var(--ink)] hover:text-[var(--accent)] disabled:text-[var(--ink-faint)] disabled:cursor-default bg-transparent border-0 p-0 cursor-pointer transition-colors"
          >
            {timerReadout}
          </button>

          <a
            href="https://sone.audio"
            target="_blank"
            rel="noopener noreferrer"
            className="font-mono-tech text-[0.65rem] leading-none tracking-[0.08em] text-[var(--ink-faint)] hover:text-[var(--ink)] transition-colors"
          >
            sone.audio
          </a>
        </div>
      </div>

      {/* Adaptive tall-embed secondary shelf (visible when iframe height >= 155px) */}
      <div className="hidden [@media(min-height:155px)]:flex border-t border-[var(--rule)] mt-3 pt-2.5 w-full max-w-[760px] mx-auto items-center justify-between gap-4">
        <div
          role="group"
          aria-label="Atmosphere layers"
          className="flex items-center gap-4 shrink-0"
        >
          <button
            type="button"
            onClick={() =>
              onNoiseChange({
                brown: brownActive ? 0 : lastBrownRef.current,
              })
            }
            aria-pressed={brownActive}
            style={{
              appearance: 'none',
              WebkitAppearance: 'none',
            }}
            className={`sone-tactile font-mono-tech text-[0.7rem] leading-none bg-transparent border-0 border-b pb-0.5 px-0 cursor-pointer transition-colors ${
              brownActive
                ? 'text-[var(--accent)] border-[var(--accent)]'
                : 'text-[var(--ink-muted)] border-transparent hover:text-[var(--ink)]'
            }`}
          >
            Brown
          </button>

          <button
            type="button"
            onClick={() =>
              onNoiseChange({
                rain: rainActive ? 0 : lastRainRef.current,
              })
            }
            aria-pressed={rainActive}
            style={{
              appearance: 'none',
              WebkitAppearance: 'none',
            }}
            className={`sone-tactile font-mono-tech text-[0.7rem] leading-none bg-transparent border-0 border-b pb-0.5 px-0 cursor-pointer transition-colors ${
              rainActive
                ? 'text-[var(--accent)] border-[var(--accent)]'
                : 'text-[var(--ink-muted)] border-transparent hover:text-[var(--ink)]'
            }`}
          >
            Rain
          </button>
        </div>

        <div className="flex items-center gap-2.5 min-w-0">
          <span className="font-mono-tech text-[0.7rem] leading-none text-[var(--ink-muted)] shrink-0">
            Volume
          </span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={config.masterVolume}
            onChange={(event) =>
              onMasterVolumeChange(Number(event.target.value))
            }
            aria-label="Volume"
            style={{ '--lab-fill': `${volumePct}%` } as CSSProperties}
            className="lab-ink-range w-24 sm:w-32"
          />
          <span className="font-mono-tech text-[0.7rem] leading-none text-[var(--ink-muted)] w-8 text-right shrink-0">
            {volumePct}%
          </span>
        </div>
      </div>
    </div>
  );
}
