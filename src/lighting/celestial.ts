export type CelestialBody = 'sun' | 'moon';

export interface RgbTuple {
  r: number;
  g: number;
  b: number;
}

export interface CelestialBeam {
  body: CelestialBody;
  /** Smooth horizon presence weight in [0, 1] */
  weight: number;
  /** Normalized progress u in [0, 1] along this body's Left -> Zenith -> Right arc */
  arcProgress: number;
  /** sin(u * PI): 0 at rise/set corners, 1 at high distant zenith */
  arcHeight: number;
  /** Horizontal position of light source (-0.04..1.04) */
  lightX: number;
  /** Vertical position above top edge of monitor (-0.02 closest at corners .. -0.60 farthest at zenith) */
  lightY: number;
  /** CSS linear-gradient angle (deg) flowing from (lightX, lightY) across sheet center */
  lightAngleDeg: number;
  /** Pre-weighted RGBA washes for this body */
  glowRgba: string;
  glowSecondaryRgba: string;
  shaftRgba: string;
  diagonalLitRgba: string;
  penumbraRgba: string;
}

export interface SolarWindow {
  sunriseMin: number;
  sunsetMin: number;
  solarNoonMin: number;
}

export interface CelestialState {
  minutesOfDay: number;
  /** Today's astronomically calculated local sunrise, sunset & solar noon (minutes from midnight) */
  sunriseMin: number;
  sunsetMin: number;
  solarNoonMin: number;
  /** Dominant celestial body for header glyph (sun when sunBeam.weight >= moonBeam.weight) */
  body: CelestialBody;
  phaseLabel: string;
  /** Independent continuous Sun beam (05:35 -> 19:45, always warm solar/golden/daylight color) */
  sunBeam: CelestialBeam;
  /** Independent continuous Full Moon beam (19:15 -> 06:05, always cool silvery moonlight color) */
  moonBeam: CelestialBeam;
  /** Dominant body's light position & grazing scalar */
  lightX: number;
  lightY: number;
  grazing: number;
  /** Continuously blended micro-shadow cast vector (smoothly passes through diffuse twilight with zero snap) */
  shadowDx: number;
  shadowDy: number;
  shadowAlpha: number;
  /** Physical cotton paper & ink CSS tokens */
  paperBase: string;
  paperDeep: string;
  paperElevated: string;
  ink: string;
  inkMuted: string;
  inkFaint: string;
  rule: string;
  accent: string;
  accentWash: string;
  vermilion: string;
  rust: string;
  rustWash: string;
  /** RGB tuples for procedural cotton paper tile compositing */
  paperBaseRgb: RgbTuple;
  convexBodyRgb: RgbTuple;
  fiberShadowRgb: RgbTuple;
}

export interface CelestialPreset {
  id: 'dawn' | 'noon' | 'golden' | 'moonlit';
  label: string;
  minutes: number;
}

/**
 * Compact zero-permission IANA timezone -> approximate latitude lookup (~52 global zones)
 * for accurate offline NOAA sunrise / sunset calculations.
 */
const TIMEZONE_LATITUDES: Record<string, number> = {
  'America/Denver': 39.7,
  'America/Los_Angeles': 34.1,
  'America/New_York': 40.7,
  'America/Chicago': 41.9,
  'America/Phoenix': 33.4,
  'America/Anchorage': 61.2,
  'America/Boise': 43.6,
  'America/Detroit': 42.3,
  'America/Indiana/Indianapolis': 39.8,
  'America/Toronto': 43.7,
  'America/Vancouver': 49.3,
  'America/Edmonton': 53.5,
  'America/Winnipeg': 49.9,
  'America/Halifax': 44.6,
  'America/Mexico_City': 19.4,
  'America/Bogota': 4.7,
  'America/Lima': -12.0,
  'America/Santiago': -33.4,
  'America/Sao_Paulo': -23.5,
  'America/Argentina/Buenos_Aires': -34.6,
  'Pacific/Honolulu': 21.3,
  'Europe/London': 51.5,
  'Europe/Dublin': 53.3,
  'Europe/Lisbon': 38.7,
  'Europe/Madrid': 40.4,
  'Europe/Paris': 48.9,
  'Europe/Brussels': 50.8,
  'Europe/Amsterdam': 52.4,
  'Europe/Berlin': 52.5,
  'Europe/Zurich': 47.4,
  'Europe/Vienna': 48.2,
  'Europe/Rome': 41.9,
  'Europe/Prague': 50.1,
  'Europe/Warsaw': 52.2,
  'Europe/Stockholm': 59.3,
  'Europe/Oslo': 59.9,
  'Europe/Copenhagen': 55.7,
  'Europe/Helsinki': 60.2,
  'Europe/Athens': 38.0,
  'Europe/Istanbul': 41.0,
  'Europe/Moscow': 55.8,
  'Africa/Cairo': 30.0,
  'Africa/Lagos': 6.5,
  'Africa/Johannesburg': -26.2,
  'Asia/Jerusalem': 31.8,
  'Asia/Dubai': 25.2,
  'Asia/Kolkata': 22.6,
  'Asia/Bangkok': 13.8,
  'Asia/Singapore': 1.3,
  'Asia/Hong_Kong': 22.3,
  'Asia/Shanghai': 31.2,
  'Asia/Taipei': 25.0,
  'Asia/Seoul': 37.6,
  'Asia/Tokyo': 35.7,
  'Australia/Perth': -31.9,
  'Australia/Brisbane': -27.5,
  'Australia/Sydney': -33.9,
  'Australia/Melbourne': -37.8,
  'Pacific/Auckland': -36.8,
};

