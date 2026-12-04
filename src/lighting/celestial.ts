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

export interface CelestialState {
  minutesOfDay: number;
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

export const CELESTIAL_PRESETS: readonly CelestialPreset[] = [
  { id: 'dawn', label: 'Dawn', minutes: 6 * 60 + 30 }, // 06:30
  { id: 'noon', label: 'Noon', minutes: 12 * 60 + 30 }, // 12:30
  { id: 'golden', label: 'Golden', minutes: 18 * 60 + 15 }, // 18:15
  { id: 'moonlit', label: 'Moonlit', minutes: 23 * 60 + 30 }, // 23:30
] as const;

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
  paperBase: hex('#8C96A6'),
  paperDeep: hex('#7D8798'),
  paperElevated: hex('#98A2B2'),
  ink: hex('#16181D'),
  inkMuted: hex('#2B313C'),
  inkFaint: hex('#3E4654'),
  ruleAlpha: 0.26,
  accent: hex('#183A2C'),
  accentWashAlpha: 0.13,
  rust: hex('#7D301A'),
  lightTint: { r: 214, g: 228, b: 246 },
  fiberShadow: { r: 34, g: 42, b: 56 },
};

const PAPER_KEYFRAMES: readonly PaperKeyframe[] = [
  { minutes: 0, ...MOONLIT_PAPER },
  {
    minutes: 4 * 60 + 45, // 04:45 Late Moonlit
    ...MOONLIT_PAPER,
    paperBase: hex('#8E98A8'),
    paperDeep: hex('#7F899A'),
    paperElevated: hex('#9AA4B4'),
  },
  {
    minutes: 5 * 60 + 45, // 05:45 Dawn Twilight Crossover
    paperBase: hex('#BCB9B6'),
    paperDeep: hex('#AEA9A4'),
    paperElevated: hex('#C7C3BF'),
    ink: hex('#1D1E20'),
    inkMuted: hex('#43423F'),
    inkFaint: hex('#64615B'),
    ruleAlpha: 0.24,
    accent: hex('#214233'),
    accentWashAlpha: 0.1,
    rust: hex('#8E3B22'),
    lightTint: { r: 242, g: 216, b: 186 },
    fiberShadow: { r: 78, g: 76, b: 82 },
  },
  {
    minutes: 6 * 60 + 30, // 06:30 Dawn
    paperBase: hex('#E9D8BE'),
    paperDeep: hex('#DEC9A9'),
    paperElevated: hex('#F1E3CC'),
    ink: hex('#26231F'),
    inkMuted: hex('#5B554C'),
    inkFaint: hex('#837A6D'),
    ruleAlpha: 0.23,
    accent: hex('#2A4B3A'),
    accentWashAlpha: 0.09,
    rust: hex('#9E4428'),
    lightTint: { r: 252, g: 214, b: 148 },
    fiberShadow: { r: 118, g: 94, b: 64 },
  },
  {
    minutes: 8 * 60 + 30, // 08:30 Morning
    paperBase: hex('#EFEAE0'),
    paperDeep: hex('#E4DEC9'),
    paperElevated: hex('#F6F2E9'),
    ink: hex('#262420'),
    inkMuted: hex('#5E5A52'),
    inkFaint: hex('#8A857A'),
    ruleAlpha: 0.22,
    accent: hex('#2A4B3A'),
    accentWashAlpha: 0.08,
    rust: hex('#9E4428'),
    lightTint: { r: 252, g: 244, b: 224 },
    fiberShadow: { r: 150, g: 140, b: 122 },
  },
  {
    minutes: 12 * 60 + 40, // 12:40 Midday Zenith
    paperBase: hex('#F1EDE4'),
    paperDeep: hex('#E7E2D6'),
    paperElevated: hex('#F7F4EC'),
    ink: hex('#262420'),
    inkMuted: hex('#5E5A52'),
    inkFaint: hex('#8C877C'),
    ruleAlpha: 0.22,
    accent: hex('#2A4B3A'),
    accentWashAlpha: 0.08,
    rust: hex('#9E4428'),
    lightTint: { r: 252, g: 250, b: 244 },
    fiberShadow: { r: 162, g: 154, b: 138 },
  },
  {
    minutes: 16 * 60, // 16:00 Afternoon
    paperBase: hex('#EFE9DD'),
    paperDeep: hex('#E4DCCB'),
    paperElevated: hex('#F5F0E6'),
    ink: hex('#262420'),
    inkMuted: hex('#5E5A52'),
    inkFaint: hex('#8A8478'),
    ruleAlpha: 0.22,
    accent: hex('#2A4B3A'),
    accentWashAlpha: 0.08,
    rust: hex('#9E4428'),
    lightTint: { r: 252, g: 238, b: 208 },
    fiberShadow: { r: 146, g: 134, b: 112 },
  },
  {
    minutes: 18 * 60 + 15, // 18:15 Golden Hour
    paperBase: hex('#EBDAC1'),
    paperDeep: hex('#DEC9A9'),
    paperElevated: hex('#F1E3CC'),
    ink: hex('#26231F'),
    inkMuted: hex('#5B544A'),
    inkFaint: hex('#82786B'),
    ruleAlpha: 0.23,
    accent: hex('#2A4B3A'),
    accentWashAlpha: 0.09,
    rust: hex('#9E4428'),
    lightTint: { r: 252, g: 210, b: 142 },
    fiberShadow: { r: 114, g: 88, b: 58 },
  },
  {
    minutes: 19 * 60 + 30, // 19:30 Dusk Twilight Crossover
    paperBase: hex('#BEB9B4'),
    paperDeep: hex('#AFA9A4'),
    paperElevated: hex('#C9C4BF'),
    ink: hex('#1C1D20'),
    inkMuted: hex('#414246'),
    inkFaint: hex('#616266'),
    ruleAlpha: 0.25,
    accent: hex('#204133'),
    accentWashAlpha: 0.11,
    rust: hex('#8D3A21'),
    lightTint: { r: 226, g: 218, b: 220 },
    fiberShadow: { r: 68, g: 68, b: 78 },
  },
  {
    minutes: 20 * 60 + 45, // 20:45 Moonlit Settled
    ...MOONLIT_PAPER,
    paperBase: hex('#929CAB'),
    paperDeep: hex('#838D9D'),
    paperElevated: hex('#9EA8B7'),
  },
  { minutes: 23 * 60 + 30, ...MOONLIT_PAPER },
  { minutes: 24 * 60, ...MOONLIT_PAPER },
];

