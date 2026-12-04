export type CelestialBody = 'sun' | 'moon';

export interface RgbTuple {
  r: number;
  g: number;
  b: number;
}

export interface CelestialState {
  minutesOfDay: number;
  body: CelestialBody;
  phaseLabel: string;
  /** Normalized progress u in [0, 1] along the current Sun or Moon arc (0=rise top-left, 0.5=zenith, 1=set top-right) */
  arcProgress: number;
  /** sin(u * PI): 0 at rise/set monitor corners, 1 at high distant zenith */
  arcHeight: number;
  /** Horizontal position of celestial light source (-0.04..1.04) */
  lightX: number;
  /** Vertical position above top edge of monitor (-0.02 closest at corners .. -0.60 farthest at zenith) */
  lightY: number;
  /** CSS linear-gradient angle (deg) flowing from (lightX, lightY) across sheet center to far shadow corner */
  lightAngleDeg: number;
  /** Directional micro-shadow cast vector in CSS px (down-right at rise, short down at zenith, down-left at set) */
  shadowDx: number;
  shadowDy: number;
  /** Micro-shadow opacity (higher at grazing low angles, softer at distant zenith) */
  shadowAlpha: number;
  /** Grazing intensity (1 at rise/set corners, 0 at zenith) */
  grazing: number;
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
  /** Paper-matched subtle convex pulp tone (never bright white lint) */
  convexBodyRgb: RgbTuple;
  fiberShadowRgb: RgbTuple;
  /** Diffuse window/sky light overlay washes */
  glowRgba: string;
  glowSecondaryRgba: string;
  shaftRgba: string;
  diagonalLitRgba: string;
  shadowFalloffRgba: string;
  penumbraCornerRgba: string;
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

interface CelestialKeyframe {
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
  glow: RgbaTuple;
  glowSecondary: RgbaTuple;
  diagonalLit: RgbaTuple;
  shadowFalloff: RgbaTuple;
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
  return `rgba(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)}, ${Math.min(0.65, c.a).toFixed(3)})`;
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
  const clamped = Math.max(0, Math.min(1, t));
  return 0.5 - 0.5 * Math.cos(clamped * Math.PI);
}

const MOONLIT_BASE: Omit<CelestialKeyframe, 'minutes'> = {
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
  glow: { r: 218, g: 232, b: 250, a: 0.34 },
  glowSecondary: { r: 196, g: 214, b: 238, a: 0.14 },
  diagonalLit: { r: 216, g: 230, b: 248, a: 0.18 },
  shadowFalloff: { r: 32, g: 40, b: 54, a: 0.28 },
};

const KEYFRAMES: readonly CelestialKeyframe[] = [
  { minutes: 0, ...MOONLIT_BASE },
  {
    minutes: 4 * 60 + 30, // 04:30 Late Moonlit
    ...MOONLIT_BASE,
    paperBase: hex('#8E98A8'),
    paperDeep: hex('#7F899A'),
    paperElevated: hex('#9AA4B4'),
  },
  {
    minutes: 5 * 60 + 30, // 05:30 Pre-Dawn Twilight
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
    glow: { r: 242, g: 196, b: 142, a: 0.24 },
    glowSecondary: { r: 218, g: 198, b: 180, a: 0.1 },
    diagonalLit: { r: 238, g: 202, b: 158, a: 0.14 },
    shadowFalloff: { r: 62, g: 66, b: 78, a: 0.18 },
  },
  {
    minutes: 6 * 60 + 30, // 06:30 Dawn (Top-Left East grazing sunlight)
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
    glow: { r: 248, g: 188, b: 96, a: 0.36 },
    glowSecondary: { r: 244, g: 206, b: 138, a: 0.15 },
    diagonalLit: { r: 248, g: 196, b: 112, a: 0.2 },
    shadowFalloff: { r: 108, g: 86, b: 60, a: 0.16 },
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
    glow: { r: 252, g: 240, b: 210, a: 0.26 },
    glowSecondary: { r: 248, g: 238, b: 218, a: 0.11 },
    diagonalLit: { r: 252, g: 242, b: 216, a: 0.12 },
    shadowFalloff: { r: 126, g: 116, b: 98, a: 0.09 },
  },
  {
    minutes: 12 * 60 + 45, // 12:45 Midday Zenith (High overhead sunlit cotton)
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
    glow: { r: 252, g: 249, b: 238, a: 0.24 },
    glowSecondary: { r: 248, g: 244, b: 234, a: 0.09 },
    diagonalLit: { r: 252, g: 249, b: 240, a: 0.09 },
    shadowFalloff: { r: 138, g: 130, b: 114, a: 0.06 },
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
    glow: { r: 250, g: 226, b: 176, a: 0.28 },
    glowSecondary: { r: 246, g: 224, b: 182, a: 0.11 },
    diagonalLit: { r: 250, g: 230, b: 186, a: 0.14 },
    shadowFalloff: { r: 122, g: 110, b: 92, a: 0.1 },
  },
  {
    minutes: 18 * 60 + 15, // 18:15 Golden Hour (Top-Right West grazing sunlight)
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
    glow: { r: 248, g: 186, b: 92, a: 0.36 },
    glowSecondary: { r: 242, g: 198, b: 122, a: 0.16 },
    diagonalLit: { r: 248, g: 192, b: 106, a: 0.2 },
    shadowFalloff: { r: 102, g: 82, b: 58, a: 0.18 },
  },
  {
    minutes: 19 * 60 + 30, // 19:30 Dusk Twilight (Sun/Moon arc handoff)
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
    glow: { r: 224, g: 204, b: 196, a: 0.22 },
    glowSecondary: { r: 196, g: 202, b: 220, a: 0.11 },
    diagonalLit: { r: 218, g: 212, b: 218, a: 0.13 },
    shadowFalloff: { r: 54, g: 58, b: 74, a: 0.22 },
  },
  {
    minutes: 21 * 60, // 21:00 Moonrise (Top-Left grazing silvery moonlight)
    ...MOONLIT_BASE,
    paperBase: hex('#929CAB'),
    paperDeep: hex('#838D9D'),
    paperElevated: hex('#9EA8B7'),
  },
  {
    minutes: 23 * 60 + 30, // 23:30 Moonlit Night
    ...MOONLIT_BASE,
  },
  { minutes: 24 * 60, ...MOONLIT_BASE },
];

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

