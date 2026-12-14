import { memo } from 'react';
import { inkContour } from '../../lighting/atmosphereInk';
import type { AtmosphereKey, NoiseMixerConfig } from '../../types/audio';

type WaveKind = 'mix' | 'sounds' | 'music' | 'depth' | AtmosphereKey;

// A small family of offset ink impressions. Each individual sound uses
// the same contour as its isolated voice on the Sanctuary canvas.
function impressions(kind: WaveKind) {
  const { sin, cos, PI } = Math;
  const count = kind === 'mix' ? 13 : kind === 'music' ? 10 : kind === 'depth' ? 6 : kind === 'sounds' ? 7 : 3;
  const voice: NoiseMixerConfig = {
    brown: 0, pink: 0, white: 0, rain: 0, vinyl: 0, fire: 0,
    wind: 0, waves: 0, thunder: 0, bowl: 0, [kind]: 1,
  };
  return Array.from({ length: count }, (_, i) => {
    const offset = i / (count - 1);
    let path = '';
    for (let j = 0; j <= 240; j++) {
      const u = j / 240;
      const x = u * 2 * PI;
      const taper = sin(PI * u) ** 0.91;
      let y: number;
      switch (kind) {
        case 'mix':
          y = 30 * (sin(x * 2.55 - 1.06 + offset * 1.8) + 0.29 * sin(x * 4.9 + 1.62 - offset)
            + 0.2 * cos(x * 1.2 + offset * 2.2)) + sin(x * 3.8 + offset) * 3;
          break;
        case 'sounds':
          y = (sin(x * 1.9 + offset * 1.5) + 0.26 * cos(x * 4.5)) * 22 + (offset - 0.5) * 24;
          break;
        case 'music':
          y = (sin(x * 2.7 + offset * 1.9) + 0.48 * sin(x * 4.2 - offset * 1.8) + 0.19 * cos(9 * x)) * 23;
          break;
        case 'depth':
          y = sin(x * 3.25 + offset * 3.8) * 32;
          break;
        default:
          y = 32 * inkContour(voice, u, offset * 1.8) * (1 - 0.45 * offset);
      }
      path += (j ? 'L' : 'M') + j + ' ' + (50 - y * taper).toFixed(2);
    }
    return <path key={i} d={path} opacity={i === 0 ? 0.97 : i === count - 1 ? 0.52 : 0.38 - 0.25 * offset}
      vectorEffect="non-scaling-stroke" strokeWidth={i === 0 ? 1.7 : i === count - 1 ? 0.9 : 0.55} />;
  });
}

export const LabWave = memo(function LabWave({ kind }: { kind: WaveKind }) {
  return (
    <svg className="lab-wave" viewBox="0 0 240 100" aria-hidden="true"
      fill="none" stroke="currentColor" preserveAspectRatio="none">
      {impressions(kind)}
    </svg>
  );
});