// Dedicated warm solar colors (interpolated by solar elevation so Sun is ALWAYS warm golden/ivory, never silver!)
const SOLAR_HORIZON_GLOW: RgbaTuple = { r: 248, g: 186, b: 92, a: 0.38 };
const SOLAR_ZENITH_GLOW: RgbaTuple = { r: 252, g: 248, b: 236, a: 0.25 };
const SOLAR_HORIZON_SEC: RgbaTuple = { r: 244, g: 202, b: 130, a: 0.17 };
const SOLAR_ZENITH_SEC: RgbaTuple = { r: 248, g: 244, b: 232, a: 0.1 };
const SOLAR_HORIZON_DIAG: RgbaTuple = { r: 248, g: 194, b: 108, a: 0.22 };
const SOLAR_ZENITH_DIAG: RgbaTuple = { r: 252, g: 248, b: 238, a: 0.1 };
const SOLAR_HORIZON_PENUMBRA: RgbaTuple = { r: 104, g: 82, b: 58, a: 0.22 };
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

function getPhaseLabel(minutes: number): string {
  if (minutes < 5 * 60) return 'Moonlit';
  if (minutes < 6 * 60) return 'Pre-Dawn';
  if (minutes < 7 * 60 + 45) return 'Dawn';
  if (minutes < 11 * 60) return 'Morning';
  if (minutes < 14 * 60 + 30) return 'Midday';
  if (minutes < 17 * 60 + 15) return 'Afternoon';
  if (minutes < 19 * 60 + 15) return 'Golden Hour';
  if (minutes < 20 * 60 + 15) return 'Dusk';
  return 'Moonlit';
}

