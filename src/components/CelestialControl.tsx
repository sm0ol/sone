import { memo, useEffect, useRef, useState, type RefObject } from 'react';
import { Check, Share2 } from 'lucide-react';
import {
  Slider,
  SliderControl,
  SliderIndicator,
  SliderThumb,
  SliderTrack,
} from '@ui-sdk/react/slider';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import {
  formatMinutesHHMM,
  getCelestialPresets,
  type CelestialState,
} from '../lighting/celestial';

interface CelestialControlProps {
  celestial: CelestialState;
  liveClock: boolean;
  onLiveClockChange: (live: boolean) => void;
  onMinutesChange: (minutes: number) => void;
  isPlaying?: boolean;
  compact?: boolean;
  disabled?: boolean;
  iconSlotRef?: RefObject<HTMLSpanElement | null>;
  hideIcon?: boolean;
  iconScale?: number;
  onOpenChange?: (open: boolean) => void;
  onShareMoment?: () => void;
  shareCopied?: boolean;
  use24HourClock?: boolean;
}

const SUN_RAY_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315] as const;
const SUN_BASE_CORE_R = 2.8;
const SUN_BASE_RAY_INNER = 4.8;

/**
 * Normalized daytime solar arc progress in [0, 1] across today's real daytime arc
 * (sunriseMin - 25 -> sunsetMin + 25): 0 = rising east (Dawn), 0.5 = Noon, 1 = setting west (Golden).
 */
export function computeSunProgress(
  minutesOfDay: number,
  sunriseMin = 360,
  sunsetMin = 1160,
): number {
  const start = sunriseMin - 25;
  const end = sunsetMin + 25;
  return Math.max(
    0,
    Math.min(1, (minutesOfDay - start) / Math.max(1, end - start)),
  );
}

/**
 * Solar altitude scalar in [0, 1] across today's real local daytime arc
 * (sunriseMin - 25 -> sunsetMin + 25). Drives ray reach & woodblock Dawn/Golden silhouettes.
 */
export function computeSunAltitude(
  minutesOfDay: number,
  sunriseMin = 360,
  sunsetMin = 1160,
): number {
  return Math.sin(computeSunProgress(minutesOfDay, sunriseMin, sunsetMin) * Math.PI);
}

/**
 * Continuous lunar phase scalar in [0, 1] across today's real night arc
 * (sunsetMin + 25 -> local solar midnight -> sunriseMin - 25):
 *   0.0 right after sunset -> Left Crescent (-18deg)
 *   0.5 at local solar midnight -> Upright Full Moon (0deg)
 *   1.0 right before dawn -> Right Crescent (+18deg)
 */
export function computeMoonNightPhase(
  minutesOfDay: number,
  sunriseMin = 360,
  sunsetMin = 1160,
): number {
  const minutes = ((minutesOfDay % 1440) + 1440) % 1440;
  const nightStart = (sunsetMin + 25) % 1440;
  const nightEnd = (sunriseMin - 25 + 1440) % 1440;
  const nightDuration = Math.max(
    60,
    nightEnd <= nightStart
      ? 1440 - nightStart + nightEnd
      : nightEnd - nightStart,
  );

  const inNight =
    nightEnd <= nightStart
      ? minutes >= nightStart || minutes <= nightEnd
      : minutes >= nightStart && minutes <= nightEnd;

  if (!inNight) {
    // Twilight overlap just before sunset+25 -> 0 (left crescent), just after sunrise-25 -> 1 (right crescent)
    const distToStart = Math.min(
      Math.abs(minutes - nightStart),
      1440 - Math.abs(minutes - nightStart),
    );
    const distToEnd = Math.min(
      Math.abs(minutes - nightEnd),
      1440 - Math.abs(minutes - nightEnd),
    );
    return distToStart <= distToEnd ? 0 : 1;
  }

  const elapsed =
    minutes >= nightStart ? minutes - nightStart : minutes + (1440 - nightStart);
  return Math.max(0, Math.min(1, elapsed / nightDuration));
}

/**
 * Base Sun ray outer radius scaled with solar altitude:
 * low Dawn/Dusk 5.95 (1.15px ray) -> bright Noon 6.65 (1.85px ray).
 */
