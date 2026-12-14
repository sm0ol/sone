import { ATMOSPHERE_CATALOG, type AtmosphereKey, type AudioMixConfig, type NoiseMixerConfig } from '../types/audio';
import { VerticalInkFader } from './VerticalInkFader';

interface HomeSoundsProps {
  config: AudioMixConfig;
  selected: readonly AtmosphereKey[];
  onChange: (patch: Partial<NoiseMixerConfig>) => void;
}

export function HomeSounds({ config, selected, onChange }: HomeSoundsProps) {
  if (!selected.length) {
    return <p className="font-display text-center italic text-[var(--ink-muted)]">Add sounds in the Lab</p>;
  }
  return (
    <div className="home-sounds" role="group" aria-label="Sound levels">
      {selected.map(key => {
        const sound = ATMOSPHERE_CATALOG[key];
        const restore = config.mutedSounds?.[key] ?? sound.defaultLevel;
        return (
          <VerticalInkFader
            key={key}
            label={sound.shortLabel}
            value={config.noise[key]}
            onChange={level => onChange({ [key]: level })}
            onToggle={() => onChange({ [key]: config.noise[key] > 0 ? 0 : restore })}
            tone="accent"
            ariaLabel={sound.label + ' atmosphere level'}
          />
        );
      })}
    </div>
  );
}
