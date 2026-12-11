import type { AudioMixConfig, AudioTelemetry } from '../types/audio';
import { BinauralVisualizer } from './BinauralVisualizer';

interface CompactCapillaryWaveProps {
  config: AudioMixConfig;
  telemetry: AudioTelemetry;
  isPlaying: boolean;
  className?: string;
  amplitudeScale?: number;
  bleedScale?: number;
  interactive?: boolean;
  onTogglePlay?: () => void;
}

/** Thin wrapper delegating compact Embed / PiP capillary waves to the unified BinauralVisualizer renderer. */
export function CompactCapillaryWave({
  config,
  telemetry,
  isPlaying,
  className = '',
  amplitudeScale = 0.24,
  bleedScale = 0.72,
  interactive = true,
  onTogglePlay,
}: CompactCapillaryWaveProps) {
  return (
    <BinauralVisualizer
      config={config}
      telemetry={telemetry}
      isPlaying={isPlaying}
      variant="compact"
      className={className}
      amplitudeScale={amplitudeScale}
      bleedScale={bleedScale}
      interactive={interactive}
      onTogglePlay={onTogglePlay}
    />
  );
}