function inferLocalLatitude(): number {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz && typeof TIMEZONE_LATITUDES[tz] === 'number') {
      return TIMEZONE_LATITUDES[tz];
    }
  } catch {
    // Ignore Intl lookup errors in restricted runtimes
  }
  return 40.0;
}

/**
 * Zero-permission, 100% offline NOAA astronomical solar calculator.
 * Computes today's local sunrise, solar noon, and sunset (in minutes from midnight)
 * using inferred IANA timezone latitude, day-of-year solar declination, equation of time,
 * and automatic DST shift detection.
 */
export function computeLocalSolarWindow(
  date: Date = new Date(),
  overrideLatDeg?: number,
): SolarWindow {
  const latDeg =
    typeof overrideLatDeg === 'number' && Number.isFinite(overrideLatDeg)
      ? Math.max(-66, Math.min(66, overrideLatDeg))
      : inferLocalLatitude();

  const year = date.getFullYear();
  const startOfYear = new Date(year, 0, 0);
  const dayOfYear = Math.max(
    1,
    Math.min(
      366,
      Math.round((date.getTime() - startOfYear.getTime()) / 86_400_000),
    ),
  );

  // Solar declination & NOAA equation of time
  const degToRad = Math.PI / 180;
  const declRad =
    -23.44 * degToRad * Math.cos(((2 * Math.PI) / 365) * (dayOfYear + 10));
  const latRad = latDeg * degToRad;
  const bRad = ((2 * Math.PI) / 365) * (dayOfYear - 81);
  const eotMin =
    9.87 * Math.sin(2 * bRad) - 7.53 * Math.cos(bRad) - 1.5 * Math.sin(bRad);

  // Sunrise/sunset zenith angle (90.833 deg accounts for solar disc radius + atmospheric refraction)
  const rawCosH0 =
    (Math.sin(-0.833 * degToRad) - Math.sin(latRad) * Math.sin(declRad)) /
    Math.max(0.001, Math.cos(latRad) * Math.cos(declRad));
  const clampedCosH0 = Math.max(-0.96, Math.min(0.96, rawCosH0));
  const h0Deg = Math.acos(clampedCosH0) / degToRad;
  const halfDayMin = h0Deg * 4;

  // Detect active DST shift (+60 min in summer relative to winter standard time)
  const janOffset = new Date(year, 0, 1).getTimezoneOffset();
  const julOffset = new Date(year, 6, 1).getTimezoneOffset();
  const stdOffset = Math.max(janOffset, julOffset);
  const dstShiftMin = Math.max(0, stdOffset - date.getTimezoneOffset());

  const solarNoonMin = Math.round(720 + dstShiftMin - eotMin);
  const sunriseMin = Math.max(150, Math.min(630, Math.round(solarNoonMin - halfDayMin)));
  const sunsetMin = Math.max(
    sunriseMin + 180,
    Math.min(1380, Math.round(solarNoonMin + halfDayMin)),
  );

  return { sunriseMin, sunsetMin, solarNoonMin };
}

