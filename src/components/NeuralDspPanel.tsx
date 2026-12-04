import { useRef } from 'react';
import {
  Activity,
  AudioLines,
  Ear,
  Shuffle,
  Sliders,
} from 'lucide-react';
import { Button } from '@ui-sdk/react/button';
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import type {
  AudioMixConfig,
  MentalMode,
  MusicConfig,
  NeuralDspConfig,
  NoiseMixerConfig,
  SoundSourceMode,
} from '../types/audio';
import { ChapterRule } from './CottonPaperCanvas';
import { StudioSlider } from './StudioSlider';

interface NeuralDspPanelProps {
  config: AudioMixConfig;
  neuralBypass: boolean;
  onNeuralBypassChange: (bypassed: boolean) => void;
  onSelectMode: (mode: MentalMode) => void;
  onMusicChange: (patch: Partial<MusicConfig>) => void;
  onNeuralChange: (patch: Partial<NeuralDspConfig>) => void;
  onNoiseChange: (patch: Partial<NoiseMixerConfig>) => void;
  onNextVariation: () => void;
}

const MODE_CARDS: {
  id: MentalMode;
  label: string;
  hzTag: string;
  desc: string;
}[] = [
  {
    id: 'focus',
    label: 'Focus',
    hzTag: '14 Hz β',
    desc: 'Balanced deep work',
  },
  {
    id: 'adhd-beta',
    label: 'ADHD Beta',
    hzTag: '18 Hz β',
    desc: 'High-drive groove',
  },
  {
    id: 'adhd-gamma',
    label: 'ADHD Gamma',
    hzTag: '40 Hz γ',
    desc: 'Peak alertness',
  },
  {
    id: 'relax',
    label: 'Relax',
    hzTag: '8 Hz α',
    desc: 'Calm reset',
  },
];

const KEY_OPTIONS = [
  { id: '0', label: 'Cm' },
  { id: '1', label: 'Dm' },
  { id: '2', label: 'F' },
  { id: '3', label: 'Gm' },
] as const;

function getNelLabel(depth: number): string {
  if (depth < 0.34) return 'Low';
  if (depth < 0.68) return 'Medium';
  return 'High ADHD';
}