export function getSunBaseRayOuter(sunAltitude: number): number {
  const alt = Math.max(0, Math.min(1, sunAltitude));
  return 5.95 + 0.7 * alt;
}

export function getSunHorizonMix(
  sunAltitude: number,
  phaseLabel?: string,
): number {
  if (phaseLabel) {
    return phaseLabel === 'Pre-Dawn' ||
      phaseLabel === 'Dawn' ||
      phaseLabel === 'Golden Hour' ||
      phaseLabel === 'Dusk'
      ? 1
      : 0;
  }
  // Snap cleanly between the woodblock Dawn/Golden horizon silhouettes and the
  // 8-ray zenith sun so two sun icons never double-expose on top of each other.
  return sunAltitude < 0.39 ? 1 : 0;
}

export function getSunHorizonOpacity(
  sunAltitude: number,
  phaseLabel?: string,
): number {
  return getSunHorizonMix(sunAltitude, phaseLabel);
}

export interface CelestialFlightTargets {
  glyphEl: HTMLElement | null;
  moonPathEl: SVGPathElement | null;
  sunZenithEl: SVGGElement | null;
  sunDawnEl: SVGGElement | null;
  sunGoldenEl: SVGGElement | null;
  sunCoreEl: SVGCircleElement | null;
  sunRaysEl: SVGGElement | null;
  sunRayEls: (SVGLineElement | null)[];
  sunHaloOuterEl: SVGCircleElement | null;
  sunHaloInnerEl: SVGCircleElement | null;
  sunDogLeftEl: SVGCircleElement | null;
  sunDogRightEl: SVGCircleElement | null;
  sunWhiskerLeftEl: SVGLineElement | null;
  sunWhiskerRightEl: SVGLineElement | null;
}

/**
 * Resolves and caches SVG/DOM targets once on mount or body swap so the
 * 120fps rAF flight loop executes zero querySelector calls per frame.
 */
export function resolveCelestialFlightTargets(
  root: HTMLElement | null,
): CelestialFlightTargets {
  if (!root) {
    return {
      glyphEl: null,
      moonPathEl: null,
      sunZenithEl: null,
      sunDawnEl: null,
      sunGoldenEl: null,
      sunCoreEl: null,
      sunRaysEl: null,
      sunRayEls: [],
      sunHaloOuterEl: null,
      sunHaloInnerEl: null,
      sunDogLeftEl: null,
      sunDogRightEl: null,
      sunWhiskerLeftEl: null,
      sunWhiskerRightEl: null,
    };
  }
  const sunRayEls: (SVGLineElement | null)[] = new Array(SUN_RAY_ANGLES.length);
  for (let i = 0; i < SUN_RAY_ANGLES.length; i += 1) {
    sunRayEls[i] = root.querySelector<SVGLineElement>(`[data-sun-ray="${i}"]`);
  }
  return {
    glyphEl: root.querySelector<HTMLElement>('[data-floating-celestial-glyph]'),
    moonPathEl: root.querySelector<SVGPathElement>('[data-moon-phase]'),
    sunZenithEl: root.querySelector<SVGGElement>('[data-sun-zenith]'),
    sunDawnEl: root.querySelector<SVGGElement>('[data-sun-dawn]'),
    sunGoldenEl: root.querySelector<SVGGElement>('[data-sun-golden]'),
    sunCoreEl: root.querySelector<SVGCircleElement>('[data-sun-core]'),
    sunRaysEl: root.querySelector<SVGGElement>('[data-sun-rays]'),
    sunRayEls,
    sunHaloOuterEl: root.querySelector<SVGCircleElement>('[data-sun-halo-outer]'),
    sunHaloInnerEl: root.querySelector<SVGCircleElement>('[data-sun-halo-inner]'),
    sunDogLeftEl: root.querySelector<SVGCircleElement>('[data-sun-dog-left]'),
    sunDogRightEl: root.querySelector<SVGCircleElement>('[data-sun-dog-right]'),
    sunWhiskerLeftEl: root.querySelector<SVGLineElement>('[data-sun-whisker-left]'),
    sunWhiskerRightEl: root.querySelector<SVGLineElement>('[data-sun-whisker-right]'),
  };
}