  let prev = KEYFRAMES[0];
  let next = KEYFRAMES[KEYFRAMES.length - 1];
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    if (minutes >= KEYFRAMES[i].minutes && minutes <= KEYFRAMES[i + 1].minutes) {
      prev = KEYFRAMES[i];
      next = KEYFRAMES[i + 1];
      break;
    }
  }

  const span = Math.max(1, next.minutes - prev.minutes);
  const t = smoothCosine((minutes - prev.minutes) / span);

  // Identical physical Left -> Overhead-Far -> Right arc for BOTH Sun (06:00->19:30) and Moon (19:30->06:00)
  const SUN_RISE = 6 * 60; // 06:00 (360)
  const SUN_SET = 19 * 60 + 30; // 19:30 (1170)
  const isSun = minutes >= SUN_RISE && minutes < SUN_SET;
  const body: CelestialBody = isSun ? 'sun' : 'moon';

  const u = isSun
    ? (minutes - SUN_RISE) / (SUN_SET - SUN_RISE)
    : ((minutes - SUN_SET + 1440) % 1440) / (1440 - (SUN_SET - SUN_RISE));

  const arcProgress = Math.max(0, Math.min(1, u));
  const arcHeight = Math.sin(arcProgress * Math.PI); // 0 at rise/set corners, 1 at zenith (12:45 / 00:45)
  const grazing = 1 - arcHeight;

  // Closest to top-left/top-right monitor corners at Rise/Set; highest & farthest above center at Zenith
  const lightX = -0.04 + 1.08 * arcProgress;
  const lightY = -0.02 - 0.58 * arcHeight;

  // CSS linear-gradient angle flowing from (lightX, lightY) across sheet center (0.5, 0.5)
  const rayX = 0.5 - lightX;
  const rayY = 0.5 - lightY;
  const lightAngleDeg =
    ((Math.atan2(rayX, -rayY) * 180) / Math.PI + 360) % 360;

  // Directional micro-shadow cast vector pointing AWAY from (lightX, lightY):
  // Rise (u~0.08): long grazing down-right (~ +2.45px, +1.35px)
  // Zenith (u=0.5): short straight-down (0px, +0.40px)
  // Set (u~0.92): long grazing down-left (~ -2.45px, +1.35px)
  const shadowDx = rayX * (1.35 + 4.1 * grazing);
  const shadowDy = 0.4 + 1.25 * grazing;
  const shadowAlpha = 0.14 + 0.21 * grazing;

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

  // Paper-matched convex cotton pulp body: nudged only a gentle whisper (11%) toward light tint — ZERO bright white lint!
  const convexBodyRgb = lerpRgb(paperBaseRgb, lightTintRgb, 0.11 + 0.05 * grazing);

  const ruleAlpha = lerp(prev.ruleAlpha, next.ruleAlpha, t);
  const accentWashAlpha = lerp(prev.accentWashAlpha, next.accentWashAlpha, t);

  // Boost directional glow & opposite penumbra cleanly at grazing Rise/Set angles (never clipping to white)
  const proximityBoost = 0.96 + 0.42 * grazing;
  const glowRaw = lerpRgba(prev.glow, next.glow, t);
  const glowSecRaw = lerpRgba(prev.glowSecondary, next.glowSecondary, t);
  const diagRaw = lerpRgba(prev.diagonalLit, next.diagonalLit, t);
  const falloffRaw = lerpRgba(prev.shadowFalloff, next.shadowFalloff, t);

  return {
    minutesOfDay: minutes,
    body,
    phaseLabel: getPhaseLabel(minutes),
    arcProgress,
    arcHeight,
    lightX,
    lightY,
    lightAngleDeg,
    shadowDx,
    shadowDy,
    shadowAlpha,
    grazing,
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
    glowRgba: rgbaToCss({ ...glowRaw, a: glowRaw.a * proximityBoost }),
    glowSecondaryRgba: rgbaToCss({
      ...glowSecRaw,
      a: glowSecRaw.a * (1.05 + 0.25 * grazing),
    }),
    shaftRgba: rgbaToCss({
      ...glowRaw,
      a: Math.min(0.46, glowRaw.a * (0.72 + 0.52 * grazing)),
    }),
    diagonalLitRgba: rgbaToCss({
      ...diagRaw,
      a: diagRaw.a * (0.95 + 0.55 * grazing),
    }),
    shadowFalloffRgba: rgbaToCss({
      ...falloffRaw,
      a: falloffRaw.a * (1.15 + 0.45 * grazing),
    }),
    penumbraCornerRgba: rgbaToCss({
      ...falloffRaw,
      a: falloffRaw.a * (0.95 + 0.55 * grazing),
    }),
  };
}
