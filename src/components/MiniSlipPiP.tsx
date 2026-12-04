import { useEffect, useRef } from 'react';
import { Pause, Play } from 'lucide-react';
import type { TimerState } from '../hooks/useTimer';
import type { CelestialBeam, CelestialState } from '../lighting/celestial';
import type { AudioMixConfig, AudioTelemetry } from '../types/audio';

interface MiniSlipPiPProps {
  config: AudioMixConfig;
  telemetry: AudioTelemetry;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onNextVariation: () => void;
  timerState: TimerState;
  onTimerToggle: () => void;
  celestial: CelestialState;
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

function PiPCelestialWash({ beam }: { beam: CelestialBeam }) {
  if (beam.weight <= 0.002) return null;
  const xPct = (beam.lightX * 100).toFixed(1);
  const yPct = (beam.lightY * 100).toFixed(1);
  const angleDeg = beam.lightAngleDeg.toFixed(1);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0"
      style={{
        backgroundImage: [
          `radial-gradient(ellipse 95% 110% at ${xPct}% ${yPct}%, ${beam.glowRgba} 0%, ${beam.glowSecondaryRgba} 46%, transparent 78%)`,
          `linear-gradient(${angleDeg}deg, ${beam.diagonalLitRgba} 0%, transparent 50%, ${beam.penumbraRgba} 100%)`,
        ].join(', '),
      }}
    />
  );
}

/**
 * Compact 364x116px cotton-paper Floating Mini-Slip rendered inside Document PiP.
 * Transparent root lets the live procedural cotton rag fibers on pipWindow.document.body
 * shine through, layered with live circadian lighting, both Sanctuary sine waves,
 * 40px circular Play/Pause + >> skip, and clickable tabular timer digits.
 */