/**
 * Pure SVG path generator for a continuous lunar phase cycle across t in [0, 1]:
 *   t = 0.0 -> Left Crescent (-18deg)
 *   t = 0.5 -> Exact upright Full Moon (0deg)
 *   t = 1.0 -> Right Crescent (+18deg)
 */
export function buildMoonPhasePath(t: number): string {
  const clamped = Math.max(0, Math.min(1, t));
  const R = 5.2;
  const crescentRx = 2.8;

  if (clamped <= 0.5) {
    const u = clamped * 2;
    const s = -crescentRx + (R + crescentRx) * u;
    const terminator =
      Math.abs(s) < 0.06
        ? 'L 8 2.8 Z'
        : `A ${Math.abs(s).toFixed(3)} ${R} 0 0 ${s < 0 ? 1 : 0} 8 2.8 Z`;
    return `M 8 2.8 A ${R} ${R} 0 0 0 8 13.2 ${terminator}`;
  }

  const v = (clamped - 0.5) * 2;
  const s = -R + (R + crescentRx) * v;
  const terminator =
    Math.abs(s) < 0.06
      ? 'L 8 2.8 Z'
      : `A ${Math.abs(s).toFixed(3)} ${R} 0 0 ${s < 0 ? 1 : 0} 8 2.8 Z`;
  return `M 8 2.8 A ${R} ${R} 0 0 1 8 13.2 ${terminator}`;
}

/**
 * Pure 120fps DOM/SVG flight-frame updater for the floating Sun/Moon glyph.
 * Accepts cached DOM targets (zero querySelector per frame) or an HTMLElement root.
 */