export function getCurrentLocalMinutes(): number {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
}

export function formatMinutesHHMM(minutes: number): string {
  const wrapped = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const hrs = Math.floor(wrapped / 60);
  const mins = wrapped % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

export function computeCelestialState(rawMinutes: number): CelestialState {
  const minutes = ((rawMinutes % 1440) + 1440) % 1440;

  // 1. Interpolate physical cotton paper & carbon ink palette smoothly across 24h
  let prev = PAPER_KEYFRAMES[0];
  let next = PAPER_KEYFRAMES[PAPER_KEYFRAMES.length - 1];
  for (let i = 0; i < PAPER_KEYFRAMES.length - 1; i++) {
    if (
      minutes >= PAPER_KEYFRAMES[i].minutes &&
      minutes <= PAPER_KEYFRAMES[i + 1].minutes
    ) {
      prev = PAPER_KEYFRAMES[i];
      next = PAPER_KEYFRAMES[i + 1];
      break;
    }
  }
  const span = Math.max(1, next.minutes - prev.minutes);
  const t = smoothCosine((minutes - prev.minutes) / span);

  // 2. Independent Continuous Sun Arc (05:35 -> 19:45) with smooth 50-min horizon fade-in & fade-out
  const SUN_START = 5 * 60 + 35; // 05:35 (335)
  const SUN_END = 19 * 60 + 45; // 19:45 (1185)
  const SUN_FADE_IN_END = 6 * 60 + 25; // 06:25 (385)
  const SUN_FADE_OUT_START = 18 * 60 + 55; // 18:55 (1135)

  let sunWeight = 0;
  let sunU = 0;
  if (minutes > SUN_START && minutes < SUN_END) {
    sunU = (minutes - SUN_START) / (SUN_END - SUN_START);
    const fadeIn = smoothCosine(
      (minutes - SUN_START) / (SUN_FADE_IN_END - SUN_START),
    );
    const fadeOut = smoothCosine(
      (SUN_END - minutes) / (SUN_END - SUN_FADE_OUT_START),
    );
    sunWeight = Math.min(fadeIn, fadeOut);
  }
  const sunKin = computeArcKinematics(sunU);

  // Warm solar palette interpolated purely by solar arcHeight (golden at horizon, soft ivory at zenith)
  const solarElev = Math.pow(sunKin.arcHeight, 0.72);
  const sunGlowBase = lerpRgba(SOLAR_HORIZON_GLOW, SOLAR_ZENITH_GLOW, solarElev);
  const sunSecBase = lerpRgba(SOLAR_HORIZON_SEC, SOLAR_ZENITH_SEC, solarElev);
  const sunDiagBase = lerpRgba(SOLAR_HORIZON_DIAG, SOLAR_ZENITH_DIAG, solarElev);
  const sunPenBase = lerpRgba(
    SOLAR_HORIZON_PENUMBRA,
    SOLAR_ZENITH_PENUMBRA,
    solarElev,
  );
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

  // 3. Independent Continuous Full Moon Arc (19:15 -> 06:05) with smooth 50-min horizon fade-in & fade-out
  const MOON_START = 19 * 60 + 15; // 19:15 (1155)
  const MOON_END = 6 * 60 + 5; // 06:05 (365)
  const MOON_DURATION = 1440 - MOON_START + MOON_END; // 650 min
  const MOON_FADE_MS = 50; // 19:15->20:05 fade-in, 05:15->06:05 fade-out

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
    body,
    phaseLabel: getPhaseLabel(minutes),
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
    rust: rgbToHex(rustRgb),
    rustWash: `rgba(${Math.round(rustRgb.r)}, ${Math.round(rustRgb.g)}, ${Math.round(rustRgb.b)}, 0.10)`,
    paperBaseRgb,
    convexBodyRgb,
    fiberShadowRgb,
  };
}
