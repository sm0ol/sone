import { useEffect, useRef } from 'react';
import { Pause, Play } from 'lucide-react';
import type { TimerState } from '../hooks/useTimer';
import {
  MODE_META,
  type AudioMixConfig,
  type AudioTelemetry,
} from '../types/audio';

interface MiniSlipPiPProps {
  config: AudioMixConfig;
  telemetry: AudioTelemetry;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onNextVariation: () => void;
  timerState: TimerState;
  onTimerToggle: () => void;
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

/**
 * Compact 364x116px cotton-paper Floating Mini-Slip rendered inside Document PiP.
 * Keeps acoustic print parity (zero pure black/white, zero drop shadows) with live
 * mini 1px forest sine wave, active mode name, Play/Pause + >> skip, and timer.
 */
export function MiniSlipPiP({
  config,
  telemetry,
  isPlaying,
  onTogglePlay,
  onNextVariation,
  timerState,
  onTimerToggle,
}: MiniSlipPiPProps) {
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

    const draw = (nowMs: number) => {
      const { isPlaying: playing, telemetry: liveTelemetry, config: liveCfg } =
        stateRef.current;

      const dpr = Math.min(ownerWin.devicePixelRatio || 1, 2);
      const cssW = canvas.clientWidth || 120;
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
        energy = Math.min(1, Math.sqrt(sumSq / (timeData.length / 4)) * 3.5);
      }

      const samples = 56;
      const padX = 4;
      const usableW = Math.max(10, cssW - padX * 2);

      if (!playing) {
        // Soft bled horizontal whisper line when paused
        ctx.save();
        ctx.strokeStyle = `rgba(${ir}, ${ig}, ${ib}, 0.22)`;
        ctx.lineWidth = 2.6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        for (let i = 0; i < samples; i++) {
          const u = i / (samples - 1);
          const x = padX + u * usableW;
          const env = Math.sin(u * Math.PI);
          const y = midY + Math.sin(u * Math.PI * 3.2) * 2.2 * env;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();

        ctx.strokeStyle = `rgba(${ir}, ${ig}, ${ib}, 0.52)`;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
      } else {
        // Live crisp 1px forest sine wave reacting to masterAnalyser
        const beatCycles = Math.max(
          1.4,
          Math.min(3.8, liveCfg.binaural.beatHz / 8.5),
        );
        const amp = Math.min(cssH * 0.42, 4.5 + energy * (cssH * 0.34));

        ctx.save();
        ctx.strokeStyle = `rgba(${ar}, ${ag}, ${ab}, 0.92)`;
        ctx.lineWidth = 1.15;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        for (let i = 0; i < samples; i++) {
          const u = i / (samples - 1);
          const x = padX + u * usableW;
          const env = Math.pow(Math.sin(u * Math.PI), 0.72);
          let waveVal =
            Math.sin(u * Math.PI * 2 * beatCycles - t * 2.6) * 0.72 +
            Math.sin(u * Math.PI * 4.1 + t * 1.4) * 0.28;
          if (timeData && timeData.length > 0) {
            const idx = Math.min(
              timeData.length - 1,
              Math.floor(u * (timeData.length - 1)),
            );
            const liveSample = (timeData[idx] - 128) / 128;
            waveVal = waveVal * 0.55 + liveSample * 1.35;
          }
          const y = midY + Math.max(-1, Math.min(1, waveVal)) * amp * env;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();
      }

      rafId = ownerWin.requestAnimationFrame(draw);
    };

    rafId = ownerWin.requestAnimationFrame(draw);
    return () => {
      ownerWin.cancelAnimationFrame(rafId);
    };
  }, []);

  const modeName = MODE_META[config.mode].name;

  return (
    <div
      className="w-full h-full min-h-[110px] px-4 py-3 flex items-center justify-between gap-3 text-[var(--ink)] select-none"
      style={{
        backgroundColor: 'var(--paper)',
        colorScheme: 'only light',
      }}
    >
      {/* Left: Compact 38px circular Play/Pause + >> Skip */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onTogglePlay}
          aria-label={isPlaying ? 'Pause' : 'Play'}
          style={{
            appearance: 'none',
            WebkitAppearance: 'none',
            forcedColorAdjust: 'none',
            backgroundColor: isPlaying ? 'var(--accent)' : 'var(--ink)',
            color: 'var(--paper)',
          }}
          className="inline-flex items-center justify-center w-[38px] h-[38px] rounded-full border-0 cursor-pointer transition-colors"
        >
          {isPlaying ? (
            <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
          ) : (
            <Play
              className="h-4 w-4 fill-current translate-x-[1px]"
              aria-hidden="true"
            />
          )}
        </button>

        <button
          type="button"
          onClick={onNextVariation}
          disabled={!isPlaying}
          aria-label="Next variation"
          title="Next variation"
          style={{
            appearance: 'none',
            WebkitAppearance: 'none',
          }}
          className={`inline-flex items-center justify-center w-7 h-7 rounded-full border-0 bg-transparent text-[var(--ink-muted)] hover:text-[var(--accent)] cursor-pointer transition-opacity ${
            isPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          <svg
            viewBox="0 0 28 24"
            className="h-4 w-5 overflow-visible"
            fill="currentColor"
            aria-hidden="true"
          >
            <path
              d="M 5.0 6.3 C 7.5 8.1 10.3 10.1 12.8 12.0 C 10.2 13.9 7.6 15.9 5.2 17.8 C 5.5 14.2 5.4 9.8 5.0 6.3 Z"
              opacity="0.88"
            />
            <path
              d="M 14.6 6.1 C 17.2 8.0 20.1 10.1 22.8 12.0 C 20.0 14.0 17.3 16.0 14.8 17.9 C 15.1 14.3 15.0 9.6 14.6 6.1 Z"
              opacity="0.88"
            />
          </svg>
        </button>
      </div>

      {/* Center: Mode Name + Live Mini 1px Forest Wave */}
      <div className="flex-1 min-w-0 flex flex-col items-center justify-center gap-1">
        <span className="font-display text-lg leading-none text-[var(--ink)] truncate">
          {modeName}
        </span>
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className="w-full h-7 block"
        />
      </div>

      {/* Right: Live Tabular Timer + Tiny Start/Pause */}
      <div className="flex flex-col items-end justify-center gap-1 shrink-0">
        <span className="font-mono-tech text-sm font-bold leading-none text-[var(--ink)]">
          {timerState.formattedTime}
        </span>
        <button
          type="button"
          onClick={onTimerToggle}
          style={{
            appearance: 'none',
            WebkitAppearance: 'none',
          }}
          className={`h-6 px-2 rounded-[2px] border font-mono-tech text-[10px] leading-none cursor-pointer transition-colors ${
            timerState.isRunning
              ? 'border-[var(--accent)] bg-[var(--accent-wash)] text-[var(--accent)]'
              : 'border-[var(--rule)] bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)] hover:border-[var(--ink)]'
          }`}
        >
          {timerState.isRunning ? 'Pause' : 'Start'}
        </button>
      </div>
    </div>
  );
}
