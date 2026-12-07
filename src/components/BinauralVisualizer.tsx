import { memo, useEffect, useRef, type MutableRefObject } from 'react';
import { isHostHidden, subscribeHostVisibility } from '../native/macBridge';
import {
  DEFAULT_NOISE_TONE,
  type AudioMixConfig,
  type AudioTelemetry,
  getBinauralBand,
} from '../types/audio';

interface BinauralVisualizerProps {
  config: AudioMixConfig;
  telemetry: AudioTelemetry;
  isPlaying: boolean;
  neuralBypass?: boolean;
  variant?: 'sanctuary' | 'lab';
  onTogglePlay?: () => void;
  waveSnapshotRef?: MutableRefObject<(() => number[]) | null>;
  /** True while another surface covers the wave. */
  occluded?: boolean;
}

interface FrozenWaveSnapshot {
  seed: number;
  primaryYNorm: Float32Array;
  secondaryYNorm: Float32Array;
  bleedMod: Float32Array;
  driftY: Float32Array;
}

const WAVE_SAMPLES = 160;
const PAUSE_BLEED_MS = 4000;
const PLAY_WICK_MS = 440;
// Settled waves draw at 30 fps. Bleed and wick transitions use the display rate.
const SETTLED_FRAME_INTERVAL_MS = 1000 / 30;
// Allows for rAF timestamp jitter, so 60 Hz does not fall to 20 fps.
const FRAME_JITTER_TOLERANCE_MS = 2;
// Per-second smoothing rates (equal to 0.08 and 0.06 per frame at 60 Hz).
const PURE_ENERGY_LIVE_RATE = 5;
const PURE_ENERGY_REST_RATE = 3.71;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function nextEntropySeed(): number {
  const timeBits = Math.floor(performance.now() * 1000) ^ Date.now();
  const randBits = Math.floor(Math.random() * 0xffffffff);
  return ((timeBits ^ randBits ^ 0x9e3779b9) >>> 0) || 1;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

function parseCssColorRgb(
  raw: string,
  fallback: [number, number, number],
): [number, number, number] {
  const trimmed = raw.trim();
  if (trimmed.startsWith('#') && trimmed.length === 7) {
    const r = parseInt(trimmed.slice(1, 3), 16);
    const g = parseInt(trimmed.slice(3, 5), 16);
    const b = parseInt(trimmed.slice(5, 7), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [r, g, b];
    }
  }
  const match = trimmed.match(/rgb\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i);
  if (match) {
    return [Number(match[1]), Number(match[2]), Number(match[3])];
  }
  return fallback;
}

function easeOutCubic(t: number): number {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 3);
}

function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/**
 * Captures the exact frozen primary & secondary wave curves along with a unique
 * 1D capillary paper-grain wicking profile so ink bleeds organically along cotton fibers.
 */
function captureFrozenWave(
  samplePrimaryYNorm: (u: number) => number,
  sampleSecondaryYNorm: (u: number) => number,
  seed: number,
): FrozenWaveSnapshot {
  const rand = mulberry32(seed);
  const primaryYNorm = new Float32Array(WAVE_SAMPLES);
  const secondaryYNorm = new Float32Array(WAVE_SAMPLES);
  const bleedMod = new Float32Array(WAVE_SAMPLES);
  const driftY = new Float32Array(WAVE_SAMPLES);

  // Fresh harmonic phases for organic, non-uniform cotton-tooth capillary wicking
  const p1 = rand() * Math.PI * 2;
  const p2 = rand() * Math.PI * 2;
  const p3 = rand() * Math.PI * 2;
  const p4 = rand() * Math.PI * 2;
  const d1 = rand() * Math.PI * 2;
  const d2 = rand() * Math.PI * 2;
  const d3 = rand() * Math.PI * 2;

  for (let i = 0; i < WAVE_SAMPLES; i++) {
    const u = i / (WAVE_SAMPLES - 1);
    primaryYNorm[i] = samplePrimaryYNorm(u);
    secondaryYNorm[i] = sampleSecondaryYNorm(u);

    // Smooth sum of low/mid spatial harmonics -> uneven cotton fiber wicking (~0.52..1.58)
    const grain =
      0.24 * Math.sin(u * Math.PI * 2 * 3 + p1) +
      0.18 * Math.sin(u * Math.PI * 2 * 7 + p2) +
      0.12 * Math.sin(u * Math.PI * 2 * 13 + p3) +
      0.08 * Math.sin(u * Math.PI * 2 * 21 + p4);
    bleedMod[i] = clamp(1.0 + grain, 0.5, 1.6);

    // Subtle organic vertical capillary drift (±2.2 CSS px at full soak)
    const drift =
      0.5 * Math.sin(u * Math.PI * 2 * 2.5 + d1) +
      0.32 * Math.sin(u * Math.PI * 2 * 6.5 + d2) +
      0.18 * Math.sin(u * Math.PI * 2 * 11.5 + d3);
    driftY[i] = drift * 2.2;
  }

  return {
    seed,
    primaryYNorm,
    secondaryYNorm,
    bleedMod,
    driftY,
  };
}

const GAUSSIAN_OFF_AXIS_PX = 16000;

/**
 * Traces a closed organic variable-width ink ribbon along yCoords[0..N-1].
 */
