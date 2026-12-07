import { useEffect, useRef, type KeyboardEvent } from 'react';
import { isHostHidden, subscribeHostVisibility } from '../native/macBridge';
import {
  DEFAULT_NOISE_TONE,
  type AudioMixConfig,
  type AudioTelemetry,
} from '../types/audio';

interface CompactCapillaryWaveProps {
  config: AudioMixConfig;
  telemetry: AudioTelemetry;
  isPlaying: boolean;
  className?: string;
  /** Vertical peak amplitude as a fraction of canvas height (default 0.24). */
  amplitudeScale?: number;
  /** Multiplier for capillary blur/ribbon widths (default 1.0 for ~84px canvas). */
  bleedScale?: number;
  interactive?: boolean;
  onTogglePlay?: () => void;
}

interface FrozenWaveSnapshot {
  seed: number;
  primaryYNorm: Float32Array;
  secondaryYNorm: Float32Array;
  bleedMod: Float32Array;
  driftY: Float32Array;
}

const WAVE_SAMPLES = 128;
const PAUSE_BLEED_MS = 4000;
const PLAY_WICK_MS = 480;
const GAUSSIAN_OFF_AXIS_PX = 16000;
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

function easeOutCubic(t: number): number {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 3);
}

function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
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
  const match = trimmed.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i);
  if (match) {
    return [Number(match[1]), Number(match[2]), Number(match[3])];
  }
  return fallback;
}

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

    const grain =
      0.24 * Math.sin(u * Math.PI * 2 * 3 + p1) +
      0.18 * Math.sin(u * Math.PI * 2 * 7 + p2) +
      0.12 * Math.sin(u * Math.PI * 2 * 13 + p3) +
      0.08 * Math.sin(u * Math.PI * 2 * 21 + p4);
    bleedMod[i] = clamp(1.0 + grain, 0.5, 1.6);

    const drift =
      0.5 * Math.sin(u * Math.PI * 2 * 2.5 + d1) +
      0.32 * Math.sin(u * Math.PI * 2 * 6.5 + d2) +
      0.18 * Math.sin(u * Math.PI * 2 * 11.5 + d3);
    driftY[i] = drift * 1.4;
  }

  return {
    seed,
    primaryYNorm,
    secondaryYNorm,
    bleedMod,
    driftY,
  };
}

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

/**
 * Compact cotton-paper capillary sine wave used in Document PiP Mini-Slip and Embed Slip.
 * Freezes the exact live waveform on Pause and organically bleeds it into cotton fibers
 * over 4.0s; smoothly morphs and wicks back into a crisp 1px forest sine wave on Play.
 */
