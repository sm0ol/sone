import { useEffect, useRef, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react';
import { Pause, Play } from 'lucide-react';
import type { TimerState } from '../hooks/useTimer';
import {
  MODE_META,
  type AudioMixConfig,
  type AudioTelemetry,
  type MentalMode,
  type NoiseMixerConfig,
} from '../types/audio';

export interface EmbedSlipViewProps {
  config: AudioMixConfig;
  telemetry: AudioTelemetry;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onSelectMode: (mode: MentalMode) => void;
  onMasterVolumeChange: (volume: number) => void;
  onNoiseChange: (patch: Partial<NoiseMixerConfig>) => void;
  timerState: TimerState;
  onTimerToggle: () => void;
  onCycleTimerPreset: () => void;
}

const EMBED_MODES: readonly MentalMode[] = [
  'pure',
  'relax',
  'focus',
  'adhd-beta',
  'adhd-gamma',
];

const NOISE_TOGGLE_LEVEL = 0.55;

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

/**
 * Compact Notion Study Slip embed view (sone.audio/embed).
 * Renders transparently over Sone's live CottonPaperCanvas and circadian lighting,
 * pairing a 44px concentric Play/Pause seal, 5-mode display selector, WebAudio
 * capillary sine wave, tabular timer cycler, and an adaptive tall-embed shelf.
 */
export function EmbedSlipView({
  config,
  telemetry,
  isPlaying,
  onTogglePlay,
  onSelectMode,
  onMasterVolumeChange,
  onNoiseChange,
  timerState,
  onTimerToggle,
  onCycleTimerPreset,
}: EmbedSlipViewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef({ isPlaying, telemetry, config });
  stateRef.current = { isPlaying, telemetry, config };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const ownerWin = canvas.ownerDocument.defaultView ?? window;
    let rafId = 0;
    let timeData: Uint8Array<ArrayBuffer> | null = null;

    const strokePath = (
      pts: { x: number; y: number }[],
      strokeStyle: string,
      lineWidth: number,
    ) => {
      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) {
        if (i === 0) ctx.moveTo(pts[i].x, pts[i].y);
        else ctx.lineTo(pts[i].x, pts[i].y);
      }
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = lineWidth;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
    };

    const draw = (nowMs: number) => {
      const {
        isPlaying: playing,
        telemetry: liveTelemetry,
        config: liveCfg,
      } = stateRef.current;

      const dpr = Math.min(ownerWin.devicePixelRatio || 1, 2);
      const cssW = canvas.clientWidth || 260;
      const cssH = canvas.clientHeight || 28;
      const targetW = Math.max(1, Math.round(cssW * dpr));
      const targetH = Math.max(1, Math.round(cssH * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);

      const rootStyles = ownerWin.getComputedStyle(
        canvas.ownerDocument.documentElement,
      );
      const [ar, ag, ab] = parseCssColorRgb(
        rootStyles.getPropertyValue('--accent'),
        [42, 75, 58],
      );
      const [ir, ig, ib] = parseCssColorRgb(
        rootStyles.getPropertyValue('--ink'),
        [38, 36, 32],
      );

      const midY = cssH * 0.5;
      const t = nowMs * 0.001;
      const analyser = liveTelemetry.masterAnalyser;

      let energy = 0;
      if (playing && analyser) {
        if (!timeData || timeData.length !== analyser.fftSize) {
          timeData = new Uint8Array(new ArrayBuffer(analyser.fftSize));
        }
        analyser.getByteTimeDomainData(timeData);
        let sumSq = 0;
        for (let i = 0; i < timeData.length; i += 4) {
          const v = (timeData[i] - 128) / 128;
          sumSq += v * v;
        }
        energy = Math.min(1, Math.sqrt(sumSq / (timeData.length / 4)) * 3.4);
      }

      const padX = 6;
      const usableW = Math.max(16, cssW - padX * 2);
      const samples = Math.max(72, Math.min(144, Math.round(usableW / 3.5)));
      const beatHz = liveCfg.binaural.enabled ? liveCfg.binaural.beatHz : 8;
      const beatCycles = Math.max(0.9, Math.min(3.2, beatHz * 0.08));

      const primaryPts: { x: number; y: number }[] = [];
      const secondaryPts: { x: number; y: number }[] = [];

      if (!playing) {
        for (let i = 0; i < samples; i++) {
          const u = i / (samples - 1);
          const x = padX + u * usableW;
          const taperPrimary = Math.pow(Math.sin(u * Math.PI), 0.62);
          const taperSecondary = Math.pow(Math.sin(u * Math.PI), 0.78);
          const env = 0.65 + 0.35 * Math.cos(u * 1.8 * Math.PI + 0.4);
          const pY =
            midY -
            Math.sin(u * 3.1 * Math.PI * 2 + 0.35) *
              env *
              (cssH * 0.28) *
              taperPrimary;
          const sY =
            midY -
            Math.sin(u * 1.55 * Math.PI * 2 + 0.85) *
              (cssH * 0.13) *
              taperSecondary;
          primaryPts.push({ x, y: pY });
          secondaryPts.push({ x, y: sY });
        }

        ctx.save();
        strokePath(secondaryPts, `rgba(${ir}, ${ig}, ${ib}, 0.11)`, 3.2);
        strokePath(primaryPts, `rgba(${ir}, ${ig}, ${ib}, 0.16)`, 4.2);
        strokePath(secondaryPts, `rgba(${ir}, ${ig}, ${ib}, 0.26)`, 0.9);
        strokePath(primaryPts, `rgba(${ir}, ${ig}, ${ib}, 0.48)`, 1.05);
        ctx.restore();
      } else {
        const primaryAmp = Math.min(
          cssH * 0.38,
          cssH * 0.22 + energy * (cssH * 0.24),
        );
        const secondaryAmp = primaryAmp * 0.44;

        for (let i = 0; i < samples; i++) {
          const u = i / (samples - 1);
          const x = padX + u * usableW;
          const taperPrimary = Math.pow(Math.sin(u * Math.PI), 0.62);
          const taperSecondary = Math.pow(Math.sin(u * Math.PI), 0.78);
          const beatEnv =
            0.55 +
            0.45 *
              Math.cos(
                u * beatCycles * Math.PI - t * Math.min(beatHz, 20) * 0.14,
              );

          let primaryVal =
            Math.sin(u * 3.1 * Math.PI * 2 - t * 1.45) * beatEnv;
          if (timeData && timeData.length > 0) {
            const idx = Math.min(
              timeData.length - 1,
              Math.floor(u * (timeData.length - 1)),
            );
            const liveSample = (timeData[idx] - 128) / 128;
            primaryVal =
              primaryVal * 0.64 +
              Math.max(-1, Math.min(1, liveSample * 2.1)) * 0.36;
          }

          const secondaryVal = Math.sin(u * 1.55 * Math.PI * 2 - t * 0.85);

          primaryPts.push({
            x,
            y:
              midY -
              Math.max(-1, Math.min(1, primaryVal)) * primaryAmp * taperPrimary,
          });
          secondaryPts.push({
            x,
            y: midY - secondaryVal * secondaryAmp * taperSecondary,
          });
        }

        ctx.save();
        strokePath(primaryPts, `rgba(${ar}, ${ag}, ${ab}, 0.14)`, 3.6);
        strokePath(secondaryPts, `rgba(${ar}, ${ag}, ${ab}, 0.34)`, 0.95);
        strokePath(primaryPts, `rgba(${ar}, ${ag}, ${ab}, 0.92)`, 1.15);
        ctx.restore();
      }

      rafId = ownerWin.requestAnimationFrame(draw);
    };

    rafId = ownerWin.requestAnimationFrame(draw);
    return () => {
      ownerWin.cancelAnimationFrame(rafId);
    };
  }, []);

  const handleWaveKeyDown = (event: KeyboardEvent<HTMLCanvasElement>) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onTogglePlay();
    }
  };

  const handleTimerClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (event.shiftKey && timerState.mode !== 'infinite') {
      onTimerToggle();
      return;
    }
    onCycleTimerPreset();
  };

  const timerReadout =
    timerState.mode === 'infinite' ? '∞' : timerState.formattedTime;
  const brownActive = config.noise.brown > 0.01;
  const rainActive = config.noise.rain > 0.01;
  const volumePct = Math.round(config.masterVolume * 100);

  return (
    <div className="relative z-10 w-full min-h-[100svh] flex flex-col justify-center px-4 sm:px-5 py-3 bg-transparent text-[var(--ink)] select-none">
      {/* Primary horizontal slip row */}
      <div className="grid grid-cols-[auto_1fr_auto] items-center gap-4 w-full max-w-[760px] mx-auto">
        {/* Left: 44x44 circular Play/Pause concentric seal */}
        <button
          type="button"
          onClick={onTogglePlay}
          aria-label={isPlaying ? 'Pause' : 'Play'}
          style={{
            appearance: 'none',
            WebkitAppearance: 'none',
            forcedColorAdjust: 'none',
          }}
          className={`sone-tactile relative inline-flex items-center justify-center w-11 h-11 rounded-full shrink-0 bg-transparent border cursor-pointer ${
            isPlaying
              ? 'border-[var(--accent)]/60 text-[var(--accent)]'
              : 'border-[var(--rule-strong)] text-[var(--ink)] hover:border-[var(--accent)]/60 hover:text-[var(--accent)]'
          }`}
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-[4px] rounded-full border border-dashed border-[var(--accent)]/35"
          />
          {isPlaying ? (
            <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
          ) : (
            <Play
              className="h-4 w-4 fill-current translate-x-[1px]"
              aria-hidden="true"
            />
          )}
        </button>

        {/* Center: 5-mode editorial selector + live capillary sine wave */}
        <div className="min-w-0 flex flex-col gap-1.5">
          <div
            role="group"
            aria-label="Focus mode"
            className="flex flex-wrap items-baseline gap-x-3.5 gap-y-0.5"
          >
            {EMBED_MODES.map((modeId) => {
              const active = config.mode === modeId;
              return (
                <button
                  key={modeId}
                  type="button"
                  onClick={() => onSelectMode(modeId)}
                  aria-pressed={active}
                  style={{
                    appearance: 'none',
                    WebkitAppearance: 'none',
                  }}
                  className={`font-display text-[0.98rem] sm:text-[1.05rem] leading-tight bg-transparent border-0 border-b pb-0.5 px-0 cursor-pointer transition-colors ${
                    active
                      ? 'text-[var(--accent)] border-[var(--accent)]'
                      : 'text-[var(--ink-muted)] border-transparent hover:text-[var(--ink)]'
                  }`}
                >
                  {MODE_META[modeId].name}
                </button>
              );
            })}
          </div>

          <canvas
            ref={canvasRef}
            role="button"
            tabIndex={0}
            onClick={onTogglePlay}
            onKeyDown={handleWaveKeyDown}
            aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
            className="w-full h-[26px] sm:h-[30px] block ink-multiply sanctuary-wave-mask cursor-pointer"
          />
        </div>

        {/* Right: Tabular timer preset cycler + quiet attribution */}
        <div className="flex flex-col items-end gap-1 shrink-0">
          <button
            type="button"
            onClick={handleTimerClick}
            title="Click to cycle timer (∞, 25m, 50m)"
            aria-label={`Timer ${timerReadout}. Click to cycle timer presets.`}
            style={{
              appearance: 'none',
              WebkitAppearance: 'none',
            }}
            className="font-mono-tech text-xs sm:text-[0.82rem] leading-none text-[var(--ink)] hover:text-[var(--accent)] bg-transparent border-0 p-0 cursor-pointer transition-colors"
          >
            {timerReadout}
          </button>

          <a
            href="https://sone.audio"
            target="_blank"
            rel="noopener noreferrer"
            className="font-mono-tech text-[0.65rem] leading-none tracking-[0.08em] text-[var(--ink-faint)] hover:text-[var(--ink)] transition-colors"
          >
            sone.audio
          </a>
        </div>
      </div>

      {/* Adaptive tall-embed secondary shelf (visible when iframe height >= 155px) */}
      <div className="hidden [@media(min-height:155px)]:flex border-t border-[var(--rule)]/45 mt-3 pt-2.5 w-full max-w-[760px] mx-auto items-center justify-between gap-4">
        <div
          role="group"
          aria-label="Atmosphere layers"
          className="flex items-center gap-4 shrink-0"
        >
          <button
            type="button"
            onClick={() =>
              onNoiseChange({ brown: brownActive ? 0 : NOISE_TOGGLE_LEVEL })
            }
            aria-pressed={brownActive}
            style={{
              appearance: 'none',
              WebkitAppearance: 'none',
            }}
            className={`font-mono-tech text-[0.7rem] leading-none bg-transparent border-0 border-b pb-0.5 px-0 cursor-pointer transition-colors ${
              brownActive
                ? 'text-[var(--accent)] border-[var(--accent)]'
                : 'text-[var(--ink-muted)] border-transparent hover:text-[var(--ink)]'
            }`}
          >
            Brown
          </button>

          <button
            type="button"
            onClick={() =>
              onNoiseChange({ rain: rainActive ? 0 : NOISE_TOGGLE_LEVEL })
            }
            aria-pressed={rainActive}
            style={{
              appearance: 'none',
              WebkitAppearance: 'none',
            }}
            className={`font-mono-tech text-[0.7rem] leading-none bg-transparent border-0 border-b pb-0.5 px-0 cursor-pointer transition-colors ${
              rainActive
                ? 'text-[var(--accent)] border-[var(--accent)]'
                : 'text-[var(--ink-muted)] border-transparent hover:text-[var(--ink)]'
            }`}
          >
            Rain
          </button>
        </div>

        <div className="flex items-center gap-2.5 min-w-0">
          <span className="font-mono-tech text-[0.7rem] leading-none text-[var(--ink-muted)] shrink-0">
            Volume
          </span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={config.masterVolume}
            onChange={(event) =>
              onMasterVolumeChange(Number(event.target.value))
            }
            aria-label="Volume"
            style={{ '--lab-fill': `${volumePct}%` } as CSSProperties}
            className="lab-ink-range w-24 sm:w-32"
          />
          <span className="font-mono-tech text-[0.7rem] leading-none text-[var(--ink-muted)] w-8 text-right shrink-0">
            {volumePct}%
          </span>
        </div>
      </div>
    </div>
  );
}