function traceOrganicBleedRibbonPath(
  ctx: CanvasRenderingContext2D,
  padX: number,
  innerW: number,
  yCoords: Float32Array,
  bleedMod: Float32Array,
  driftY: Float32Array,
  baseWidthPx: number,
  modStrength: number,
  driftScalePx: number,
) {
  const n = yCoords.length;
  const baseHalf = baseWidthPx * 0.5;

  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1);
    const x = padX + u * innerW;
    const edgeTaper = Math.pow(Math.sin(u * Math.PI), 0.55);
    const halfW = Math.max(
      0.25,
      baseHalf * (1 + (bleedMod[i] - 1) * modStrength) * (0.12 + 0.88 * edgeTaper),
    );
    const y = yCoords[i] + driftY[i] * driftScalePx - halfW;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  for (let i = n - 1; i >= 0; i--) {
    const u = i / (n - 1);
    const x = padX + u * innerW;
    const edgeTaper = Math.pow(Math.sin(u * Math.PI), 0.55);
    const halfW = Math.max(
      0.25,
      baseHalf * (1 + (bleedMod[i] - 1) * modStrength) * (0.12 + 0.88 * edgeTaper),
    );
    const y = yCoords[i] + driftY[i] * driftScalePx + halfW;
    ctx.lineTo(x, y);
  }
  ctx.closePath();
}

/**
 * Hardware-accelerated off-axis Gaussian projection using Canvas 2D shadowBlur.
 * Works identically on Apple WebKit (Safari & macOS WKWebView), Chrome, and Firefox
 * (unlike ctx.filter = 'blur(...)' which WebKit ignores).
 */
function fillGaussianBleedRibbon(
  ctx: CanvasRenderingContext2D,
  padX: number,
  innerW: number,
  yCoords: Float32Array,
  bleedMod: Float32Array,
  driftY: Float32Array,
  baseWidthPx: number,
  modStrength: number,
  driftScalePx: number,
  blurPx: number,
  rgbStr: string,
  alpha: number,
) {
  if (alpha <= 0.001) return;
  ctx.save();
  if (blurPx > 0.12) {
    ctx.translate(0, -GAUSSIAN_OFF_AXIS_PX);
    ctx.shadowColor = `rgba(${rgbStr}, ${alpha.toFixed(4)})`;
    ctx.shadowBlur = blurPx * 1.65;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = GAUSSIAN_OFF_AXIS_PX;
    traceOrganicBleedRibbonPath(
      ctx,
      padX,
      innerW,
      yCoords,
      bleedMod,
      driftY,
      baseWidthPx,
      modStrength,
      driftScalePx,
    );
    ctx.fillStyle = `rgb(${rgbStr})`;
    ctx.fill();
  } else {
    traceOrganicBleedRibbonPath(
      ctx,
      padX,
      innerW,
      yCoords,
      bleedMod,
      driftY,
      baseWidthPx,
      modStrength,
      driftScalePx,
    );
    ctx.fillStyle = `rgba(${rgbStr}, ${alpha.toFixed(4)})`;
    ctx.fill();
  }
  ctx.restore();
}

/**
 * Strokes a softly Gaussian-blurred curve via off-axis shadowBlur projection
 * so WebKit melts the paused core ink stroke seamlessly into cotton paper.
 */
function strokeGaussianWaveLine(
  ctx: CanvasRenderingContext2D,
  padX: number,
  innerW: number,
  yCoords: Float32Array,
  lineWidth: number,
  blurPx: number,
  rgbStr: string,
  alpha: number,
) {
  if (alpha <= 0.001) return;
  const n = yCoords.length;
  ctx.save();
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (blurPx > 0.12) {
    ctx.translate(0, -GAUSSIAN_OFF_AXIS_PX);
    ctx.shadowColor = `rgba(${rgbStr}, ${alpha.toFixed(4)})`;
    ctx.shadowBlur = blurPx * 1.65;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = GAUSSIAN_OFF_AXIS_PX;
    ctx.strokeStyle = `rgb(${rgbStr})`;
  } else {
    ctx.strokeStyle = `rgba(${rgbStr}, ${alpha.toFixed(4)})`;
  }

  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const x = padX + (i / (n - 1)) * innerW;
    if (i === 0) ctx.moveTo(x, yCoords[i]);
    else ctx.lineTo(x, yCoords[i]);
  }
  ctx.stroke();
  ctx.restore();
}