export function NeuralDspPanel({
  config,
  neuralBypass,
  onNeuralBypassChange,
  onSelectMode,
  onMusicChange,
  onNeuralChange,
  onNoiseChange,
  onNextVariation,
}: NeuralDspPanelProps) {
  const { mode, music, neural, noise } = config;
  const bypassHoldRef = useRef<{
    startMs: number;
    wasBypassed: boolean;
  } | null>(null);

  const handleBypassPointerDown = (
    event: React.PointerEvent<HTMLButtonElement>,
  ) => {
    if (event.button !== 0 || !neural.enabled) return;
    bypassHoldRef.current = {
      startMs: Date.now(),
      wasBypassed: neuralBypass,
    };
    if (!neuralBypass) {
      onNeuralBypassChange(true);
    }
  };

  const handleBypassPointerUp = () => {
    const hold = bypassHoldRef.current;
    if (!hold) return;
    bypassHoldRef.current = null;
    const elapsedMs = Date.now() - hold.startMs;

    if (hold.wasBypassed) {
      onNeuralBypassChange(false);
    } else if (elapsedMs >= 220) {
      onNeuralBypassChange(false);
    }
  };

  const handleBypassPointerCancelOrLeave = () => {
    const hold = bypassHoldRef.current;
    if (!hold) return;
    bypassHoldRef.current = null;
    if (!hold.wasBypassed) {
      onNeuralBypassChange(false);
    }
  };

  const handleBypassClick = (event: React.MouseEvent<HTMLElement>) => {
    if (event.detail === 0 && neural.enabled) {
      onNeuralBypassChange(!neuralBypass);
    }
  };

  const isBypassActive = neural.enabled && neuralBypass;

  return (
    <div className="flex flex-col gap-5">
      {/* 1. Cognitive Mode Strip */}
      <section
        aria-label="Cognitive Mode Selector"
        className="paper-module p-5 flex flex-col gap-3.5"
      >
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="ink-multiply font-display text-xl font-normal tracking-tight text-[var(--ink)] m-0">
            Cognitive Mode
          </h2>
          <span className="font-mono-tech text-[0.6875rem] uppercase tracking-[0.1em] text-[var(--ink-faint)]">
            DSP &amp; Binaural Profile
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {MODE_CARDS.map((card) => {
            const active = mode === card.id;
            return (
              <Button
                key={card.id}
                onClick={() => onSelectMode(card.id)}
                aria-pressed={active}
                className={`h-auto flex-col items-start justify-between gap-1.5 px-3 py-2.5 text-left transition-colors ${
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent-wash)] text-[var(--accent)]'
                    : 'border-[var(--rule)] bg-transparent text-[var(--ink)] hover:border-[var(--ink)]'
                }`}
              >
                <div className="flex w-full items-center justify-between gap-1.5">
                  <span
                    className="ink-pip shrink-0"
                    data-active={active ? 'true' : 'false'}
                    aria-hidden="true"
                  />
                  <span className="font-mono-tech text-[0.65rem] text-[var(--ink-muted)]">
                    {card.hzTag}
                  </span>
                </div>
                <div className="flex flex-col">
                  <span
                    className={`font-display text-lg leading-tight ${
                      active
                        ? 'text-[var(--accent)] font-medium'
                        : 'text-[var(--ink)]'
                    }`}
                  >
                    {card.label}
                  </span>
                  <span className="font-mono-tech text-[0.68rem] text-[var(--ink-muted)] leading-snug">
                    {card.desc}
                  </span>
                </div>
              </Button>
            );
          })}
        </div>
      </section>

      {/* 2. Neural Phase-Locking (AM) Rack */}
      <section
        aria-label="Neural Phase-Locking AM Rack"
        className="paper-module p-5 flex flex-col gap-4"
      >
        <div className="flex flex-wrap sm:flex-nowrap items-start justify-between gap-3">
          <div className="flex flex-col gap-0.5 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="ink-pip shrink-0"
                data-active={neural.enabled && !neuralBypass ? 'true' : 'false'}
                data-alert={isBypassActive ? 'true' : 'false'}
                aria-hidden="true"
              />
              <h2 className="ink-multiply font-display text-xl font-normal tracking-tight text-[var(--ink)] m-0">
                Neural Phase-Locking (AM)
              </h2>
              {isBypassActive ? (
                <span className="rounded-[2px] px-1.5 py-0.5 font-mono-tech text-[0.625rem] font-bold uppercase tracking-[0.08em] border border-[var(--rust)] bg-[var(--rust-wash)] text-[var(--rust)]">
                  Bypassed (A/B)
                </span>
              ) : null}
            </div>
            <p className="text-xs text-[var(--ink-muted)] m-0">
              1.2 – 5.5 kHz upper-harmonic shimmer — velvety piano &amp; clean bass.
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <Button
              disabled={!neural.enabled}
              aria-pressed={isBypassActive}
              aria-label="Hold or click to A/B bypass Neural Phase-Locking AM"
              title="Hold to preview raw music, or click to latch A/B bypass"
              onPointerDown={handleBypassPointerDown}
              onPointerUp={handleBypassPointerUp}
              onPointerLeave={handleBypassPointerCancelOrLeave}
              onPointerCancel={handleBypassPointerCancelOrLeave}
              onClick={handleBypassClick}
              className={`h-7 px-2.5 text-[0.6875rem] font-mono-tech uppercase tracking-[0.08em] gap-1.5 select-none whitespace-nowrap transition-colors ${
                isBypassActive
                  ? 'border-[var(--rust)] bg-[var(--rust-wash)] text-[var(--rust)] font-bold'
                  : 'border-[var(--rule)] text-[var(--ink-muted)] hover:border-[var(--ink)] hover:text-[var(--ink)]'
              }`}
            >
              <Ear className="h-3 w-3 shrink-0" />
              <span>{isBypassActive ? 'Bypassed (A/B)' : 'A/B Bypass'}</span>
            </Button>

            <label className="flex items-center gap-2 cursor-pointer select-none">
              <span className="font-mono-tech text-[0.6875rem] uppercase tracking-[0.12em] text-[var(--ink-muted)]">
                {neural.enabled ? 'On' : 'Off'}
              </span>
              <Switch
                checked={neural.enabled}
                onCheckedChange={(checked) => {
                  if (!checked && neuralBypass) {
                    onNeuralBypassChange(false);
                  }
                  onNeuralChange({ enabled: checked });
                }}
                aria-label="Toggle Neural Phase-Locking AM"
              >
                <SwitchThumb />
              </Switch>
            </label>
          </div>
        </div>

        <StudioSlider
          label="Neural Effect Level (NEL)"
          value={neural.depth}
          min={0}
          max={1}
          step={0.01}
          disabled={!neural.enabled}
          badge={getNelLabel(neural.depth)}
          displayValue={`${Math.round(neural.depth * 100)}%`}
          sublabel="Higher NEL (65–85%) increases rhythmic salience for ADHD focus."
          onChange={(depth) => onNeuralChange({ depth })}
          ariaLabel="Neural Effect Level Depth"
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
          <StudioSlider
            label="AM Pulse Rate"
            value={neural.modRateHz}
            min={1}
            max={40}
            step={0.5}
            disabled={!neural.enabled}
            displayValue={`${neural.modRateHz.toFixed(1)} Hz`}
            onChange={(modRateHz) => onNeuralChange({ modRateHz })}
            ariaLabel="Amplitude Modulation Rate in Hertz"
            compact
          />

          <div className="flex items-center justify-between gap-3 paper-well px-3.5 py-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <Activity className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
              <div className="flex flex-col min-w-0">
                <span className="text-xs font-bold text-[var(--ink)] truncate">
                  Spatial Motion
                </span>
                <span className="text-[0.67rem] text-[var(--ink-muted)] truncate">
                  Stereo phase drift
                </span>
              </div>
            </div>
            <Switch
              checked={neural.spatialMotion}
              disabled={!neural.enabled}
              onCheckedChange={(checked) =>
                onNeuralChange({ spatialMotion: checked })
              }
              aria-label="Toggle Spatial Motion"
            >
              <SwitchThumb />
            </Switch>
          </div>
        </div>
      </section>

      {/* 3. Generative Sound Engine + Noise Floor */}
      <section
        aria-label="Generative Music Engine"
        className="paper-module p-5 flex flex-col gap-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AudioLines className="h-4 w-4 text-[var(--accent)]" />
            <h2 className="ink-multiply font-display text-xl font-normal tracking-tight text-[var(--ink)] m-0">
              Generative Music Engine
            </h2>
          </div>

          <Button
            onClick={onNextVariation}
            className="h-7 px-2.5 text-xs gap-1.5"
          >
            <Shuffle className="h-3.5 w-3.5 text-[var(--accent)]" />
            New Variation
          </Button>
        </div>

        {/* Sound Source Selector */}
        <SegmentedControl<SoundSourceMode>
          value={music.source}
          onValueChange={(nextSource) => {
            if (nextSource) onMusicChange({ source: nextSource });
          }}
          aria-label="Sound Engine Source"
          className="w-full grid grid-cols-3"
        >
          <SegmentedControlIndicator />
          <SegmentedControlItem value="ambient">Ambient</SegmentedControlItem>
          <SegmentedControlItem value="hybrid">Hybrid Blend</SegmentedControlItem>
          <SegmentedControlItem value="lofi">Lo-Fi Beats</SegmentedControlItem>
        </SegmentedControl>

        {/* Hybrid Blend Fader */}
        {music.source === 'hybrid' ? (
          <div className="paper-well px-3.5 py-3">
            <StudioSlider
              label="Ambient ↔ Lo-Fi Blend"
              value={music.hybridBalance}
              min={0}
              max={1}
              step={0.01}
              displayValue={`${Math.round((1 - music.hybridBalance) * 100)}% Amb / ${Math.round(
                music.hybridBalance * 100,
              )}% Lo-Fi`}
              onChange={(hybridBalance) => onMusicChange({ hybridBalance })}
              ariaLabel="Hybrid Balance between Ambient and Lo-Fi"
              compact
            />
          </div>
        ) : null}

        {/* Musical Key */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <span className="font-mono-tech text-xs text-[var(--ink-muted)]">
            Harmonic Key
          </span>
          <SegmentedControl
            value={String(music.keyIndex)}
            onValueChange={(val) => {
              if (val !== null) {
                const parsed = Number(val);
                if (Number.isInteger(parsed)) {
                  onMusicChange({ keyIndex: parsed });
                }
              }
            }}
            aria-label="Musical Key"
            className="grid grid-cols-4 sm:w-56"
          >
            <SegmentedControlIndicator />
            {KEY_OPTIONS.map((k) => (
              <SegmentedControlItem
                key={k.id}
                value={k.id}
                className="font-mono-tech text-xs"
              >
                {k.label}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
        </div>

        {/* Tempo / Warmth / Level */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
          <StudioSlider
            label="Tempo"
            value={music.bpm}
            min={64}
            max={92}
            step={1}
            disabled={music.source === 'ambient'}
            displayValue={`${Math.round(music.bpm)} BPM`}
            onChange={(bpm) => onMusicChange({ bpm })}
            ariaLabel="Tempo in BPM"
            compact
          />
          <StudioSlider
            label="Tone Warmth"
            value={music.brightness}
            min={0}
            max={1}
            step={0.01}
            displayValue={`${Math.round(music.brightness * 100)}%`}
            onChange={(brightness) => onMusicChange({ brightness })}
            ariaLabel="Tone Warmth and Brightness"
            compact
          />
          <StudioSlider
            label="Music Level"
            value={music.volume}
            min={0}
            max={1}
            step={0.01}
            displayValue={`${Math.round(music.volume * 100)}%`}
            onChange={(volume) => onMusicChange({ volume })}
            ariaLabel="Music Bus Level"
            compact
          />
        </div>

        <ChapterRule className="my-1" />

        {/* 4. Texture & Noise Floor */}
        <div className="flex flex-col gap-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sliders className="h-3.5 w-3.5 text-[var(--accent)]" />
              <h3 className="font-display text-lg font-normal text-[var(--ink)] m-0">
                Texture &amp; Noise Floor
              </h3>
            </div>
            <span className="font-mono-tech text-[0.65rem] uppercase tracking-[0.1em] text-[var(--ink-faint)]">
              Procedural
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-3.5">
            <div className="paper-well px-3 py-2.5 border-[var(--accent)]/35">
              <StudioSlider
                label="Brown Noise"
                badge="ADHD Fav"
                value={noise.brown}
                min={0}
                max={1}
                step={0.01}
                displayValue={`${Math.round(noise.brown * 100)}%`}
                onChange={(brown) => onNoiseChange({ brown })}
                ariaLabel="Brown Noise Level"
                compact
              />
            </div>

            <div className="paper-well px-3 py-2.5">
              <StudioSlider
                label="Pink Noise"
                value={noise.pink}
                min={0}
                max={1}
                step={0.01}
                displayValue={`${Math.round(noise.pink * 100)}%`}
                onChange={(pink) => onNoiseChange({ pink })}
                ariaLabel="Pink Noise Level"
                compact
              />
            </div>

            <div className="paper-well px-3 py-2.5">
              <StudioSlider
                label="Soft Rain"
                value={noise.rain}
                min={0}
                max={1}
                step={0.01}
                displayValue={`${Math.round(noise.rain * 100)}%`}
                onChange={(rain) => onNoiseChange({ rain })}
                ariaLabel="Rain Texture Level"
                compact
              />
            </div>

            <div className="paper-well px-3 py-2.5">
              <StudioSlider
                label="Vinyl Crackle"
                value={noise.vinyl}
                min={0}
                max={1}
                step={0.01}
                displayValue={`${Math.round(noise.vinyl * 100)}%`}
                onChange={(vinyl) => onNoiseChange({ vinyl })}
                ariaLabel="Vinyl Crackle Level"
                compact
              />
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