export function CompactCapillaryWave({
  config,
  telemetry,
  isPlaying,
  className = '',
  amplitudeScale = 0.24,
  bleedScale = 1.0,
  interactive = false,
  onTogglePlay,
}: CompactCapillaryWaveProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef({
    isPlaying,
    telemetry,
    config,
    amplitudeScale,
    bleedScale,
  });
  const frozenRef = useRef<FrozenWaveSnapshot | null>(null);
  const wakeCanvasRef = useRef<(() => void) | null>(null);

  if (frozenRef.current === null) {
    const initSeed = nextEntropySeed();
    const initPhase = Math.random() * Math.PI * 2;
    frozenRef.current = captureFrozenWave(
      (u) => {
        const taper = Math.pow(Math.sin(u * Math.PI), 0.62);
        const env = 0.65 + 0.35 * Math.cos(u * 1.8 * Math.PI + initPhase * 0.4);
        return (
          -Math.sin(u * 3.1 * Math.PI * 2 + initPhase) *
          env *
          amplitudeScale *
          taper
        );
      },
      (u) => {
        const taper = Math.pow(Math.sin(u * Math.PI), 0.78);
        return (
          -Math.sin(u * 1.55 * Math.PI * 2 + initPhase * 0.6) *
          (amplitudeScale * 0.38) *
          taper
        );
      },
      initSeed,
    );
  }

  stateRef.current = {
    isPlaying,
    telemetry,
    config,
    amplitudeScale,
    bleedScale,
  };

  useEffect(() => {
    wakeCanvasRef.current?.();
  }, [
    isPlaying,
    config.mode,
    config.binaural.beatHz,
    config.binaural.enabled,
    config.noiseTone?.warmth,
    config.noiseTone?.motion,
  ]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const ownerDoc = canvas.ownerDocument;
    const ownerWin = ownerDoc.defaultView ?? window;
    const reducedMotionQuery = ownerWin.matchMedia(
      '(prefers-reduced-motion: reduce)',
    );

    let rafId = 0;
    let isRunningLoop = false;
    let lastTimeMs = performance.now();
    let leftData = new Float32Array(256);
    let rightData = new Float32Array(256);
    let masterData = new Float32Array(256);
    let smoothedPureEnergy = 0.22;

    const renderPrimaryY = new Float32Array(WAVE_SAMPLES);
    const renderSecondaryY = new Float32Array(WAVE_SAMPLES);

    let cachedAccentRaw = '';
    let cachedInkRaw = '';
    let accentRgb: [number, number, number] = [42, 75, 58];
    let inkRgb: [number, number, number] = [38, 36, 32];

    const syncThemeInkColors = (): boolean => {
      const style = ownerWin.getComputedStyle(ownerDoc.documentElement);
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

    let prevActive = stateRef.current.isPlaying;
    let linearSoak = prevActive ? 0 : 1;
    let soakDirection: 'bleed' | 'wick' = prevActive ? 'wick' : 'bleed';

    function stopLoop() {
      if (rafId !== 0) {
        ownerWin.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      isRunningLoop = false;
    }

    let offscreen = false;
    let forceDraw = true;

    // A Document PiP slip stays on screen while the main document is hidden,
    // so only its own document decides its visibility.
    const isMainDocument = ownerDoc === document;
    function isHidden() {
      return isMainDocument ? isHostHidden() : ownerDoc.hidden;
    }

    function queueNextFrame() {
      if (isRunningLoop || isHidden() || offscreen) return;
      isRunningLoop = true;
      rafId = ownerWin.requestAnimationFrame(draw);
    }

    // Draws the next frame immediately. An off-screen wave draws that one frame
    // only, so a resize or theme change never leaves it blank.
    function repaint() {
      forceDraw = true;
      if (isRunningLoop || isHidden()) return;
      lastTimeMs = performance.now();
      isRunningLoop = true;
      rafId = ownerWin.requestAnimationFrame(draw);
    }

    function wakeLoop() {
      if (offscreen) return;
      repaint();
    }

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(ownerWin.devicePixelRatio || 1, 2);
      const nextWidth = Math.max(1, Math.round((rect.width || 168) * dpr));
      const nextHeight = Math.max(1, Math.round((rect.height || 84) * dpr));
      if (canvas.width !== nextWidth || canvas.height !== nextHeight) {
        canvas.width = nextWidth;
        canvas.height = nextHeight;
        repaint();
      }
    };

    const draw = (nowMs: number) => {
      isRunningLoop = false;
      rafId = 0;

      if (isHidden()) {
        return;
      }

      const settled =
        stateRef.current.isPlaying === prevActive &&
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

      const dtMs = Math.min(50, Math.max(1, nowMs - lastTimeMs));
      lastTimeMs = nowMs;

      const width = canvas.width;
      const height = canvas.height;
      const dpr = Math.min(ownerWin.devicePixelRatio || 1, 2);
      const t = nowMs * 0.001;

      const {
        isPlaying: active,
        telemetry: tel,
        config: cfg,
        amplitudeScale: ampScale,
        bleedScale: bScale,
      } = stateRef.current;
      const reducedMotion = reducedMotionQuery.matches;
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
      const beatHz = cfg.binaural.enabled ? cfg.binaural.beatHz : 8;
      const carrierCycles = 3.1;
      const beatCycles = Math.max(0.8, Math.min(3.4, beatHz * 0.075));
      const pureRatio = ampScale / 0.24;

      const evalPrimaryYNorm = (u: number): number => {
        if (isPureMode) {
          const taper = Math.pow(Math.sin(u * Math.PI), 0.72);
          const breathSpeed = 0.24 + pureMotion * 0.42;
          const swaySpeed = 0.14 + pureMotion * 0.48;
          const breath = 0.76 + 0.24 * Math.sin(t * breathSpeed);
          const energyLift = 0.72 + smoothedPureEnergy * 0.56;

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
            Math.sin(
              u * Math.PI * 2 * (4.2 + pureWarmth * 2.2) -
                t * (0.55 + pureMotion * 0.55),
            );

          const amp = (0.09 + pureMotion * 0.05) * pureRatio * breath * energyLift;
          return -(lowSwell + gentleArch + driftSway + airyRipple) * amp * taper;
        }

        const taper = Math.pow(Math.sin(u * Math.PI), 0.62);
        const beatEnv =
          0.55 +
          0.45 *
            Math.cos(
              u * beatCycles * Math.PI - t * Math.min(beatHz, 20) * 0.14,
            );
        let val = Math.sin(u * carrierCycles * Math.PI * 2 - t * 1.45) * beatEnv;

        if (hasLiveAudio) {
          const idx = Math.floor(u * (leftData.length - 1));
          const liveMono = (leftData[idx] + rightData[idx]) * 0.5;
          const clamped = clamp(liveMono * 2.1, -1, 1);
          val = val * 0.64 + clamped * 0.36;
        }
        return -val * ampScale * taper;
      };

      const evalSecondaryYNorm = (u: number): number => {
        if (isPureMode) {
          const taper = Math.pow(Math.sin(u * Math.PI), 0.88);
          const mistSpeed = 0.18 + pureMotion * 0.3;
          const mist =
            Math.sin(u * Math.PI * 1.6 + t * mistSpeed + 0.9) *
            (0.042 + pureMotion * 0.022) *
            pureRatio *
            (0.8 + smoothedPureEnergy * 0.35);
          return -(mist - 0.025 * pureRatio) * taper;
        }

        const taper = Math.pow(Math.sin(u * Math.PI), 0.78);
        const phase = u * (carrierCycles * 0.5) * Math.PI * 2 - t * 0.85;
        return -Math.sin(phase) * (ampScale * 0.38) * taper;
      };

      // Capture exact live curve on Pause; smoothly wick back from frozen curve on Play
      if (active !== prevActive) {
        prevActive = active;
        if (active) {
          soakDirection = 'wick';
        } else {
          const freshSeed = nextEntropySeed();
          frozenRef.current = captureFrozenWave(
            evalPrimaryYNorm,
            evalSecondaryYNorm,
            freshSeed,
          );
          soakDirection = 'bleed';
        }
      }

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

      const frozen = frozenRef.current;
      if (!frozen) return;

      const [aR, aG, aB] = accentRgb;
      const [iR, iG, iB] = inkRgb;
      const mixRgb = (tMix: number): string => {
        const r = Math.round(iR + (aR - iR) * tMix);
        const g = Math.round(iG + (aG - iG) * tMix);
        const b = Math.round(iB + (aB - iB) * tMix);
        return `${r}, ${g}, ${b}`;
      };
      const accentStr = `${aR}, ${aG}, ${aB}`;

      const midY = height * 0.5;
      const padX = Math.min(width * 0.07, 10 * dpr);
      const innerW = Math.max(1, width - padX * 2);

      // When bleeding (paused): stay 100% locked to the exact frozen wave snapshot.
      // When wicking back (playing): smoothly morph frozen wave -> live animated wave.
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

      // Crisp 1px live state (zero shadow/blur overhead when settled playing)
      if (soak <= 0.005) {
        ctx.beginPath();
        for (let i = 0; i < WAVE_SAMPLES; i++) {
          const x = padX + (i / (WAVE_SAMPLES - 1)) * innerW;
          if (i === 0) ctx.moveTo(x, renderSecondaryY[i]);
          else ctx.lineTo(x, renderSecondaryY[i]);
        }
        ctx.strokeStyle = `rgba(${accentStr}, 0.24)`;
        ctx.lineWidth = Math.max(1, dpr * 0.85);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();

        ctx.beginPath();
        for (let i = 0; i < WAVE_SAMPLES; i++) {
          const x = padX + (i / (WAVE_SAMPLES - 1)) * innerW;
          if (i === 0) ctx.moveTo(x, renderPrimaryY[i]);
          else ctx.lineTo(x, renderPrimaryY[i]);
        }
        ctx.strokeStyle = `rgba(${accentStr}, 0.94)`;
        ctx.lineWidth = Math.max(1, dpr);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();

        queueNextFrame();
        return;
      }

      // Multi-layer organic cotton-paper capillary bleed scaled cleanly for compact canvases
      // Layer 4: Deep Paper Soak Halo
      const l4Blur = 8.5 * bScale * soak * dpr;
      const l4Width = (1 + 19 * bScale * soak) * dpr;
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
          0.9 * bScale * soak * dpr,
          l4Blur,
          mixRgb(0.42),
          l4Alpha,
        );
      }

      // Layer 3: Mid Capillary Bleed
      const l3Blur = 5.0 * bScale * soak * dpr;
      const l3Width = (1 + 11.5 * bScale * soak) * dpr;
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
          0.55 * bScale * soak * dpr,
          l3Blur,
          mixRgb(0.58),
          l3Alpha,
        );
      }

      // Secondary Harmonic Wave capillary wick
      const secBlur = 2.4 * bScale * soak * dpr;
      const secWidth = (1 + 4.2 * bScale * soak) * dpr;
      const secAlpha = 0.22 - 0.145 * soak;
      fillGaussianBleedRibbon(
        ctx,
        padX,
        innerW,
        renderSecondaryY,
        frozen.bleedMod,
        frozen.driftY,
        secWidth,
        0.5 * soak,
        0.3 * bScale * soak * dpr,
        secBlur,
        mixRgb(0.84),
        secAlpha,
      );

      // Layer 2: Inner Paper-Tooth Wick
      const l2Blur = 2.4 * bScale * soak * dpr;
      const l2Width = (1 + 5.2 * bScale * soak) * dpr;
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
          0.22 * bScale * soak * dpr,
          l2Blur,
          mixRgb(0.75),
          l2Alpha,
        );
      }

      // Layer 1: Core Soaked Line (crisp 1px accent -> softened Gaussian ink melt)
      const l1Blur = 1.15 * bScale * soak * dpr;
      const l1Width = (1 + 1.15 * bScale * soak) * dpr;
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

      // Stop rAF once paused & fully absorbed into cotton paper (0% idle GPU/CPU)
      const isSettledFrozen =
        !stateRef.current.isPlaying &&
        soakDirection === 'bleed' &&
        linearSoak >= 1;
      if (!isSettledFrozen) {
        queueNextFrame();
      }
    };

    wakeCanvasRef.current = wakeLoop;
    resize();

    const ro = new ownerWin.ResizeObserver(resize);
    ro.observe(canvas);

    const themeObserver = new ownerWin.MutationObserver(() => {
      if (syncThemeInkColors()) {
        repaint();
      }
    });
    themeObserver.observe(ownerDoc.documentElement, {
      attributes: true,
      attributeFilter: ['style', 'class'],
    });

    const syncGate = () => {
      if (isHidden() || offscreen) {
        stopLoop();
      } else {
        syncThemeInkColors();
        wakeLoop();
      }
    };
    let unsubscribeVisibility: () => void;
    if (isMainDocument) {
      unsubscribeVisibility = subscribeHostVisibility(syncGate);
    } else {
      ownerDoc.addEventListener('visibilitychange', syncGate);
      unsubscribeVisibility = () =>
        ownerDoc.removeEventListener('visibilitychange', syncGate);
    }

    const intersectionObserver =
      typeof ownerWin.IntersectionObserver === 'undefined'
        ? null
        : new ownerWin.IntersectionObserver((entries) => {
            const entry = entries[entries.length - 1];
            if (!entry || offscreen === !entry.isIntersecting) return;
            offscreen = !entry.isIntersecting;
            syncGate();
          });
    intersectionObserver?.observe(canvas);

    repaint();

    return () => {
      wakeCanvasRef.current = null;
      stopLoop();
      ro.disconnect();
      themeObserver.disconnect();
      intersectionObserver?.disconnect();
      unsubscribeVisibility();
    };
  }, []);

  const handleKeyDown = (event: KeyboardEvent<HTMLCanvasElement>) => {
    if (!interactive || !onTogglePlay) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onTogglePlay();
    }
  };

  if (interactive) {
    return (
      <canvas
        ref={canvasRef}
        role="button"
        tabIndex={0}
        onClick={onTogglePlay}
        onKeyDown={handleKeyDown}
        aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
        className={className}
      />
    );
  }

  return <canvas ref={canvasRef} aria-hidden="true" className={className} />;
}