export const BinauralVisualizer = memo(function BinauralVisualizer({
  config,
  telemetry,
  isPlaying,
  neuralBypass = false,
  variant = 'lab',
  onTogglePlay,
  waveSnapshotRef,
  occluded = false,
}: BinauralVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const configRef = useRef(config);
  const telemetryRef = useRef(telemetry);
  const playingRef = useRef(isPlaying);
  const bypassRef = useRef(neuralBypass);
  const variantRef = useRef(variant);
  const frozenRef = useRef<FrozenWaveSnapshot | null>(null);
  const latestWaveNormRef = useRef<Float32Array>(new Float32Array(24));
  const wakeCanvasRef = useRef<(() => void) | null>(null);
  const occludedRef = useRef(occluded);
  const syncGateRef = useRef<(() => void) | null>(null);
  const sampleWaveRef = useRef<(() => void) | null>(null);

  if (frozenRef.current === null) {
    // Pre-seed a graceful unique ghost wave already soaked into cotton paper on initial load
    const initSeed = nextEntropySeed();
    const initPhase = Math.random() * Math.PI * 2;
    frozenRef.current = captureFrozenWave(
      (u) => {
        const taper = Math.pow(Math.sin(u * Math.PI), 0.62);
        const env = 0.65 + 0.35 * Math.cos(u * 1.8 * Math.PI + initPhase * 0.4);
        return -Math.sin(u * 3.2 * Math.PI * 2 + initPhase) * env * 0.27 * taper;
      },
      (u) => {
        const taper = Math.pow(Math.sin(u * Math.PI), 0.78);
        return -Math.sin(u * 1.6 * Math.PI * 2 + initPhase * 0.6) * (0.27 * 0.38) * taper;
      },
      initSeed,
    );
    const frozenInit = frozenRef.current.primaryYNorm;
    for (let i = 0; i < 24; i++) {
      const idx = Math.round((i / 23) * (WAVE_SAMPLES - 1));
      latestWaveNormRef.current[i] = clamp(frozenInit[idx] / 0.27, -1, 1);
    }
  }

  configRef.current = config;
  telemetryRef.current = telemetry;
  playingRef.current = isPlaying;
  bypassRef.current = neuralBypass;
  variantRef.current = variant;
  occludedRef.current = occluded;

  useEffect(() => {
    syncGateRef.current?.();
  }, [occluded]);

  useEffect(() => {
    wakeCanvasRef.current?.();
  }, [
    isPlaying,
    config.mode,
    config.binaural.beatHz,
    config.binaural.enabled,
    config.noiseTone?.warmth,
    config.noiseTone?.motion,
    variant,
  ]);

  useEffect(() => {
    if (!waveSnapshotRef) return;
    waveSnapshotRef.current = () => {
      // A gated loop does not refresh the buffer, so sample the wave on demand.
      sampleWaveRef.current?.();
      const src = latestWaveNormRef.current;
      const out: number[] = new Array(24);
      for (let i = 0; i < 24; i++) {
        out[i] = Math.round(clamp(src[i], -1, 1) * 1000) / 1000;
      }
      return out;
    };
    return () => {
      waveSnapshotRef.current = null;
    };
  }, [waveSnapshotRef]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotionQuery = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    );

    let rafId = 0;
    let isRunningLoop = false;
    let lastTimeMs = performance.now();
    let leftData = new Float32Array(256);
    let rightData = new Float32Array(256);
    let masterData = new Float32Array(256);
    let smoothedPureEnergy = 0.22;

    // Preallocated render coordinate arrays for zero per-frame GC churn
    const renderPrimaryY = new Float32Array(WAVE_SAMPLES);
    const renderSecondaryY = new Float32Array(WAVE_SAMPLES);

    // Live CSS token color cache updated ONLY via MutationObserver when circadian style shifts
    let cachedAccentRaw = '';
    let cachedInkRaw = '';
    let accentRgb: [number, number, number] = [42, 75, 58];
    let inkRgb: [number, number, number] = [38, 36, 32];

    const syncThemeInkColors = (): boolean => {
      const style = getComputedStyle(document.documentElement);
      let changed = false;
      const nextAccent = style.getPropertyValue('--accent');
      if (nextAccent && nextAccent !== cachedAccentRaw) {
        cachedAccentRaw = nextAccent;
        accentRgb = parseCssColorRgb(nextAccent, [42, 75, 58]);
        changed = true;
      }
      const nextInk = style.getPropertyValue('--ink');
      if (nextInk && nextInk !== cachedInkRaw) {
        cachedInkRaw = nextInk;
        inkRgb = parseCssColorRgb(nextInk, [38, 36, 32]);
        changed = true;
      }
      return changed;
    };
    syncThemeInkColors();

    // Transition state:
    // linearSoak in [0, 1]: 0 = crisp 1px live wave, 1 = fully bled/absorbed ghost wave
    let prevActive = playingRef.current;
    let linearSoak = prevActive ? 0 : 1;
    let soakDirection: 'bleed' | 'wick' = prevActive ? 'wick' : 'bleed';

    if (frozenRef.current) {
      canvas.dataset.spillSeed = String(frozenRef.current.seed);
    }

    function stopLoop() {
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      isRunningLoop = false;
    }

    let offscreen = false;
    let forceDraw = true;

    function isStalled() {
      return offscreen || occludedRef.current;
    }

    function queueNextFrame() {
      if (isRunningLoop || isHostHidden() || isStalled()) return;
      isRunningLoop = true;
      rafId = window.requestAnimationFrame(draw);
    }

    // Draws the next frame immediately. A stalled (covered or off-screen) wave
    // draws that one frame only, so a resize or theme change never leaves it blank.
    function repaint() {
      forceDraw = true;
      if (isRunningLoop || isHostHidden()) return;
      lastTimeMs = performance.now();
      isRunningLoop = true;
      rafId = window.requestAnimationFrame(draw);
    }

    function wakeLoop() {
      if (isStalled()) return;
      repaint();
    }

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const nextWidth = Math.max(1, Math.floor(rect.width * dpr));
      const nextHeight = Math.max(1, Math.floor(rect.height * dpr));
      if (canvas.width !== nextWidth || canvas.height !== nextHeight) {
        canvas.width = nextWidth;
        canvas.height = nextHeight;
        repaint();
      }
    };

    // `sampleOnly` refreshes the 24-point stamp buffer without drawing.
    const draw = (nowMs: number, sampleOnly = false) => {
      if (!sampleOnly) {
        isRunningLoop = false;
        rafId = 0;

        if (isHostHidden()) {
          return;
        }

        const settled =
          playingRef.current === prevActive &&
          linearSoak === (prevActive ? 0 : 1);
        if (
          !forceDraw &&
          settled &&
          nowMs - lastTimeMs <
            SETTLED_FRAME_INTERVAL_MS - FRAME_JITTER_TOLERANCE_MS
        ) {
          queueNextFrame();
          return;
        }
        forceDraw = false;
      }

      const dtMs = Math.min(50, Math.max(1, nowMs - lastTimeMs));
      if (!sampleOnly) lastTimeMs = nowMs;

      const width = canvas.width;
      const height = canvas.height;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const t = nowMs * 0.001;

      const cfg = configRef.current;
      const tel = telemetryRef.current;
      const active = playingRef.current;
      const modeVariant = variantRef.current;
      const reducedMotion = reducedMotionQuery.matches;

      // Read live stereo/master analysers before transition detection so Pause captures exact live wave
      const isPureMode = cfg.mode === 'pure';
      let hasLiveAudio = false;
      const leftAnalyser = tel.leftAnalyser;
      const rightAnalyser = tel.rightAnalyser;
      const masterAnalyser = tel.masterAnalyser;

      if (isPureMode && masterAnalyser && (active || prevActive)) {
        const mLen = Math.min(masterAnalyser.fftSize, 512);
        if (masterData.length !== mLen) {
          masterData = new Float32Array(mLen);
        }
        masterAnalyser.getFloatTimeDomainData(masterData);
        let sumSq = 0;
        let count = 0;
        for (let i = 0; i < mLen; i += 2) {
          const s = masterData[i];
          sumSq += s * s;
          count += 1;
        }
        const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
        const targetEnergy = clamp(rms * 5.2, 0.08, 1);
        smoothedPureEnergy +=
          (targetEnergy - smoothedPureEnergy) *
          (1 - Math.exp((-dtMs / 1000) * PURE_ENERGY_LIVE_RATE));
      } else if (isPureMode) {
        smoothedPureEnergy +=
          (0.22 - smoothedPureEnergy) *
          (1 - Math.exp((-dtMs / 1000) * PURE_ENERGY_REST_RATE));
      }

      if (!isPureMode && leftAnalyser && rightAnalyser && (active || prevActive)) {
        const len = Math.min(leftAnalyser.fftSize, rightAnalyser.fftSize, 512);
        if (leftData.length !== len) {
          leftData = new Float32Array(len);
          rightData = new Float32Array(len);
        }
        leftAnalyser.getFloatTimeDomainData(leftData);
        rightAnalyser.getFloatTimeDomainData(rightData);

        let energy = 0;
        for (let i = 0; i < len; i += 4) {
          energy += Math.abs(leftData[i]) + Math.abs(rightData[i]);
        }
        hasLiveAudio = energy > 0.004;
      }

      const noiseTone = cfg.noiseTone ?? DEFAULT_NOISE_TONE;
      const pureWarmth = clamp01(noiseTone.warmth);
      const pureMotion = clamp01(noiseTone.motion);
      const beatHzSanctuary = cfg.binaural.enabled ? cfg.binaural.beatHz : 8;
      const carrierCyclesSanctuary = 3.2;
      const beatCyclesSanctuary = Math.max(
        0.8,
        Math.min(3.4, beatHzSanctuary * 0.075),
      );

      const evalPrimaryYNorm = (u: number): number => {
        if (isPureMode) {
          // Tranquil, slowly breathing organic cotton-ink horizon ribbon
          const taper = Math.pow(Math.sin(u * Math.PI), 0.72);
          const breathSpeed = 0.24 + pureMotion * 0.42;
          const swaySpeed = 0.14 + pureMotion * 0.48;
          const breath = 0.76 + 0.24 * Math.sin(t * breathSpeed);
          const energyLift = 0.72 + smoothedPureEnergy * 0.56;

          // Warmer -> wider softer low swell; brighter -> finer airy ripple layered cleanly on top
          const lowSwellCycles = 0.75 + pureWarmth * 0.45;
          const lowSwell =
            Math.sin(u * Math.PI * 2 * lowSwellCycles - t * swaySpeed) *
            (0.68 - pureWarmth * 0.16);
          const gentleArch =
            0.34 * Math.sin(u * Math.PI) * Math.cos(t * breathSpeed * 0.7);
          const driftSway =
            pureMotion *
            0.3 *
            Math.sin(u * Math.PI * 2 * 1.45 + t * (0.28 + pureMotion * 0.35));
          const airyRipple =
            Math.pow(pureWarmth, 1.15) *
            0.22 *
            Math.sin(u * Math.PI * 2 * (4.2 + pureWarmth * 2.2) - t * (0.55 + pureMotion * 0.55));

          const amp = (0.095 + pureMotion * 0.055) * breath * energyLift;
          return -(lowSwell + gentleArch + driftSway + airyRipple) * amp * taper;
        }

        const taper = Math.pow(Math.sin(u * Math.PI), 0.62);
        const beatEnv =
          0.55 +
          0.45 *
            Math.cos(
              u * beatCyclesSanctuary * Math.PI -
                t * Math.min(beatHzSanctuary, 20) * 0.14,
            );
        let val =
          Math.sin(u * carrierCyclesSanctuary * Math.PI * 2 - t * 1.45) *
          beatEnv;

        if (hasLiveAudio) {
          const idx = Math.floor(u * (leftData.length - 1));
          const liveMono = (leftData[idx] + rightData[idx]) * 0.5;
          const clamped = clamp(liveMono * 2.1, -1, 1);
          val = val * 0.64 + clamped * 0.36;
        }
        return -val * 0.27 * taper;
      };

      const evalSecondaryYNorm = (u: number): number => {
        if (isPureMode) {
          const taper = Math.pow(Math.sin(u * Math.PI), 0.88);
          const mistSpeed = 0.18 + pureMotion * 0.3;
          const mist =
            Math.sin(u * Math.PI * 1.6 + t * mistSpeed + 0.9) *
            (0.045 + pureMotion * 0.025) *
            (0.8 + smoothedPureEnergy * 0.35);
          return -(mist - 0.03) * taper;
        }

        const taper = Math.pow(Math.sin(u * Math.PI), 0.78);
        const phase =
          u * (carrierCyclesSanctuary * 0.5) * Math.PI * 2 - t * 0.85;
        return -Math.sin(phase) * (0.27 * 0.38) * taper;
      };

      // Handle Play <-> Pause state transitions
      if (!sampleOnly && active !== prevActive) {
        prevActive = active;
        if (active) {
          soakDirection = 'wick';
        } else {
          // Freeze the exact live primary & secondary curves at the instant of Pause!
          const freshSeed = nextEntropySeed();
          frozenRef.current = captureFrozenWave(
            evalPrimaryYNorm,
            evalSecondaryYNorm,
            freshSeed,
          );
          canvas.dataset.spillSeed = String(freshSeed);
          soakDirection = 'bleed';
        }
      }

      // Keep a live 24-point normalized wave snapshot for completion Ink Stamps
      const snapshotBuf = latestWaveNormRef.current;
      if (active) {
        for (let i = 0; i < 24; i++) {
          const u = i / 23;
          snapshotBuf[i] = clamp(evalPrimaryYNorm(u) / 0.27, -1, 1);
        }
      } else if (frozenRef.current) {
        const frozenPrimary = frozenRef.current.primaryYNorm;
        for (let i = 0; i < 24; i++) {
          const idx = Math.round((i / 23) * (WAVE_SAMPLES - 1));
          snapshotBuf[i] = clamp(frozenPrimary[idx] / 0.27, -1, 1);
        }
      }

      if (sampleOnly) return;

      // Advance soak scalar: slow poetic ~4.0s capillary bleed on Pause, snappy ~440ms wick-back on Play
      if (soakDirection === 'bleed') {
        const bleedDuration = reducedMotion ? 450 : PAUSE_BLEED_MS;
        linearSoak = Math.min(1, linearSoak + dtMs / bleedDuration);
      } else {
        const wickDuration = reducedMotion ? 320 : PLAY_WICK_MS;
        linearSoak = Math.max(0, linearSoak - dtMs / wickDuration);
      }

      const soak =
        soakDirection === 'bleed'
          ? easeOutCubic(linearSoak)
          : easeInOutCubic(linearSoak);

      ctx.clearRect(0, 0, width, height);

      const [aR, aG, aB] = accentRgb;
      const [iR, iG, iB] = inkRgb;
      const mixRgb = (tMix: number): string => {
        const r = Math.round(iR + (aR - iR) * tMix);
        const g = Math.round(iG + (aG - iG) * tMix);
        const b = Math.round(iB + (aB - iB) * tMix);
        return `${r}, ${g}, ${b}`;
      };
      const accentStr = `${aR}, ${aG}, ${aB}`;
      const inkStr = `${iR}, ${iG}, ${iB}`;

      // ================================================================
      // VARIANT A: SANCTUARY — Minimal Frozen Line Capillary Bleed & Snap-Back
      // ================================================================
      if (modeVariant === 'sanctuary') {
        const frozen = frozenRef.current;
        if (!frozen) return;

        const midY = height * 0.5;
        // Inset horizontally by 44 CSS px on each edge so even 34px wide blur(14px) bleed never clips!
        const padX = Math.min(width * 0.14, 44 * dpr);
        const innerW = Math.max(1, width - padX * 2);

        // When bleeding (paused): stay 100% locked to the exact frozen wave snapshot.
        // When wicking back (playing): smoothly blend from frozen wave -> live animated wave over ~440ms.
        const liveBlend = soakDirection === 'wick' ? 1 - soak : 0;

        for (let i = 0; i < WAVE_SAMPLES; i++) {
          const u = i / (WAVE_SAMPLES - 1);
          const frozenP = frozen.primaryYNorm[i];
          const frozenS = frozen.secondaryYNorm[i];

          if (liveBlend > 0.001) {
            const liveP = evalPrimaryYNorm(u);
            const liveS = evalSecondaryYNorm(u);
            renderPrimaryY[i] =
              midY + (frozenP + (liveP - frozenP) * liveBlend) * height;
            renderSecondaryY[i] =
              midY + (frozenS + (liveS - frozenS) * liveBlend) * height;
          } else {
            renderPrimaryY[i] = midY + frozenP * height;
            renderSecondaryY[i] = midY + frozenS * height;
          }
        }

        // Pure crisp 1px live state (zero filter overhead when settled playing!)
        if (soak <= 0.005) {
          ctx.filter = 'none';

          // Faint secondary harmonic wave
          ctx.beginPath();
          for (let i = 0; i < WAVE_SAMPLES; i++) {
            const x = padX + (i / (WAVE_SAMPLES - 1)) * innerW;
            if (i === 0) ctx.moveTo(x, renderSecondaryY[i]);
            else ctx.lineTo(x, renderSecondaryY[i]);
          }
          ctx.strokeStyle = `rgba(${accentStr}, 0.22)`;
          ctx.lineWidth = Math.max(1, dpr * 0.85);
          ctx.lineCap = 'round';
          ctx.stroke();

          // Razor-sharp 1px primary forest sine wave
          ctx.beginPath();
          for (let i = 0; i < WAVE_SAMPLES; i++) {
            const x = padX + (i / (WAVE_SAMPLES - 1)) * innerW;
            if (i === 0) ctx.moveTo(x, renderPrimaryY[i]);
            else ctx.lineTo(x, renderPrimaryY[i]);
          }
          ctx.strokeStyle = `rgba(${accentStr}, 0.94)`;
          ctx.lineWidth = Math.max(1, dpr);
          ctx.lineCap = 'round';
          ctx.stroke();
          queueNextFrame();
          return;
        }

        // Multi-layer organic capillary bleed into cotton paper (back -> front)
        // Uses universal off-axis shadowBlur Gaussian projection (WebKit/Safari/WKWebView + Chrome/Firefox)
        // Layer 4: Deep Paper Soak Halo (1px -> ~34px, blur 14px * soak, alpha 0 -> 0.048)
        const l4Blur = 14 * soak * dpr;
        const l4Width = (1 + 33 * soak) * dpr;
        const l4Alpha = 0.048 * soak;
        if (l4Alpha > 0.002) {
          fillGaussianBleedRibbon(
            ctx,
            padX,
            innerW,
            renderPrimaryY,
            frozen.bleedMod,
            frozen.driftY,
            l4Width,
            0.75 * soak,
            1.0 * soak * dpr,
            l4Blur,
            mixRgb(0.42),
            l4Alpha,
          );
        }

        // Layer 3: Mid Capillary Bleed (1px -> ~20px, blur 8px * soak, alpha 0 -> 0.078)
        const l3Blur = 8 * soak * dpr;
        const l3Width = (1 + 19 * soak) * dpr;
        const l3Alpha = 0.078 * soak;
        if (l3Alpha > 0.002) {
          fillGaussianBleedRibbon(
            ctx,
            padX,
            innerW,
            renderPrimaryY,
            frozen.bleedMod,
            frozen.driftY,
            l3Width,
            0.68 * soak,
            0.6 * soak * dpr,
            l3Blur,
            mixRgb(0.58),
            l3Alpha,
          );
        }

        // Secondary Harmonic Wave: gently wicks into paper (1px -> ~7px, blur 3.5px, alpha 0.20 -> 0.065)
        const secBlur = 3.5 * soak * dpr;
        const secWidth = (1 + 6 * soak) * dpr;
        const secAlpha = 0.2 - 0.135 * soak;
        fillGaussianBleedRibbon(
          ctx,
          padX,
          innerW,
          renderSecondaryY,
          frozen.bleedMod,
          frozen.driftY,
          secWidth,
          0.5 * soak,
          0.35 * soak * dpr,
          secBlur,
          mixRgb(0.84),
          secAlpha,
        );

        // Layer 2: Inner Paper-Tooth Wick (1px -> ~9px, blur 3.5px * soak, alpha peaks ~0.14 then dilutes to 0.10)
        const l2Blur = 3.5 * soak * dpr;
        const l2Width = (1 + 8 * soak) * dpr;
        const l2Alpha =
          soak < 0.45
            ? (soak / 0.45) * 0.14
            : 0.14 - ((soak - 0.45) / 0.55) * 0.04;
        if (l2Alpha > 0.002) {
          fillGaussianBleedRibbon(
            ctx,
            padX,
            innerW,
            renderPrimaryY,
            frozen.bleedMod,
            frozen.driftY,
            l2Width,
            0.58 * soak,
            0.25 * soak * dpr,
            l2Blur,
            mixRgb(0.75),
            l2Alpha,
          );
        }

        // Layer 1: Core Soaked Line (crisp 1px accent alpha 0.92 -> softened 2.4px Gaussian melt alpha 0.24)
        const l1Blur = 1.4 * soak * dpr;
        const l1Width = (1 + 1.4 * soak) * dpr;
        const l1Alpha = 0.92 - 0.68 * Math.pow(soak, 0.85);
        strokeGaussianWaveLine(
          ctx,
          padX,
          innerW,
          renderPrimaryY,
          l1Width,
          l1Blur,
          accentStr,
          l1Alpha,
        );

        // Stop rAF completely once Sanctuary wave is paused & fully soaked into cotton paper (0% idle GPU/CPU)
        const isSettledFrozen =
          !playingRef.current &&
          soakDirection === 'bleed' &&
          linearSoak >= 1;
        if (!isSettledFrozen) {
          queueNextFrame();
        }
        return;
      }

      // ================================================================
      // VARIANT B: LAB — Precision 1px L/R ink oscilloscope on paper
      // ================================================================
      const smoothEnergy = 1 - soak;
      const cols = 10;
      const rows = 4;
      ctx.lineWidth = Math.max(1, dpr * 0.55);
      ctx.strokeStyle = `rgba(${inkStr}, 0.08)`;
      ctx.beginPath();
      for (let c = 1; c < cols; c++) {
        const x = Math.round((width / cols) * c) + 0.5;
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
      }
      for (let r = 1; r < rows; r++) {
        const y = Math.round((height / rows) * r) + 0.5;
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
      }
      ctx.stroke();

      const midY = height * 0.52;
      ctx.strokeStyle = 'rgba(38, 36, 32, 0.16)';
      ctx.setLineDash([4 * dpr, 4 * dpr]);
      ctx.beginPath();
      ctx.moveTo(0, midY);
      ctx.lineTo(width, midY);
      ctx.stroke();
      ctx.setLineDash([]);

      const samples = 220;
      const beatHz = cfg.binaural.enabled ? cfg.binaural.beatHz : 0;
      const amEffective = cfg.neural.enabled && !bypassRef.current;
      const modHz = amEffective ? cfg.neural.modRateHz : 0;
      const nel = amEffective ? cfg.neural.depth : 0;

      const visualCarrierCycles = 5.5 + (tel.activeCarrierHz - 140) * 0.012;
      const visualBeatCycles = Math.max(0.75, Math.min(5.5, beatHz * 0.11));
      const baseAmp = height * (0.14 + 0.11 * smoothEnergy);

      if (amEffective) {
        const cx = width - 38 * dpr;
        const cy = height - 34 * dpr;
        const pulseSpeed = active ? Math.min(modHz, 12) * 0.65 : 1.0;
        const amWave = 0.5 + 0.5 * Math.sin(t * pulseSpeed * Math.PI * 2);
        const radius = (9 + amWave * (6 + nel * 5)) * dpr;

        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(42, 75, 58, ${
          (active ? 0.28 + nel * 0.32 : 0.16) * (0.45 + amWave * 0.55)
        })`;
        ctx.lineWidth = Math.max(1, dpr);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(cx, cy, 2.4 * dpr, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(42, 75, 58, ${active ? 0.9 : 0.42})`;
        ctx.fill();
      }

      const leftY = new Float32Array(samples);
      const rightY = new Float32Array(samples);
      const envTop = new Float32Array(samples);
      const envBot = new Float32Array(samples);

      const speed = active ? 2.2 : 0.6;
      for (let i = 0; i < samples; i++) {
        const u = i / (samples - 1);
        const softEdge = Math.pow(Math.sin(u * Math.PI), 0.42);

        const phaseL = u * visualCarrierCycles * Math.PI * 2 - t * speed;
        const phaseR =
          u * (visualCarrierCycles + visualBeatCycles * 0.45) * Math.PI * 2 -
          t * (speed + Math.min(beatHz, 40) * 0.08);

        let valL = Math.sin(phaseL) * (cfg.binaural.enabled ? 0.55 : 0.22);
        let valR = Math.sin(phaseR) * (cfg.binaural.enabled ? 0.55 : 0.22);

        if (hasLiveAudio) {
          const idx = Math.floor(u * (leftData.length - 1));
          const liveL = clamp(leftData[idx] * 2.2, -1, 1);
          const liveR = clamp(rightData[idx] * 2.2, -1, 1);
          valL = liveL * 0.72 + valL * 0.28;
          valR = liveR * 0.72 + valR * 0.28;
        }

        const amMod = amEffective
          ? 1 -
            nel *
              0.28 *
              (0.5 -
                0.5 *
                  Math.cos(
                    u * Math.max(1.5, Math.min(6, modHz * 0.22)) * Math.PI * 2 -
                      t * (active ? 3.0 : 0.8),
                  ))
          : 1;

        const beatEnv = cfg.binaural.enabled
          ? Math.abs(
              Math.cos(
                u * visualBeatCycles * Math.PI -
                  t * (active ? Math.min(beatHz, 24) * 0.16 : 0.45),
              ),
            )
          : 0.35;

        leftY[i] = midY - valL * baseAmp * softEdge * amMod;
        rightY[i] = midY - valR * baseAmp * softEdge * amMod;

        const envRadius =
          baseAmp *
          softEdge *
          (0.32 + beatEnv * (cfg.binaural.enabled ? 0.72 : 0.18)) *
          amMod;
        envTop[i] = midY - envRadius;
        envBot[i] = midY + envRadius;
      }

      ctx.beginPath();
      for (let i = 0; i < samples; i++) {
        const x = (i / (samples - 1)) * width;
        if (i === 0) ctx.moveTo(x, envTop[i]);
        else ctx.lineTo(x, envTop[i]);
      }
      for (let i = samples - 1; i >= 0; i--) {
        const x = (i / (samples - 1)) * width;
        ctx.lineTo(x, envBot[i]);
      }
      ctx.closePath();
      ctx.fillStyle = active
        ? 'rgba(42, 75, 58, 0.07)'
        : 'rgba(38, 36, 32, 0.035)';
      ctx.fill();

      ctx.lineWidth = Math.max(1, dpr * 0.7);
      ctx.strokeStyle = active
        ? 'rgba(42, 75, 58, 0.24)'
        : 'rgba(38, 36, 32, 0.14)';
      ctx.beginPath();
      for (let i = 0; i < samples; i++) {
        const x = (i / (samples - 1)) * width;
        if (i === 0) ctx.moveTo(x, envTop[i]);
        else ctx.lineTo(x, envTop[i]);
      }
      ctx.stroke();

      ctx.beginPath();
      for (let i = 0; i < samples; i++) {
        const x = (i / (samples - 1)) * width;
        if (i === 0) ctx.moveTo(x, envBot[i]);
        else ctx.lineTo(x, envBot[i]);
      }
      ctx.stroke();

      ctx.lineWidth = Math.max(1, dpr * 1.1);
      ctx.strokeStyle = active
        ? 'rgba(38, 36, 32, 0.62)'
        : 'rgba(38, 36, 32, 0.30)';
      ctx.beginPath();
      for (let i = 0; i < samples; i++) {
        const x = (i / (samples - 1)) * width;
        if (i === 0) ctx.moveTo(x, rightY[i]);
        else ctx.lineTo(x, rightY[i]);
      }
      ctx.stroke();

      ctx.lineWidth = Math.max(1, dpr * 1.25);
      ctx.strokeStyle = active
        ? 'rgba(42, 75, 58, 0.95)'
        : 'rgba(42, 75, 58, 0.48)';
      ctx.beginPath();
      for (let i = 0; i < samples; i++) {
        const x = (i / (samples - 1)) * width;
        if (i === 0) ctx.moveTo(x, leftY[i]);
        else ctx.lineTo(x, leftY[i]);
      }
      ctx.stroke();
      queueNextFrame();
    };

    const syncGate = () => {
      if (isHostHidden() || isStalled()) {
        stopLoop();
      } else {
        wakeLoop();
      }
    };

    wakeCanvasRef.current = wakeLoop;
    syncGateRef.current = syncGate;
    sampleWaveRef.current = () => {
      if (!isRunningLoop && playingRef.current) {
        draw(performance.now(), true);
      }
    };
    resize();

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    const themeObserver = new MutationObserver(() => {
      if (syncThemeInkColors()) {
        repaint();
      }
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style'],
    });

    const unsubscribeVisibility = subscribeHostVisibility(syncGate);

    const intersectionObserver =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver((entries) => {
            const entry = entries[entries.length - 1];
            if (!entry || offscreen === !entry.isIntersecting) return;
            offscreen = !entry.isIntersecting;
            syncGate();
          });
    intersectionObserver?.observe(canvas);

    repaint();

    return () => {
      wakeCanvasRef.current = null;
      syncGateRef.current = null;
      sampleWaveRef.current = null;
      stopLoop();
      observer.disconnect();
      themeObserver.disconnect();
      intersectionObserver?.disconnect();
      unsubscribeVisibility();
    };
  }, []);

  if (variant === 'sanctuary') {
    return (
      <div className="w-full sanctuary-wave-mask">
        <button
          type="button"
          onClick={onTogglePlay}
          data-state={isPlaying ? 'playing' : 'paused'}
          aria-label={isPlaying ? 'Pause' : 'Play'}
          title="Play / Pause (Space)"
          className="block w-full h-[190px] cursor-pointer bg-transparent border-0 p-0 focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] focus-visible:outline-offset-2"
        >
          <canvas
            ref={canvasRef}
            className="ink-multiply block h-full w-full"
            aria-hidden="true"
          />
        </button>
      </div>
    );
  }

  const bandInfo = getBinauralBand(config.binaural.beatHz);
  const leftHz =
    telemetry.leftEarHz > 0
      ? telemetry.leftEarHz
      : config.binaural.carrierHz - config.binaural.beatHz / 2;
  const rightHz =
    telemetry.rightEarHz > 0
      ? telemetry.rightEarHz
      : config.binaural.carrierHz + config.binaural.beatHz / 2;
  const deltaHz = config.binaural.enabled
    ? telemetry.activeBeatHz > 0
      ? telemetry.activeBeatHz
      : config.binaural.beatHz
    : 0;

  return (
    <section
      aria-label="Stereo Binaural Oscilloscope"
      className="paper-module overflow-hidden flex flex-col"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-[var(--rule)]">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className="ink-pip"
            data-active={isPlaying ? 'true' : 'false'}
            aria-hidden="true"
          />
          <span className="font-mono-tech text-[0.6875rem] uppercase tracking-[0.12em] text-[var(--ink-muted)]">
            {isPlaying ? 'Stereo Phase Live' : 'Oscilloscope Standby'}
          </span>
          {telemetry.sampleKitLoaded ? (
            <span className="rounded-[2px] bg-[var(--accent-wash)] px-1.5 py-0.5 font-mono-tech text-[0.625rem] uppercase tracking-[0.08em] text-[var(--accent)] border border-[var(--accent)]/35">
              Samples
            </span>
          ) : null}
          {telemetry.macroPhaseLabel ? (
            <span className="rounded-[2px] px-1.5 py-0.5 font-mono-tech text-[0.65rem] text-[var(--ink-muted)] border border-[var(--rule)]">
              {telemetry.macroPhaseLabel}
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-2 font-mono-tech text-[0.72rem]">
          {telemetry.currentChordName ? (
            <span className="rounded-[2px] px-1.5 py-0.5 text-[var(--ink)] border border-[var(--rule)]">
              {telemetry.currentChordName}
            </span>
          ) : null}
          <span className="rounded-[2px] bg-[var(--accent-wash)] px-1.5 py-0.5 text-[var(--accent)] border border-[var(--accent)]/40 font-bold">
            {config.binaural.enabled
              ? `Δ ${deltaHz.toFixed(1)} Hz ${bandInfo.label}`
              : 'Binaural Off'}
          </span>
        </div>
      </div>

      <div className="relative h-44 sm:h-48 w-full select-none bg-[var(--paper)]">
        <canvas
          ref={canvasRef}
          className="ink-multiply block h-full w-full"
          aria-hidden="true"
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-t border-[var(--rule)] font-mono-tech text-xs">
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[var(--accent)]" />
            <span className="text-[var(--ink-faint)]">L</span>
            <span className="text-[var(--ink)] font-bold">
              {config.binaural.enabled ? `${leftHz.toFixed(1)} Hz` : '---'}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[var(--ink)]" />
            <span className="text-[var(--ink-faint)]">R</span>
            <span className="text-[var(--ink)] font-bold">
              {config.binaural.enabled ? `${rightHz.toFixed(1)} Hz` : '---'}
            </span>
          </div>
        </div>

        <div className="text-[0.7rem] text-[var(--ink-muted)]">
          {config.neural.enabled && neuralBypass ? (
            <span className="text-[var(--rust)] font-bold">
              AM Bypassed (A/B)
            </span>
          ) : (
            <span>
              AM{' '}
              {config.neural.enabled
                ? `${config.neural.modRateHz} Hz / ${Math.round(config.neural.depth * 100)}%`
                : 'Off'}
            </span>
          )}
        </div>
      </div>
    </section>
  );
});
