import { Pause, Play } from 'lucide-react';
import type { TimerState } from '../hooks/useTimer';
import type { CelestialBeam, CelestialState } from '../lighting/celestial';
import type { AudioMixConfig, AudioTelemetry } from '../types/audio';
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

function PiPCelestialWash({ beam }: { beam: CelestialBeam }) {
  if (beam.weight <= 0.002) return null;
  const xPct = (beam.lightX * 100).toFixed(1);
  const yPct = (beam.lightY * 100).toFixed(1);
  const angleDeg = beam.lightAngleDeg.toFixed(1);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0"
      style={{
        backgroundImage: [
          `radial-gradient(ellipse 95% 110% at ${xPct}% ${yPct}%, ${beam.glowRgba} 0%, ${beam.glowSecondaryRgba} 46%, transparent 78%)`,
          `linear-gradient(${angleDeg}deg, ${beam.diagonalLitRgba} 0%, transparent 50%, ${beam.penumbraRgba} 100%)`,
        ].join(', '),
      }}
    />
  );
}

/**
 * Compact 364x116px cotton-paper Floating Mini-Slip rendered inside Document PiP.
 * Transparent root lets the live procedural cotton rag fibers on pipWindow.document.body
 * shine through, layered with live circadian lighting, Sanctuary's frozen-line capillary
 * ink bleed wave, 40px circular Play/Pause + >> skip, and clickable tabular timer digits.
 */
export function MiniSlipPiP({
  config,
  telemetry,
  isPlaying,
  onTogglePlay,
  onNextVariation,
  timerState,
  onTimerToggle,
  celestial,
}: MiniSlipPiPProps) {
  return (
    <div
      className="relative w-full h-full min-h-[110px] px-4 py-3 flex items-center justify-between gap-2.5 bg-transparent text-[var(--ink)] select-none"
      style={{ colorScheme: 'only light' }}
    >
      {/* Live circadian lighting wash layered over pipWindow.document.body cotton fibers */}
      <PiPCelestialWash beam={celestial.moonBeam} />
      <PiPCelestialWash beam={celestial.sunBeam} />

      {/* Left: Crisp 40px circular Play/Pause + hand-inked >> Skip */}
      <div className="relative z-10 flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onTogglePlay}
          aria-label={isPlaying ? 'Pause' : 'Play'}
          style={{
            appearance: 'none',
            WebkitAppearance: 'none',
            forcedColorAdjust: 'none',
            backgroundColor: isPlaying ? 'var(--accent)' : 'var(--ink)',
            color: 'var(--paper)',
          }}
          className="inline-flex items-center justify-center w-10 h-10 rounded-full border-0 cursor-pointer transition-colors duration-500"
        >
          {isPlaying ? (
            <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
          ) : (
            <Play
              className="h-4 w-4 fill-current translate-x-[1px]"
              aria-hidden="true"
            />
          )}
        </button>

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
          className={`ink-multiply inline-flex items-center justify-center w-7 h-7 rounded-full border-0 bg-transparent text-[var(--ink-muted)] hover:text-[var(--accent)] cursor-pointer transition-opacity duration-500 ${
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
      </div>

      {/* Center: Full capillary-bleed Sanctuary sine wave floating across cotton rag paper */}
      <div className="relative z-10 flex-1 min-w-0 flex items-center overflow-visible">
        <CompactCapillaryWave
          config={config}
          telemetry={telemetry}
          isPlaying={isPlaying}
          amplitudeScale={0.24}
          bleedScale={1.0}
          className="sanctuary-wave-mask ink-multiply pointer-events-none w-full h-[84px] -my-4 block"
        />
      </div>

      {/* Right: Quiet clickable tabular MM:SS timer readout with 5px ink pip */}
      <button
        type="button"
        onClick={onTimerToggle}
        title="Click to start or pause timer"
        aria-label={timerState.isRunning ? 'Pause timer' : 'Start timer'}
        style={{
          appearance: 'none',
          WebkitAppearance: 'none',
        }}
        className="relative z-10 inline-flex items-center gap-2 shrink-0 px-1.5 py-1 rounded-[2px] border-0 bg-transparent cursor-pointer transition-colors hover:bg-[var(--accent-wash)]"
      >
        <span
          aria-hidden="true"
          className={`w-[5px] h-[5px] rounded-full shrink-0 transition-colors duration-500 ${
            timerState.isRunning
              ? 'bg-[var(--accent)]'
              : 'bg-[var(--ink-faint)] opacity-60'
          }`}
        />
        <span
          className={`font-mono-tech text-[15px] leading-none tracking-tight ${
            timerState.isRunning
              ? 'text-[var(--ink)] font-bold'
              : 'text-[var(--ink-muted)]'
          }`}
        >
          {timerState.formattedTime}
        </span>
      </button>
    </div>
  );
}