export function getLocalSolarWindow(date?: Date): SolarWindow {
  return computeLocalSolarWindow(date ?? new Date());
}

export function getCelestialPresets(
  solar: SolarWindow = getLocalSolarWindow(),
): readonly CelestialPreset[] {
  const dawnMin = Math.max(0, Math.min(1435, Math.round(solar.sunriseMin + 15)));
  const noonMin = Math.max(0, Math.min(1435, Math.round(solar.solarNoonMin)));
  const goldenMin = Math.max(0, Math.min(1435, Math.round(solar.sunsetMin - 35)));
  const moonlitMin = Math.min(
    23 * 60 + 30,
    Math.max(21 * 60 + 30, Math.round(solar.sunsetMin + 120)),
  );
  return [
    { id: 'dawn', label: 'Dawn', minutes: dawnMin },
    { id: 'noon', label: 'Noon', minutes: noonMin },
    { id: 'golden', label: 'Golden', minutes: goldenMin },
    { id: 'moonlit', label: 'Moonlit', minutes: moonlitMin },
  ];
}

export const CELESTIAL_PRESETS: readonly CelestialPreset[] = getCelestialPresets();

interface RgbaTuple {
  r: number;
  g: number;
  b: number;
  a: number;
}

interface PaperKeyframe {
  minutes: number;
  paperBase: RgbTuple;
  paperDeep: RgbTuple;
  paperElevated: RgbTuple;
  ink: RgbTuple;
  inkMuted: RgbTuple;
  inkFaint: RgbTuple;
  ruleAlpha: number;
  accent: RgbTuple;
  accentWashAlpha: number;
  rust: RgbTuple;
  lightTint: RgbTuple;
  fiberShadow: RgbTuple;
}

