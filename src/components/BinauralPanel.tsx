import { Headphones, Link2, Radio, Waves } from 'lucide-react';
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import {
  type AudioMixConfig,
  type AudioTelemetry,
  type BinauralConfig,
  type BinauralToneStyle,
  getBinauralBand,
} from '../types/audio';
import { TaperedRule } from './CottonPaperCanvas';
import { StudioSlider } from './StudioSlider';

interface BinauralPanelProps {
  binaural: BinauralConfig;
  telemetry: AudioTelemetry;
  onChange: (patch: Partial<BinauralConfig>) => void;
}

const BINAURAL_PRESETS = [
  { id: '14', hz: 14, short: '14 Hz', label: 'Steady β' },
  { id: '18', hz: 18, short: '18 Hz', label: 'Pulse β' },
  { id: '40', hz: 40, short: '40 Hz', label: 'Lucid γ' },
  { id: '10', hz: 10, short: '10 Hz', label: 'Alpha' },
  { id: '6', hz: 6, short: '6 Hz', label: 'Drift θ' },
] as const;

export function BinauralPanel({
  binaural,
  telemetry,
  onChange,
}: BinauralPanelProps) {
  const pulse = telemetry.activeDeliveryMode === 'isochronic';
  const bandInfo = getBinauralBand(binaural.beatHz);
  const matchedPreset =
    BINAURAL_PRESETS.find((p) => Math.abs(p.hz - binaural.beatHz) < 0.01)?.id ??
    null;

  const activeCarrier =
    telemetry.activeCarrierHz > 0
      ? telemetry.activeCarrierHz
      : binaural.carrierHz;
  const leftHz =
    telemetry.leftEarHz > 0
      ? telemetry.leftEarHz
      : activeCarrier - binaural.beatHz / 2;
  const rightHz =
    telemetry.rightEarHz > 0
      ? telemetry.rightEarHz
      : activeCarrier + binaural.beatHz / 2;

  return (
    <section
      aria-label="Binaural Beat Lab"
      className="paper-module p-5 sm:p-6 flex flex-col gap-5"
    >
      {/* Header Row */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1.5 min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="ink-pip shrink-0"
              data-active={binaural.enabled ? 'true' : 'false'}
              aria-hidden="true"
            />
            <h2 className="ink-multiply font-display text-xl font-normal tracking-tight text-[var(--ink)] leading-tight m-0">
              {pulse ? 'Isochronic Pulse' : 'Binaural Beat Lab'}
            </h2>
            <span className="inline-flex items-center gap-1 rounded-[2px] border border-[var(--accent)]/40 bg-[var(--accent-wash)] px-2 py-0.5 font-mono-tech text-[0.625rem] uppercase tracking-[0.08em] text-[var(--accent)]">
              <Headphones className="h-3 w-3 shrink-0" />
              {pulse ? 'Speakers or headphones' : 'Stereo headphones'}
            </span>
          </div>
          <p className="text-xs text-[var(--ink-muted)] leading-relaxed m-0">
            {pulse
              ? 'Both channels pulse at the selected rate.'
              : 'Each ear receives a separate tone.'}
          </p>
        </div>

        <label className="flex items-center gap-2 cursor-pointer select-none shrink-0 pt-0.5">
          <span className="font-mono-tech text-[0.6875rem] uppercase tracking-[0.12em] text-[var(--ink-muted)]">
            {binaural.enabled ? 'Active' : 'Bypass'}
          </span>
          <Switch
            checked={binaural.enabled}
            onCheckedChange={(checked) => onChange({ enabled: checked })}
            aria-label="Toggle Binaural Beats"
          >
            <SwitchThumb />
          </Switch>
        </label>
      </div>

      {/* Live L / R Ear Readout Box */}
      <div
        className={`paper-well px-4 py-3.5 transition-opacity ${
          binaural.enabled ? 'opacity-100' : 'opacity-45'
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center justify-between sm:justify-start gap-3 font-mono-tech">
            <div className="flex flex-col">
              <span className="text-[0.625rem] uppercase tracking-[0.12em] text-[var(--ink-faint)]">
                Left Ear
              </span>
              <span className="text-base sm:text-lg font-bold text-[var(--accent)]">
                L {leftHz.toFixed(1)} Hz
              </span>
            </div>

            <span
              className="text-[var(--ink-faint)] text-sm px-1"
              aria-hidden="true"
            >
              ↔
            </span>

            <div className="flex flex-col">
              <span className="text-[0.625rem] uppercase tracking-[0.12em] text-[var(--ink-faint)]">
                Right Ear
              </span>
              <span className="text-base sm:text-lg font-bold text-[var(--ink)]">
                R {rightHz.toFixed(1)} Hz
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between sm:flex-col sm:items-end gap-0.5 border-t border-[var(--rule)] pt-2.5 sm:border-t-0 sm:pt-0">
            <div className="flex items-center gap-1.5">
              <Waves className="h-3.5 w-3.5 text-[var(--accent)]" />
              <span className="font-mono-tech text-xs font-bold text-[var(--ink)]">
                {pulse ? 'Pulse' : 'Δ'} {telemetry.activeBeatHz > 0 ? telemetry.activeBeatHz.toFixed(1) : binaural.beatHz.toFixed(1)} Hz
              </span>
              <span className="rounded-[2px] px-1.5 py-0.5 font-mono-tech text-[0.625rem] uppercase tracking-[0.08em] bg-[var(--accent-wash)] text-[var(--accent)] border border-[var(--accent)]/35">
                {bandInfo.label}
              </span>
            </div>
            <span className="text-[0.7rem] text-[var(--ink-muted)]">
              {bandInfo.description}
            </span>
          </div>
        </div>
      </div>

      {/* Quick Brainwave Band Presets */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="font-mono-tech text-[0.6875rem] uppercase tracking-[0.12em] text-[var(--ink-muted)]">
            Brainwave Presets
          </span>
          <span className="font-mono-tech text-[0.6875rem] text-[var(--ink-faint)]">
            1–45 Hz
          </span>
        </div>

        <SegmentedControl
          value={matchedPreset}
          disabled={!binaural.enabled}
          onValueChange={(value) => {
            if (!value) return;
            const found = BINAURAL_PRESETS.find((p) => p.id === value);
            if (found) {
              onChange({ beatHz: found.hz, enabled: true });
            }
          }}
          aria-label="Brainwave Band Presets"
          className="w-full grid grid-cols-5"
        >
          <SegmentedControlIndicator />
          {BINAURAL_PRESETS.map((preset) => (
            <SegmentedControlItem
              key={preset.id}
              value={preset.id}
              className="flex flex-col h-auto py-1.5 px-1 leading-tight"
            >
              <span className="font-mono-tech text-xs font-bold">
                {preset.short}
              </span>
              <span className="text-[0.625rem] opacity-80 truncate max-w-full">
                {preset.label}
              </span>
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
      </div>

      {/* Precision Beat Frequency Slider */}
      <div className="flex flex-col gap-1.5">
        <StudioSlider
          label="Beat Frequency (Δ)"
          value={binaural.beatHz}
          min={1}
          max={45}
          step={0.5}
          disabled={!binaural.enabled}
          badge={bandInfo.label}
          displayValue={`${binaural.beatHz.toFixed(1)} Hz`}
          onChange={(beatHz) => onChange({ beatHz })}
          ariaLabel="Binaural Beat Frequency in Hertz"
        />
        <div className="flex justify-between font-mono-tech text-[0.625rem] text-[var(--ink-faint)] px-0.5 select-none">
          <span>1 Hz Delta</span>
          <span>6 Hz Theta</span>
          <span>10 Hz Alpha</span>
          <span>18 Hz Beta</span>
          <span>45 Hz Gamma</span>
        </div>
      </div>

      <TaperedRule />

      {/* Harmonic Lock + Carrier Frequency + Tone Texture + Mix Level */}
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3 paper-well px-3.5 py-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <Link2 className="h-4 w-4 shrink-0 text-[var(--accent)]" />
            <div className="flex flex-col min-w-0">
              <span className="text-xs font-bold text-[var(--ink)] truncate">
                Harmonic Carrier Lock
              </span>
              <span className="text-[0.6875rem] text-[var(--ink-muted)] truncate">
                {binaural.harmonicLock
                  ? `Locked to ${activeCarrier.toFixed(1)} Hz root${
                      telemetry.currentChordName
                        ? ` (${telemetry.currentChordName})`
                        : ''
                    }`
                  : 'Manual carrier pitch (100–350 Hz)'}
              </span>
            </div>
          </div>

          <Switch
            checked={binaural.harmonicLock}
            disabled={!binaural.enabled}
            onCheckedChange={(checked) => onChange({ harmonicLock: checked })}
            aria-label="Toggle Harmonic Carrier Lock"
          >
            <SwitchThumb />
          </Switch>
        </div>

        {!binaural.harmonicLock ? (
          <StudioSlider
            label="Manual Carrier Pitch"
            value={binaural.carrierHz}
            min={100}
            max={350}
            step={1}
            disabled={!binaural.enabled}
            displayValue={`${Math.round(binaural.carrierHz)} Hz`}
            sublabel="Lower carriers (140–210 Hz) sound warmer for long sessions."
            onChange={(carrierHz) => onChange({ carrierHz })}
            ariaLabel="Manual Carrier Frequency in Hertz"
          />
        ) : (
          <div className="flex items-center justify-between px-0.5 text-xs text-[var(--ink-muted)]">
            <span className="inline-flex items-center gap-1.5">
              <Radio className="h-3.5 w-3.5 text-[var(--accent)]" />
              Active Harmonic Carrier
            </span>
            <span className="font-mono-tech text-[var(--ink)] font-bold">
              {activeCarrier.toFixed(1)} Hz
            </span>
          </div>
        )}

        {/* Tone Texture Selector (Velvet Warm vs Pure Sine) */}
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-[var(--ink)]">
              Tone Texture
            </span>
            <SegmentedControl<BinauralToneStyle>
              value={binaural.toneStyle ?? 'velvet'}
              disabled={!binaural.enabled}
              onValueChange={(nextStyle) => {
                if (nextStyle) {
                  onChange({ toneStyle: nextStyle });
                }
              }}
              aria-label="Binaural Tone Texture"
              className="grid grid-cols-2 sm:w-56"
            >
              <SegmentedControlIndicator />
              <SegmentedControlItem value="velvet" className="h-7 px-2.5 text-xs">
                Velvet Warm
              </SegmentedControlItem>
              <SegmentedControlItem value="pure" className="h-7 px-2.5 text-xs">
                Pure Sine
              </SegmentedControlItem>
            </SegmentedControl>
          </div>
          <span className="text-[0.7rem] text-[var(--ink-faint)] leading-snug">
            Velvet adds soft sub-warmth for 2h+ fatigue-free sessions.
          </span>
        </div>

        {/* Independent Binaural Mix Level */}
        <StudioSlider
          label="Binaural Mix Level"
          value={binaural.volume}
          min={0}
          max={1}
          step={0.01}
          disabled={!binaural.enabled}
          displayValue={`${Math.round(binaural.volume * 100)}%`}
          sublabel="Keep subtle beneath the music bed (25–45%) for deep focus."
          onChange={(volume) => onChange({ volume })}
          ariaLabel="Binaural Mix Volume"
        />
      </div>
    </section>
  );
}

export type BinauralPanelChangeHandler = (
  patch: Partial<AudioMixConfig['binaural']>,
) => void;