export function applyCelestialFlightFrame(
  targetOrRoot: CelestialFlightTargets | HTMLElement | null,
  body: 'sun' | 'moon',
  progress: number,
  reducedMotion: boolean,
  sunAltitude = 0.65,
  sunProgress = 0.5,
  phaseLabel?: string,
): void {
  if (!targetOrRoot) return;
  const targets =
    targetOrRoot instanceof HTMLElement
      ? resolveCelestialFlightTargets(targetOrRoot)
      : targetOrRoot;
  const t = Math.max(0, Math.min(1, progress));

  if (body === 'moon') {
    const moonPath = targets.moonPathEl;
    if (!moonPath) return;
    const effectiveT = reducedMotion ? (t >= 0.5 ? 1 : 0) : t;
    const tiltDeg = -18 + 36 * effectiveT;
    moonPath.setAttribute('d', buildMoonPhasePath(effectiveT));
    moonPath.setAttribute('transform', `rotate(${tiltDeg.toFixed(2)} 8 8)`);
    return;
  }

  // Sun-Dog Atmospheric Halo (22° Parhelion) + Solar Roll: 0 at both t=0 and t=1, peaks mid-flight at t=0.5
  const env = reducedMotion ? 0 : Math.sin(t * Math.PI);
  const haloEnv = env > 0 ? Math.pow(env, 0.85) : 0;
  const baseOuter = getSunBaseRayOuter(sunAltitude);
  const horizonMix = getSunHorizonMix(sunAltitude, phaseLabel);
  const isEvening = sunProgress > 0.5;
  const dawnOp = isEvening ? 0 : horizonMix;
  const goldenOp = isEvening ? horizonMix : 0;
  const zenithOp = 1 - horizonMix;
  const rotDeg = reducedMotion ? 0 : t * 45;

  if (targets.sunZenithEl) {
    targets.sunZenithEl.setAttribute('opacity', zenithOp.toFixed(3));
  }

  if (targets.sunDawnEl) {
    targets.sunDawnEl.setAttribute('opacity', dawnOp.toFixed(3));
    const liftY = -0.65 * env;
    const rockDeg = Math.sin(t * Math.PI * 2) * 5.5 * env;
    targets.sunDawnEl.setAttribute(
      'transform',
      `translate(0 ${liftY.toFixed(3)}) rotate(${rockDeg.toFixed(2)} 8 10)`,
    );
  }

  if (targets.sunGoldenEl) {
    targets.sunGoldenEl.setAttribute('opacity', goldenOp.toFixed(3));
    const liftY = -0.55 * env;
    targets.sunGoldenEl.setAttribute(
      'transform',
      `translate(0 ${liftY.toFixed(3)})`,
    );
  }

  if (targets.sunCoreEl) {
    targets.sunCoreEl.setAttribute('r', (SUN_BASE_CORE_R + 0.28 * env).toFixed(3));
  }

  if (targets.sunRaysEl) {
    targets.sunRaysEl.setAttribute('transform', `rotate(${rotDeg.toFixed(2)} 8 8)`);
  }

  // Sun-Dog 22° Atmospheric Halo + Inner Dotted Refraction Ring + Vermilion 3 & 9 o'clock Parhelia
  const haloOuterR = 6.2 + 6.0 * env;
  const haloInnerR = 5.4 + 4.0 * env;
  const dogR = 0.1 + 1.25 * env;
  const dogOp = 0.94 * haloEnv;
  const whiskerOp = 0.52 * haloEnv;

  if (targets.sunHaloOuterEl) {
    targets.sunHaloOuterEl.setAttribute('r', haloOuterR.toFixed(3));
    targets.sunHaloOuterEl.setAttribute('opacity', (0.56 * haloEnv).toFixed(3));
  }

  if (targets.sunHaloInnerEl) {
    targets.sunHaloInnerEl.setAttribute('r', haloInnerR.toFixed(3));
    targets.sunHaloInnerEl.setAttribute('opacity', (0.36 * haloEnv).toFixed(3));
    targets.sunHaloInnerEl.setAttribute(
      'transform',
      `rotate(${(-30 * (reducedMotion ? 0 : t)).toFixed(2)} 8 8)`,
    );
  }

  if (targets.sunDogLeftEl) {
    targets.sunDogLeftEl.setAttribute('cx', (8 - haloOuterR).toFixed(3));
    targets.sunDogLeftEl.setAttribute('r', dogR.toFixed(3));
    targets.sunDogLeftEl.setAttribute('opacity', dogOp.toFixed(3));
  }

  if (targets.sunDogRightEl) {
    targets.sunDogRightEl.setAttribute('cx', (8 + haloOuterR).toFixed(3));
    targets.sunDogRightEl.setAttribute('r', dogR.toFixed(3));
    targets.sunDogRightEl.setAttribute('opacity', dogOp.toFixed(3));
  }

  if (targets.sunWhiskerLeftEl) {
    targets.sunWhiskerLeftEl.setAttribute(
      'x1',
      (8 - (haloOuterR + 1.4)).toFixed(3),
    );
    targets.sunWhiskerLeftEl.setAttribute(
      'x2',
      (8 - (haloOuterR + 3.0)).toFixed(3),
    );
    targets.sunWhiskerLeftEl.setAttribute('opacity', whiskerOp.toFixed(3));
  }

  if (targets.sunWhiskerRightEl) {
    targets.sunWhiskerRightEl.setAttribute(
      'x1',
      (8 + (haloOuterR + 1.4)).toFixed(3),
    );
    targets.sunWhiskerRightEl.setAttribute(
      'x2',
      (8 + (haloOuterR + 3.0)).toFixed(3),
    );
    targets.sunWhiskerRightEl.setAttribute('opacity', whiskerOp.toFixed(3));
  }

  const rInner = SUN_BASE_RAY_INNER + 0.2 * env;
  const shimmerWave = Math.sin(t * Math.PI * 2);

  for (let i = 0; i < SUN_RAY_ANGLES.length; i += 1) {
    const ray = targets.sunRayEls[i];
    if (!ray) continue;
    const angleRad = (SUN_RAY_ANGLES[i] * Math.PI) / 180;
    const isCardinal = i % 2 === 0;
    const shimmer = isCardinal ? shimmerWave : -shimmerWave;
    const rOuter = baseOuter + env * (0.85 + 0.3 * shimmer);
    const cos = Math.cos(angleRad);
    const sin = Math.sin(angleRad);

    ray.setAttribute('x1', (8 + cos * rInner).toFixed(3));
    ray.setAttribute('y1', (8 + sin * rInner).toFixed(3));
    ray.setAttribute('x2', (8 + cos * rOuter).toFixed(3));
    ray.setAttribute('y2', (8 + sin * rOuter).toFixed(3));
  }
}