function hex(value: string): RgbTuple {
  const clean = value.replace('#', '');
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function rgbToHex(c: RgbTuple): string {
  const r = Math.max(1, Math.min(254, Math.round(c.r)))
    .toString(16)
    .padStart(2, '0');
  const g = Math.max(1, Math.min(254, Math.round(c.g)))
    .toString(16)
    .padStart(2, '0');
  const b = Math.max(1, Math.min(254, Math.round(c.b)))
    .toString(16)
    .padStart(2, '0');
  return `#${r}${g}${b}`;
}

function rgbaToCss(c: RgbaTuple): string {
  const a = Math.max(0, Math.min(0.65, c.a));
  return `rgba(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)}, ${a.toFixed(4)})`;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpRgb(a: RgbTuple, b: RgbTuple, t: number): RgbTuple {
  return {
    r: lerp(a.r, b.r, t),
    g: lerp(a.g, b.g, t),
    b: lerp(a.b, b.b, t),
  };
}

function lerpRgba(a: RgbaTuple, b: RgbaTuple, t: number): RgbaTuple {
  return {
    r: lerp(a.r, b.r, t),
    g: lerp(a.g, b.g, t),
    b: lerp(a.b, b.b, t),
    a: lerp(a.a, b.a, t),
  };
}

function smoothCosine(t: number): number {
  const x = clamp01(t);
  return 0.5 - 0.5 * Math.cos(x * Math.PI);
}

const MOONLIT_PAPER: Omit<PaperKeyframe, 'minutes'> = {
  paperBase: hex('#7E8898'),
  paperDeep: hex('#707A8A'),
  paperElevated: hex('#8A94A4'),
  ink: hex('#111318'),
  inkMuted: hex('#151923'),
  inkFaint: hex('#191E28'),
  ruleAlpha: 0.28,
  accent: hex('#032016'),
  accentWashAlpha: 0.14,
  rust: hex('#390E08'),
  lightTint: { r: 214, g: 228, b: 246 },
  fiberShadow: { r: 30, g: 38, b: 52 },
};

function buildPaperKeyframes(solar: SolarWindow): PaperKeyframe[] {
  const { sunriseMin, sunsetMin, solarNoonMin } = solar;
  const lateNightMin = Math.max(30, Math.round(sunriseMin - 75));
  const dawnCrossMin = Math.max(lateNightMin + 15, Math.round(sunriseMin - 25));
  const dawnWarmMin = Math.max(dawnCrossMin + 15, Math.round(sunriseMin + 15));
  const morningMin = Math.max(
    dawnWarmMin + 20,
    Math.round(lerp(dawnWarmMin, solarNoonMin, 0.38)),
  );
  const middayMin = Math.max(morningMin + 20, Math.round(solarNoonMin));
  const goldenMin = Math.max(middayMin + 30, Math.round(sunsetMin - 35));
  const afternoonMin = Math.max(
    middayMin + 15,
    Math.min(goldenMin - 15, Math.round(lerp(middayMin, goldenMin, 0.62))),
  );
  const duskCrossMin = Math.max(goldenMin + 15, Math.round(sunsetMin + 18));
  const moonSettledMin = Math.min(
    1410,
    Math.max(duskCrossMin + 20, Math.round(sunsetMin + 65)),
  );
  const deepNightMin = Math.min(
    1435,
    Math.max(moonSettledMin + 15, 23 * 60 + 30),
  );

  return [
    { minutes: 0, ...MOONLIT_PAPER },
    {
      minutes: lateNightMin,
      ...MOONLIT_PAPER,
      paperBase: hex('#818B9B'),
      paperDeep: hex('#737D8D'),
      paperElevated: hex('#8D97A7'),
    },
    {
      minutes: dawnCrossMin,
      paperBase: hex('#B8B4BD'),
      paperDeep: hex('#AAA5B0'),
      paperElevated: hex('#C4C0C9'),
      ink: hex('#1C1B21'),
      inkMuted: hex('#3D3B45'),
      inkFaint: hex('#43404B'),
      ruleAlpha: 0.24,
      accent: hex('#204336'),
      accentWashAlpha: 0.1,
      rust: hex('#70291B'),
      lightTint: { r: 238, g: 206, b: 208 },
      fiberShadow: { r: 74, g: 72, b: 92 },
    },
    {
      minutes: dawnWarmMin,
      paperBase: hex('#E8DFE2'),
      paperDeep: hex('#DDD2D6'),
      paperElevated: hex('#F1EAEB'),
      ink: hex('#252226'),
      inkMuted: hex('#504952'),
      inkFaint: hex('#5F5861'),
      ruleAlpha: 0.23,
      accent: hex('#264B3E'),
      accentWashAlpha: 0.09,
      rust: hex('#9E402E'),
      lightTint: { r: 248, g: 206, b: 204 },
      fiberShadow: { r: 96, g: 90, b: 112 },
    },
    {
      minutes: morningMin,
      paperBase: hex('#EEE9E5'),
      paperDeep: hex('#E3DDD7'),
      paperElevated: hex('#F5F1ED'),
      ink: hex('#262421'),
      inkMuted: hex('#5A5651'),
      inkFaint: hex('#68635C'),
      ruleAlpha: 0.22,
      accent: hex('#284B3B'),
      accentWashAlpha: 0.08,
      rust: hex('#9E4329'),
      lightTint: { r: 252, g: 242, b: 234 },
      fiberShadow: { r: 144, g: 138, b: 134 },
    },
    {
      minutes: middayMin,
      paperBase: hex('#F1EDE4'),
      paperDeep: hex('#E7E2D6'),
      paperElevated: hex('#F7F4EC'),
      ink: hex('#262420'),
      inkMuted: hex('#5E5A52'),
      inkFaint: hex('#6D685E'),
      ruleAlpha: 0.22,
      accent: hex('#2A4B3A'),
      accentWashAlpha: 0.08,
      rust: hex('#9E4428'),
      lightTint: { r: 252, g: 250, b: 244 },
      fiberShadow: { r: 162, g: 154, b: 138 },
    },
    {
      minutes: afternoonMin,
      paperBase: hex('#EDE4D3'),
      paperDeep: hex('#E1D5BE'),
      paperElevated: hex('#F4ECE0'),
      ink: hex('#27231E'),
      inkMuted: hex('#5D5549'),
      inkFaint: hex('#685F52'),
      ruleAlpha: 0.22,
      accent: hex('#294A38'),
      accentWashAlpha: 0.08,
      rust: hex('#963C21'),
      lightTint: { r: 252, g: 228, b: 186 },
      fiberShadow: { r: 138, g: 120, b: 92 },
    },
    {
      minutes: goldenMin,
      paperBase: hex('#E6CFA8'),
      paperDeep: hex('#D8BC90'),
      paperElevated: hex('#EEDBC0'),
      ink: hex('#28211A'),
      inkMuted: hex('#574736'),
      inkFaint: hex('#635240'),
      ruleAlpha: 0.23,
      accent: hex('#284A35'),
      accentWashAlpha: 0.09,
      rust: hex('#8F351A'),
      lightTint: { r: 252, g: 196, b: 118 },
      fiberShadow: { r: 108, g: 76, b: 44 },
    },
    {
      minutes: duskCrossMin,
      paperBase: hex('#B8AFA9'),
      paperDeep: hex('#AAA09A'),
      paperElevated: hex('#C4BCB6'),
      ink: hex('#1D1C1F'),
      inkMuted: hex('#3E3B40'),
      inkFaint: hex('#444046'),
      ruleAlpha: 0.25,
      accent: hex('#1F4032'),
      accentWashAlpha: 0.11,
      rust: hex('#702614'),
      lightTint: { r: 228, g: 208, b: 204 },
      fiberShadow: { r: 68, g: 64, b: 74 },
    },
    {
      minutes: moonSettledMin,
      ...MOONLIT_PAPER,
      paperBase: hex('#848E9E'),
      paperDeep: hex('#768090'),
      paperElevated: hex('#909AA9'),
    },
    { minutes: deepNightMin, ...MOONLIT_PAPER },
    { minutes: 24 * 60, ...MOONLIT_PAPER },
  ];
}

// Dedicated directional solar colors:
// East horizon (Dawn) = cool rose-pearl skylight + slate-lavender penumbra
// Zenith (Midday) = soft neutral ivory daylight
// West horizon (Golden Hour) = molten amber sun + deep umber-sepia penumbra
const SOLAR_DAWN_GLOW: RgbaTuple = { r: 246, g: 198, b: 196, a: 0.36 };
const SOLAR_GOLDEN_GLOW: RgbaTuple = { r: 246, g: 168, b: 68, a: 0.42 };
const SOLAR_ZENITH_GLOW: RgbaTuple = { r: 252, g: 248, b: 236, a: 0.25 };

const SOLAR_DAWN_SEC: RgbaTuple = { r: 234, g: 196, b: 206, a: 0.17 };
const SOLAR_GOLDEN_SEC: RgbaTuple = { r: 238, g: 184, b: 104, a: 0.19 };
const SOLAR_ZENITH_SEC: RgbaTuple = { r: 248, g: 244, b: 232, a: 0.1 };

const SOLAR_DAWN_DIAG: RgbaTuple = { r: 244, g: 202, b: 204, a: 0.2 };
const SOLAR_GOLDEN_DIAG: RgbaTuple = { r: 246, g: 176, b: 84, a: 0.24 };
const SOLAR_ZENITH_DIAG: RgbaTuple = { r: 252, g: 248, b: 238, a: 0.1 };

const SOLAR_DAWN_PENUMBRA: RgbaTuple = { r: 84, g: 82, b: 108, a: 0.22 };
const SOLAR_GOLDEN_PENUMBRA: RgbaTuple = { r: 108, g: 72, b: 40, a: 0.24 };
const SOLAR_ZENITH_PENUMBRA: RgbaTuple = { r: 138, g: 130, b: 114, a: 0.08 };

// Dedicated cool silvery full-moon colors (ALWAYS cool silver-blue moonlight, never golden at 05:55!)
const MOON_GLOW: RgbaTuple = { r: 218, g: 232, b: 250, a: 0.36 };
const MOON_SEC: RgbaTuple = { r: 196, g: 214, b: 238, a: 0.15 };
const MOON_DIAG: RgbaTuple = { r: 216, g: 230, b: 248, a: 0.2 };
const MOON_PENUMBRA: RgbaTuple = { r: 30, g: 38, b: 54, a: 0.3 };

function computeArcKinematics(u: number) {
  const arcProgress = clamp01(u);
  const arcHeight = Math.sin(arcProgress * Math.PI);
  const grazing = 1 - arcHeight;
  const lightX = -0.04 + 1.08 * arcProgress;
  const lightY = -0.02 - 0.58 * arcHeight;
  const rayX = 0.5 - lightX;
  const rayY = 0.5 - lightY;
  const lightAngleDeg =
    ((Math.atan2(rayX, -rayY) * 180) / Math.PI + 360) % 360;
  const shadowDx = rayX * (1.35 + 4.1 * grazing);
  const shadowDy = 0.4 + 1.25 * grazing;
  const shadowAlpha = 0.14 + 0.21 * grazing;
  return {
    arcProgress,
    arcHeight,
    grazing,
    lightX,
    lightY,
    lightAngleDeg,
    shadowDx,
    shadowDy,
    shadowAlpha,
  };
}

function getPhaseLabel(minutes: number, solar: SolarWindow): string {
  const { sunriseMin, sunsetMin, solarNoonMin } = solar;
  if (minutes < sunriseMin - 65) return 'Moonlit';
  if (minutes < sunriseMin - 15) return 'Pre-Dawn';
  if (minutes < sunriseMin + 65) return 'Dawn';
  if (minutes < solarNoonMin - 75) return 'Morning';
  if (minutes < solarNoonMin + 90) return 'Midday';
  if (minutes < sunsetMin - 75) return 'Afternoon';
  if (minutes < sunsetMin + 10) return 'Golden Hour';
  if (minutes < sunsetMin + 55) return 'Dusk';
  return 'Moonlit';
}

export function getCurrentLocalMinutes(): number {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
}

export function formatMinutesHHMM(
  minutes: number,
  use24Hour = false,
): string {
  const wrapped = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const hrs = Math.floor(wrapped / 60);
  const mins = wrapped % 60;
  const mm = String(mins).padStart(2, '0');
  if (use24Hour) {
    return `${String(hrs).padStart(2, '0')}:${mm}`;
  }
  const period = hrs >= 12 ? 'PM' : 'AM';
  const h12 = hrs % 12 === 0 ? 12 : hrs % 12;
  return `${h12}:${mm} ${period}`;
}

export function computeCelestialState(
  rawMinutes: number,
  date: Date = new Date(),
): CelestialState {
  const minutes = ((rawMinutes % 1440) + 1440) % 1440;
  const solar = computeLocalSolarWindow(date);
  const paperKeyframes = buildPaperKeyframes(solar);

  // 1. Interpolate physical cotton paper & carbon ink palette smoothly across today's solar cycle
  let prev = paperKeyframes[0];
  let next = paperKeyframes[paperKeyframes.length - 1];
  for (let i = 0; i < paperKeyframes.length - 1; i++) {
    if (
      minutes >= paperKeyframes[i].minutes &&
      minutes <= paperKeyframes[i + 1].minutes
    ) {
      prev = paperKeyframes[i];
      next = paperKeyframes[i + 1];
      break;
    }
  }
  const span = Math.max(1, next.minutes - prev.minutes);
  const t = smoothCosine((minutes - prev.minutes) / span);

  // 2. Independent Continuous Sun Arc (sunriseMin - 25 -> sunsetMin + 25) with smooth horizon fade
  const SUN_START = Math.max(0, solar.sunriseMin - 25);
  const SUN_END = Math.min(1440, solar.sunsetMin + 25);
  const SUN_FADE_MIN = Math.min(50, Math.max(25, (SUN_END - SUN_START) * 0.12));
  const SUN_FADE_IN_END = SUN_START + SUN_FADE_MIN;
  const SUN_FADE_OUT_START = SUN_END - SUN_FADE_MIN;

  let sunWeight = 0;
  let sunU = 0;
  if (minutes > SUN_START && minutes < SUN_END) {
    sunU = (minutes - SUN_START) / Math.max(1, SUN_END - SUN_START);
    const fadeIn = smoothCosine(
      (minutes - SUN_START) / Math.max(1, SUN_FADE_IN_END - SUN_START),
    );
    const fadeOut = smoothCosine(
      (SUN_END - minutes) / Math.max(1, SUN_END - SUN_FADE_OUT_START),
    );
    sunWeight = Math.min(fadeIn, fadeOut);
  }
  const sunKin = computeArcKinematics(sunU);

  // Directional solar palette: east horizon (rose-pearl Dawn) -> ivory Zenith -> west horizon (molten amber Golden)
  const solarElev = Math.pow(sunKin.arcHeight, 0.72);
  const westness = smoothCosine(sunKin.arcProgress);
  const horizonGlow = lerpRgba(SOLAR_DAWN_GLOW, SOLAR_GOLDEN_GLOW, westness);
  const horizonSec = lerpRgba(SOLAR_DAWN_SEC, SOLAR_GOLDEN_SEC, westness);
  const horizonDiag = lerpRgba(SOLAR_DAWN_DIAG, SOLAR_GOLDEN_DIAG, westness);
  const horizonPen = lerpRgba(
    SOLAR_DAWN_PENUMBRA,
    SOLAR_GOLDEN_PENUMBRA,
    westness,
  );
  const sunGlowBase = lerpRgba(horizonGlow, SOLAR_ZENITH_GLOW, solarElev);
  const sunSecBase = lerpRgba(horizonSec, SOLAR_ZENITH_SEC, solarElev);
  const sunDiagBase = lerpRgba(horizonDiag, SOLAR_ZENITH_DIAG, solarElev);
  const sunPenBase = lerpRgba(horizonPen, SOLAR_ZENITH_PENUMBRA, solarElev);
  const sunProx = 0.96 + 0.36 * sunKin.grazing;

  const sunBeam: CelestialBeam = {
    body: 'sun',
    weight: sunWeight,
    arcProgress: sunKin.arcProgress,
    arcHeight: sunKin.arcHeight,
    lightX: sunKin.lightX,
    lightY: sunKin.lightY,
    lightAngleDeg: sunKin.lightAngleDeg,
    glowRgba: rgbaToCss({
      ...sunGlowBase,
      a: sunGlowBase.a * sunProx * sunWeight,
    }),
    glowSecondaryRgba: rgbaToCss({
      ...sunSecBase,
      a: sunSecBase.a * (1.02 + 0.22 * sunKin.grazing) * sunWeight,
    }),
    shaftRgba: rgbaToCss({
      ...sunGlowBase,
      a:
        Math.min(0.46, sunGlowBase.a * (0.72 + 0.48 * sunKin.grazing)) *
        sunWeight,
    }),
    diagonalLitRgba: rgbaToCss({
      ...sunDiagBase,
      a: sunDiagBase.a * (0.92 + 0.48 * sunKin.grazing) * sunWeight,
    }),
    penumbraRgba: rgbaToCss({
      ...sunPenBase,
      a: sunPenBase.a * (1.05 + 0.45 * sunKin.grazing) * sunWeight,
    }),
  };

  // 3. Independent Continuous Full Moon Arc (sunsetMin + 10 -> sunriseMin + 10 wrapping midnight)
  const MOON_START = Math.min(1435, solar.sunsetMin + 10);
  const MOON_END = Math.max(5, solar.sunriseMin + 10);
  const MOON_DURATION = Math.max(60, 1440 - MOON_START + MOON_END);
  const MOON_FADE_MS = Math.min(50, MOON_DURATION * 0.12);

  let moonWeight = 0;
  let moonU = 0;
  const inMoonWindow = minutes > MOON_START || minutes < MOON_END;
  if (inMoonWindow) {
    const elapsedMoon =
      minutes >= MOON_START ? minutes - MOON_START : minutes + (1440 - MOON_START);
    moonU = elapsedMoon / MOON_DURATION;
    const fadeIn = smoothCosine(elapsedMoon / MOON_FADE_MS);
    const fadeOut = smoothCosine((MOON_DURATION - elapsedMoon) / MOON_FADE_MS);
    moonWeight = Math.min(fadeIn, fadeOut);
  }
  const moonKin = computeArcKinematics(moonU);
  const moonProx = 0.96 + 0.36 * moonKin.grazing;

  const moonBeam: CelestialBeam = {
    body: 'moon',
    weight: moonWeight,
    arcProgress: moonKin.arcProgress,
    arcHeight: moonKin.arcHeight,
    lightX: moonKin.lightX,
    lightY: moonKin.lightY,
    lightAngleDeg: moonKin.lightAngleDeg,
    glowRgba: rgbaToCss({
      ...MOON_GLOW,
      a: MOON_GLOW.a * moonProx * moonWeight,
    }),
    glowSecondaryRgba: rgbaToCss({
      ...MOON_SEC,
      a: MOON_SEC.a * (1.02 + 0.22 * moonKin.grazing) * moonWeight,
    }),
    shaftRgba: rgbaToCss({
      ...MOON_GLOW,
      a:
        Math.min(0.44, MOON_GLOW.a * (0.72 + 0.46 * moonKin.grazing)) *
        moonWeight,
    }),
    diagonalLitRgba: rgbaToCss({
      ...MOON_DIAG,
      a: MOON_DIAG.a * (0.92 + 0.48 * moonKin.grazing) * moonWeight,
    }),
    penumbraRgba: rgbaToCss({
      ...MOON_PENUMBRA,
      a: MOON_PENUMBRA.a * (1.0 + 0.42 * moonKin.grazing) * moonWeight,
    }),
  };

  // 4. Continuously blended convex fiber micro-shadows (smoothly diffuses through twilight crossover with ZERO snap!)
  const totalWeight = sunWeight + moonWeight;
  const safeTotal = Math.max(0.001, totalWeight);
  const dominance = Math.abs(sunWeight - moonWeight) / safeTotal;
  const rawDx =
    (sunKin.shadowDx * sunWeight + moonKin.shadowDx * moonWeight) / safeTotal;
  const rawDy =
    (sunKin.shadowDy * sunWeight + moonKin.shadowDy * moonWeight) / safeTotal;
  const rawAlpha =
    (sunKin.shadowAlpha * sunWeight + moonKin.shadowAlpha * moonWeight) /
    safeTotal;

  // During exact twilight overlap (sunWeight ~ moonWeight), opposite horizons soften into diffuse ambient light
  const shadowDx = rawDx * (0.15 + 0.85 * dominance);
  const shadowDy = rawDy;
  const shadowAlpha =
    rawAlpha * clamp01(totalWeight) * (0.35 + 0.65 * dominance);

  const body: CelestialBody = sunWeight >= moonWeight ? 'sun' : 'moon';
  const dominantKin = body === 'sun' ? sunKin : moonKin;
  const grazing =
    (sunKin.grazing * sunWeight + moonKin.grazing * moonWeight) / safeTotal;

  const paperBaseRgb = lerpRgb(prev.paperBase, next.paperBase, t);
  const paperDeepRgb = lerpRgb(prev.paperDeep, next.paperDeep, t);
  const paperElevatedRgb = lerpRgb(prev.paperElevated, next.paperElevated, t);
  const inkRgb = lerpRgb(prev.ink, next.ink, t);
  const inkMutedRgb = lerpRgb(prev.inkMuted, next.inkMuted, t);
  const inkFaintRgb = lerpRgb(prev.inkFaint, next.inkFaint, t);
  const accentRgb = lerpRgb(prev.accent, next.accent, t);
  const rustRgb = lerpRgb(prev.rust, next.rust, t);
  const lightTintRgb = lerpRgb(prev.lightTint, next.lightTint, t);
  const fiberShadowRgb = lerpRgb(prev.fiberShadow, next.fiberShadow, t);

  const convexBodyRgb = lerpRgb(paperBaseRgb, lightTintRgb, 0.11 + 0.05 * grazing);
  const ruleAlpha = lerp(prev.ruleAlpha, next.ruleAlpha, t);
  const accentWashAlpha = lerp(prev.accentWashAlpha, next.accentWashAlpha, t);

  return {
    minutesOfDay: minutes,
    sunriseMin: solar.sunriseMin,
    sunsetMin: solar.sunsetMin,
    solarNoonMin: solar.solarNoonMin,
    body,
    phaseLabel: getPhaseLabel(minutes, solar),
    sunBeam,
    moonBeam,
    lightX: dominantKin.lightX,
    lightY: dominantKin.lightY,
    grazing,
    shadowDx,
    shadowDy,
    shadowAlpha,
    paperBase: rgbToHex(paperBaseRgb),
    paperDeep: rgbToHex(paperDeepRgb),
    paperElevated: rgbToHex(paperElevatedRgb),
    ink: rgbToHex(inkRgb),
    inkMuted: rgbToHex(inkMutedRgb),
    inkFaint: rgbToHex(inkFaintRgb),
    rule: `rgba(${Math.round(inkRgb.r)}, ${Math.round(inkRgb.g)}, ${Math.round(inkRgb.b)}, ${ruleAlpha.toFixed(3)})`,
    accent: rgbToHex(accentRgb),
    accentWash: `rgba(${Math.round(accentRgb.r)}, ${Math.round(accentRgb.g)}, ${Math.round(accentRgb.b)}, ${accentWashAlpha.toFixed(3)})`,
    vermilion: rgbToHex(rustRgb),
    rust: rgbToHex(rustRgb),
    rustWash: `rgba(${Math.round(rustRgb.r)}, ${Math.round(rustRgb.g)}, ${Math.round(rustRgb.b)}, 0.10)`,
    paperBaseRgb,
    convexBodyRgb,
    fiberShadowRgb,
  };
}