export function MiniSlipPiP({
  config,
  telemetry,
  isPlaying,
  onTogglePlay,
  onNextVariation,
  timerState,
  onTimerToggle,
  celestial,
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
      const cssW = canvas.clientWidth || 168;
      const cssH = canvas.clientHeight || 52;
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

      const samples = 72;
      const padX = 8;
      const usableW = Math.max(16, cssW - padX * 2);
      const beatHz = liveCfg.binaural.enabled ? liveCfg.binaural.beatHz : 8;
      const beatCycles = Math.max(0.9, Math.min(3.2, beatHz * 0.08));

      const primaryPts: { x: number; y: number }[] = [];
      const secondaryPts: { x: number; y: number }[] = [];

      if (!playing) {
        // Dual softly bled ghost sine waves matching Sanctuary paused state
        for (let i = 0; i < samples; i++) {
          const u = i / (samples - 1);
          const x = padX + u * usableW;
          const taperPrimary = Math.pow(Math.sin(u * Math.PI), 0.62);
          const taperSecondary = Math.pow(Math.sin(u * Math.PI), 0.78);
          const env = 0.65 + 0.35 * Math.cos(u * 1.8 * Math.PI + 0.4);
          const pY =
            midY -
            Math.sin(u * 3.1 * Math.PI * 2 + 0.35) * env * (cssH * 0.25) * taperPrimary;
          const sY =
            midY -
            Math.sin(u * 1.55 * Math.PI * 2 + 0.85) * (cssH * 0.11) * taperSecondary;
          primaryPts.push({ x, y: pY });
          secondaryPts.push({ x, y: sY });
        }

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

        ctx.save();
        // Soft capillary bleed wash for both paused waves
        strokePath(secondaryPts, `rgba(${ir}, ${ig}, ${ib}, 0.11)`, 3.2);
        strokePath(primaryPts, `rgba(${ir}, ${ig}, ${ib}, 0.16)`, 4.2);
        // Subtle settled ink cores
        strokePath(secondaryPts, `rgba(${ir}, ${ig}, ${ib}, 0.26)`, 0.9);
        strokePath(primaryPts, `rgba(${ir}, ${ig}, ${ib}, 0.48)`, 1.05);
        ctx.restore();
      } else {
        // Both live sine waves: primary 1px forest wave + faint secondary harmonic twin
        const primaryAmp = Math.min(cssH * 0.38, 10 + energy * (cssH * 0.24));
        const secondaryAmp = primaryAmp * 0.44;

        for (let i = 0; i < samples; i++) {
          const u = i / (samples - 1);
          const x = padX + u * usableW;
          const taperPrimary = Math.pow(Math.sin(u * Math.PI), 0.62);
          const taperSecondary = Math.pow(Math.sin(u * Math.PI), 0.78);
          const beatEnv =
            0.55 +
            0.45 * Math.cos(u * beatCycles * Math.PI - t * Math.min(beatHz, 20) * 0.14);

          let primaryVal =
            Math.sin(u * 3.1 * Math.PI * 2 - t * 1.45) * beatEnv;
          if (timeData && timeData.length > 0) {
            const idx = Math.min(
              timeData.length - 1,
              Math.floor(u * (timeData.length - 1)),
            );
            const liveSample = (timeData[idx] - 128) / 128;
            primaryVal = primaryVal * 0.64 + Math.max(-1, Math.min(1, liveSample * 2.1)) * 0.36;
          }

          const secondaryVal = Math.sin(u * 1.55 * Math.PI * 2 - t * 0.85);

          primaryPts.push({
            x,
            y: midY - Math.max(-1, Math.min(1, primaryVal)) * primaryAmp * taperPrimary,
          });
          secondaryPts.push({
            x,
            y: midY - secondaryVal * secondaryAmp * taperSecondary,
          });
        }

        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        // Secondary harmonic twin wave (faint forest ink)
        ctx.beginPath();
        for (let i = 0; i < secondaryPts.length; i++) {
          if (i === 0) ctx.moveTo(secondaryPts[i].x, secondaryPts[i].y);
          else ctx.lineTo(secondaryPts[i].x, secondaryPts[i].y);
        }
        ctx.strokeStyle = `rgba(${ar}, ${ag}, ${ab}, 0.34)`;
        ctx.lineWidth = 0.95;
        ctx.stroke();

        // Primary 1px live forest wave
        ctx.beginPath();
        for (let i = 0; i < primaryPts.length; i++) {
          if (i === 0) ctx.moveTo(primaryPts[i].x, primaryPts[i].y);
          else ctx.lineTo(primaryPts[i].x, primaryPts[i].y);
        }
        ctx.strokeStyle = `rgba(${ar}, ${ag}, ${ab}, 0.92)`;
        ctx.lineWidth = 1.15;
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

  return (
    <div
      className="relative w-full h-full min-h-[110px] px-4 py-3 flex items-center justify-between gap-2.5 bg-transparent text-[var(--ink)] select-none"
      style={{ colorScheme: 'only light' }}
    >
      {/* Live circadian lighting wash layered over pipWindow.document.body cotton fibers */}
      <PiPCelestialWash beam={celestial.moonBeam} />
      <PiPCelestialWash beam={celestial.sunBeam} />

      {/* Left: Crisp 40px circular Play/Pause + hand-inked >> Skip */}
      <div className="relative z-10 flex items-center gap-1.5 shrink-0">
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
          className="inline-flex items-center justify-center w-10 h-10 rounded-full border-0 cursor-pointer transition-colors"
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
          className={`ink-multiply inline-flex items-center justify-center w-7 h-7 rounded-full border-0 bg-transparent text-[var(--ink-muted)] hover:text-[var(--accent)] cursor-pointer transition-opacity ${
            isPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          <svg
            viewBox="0 0 28 24"
            className="h-4 w-5 overflow-visible"
            fill="currentColor"
            aria-hidden="true"
          >
            <g filter="url(#ink-bleed)">
              <path
                d="M 4.2 5.4 C 6.8 7.5 10.6 9.8 13.6 11.9 C 10.7 14.3 7.1 16.7 4.4 18.8 C 4.9 14.6 4.8 9.6 4.2 5.4 Z"
                opacity="0.22"
              />
              <path
                d="M 13.8 5.2 C 16.6 7.4 20.5 9.9 23.8 12.1 C 20.4 14.4 16.8 16.8 14.0 18.9 C 14.5 14.7 14.4 9.4 13.8 5.2 Z"
                opacity="0.22"
              />
              <path
                d="M 5.0 6.3 C 7.5 8.1 10.3 10.1 12.8 12.0 C 10.2 13.9 7.6 15.9 5.2 17.8 C 5.5 14.2 5.4 9.8 5.0 6.3 Z"
                opacity="0.88"
              />
              <path
                d="M 14.6 6.1 C 17.2 8.0 20.1 10.1 22.8 12.0 C 20.0 14.0 17.3 16.0 14.8 17.9 C 15.1 14.3 15.0 9.6 14.6 6.1 Z"
                opacity="0.88"
              />
            </g>
          </svg>
        </button>
      </div>

      {/* Center: Both live sine waves floating freely across cotton rag paper */}
      <div className="relative z-10 flex-1 min-w-0 flex items-center">
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className="sanctuary-wave-mask ink-multiply w-full h-[52px] block"
        />
      </div>

      {/* Right: Quiet clickable tabular MM:SS timer readout with 5px ink pip */}
      <button
        type="button"
        onClick={onTimerToggle}
        title="Click to start or pause timer"
        aria-label={timerState.isRunning ? 'Pause timer' : 'Start timer'}
        style={{
          appearance: 'none',
          WebkitAppearance: 'none',
        }}
        className="relative z-10 inline-flex items-center gap-2 shrink-0 px-1.5 py-1 rounded-[2px] border-0 bg-transparent cursor-pointer transition-colors hover:bg-[var(--accent-wash)]"
      >
        <span
          aria-hidden="true"
          className={`w-[5px] h-[5px] rounded-full shrink-0 transition-colors ${
            timerState.isRunning
              ? 'bg-[var(--accent)]'
              : 'bg-[var(--ink-faint)] opacity-60'
          }`}
        />
        <span
          className={`font-mono-tech text-[15px] leading-none tracking-tight ${
            timerState.isRunning
              ? 'text-[var(--ink)] font-bold'
              : 'text-[var(--ink-muted)]'
          }`}
        >
          {timerState.formattedTime}
        </span>
      </button>
    </div>
  );
}