const SunGlyph = memo(function SunGlyph({
  className = 'h-3.5 w-3.5',
  sunAltitude = 0.65,
  sunProgress = 0.5,
  phaseLabel,
}: {
  className?: string;
  sunAltitude?: number;
  sunProgress?: number;
  phaseLabel?: string;
}) {
  const baseOuter = getSunBaseRayOuter(sunAltitude);
  const horizonMix = getSunHorizonMix(sunAltitude, phaseLabel);
  const isEvening = sunProgress > 0.5;
  const dawnOpacity = isEvening ? 0 : horizonMix;
  const goldenOpacity = isEvening ? horizonMix : 0;
  const zenithOpacity = 1 - horizonMix;

  return (
    <svg
      viewBox="0 0 16 16"
      className={`${className} shrink-0 ink-multiply overflow-visible`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1"
      strokeLinecap="round"
      aria-hidden="true"
    >
      {/* Sun-Dog Atmospheric Halo (22° Parhelion) — invisible at rest (t=0, t=1), blooms cleanly mid-flight */}
      <circle
        data-sun-halo-outer=""
        cx="8"
        cy="8"
        r="6.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="0.65"
        opacity="0"
      />
      <circle
        data-sun-halo-inner=""
        cx="8"
        cy="8"
        r="5.4"
        fill="none"
        stroke="currentColor"
        strokeWidth="0.55"
        strokeDasharray="0.9 1.65"
        opacity="0"
      />
      <line
        data-sun-whisker-left=""
        x1="0.4"
        y1="8"
        x2="-1.2"
        y2="8"
        stroke="var(--vermilion, #9E4428)"
        strokeWidth="0.6"
        strokeLinecap="round"
        opacity="0"
      />
      <line
        data-sun-whisker-right=""
        x1="15.6"
        y1="8"
        x2="17.2"
        y2="8"
        stroke="var(--vermilion, #9E4428)"
        strokeWidth="0.6"
        strokeLinecap="round"
        opacity="0"
      />
      <circle
        data-sun-dog-left=""
        cx="1.8"
        cy="8"
        r="0.1"
        fill="var(--vermilion, #9E4428)"
        stroke="none"
        opacity="0"
      />
      <circle
        data-sun-dog-right=""
        cx="14.2"
        cy="8"
        r="0.1"
        fill="var(--vermilion, #9E4428)"
        stroke="none"
        opacity="0"
      />

      {/* Midday / Zenith: crisp 8-ray radiant sun */}
      <g data-sun-zenith="" opacity={zenithOpacity.toFixed(3)}>
        <circle data-sun-core="" cx="8" cy="8" r={SUN_BASE_CORE_R} />
        <g data-sun-rays="">
          {SUN_RAY_ANGLES.map((deg, idx) => {
            const rad = (deg * Math.PI) / 180;
            const cos = Math.cos(rad);
            const sin = Math.sin(rad);
            return (
              <line
                key={deg}
                data-sun-ray={idx}
                x1={(8 + cos * SUN_BASE_RAY_INNER).toFixed(3)}
                y1={(8 + sin * SUN_BASE_RAY_INNER).toFixed(3)}
                x2={(8 + cos * baseOuter).toFixed(3)}
                y2={(8 + sin * baseOuter).toFixed(3)}
              />
            );
          })}
        </g>
      </g>

      {/* Dawn (Woodblock): rising 5-ray morning burst above a crisp single horizon */}
      <g data-sun-dawn="" opacity={dawnOpacity.toFixed(3)}>
        <line x1="1.5" y1="12.1" x2="14.5" y2="12.1" strokeWidth="1.25" />
        <path d="M 4.9 12.1 A 3.1 3.1 0 0 1 11.1 12.1" strokeWidth="1.1" />
        <line x1="8" y1="7.0" x2="8" y2="3.9" strokeWidth="1.1" />
        <line x1="5.0" y1="8.1" x2="3.3" y2="5.8" strokeWidth="1.1" />
        <line x1="11.0" y1="8.1" x2="12.7" y2="5.8" strokeWidth="1.1" />
        <line x1="3.3" y1="10.2" x2="1.7" y2="9.4" strokeWidth="1.1" />
        <line x1="12.7" y1="10.2" x2="14.3" y2="9.4" strokeWidth="1.1" />
      </g>

      {/* Golden Hour (Woodblock): serene rayless low orb resting on three tapered dusk bands */}
      <g data-sun-golden="" opacity={goldenOpacity.toFixed(3)}>
        <path d="M 4.2 9.4 A 4.0 4.0 0 1 1 11.8 9.4" strokeWidth="1.15" />
        <line x1="1.5" y1="9.4" x2="14.5" y2="9.4" strokeWidth="1.25" />
        <line
          x1="3.1"
          y1="11.8"
          x2="12.9"
          y2="11.8"
          strokeWidth="1.05"
          opacity="0.82"
        />
        <line
          x1="5.0"
          y1="14.1"
          x2="11.0"
          y2="14.1"
          strokeWidth="0.98"
          opacity="0.58"
        />
      </g>
    </svg>
  );
});

const MoonGlyph = memo(function MoonGlyph({
  className = 'h-3.5 w-3.5',
  phase = 0,
}: {
  className?: string;
  phase?: number;
}) {
  const clamped = Math.max(0, Math.min(1, phase));
  const tiltDeg = -18 + 36 * clamped;
  return (
    <svg
      viewBox="0 0 16 16"
      className={`${className} shrink-0 ink-multiply overflow-visible`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path
        data-moon-phase=""
        d={buildMoonPhasePath(clamped)}
        transform={`rotate(${tiltDeg.toFixed(2)} 8 8)`}
      />
    </svg>
  );
});

export function CelestialControl({
  celestial,
  liveClock,
  onLiveClockChange,
  onMinutesChange,
  isPlaying = false,
  compact = false,
  disabled = false,
  iconSlotRef,
  hideIcon = false,
  iconScale,
  onOpenChange,
  onShareMoment,
  shareCopied = false,
  use24HourClock = false,
}: CelestialControlProps) {
  const [open, setOpen] = useState(false);
  const [tapPulseKey, setTapPulseKey] = useState(0);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const setOpenState = (next: boolean | ((prev: boolean) => boolean)) => {
    setOpen((prev) => {
      const resolved = typeof next === 'function' ? next(prev) : next;
      if (resolved !== prev) {
        onOpenChange?.(resolved);
      }
      return resolved;
    });
  };

  useEffect(() => {
    if (disabled && open) {
      setOpenState(false);
    }
  }, [disabled, open]);

  const triggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpenState(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpenState(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const timeStr = formatMinutesHHMM(celestial.minutesOfDay, use24HourClock);
  const sunriseStr = formatMinutesHHMM(celestial.sunriseMin, use24HourClock);
  const sunsetStr = formatMinutesHHMM(celestial.sunsetMin, use24HourClock);
  const presets = getCelestialPresets({
    sunriseMin: celestial.sunriseMin,
    sunsetMin: celestial.sunsetMin,
    solarNoonMin: celestial.solarNoonMin,
  });
  const sunProgress =
    Math.round(
      computeSunProgress(
        celestial.minutesOfDay,
        celestial.sunriseMin,
        celestial.sunsetMin,
      ) * 1000,
    ) / 1000;
  const sunAltitude =
    Math.round(
      computeSunAltitude(
        celestial.minutesOfDay,
        celestial.sunriseMin,
        celestial.sunsetMin,
      ) * 100,
    ) / 100;
  const scrubberMoonPhase =
    Math.round(
      computeMoonNightPhase(
        celestial.minutesOfDay,
        celestial.sunriseMin,
        celestial.sunsetMin,
      ) * 100,
    ) / 100;

  const tapPulseClass =
    tapPulseKey === 0
      ? ''
      : celestial.body === 'sun'
        ? tapPulseKey % 2 === 1
          ? 'sone-sun-tap-flare'
          : 'sone-sun-tap-flare-alt'
        : tapPulseKey % 2 === 1
          ? 'sone-moon-tap-rock'
          : 'sone-moon-tap-rock-alt';

  const livingSunClass =
    isPlaying && celestial.body === 'sun' ? 'sone-sun-living' : '';

  const handleToggleTrigger = () => {
    if (disabled) return;
    setTapPulseKey((k) => k + 1);
    setOpenState((prev) => !prev);
  };

  const renderedGlyph = (
    <span className={`inline-flex items-center justify-center w-3.5 h-3.5 ${tapPulseClass}`}>
      <span className={`inline-flex items-center justify-center w-3.5 h-3.5 ${livingSunClass}`}>
        {celestial.body === 'sun' ? (
          <SunGlyph
            sunAltitude={sunAltitude}
            sunProgress={sunProgress}
            phaseLabel={celestial.phaseLabel}
          />
        ) : (
          // Match the left crescent at the start and end of the scroll animation.
          <MoonGlyph phase={0} />
        )}
      </span>
    </span>
  );

  return (
    <div
      ref={containerRef}
      className={compact ? 'relative w-3.5 h-3.5' : 'relative'}
    >
      {compact ? (
        <button
          ref={triggerRef}
          type="button"
          onClick={handleToggleTrigger}
          disabled={disabled}
          tabIndex={disabled ? -1 : 0}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label={`Circadian lighting ${timeStr} ${celestial.phaseLabel}`}
          title={`Circadian lighting (${timeStr} ${celestial.phaseLabel})`}
          className={`relative w-3.5 h-3.5 inline-flex items-center justify-center appearance-none bg-transparent border-0 p-0 cursor-pointer transition-colors before:content-[''] before:absolute before:-inset-3 ${
            open
              ? 'text-[var(--ink)]'
              : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
          }`}
        >
          <span
            data-floating-celestial-glyph=""
            className="inline-flex items-center justify-center w-3.5 h-3.5 will-change-transform"
            style={
              typeof iconScale === 'number'
                ? { transform: `scale(${iconScale})` }
                : undefined
            }
          >
            {renderedGlyph}
          </span>
        </button>
      ) : (
        <button
          ref={triggerRef}
          type="button"
          onClick={handleToggleTrigger}
          disabled={disabled}
          tabIndex={disabled ? -1 : 0}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label={`Circadian lighting ${timeStr} ${celestial.phaseLabel}`}
          className={`appearance-none inline-flex items-center gap-2 h-7 px-2.5 font-mono-tech text-xs rounded-[2px] border cursor-pointer transition-colors whitespace-nowrap ${
            open
              ? 'border-[var(--ink)] bg-[var(--paper-elevated)] text-[var(--ink)]'
              : 'border-transparent bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)] hover:border-[var(--rule)]'
          }`}
        >
          <span
            ref={iconSlotRef}
            className="inline-flex items-center justify-center w-3.5 h-3.5 shrink-0"
            style={{ visibility: hideIcon ? 'hidden' : 'visible' }}
          >
            {renderedGlyph}
          </span>
          <span>{timeStr}</span>
          <span className="text-[var(--ink-faint)]">
            {celestial.phaseLabel}
          </span>
        </button>
      )}

      {open ? (
        <div
          role="dialog"
          aria-label="Circadian Lighting Preview"
          className={`absolute right-0 top-full z-40 w-72 rounded-[2px] border border-[var(--ink)] bg-[var(--paper-elevated)] p-4 flex flex-col gap-3.5 animate-[sone-cue-fade_160ms_cubic-bezier(0.22,1,0.36,1)] ${
            compact ? 'mt-3' : 'mt-2'
          }`}
        >
          {/* Circadian Rhythm Switch */}
          <div className="flex items-center justify-between gap-3">
            <span className="font-mono-tech text-xs text-[var(--ink)]">
              Circadian rhythm
            </span>
            <Switch
              checked={liveClock}
              onCheckedChange={(checked) => onLiveClockChange(checked)}
              aria-label="Toggle Circadian rhythm"
            >
              <SwitchThumb />
            </Switch>
          </div>

          {/* 00:00 -> 24:00 Time Scrubber with Living Morphing Moon / Sun Disc Thumb */}
          <div className="flex flex-col gap-2">
            <div className="flex items-baseline justify-between font-mono-tech text-xs">
              <span className="text-[var(--ink)] font-bold">{timeStr}</span>
              <span className="text-[var(--ink-muted)]">
                {celestial.phaseLabel}
              </span>
            </div>

            <Slider
              value={Math.round(celestial.minutesOfDay)}
              min={0}
              max={1435}
              step={5}
              onValueChange={(nextVal) => {
                if (typeof nextVal === 'number' && Number.isFinite(nextVal)) {
                  if (liveClock) onLiveClockChange(false);
                  onMinutesChange(nextVal);
                }
              }}
            >
              <SliderControl className="py-2">
                <SliderTrack>
                  <SliderIndicator />
                  <SliderThumb
                    aria-label="Time of Day Lighting Scrubber"
                    className="!w-[22px] !h-[22px] rounded-full !border !border-[var(--ink)] !bg-[var(--paper-elevated)] hover:!bg-[var(--paper-elevated)] hover:!border-[var(--accent)] text-[var(--ink)] hover:text-[var(--accent)] flex items-center justify-center cursor-grab active:cursor-grabbing"
                  >
                    {celestial.body === 'moon' ? (
                      <MoonGlyph className="h-3.5 w-3.5" phase={scrubberMoonPhase} />
                    ) : (
                      <SunGlyph
                        className="h-3.5 w-3.5"
                        sunAltitude={sunAltitude}
                        sunProgress={sunProgress}
                        phaseLabel={celestial.phaseLabel}
                      />
                    )}
                  </SliderThumb>
                </SliderTrack>
              </SliderControl>
            </Slider>

            <div className="flex justify-between font-mono-tech text-xs text-[var(--ink-faint)] select-none">
              <span>{use24HourClock ? '00:00' : '12 AM'}</span>
              <span>{use24HourClock ? '12:00' : '12 PM'}</span>
              <span>{use24HourClock ? '24:00' : '12 AM'}</span>
            </div>

            <div className="flex items-center justify-between font-mono-tech text-xs text-[var(--ink-faint)] select-none">
              <span>Sunrise {sunriseStr}</span>
              <span>Sunset {sunsetStr}</span>
            </div>
          </div>

          {/* 4 Hairline Quick-Jump Presets anchored to today's real sunrise & sunset */}
          <div className="grid grid-cols-4 border border-[var(--rule)] rounded-[2px] overflow-hidden">
            {presets.map((preset, idx) => {
              const isSelected =
                !liveClock &&
                Math.abs(celestial.minutesOfDay - preset.minutes) < 10;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    onLiveClockChange(false);
                    onMinutesChange(preset.minutes);
                  }}
                  className={`appearance-none h-7 font-mono-tech text-xs cursor-pointer transition-colors border-0 ${
                    idx > 0 ? 'border-l border-[var(--rule)]' : ''
                  } ${
                    isSelected
                      ? 'bg-[var(--accent)] text-[var(--paper)]'
                      : 'bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-deep)]'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          {onShareMoment ? (
            <div className="pt-2.5 border-t border-[var(--rule)]">
              <button
                type="button"
                onClick={onShareMoment}
                className="appearance-none w-full flex items-center justify-between gap-2 font-mono-tech text-xs bg-transparent border-0 p-0 cursor-pointer text-[var(--ink-muted)] hover:text-[var(--ink)] transition-colors"
              >
                <span className="inline-flex items-center gap-1.5">
                  {shareCopied ? (
                    <>
                      <Check
                        className="h-3 w-3 text-[var(--accent)] shrink-0"
                        aria-hidden="true"
                      />
                      <span className="text-[var(--accent)]">
                        Moment copied
                      </span>
                    </>
                  ) : (
                    <>
                      <Share2
                        className="h-3 w-3 shrink-0"
                        aria-hidden="true"
                      />
                      <span>Share this sky</span>
                    </>
                  )}
                </span>
                <span className="text-[var(--ink-faint)]">
                  {timeStr} {celestial.phaseLabel}
                </span>
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
