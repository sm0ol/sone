import { memo, useEffect, useRef, type KeyboardEvent, type MutableRefObject } from 'react';
import { inkContour, updateInkWeights } from '../lighting/atmosphereInk';
import { advanceMusicInk, createMusicInk, musicContour, musicEcho } from '../lighting/musicInk';
import { followMusic } from '../lighting/musicResponse';
import { isHostHidden, subscribeHostVisibility } from '../native/macBridge';
import {
  DEFAULT_NOISE_TONE,
  type AudioMixConfig,
  type AudioTelemetry,
} from '../types/audio';

interface BinauralVisualizerProps {
  config: AudioMixConfig;
  telemetry: AudioTelemetry;
  isPlaying: boolean;
  variant?: 'sanctuary' | 'compact';
  className?: string;
  amplitudeScale?: number;
  bleedScale?: number;
  interactive?: boolean;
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
  variant = 'sanctuary',
  className = '',
  amplitudeScale = 0.27,
  bleedScale = 1,
  interactive = true,
  onTogglePlay,
  waveSnapshotRef,
  occluded = false,
}: BinauralVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const configRef = useRef(config);
  const telemetryRef = useRef(telemetry);
  const playingRef = useRef(isPlaying);
  const variantRef = useRef(variant);
  const ampScaleRef = useRef(amplitudeScale);
  const bleedScaleRef = useRef(bleedScale);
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
    const initAmp = amplitudeScale;
    frozenRef.current = captureFrozenWave(
      (u) => {
        const taper = Math.pow(Math.sin(u * Math.PI), 0.62);
        const env = 0.65 + 0.35 * Math.cos(u * 1.8 * Math.PI + initPhase * 0.4);
        return -Math.sin(u * 3.2 * Math.PI * 2 + initPhase) * env * initAmp * taper;
      },
      (u) => {
        const taper = Math.pow(Math.sin(u * Math.PI), 0.78);
        return -Math.sin(u * 1.6 * Math.PI * 2 + initPhase * 0.6) * (initAmp * 0.38) * taper;
      },
      initSeed,
    );
    const frozenInit = frozenRef.current.primaryYNorm;
    for (let i = 0; i < 24; i++) {
      const idx = Math.round((i / 23) * (WAVE_SAMPLES - 1));
      latestWaveNormRef.current[i] = clamp(frozenInit[idx] / Math.max(0.05, initAmp), -1, 1);
    }
  }

  configRef.current = config;
  telemetryRef.current = telemetry;
  playingRef.current = isPlaying;
  variantRef.current = variant;
  ampScaleRef.current = amplitudeScale;
  bleedScaleRef.current = bleedScale;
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
    config.binaural.volume,
    config.neural.enabled,
    config.neural.depth,
    config.music.source,
    config.music.hybridBalance,
    config.noiseTone?.warmth,
    config.noiseTone?.motion,
    config.noise,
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
    let musicInk = createMusicInk(configRef.current);
    let masterData = new Float32Array(256);
    let smoothedPureEnergy = 0.22;
    const inkWeights = { ...configRef.current.noise };
    let inkPhase = 0;
    let wasPure = false;

    // Preallocated render coordinate arrays for zero per-frame GC churn
    const renderPrimaryY = new Float32Array(WAVE_SAMPLES);
    const renderSecondaryY = new Float32Array(WAVE_SAMPLES);
    // Musical modes already interpolate inside musicInk. Bridge only the
    // boundary with Pure, starting from the last frame actually drawn.
    let drawnPure = false;
    let drawnHeight = 0;
    let crossingAt = -Infinity;
    const fromPrimary = new Float32Array(WAVE_SAMPLES);
    const fromSecondary = new Float32Array(WAVE_SAMPLES);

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
      const t = reducedMotionQuery.matches ? 0 : nowMs * 0.001;

      const cfg = configRef.current;
      const tel = telemetryRef.current;
      const active = playingRef.current;
      const isCompact = variantRef.current === 'compact';
      const ampBase = ampScaleRef.current;
      const bScale = bleedScaleRef.current;
      const reducedMotion = reducedMotionQuery.matches;

      // Sample loudness once per frame. Raw audio phase never drives ink geometry.
      const isPureMode = cfg.mode === 'pure';
      let targetEnergy = 0.22;
      let masterRms = 0;
      const masterAnalyser = tel.masterAnalyser;

      if (masterAnalyser && (active || prevActive) && (isPureMode || (!sampleOnly && !reducedMotion))) {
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
        masterRms = count > 0 ? Math.sqrt(sumSq / count) : 0;
        targetEnergy = clamp(masterRms * 5.2, 0.08, 1);
      }
      if (isPureMode) {
        const rate = masterAnalyser && (active || prevActive) ? PURE_ENERGY_LIVE_RATE : PURE_ENERGY_REST_RATE;
        smoothedPureEnergy +=
          (targetEnergy - smoothedPureEnergy) *
          (1 - Math.exp((-dtMs / 1000) * rate));
      } else if (!sampleOnly) {
        if (reducedMotion || wasPure) musicInk = createMusicInk(cfg);
        if (active && !reducedMotion) {
          if (masterAnalyser) {
            followMusic(musicInk.live, masterData, masterAnalyser.musicMeters, masterRms, dtMs);
          }
          advanceMusicInk(musicInk, cfg, targetEnergy, dtMs);
        }
      }

      const noiseTone = cfg.noiseTone ?? DEFAULT_NOISE_TONE;
      const pureWarmth = clamp01(noiseTone.warmth);
      const pureMotion = clamp01(noiseTone.motion);
      if (isPureMode) {
        updateInkWeights(inkWeights, cfg.noise, !wasPure || reducedMotion ? Infinity : dtMs);
        if (!sampleOnly && !reducedMotion) inkPhase += dtMs * (0.00016 + pureMotion * 0.00068);
      }
      wasPure = isPureMode;

      if (!sampleOnly) {
        if (!active || !prevActive || reducedMotion) {
          crossingAt = -Infinity;
        } else if (drawnHeight > 0 && drawnPure !== isPureMode) {
          crossingAt = nowMs;
          for (let i = 0; i < WAVE_SAMPLES; i++) {
            fromPrimary[i] = renderPrimaryY[i] / drawnHeight - 0.5;
            fromSecondary[i] = renderSecondaryY[i] / drawnHeight - 0.5;
          }
        }
        drawnPure = isPureMode;
        drawnHeight = height;
      }
      const cross = easeInOutCubic(clamp01((nowMs - crossingAt) / 360));
      const livePrimary = (u: number): number => {
        if (isPureMode) {
          const taper = Math.pow(Math.sin(u * Math.PI), 0.72);
          const contour = inkContour(inkWeights, u, inkPhase);
          const undertone = 0.25 * Math.sin(u * Math.PI * 2 - inkPhase * 0.62);
          const edge = 0.13 * Math.sin(u * Math.PI * 13 + inkPhase);
          const body = contour + undertone * (1 - pureWarmth) + edge * pureWarmth;
          const amplitude = (0.115 + pureMotion * 0.055) * (0.76 + smoothedPureEnergy * 0.48);
          return -body * amplitude * taper;
        }

        const taper = Math.pow(Math.sin(u * Math.PI), 0.62);
        return -musicContour(musicInk, u) * ampBase * taper;
      };

      const liveSecondary = (u: number): number => {
        if (isPureMode) {
          const taper = Math.pow(Math.sin(u * Math.PI), 0.88);
          const mistSpeed = 0.18 + pureMotion * 0.3;
          const mist =
            Math.sin(u * Math.PI * 1.6 + t * mistSpeed + 0.9) *
            (0.045 + pureMotion * 0.025) *
            (0.8 + smoothedPureEnergy * 0.35);
          const echo = 0.04 * inkContour(inkWeights, u, inkPhase - 0.65);
          return -(mist + echo - 0.03) * taper;
        }

        const taper = Math.pow(Math.sin(u * Math.PI), 0.78);
        return -musicEcho(musicInk, u) * ampBase * taper;
      };

      const evalPrimaryYNorm = cross === 1 ? livePrimary : (u: number) =>
        fromPrimary[Math.round(u * (WAVE_SAMPLES - 1))] * (1 - cross) + livePrimary(u) * cross;
      const evalSecondaryYNorm = cross === 1 ? liveSecondary : (u: number) =>
        fromSecondary[Math.round(u * (WAVE_SAMPLES - 1))] * (1 - cross) + liveSecondary(u) * cross;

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
      if (reducedMotion) {
        linearSoak = active ? 0 : 1;
      } else if (soakDirection === 'bleed') {
        linearSoak = Math.min(1, linearSoak + dtMs / PAUSE_BLEED_MS);
      } else {
        linearSoak = Math.max(0, linearSoak - dtMs / PLAY_WICK_MS);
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

      const frozen = frozenRef.current;
      if (!frozen) return;

      const midY = height * 0.5;
      const padX = isCompact
        ? Math.min(width * 0.09, 14 * dpr)
        : Math.min(width * 0.14, 44 * dpr);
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
        if (!reducedMotion) queueNextFrame();
        return;
      }

      // Multi-layer organic capillary bleed into cotton paper (back -> front)
      // Uses universal off-axis shadowBlur Gaussian projection (WebKit/Safari/WKWebView + Chrome/Firefox)
      const l4Blur = 14 * bScale * soak * dpr;
      const l4Width = (1 + 33 * bScale * soak) * dpr;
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
          1.0 * bScale * soak * dpr,
          l4Blur,
          mixRgb(0.42),
          l4Alpha,
        );
      }

      const l3Blur = 8 * bScale * soak * dpr;
      const l3Width = (1 + 19 * bScale * soak) * dpr;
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
          0.6 * bScale * soak * dpr,
          l3Blur,
          mixRgb(0.58),
          l3Alpha,
        );
      }

      const secBlur = 3.5 * bScale * soak * dpr;
      const secWidth = (1 + 6 * bScale * soak) * dpr;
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
        0.35 * bScale * soak * dpr,
        secBlur,
        mixRgb(0.84),
        secAlpha,
      );

      const l2Blur = 3.5 * bScale * soak * dpr;
      const l2Width = (1 + 8 * bScale * soak) * dpr;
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
          0.25 * bScale * soak * dpr,
          l2Blur,
          mixRgb(0.75),
          l2Alpha,
        );
      }

      const l1Blur = 1.4 * bScale * soak * dpr;
      const l1Width = (1 + 1.4 * bScale * soak) * dpr;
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

      // Stop rAF completely once wave is paused & fully soaked into cotton paper (0% idle GPU/CPU)
      const isSettledFrozen =
        !playingRef.current &&
        soakDirection === 'bleed' &&
        linearSoak >= 1;
      if (!isSettledFrozen) {
        queueNextFrame();
      }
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

    reducedMotionQuery.addEventListener('change', repaint);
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
      reducedMotionQuery.removeEventListener('change', repaint);
      unsubscribeVisibility();
    };
  }, []);

  if (variant === 'compact') {
    const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
      if (!interactive || !onTogglePlay) return;
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        onTogglePlay();
      }
    };
    return (
      <div
        role={interactive && onTogglePlay ? 'button' : undefined}
        tabIndex={interactive && onTogglePlay ? 0 : undefined}
        aria-label={interactive && onTogglePlay ? (isPlaying ? 'Pause' : 'Play') : undefined}
        onClick={interactive ? onTogglePlay : undefined}
        onKeyDown={handleKeyDown}
        className={`sanctuary-wave-mask overflow-hidden ${interactive && onTogglePlay ? 'cursor-pointer' : ''} ${className}`}
      >
        <canvas
          ref={canvasRef}
          className="ink-multiply block h-full w-full"
          aria-hidden="true"
        />
      </div>
    );
  }

  return (
    <div className={`w-full sanctuary-wave-mask ${className}`}>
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
});
