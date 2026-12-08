import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Pause,
  Pin,
  Play,
  Share2,
  SlidersHorizontal,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {
  ATMOSPHERE_CATALOG,
  ATMOSPHERE_KEYS,
  DEFAULT_NOISE_TONE,
  DEFAULT_PINNED_ATMOSPHERES,
  MODE_META,
  getBinauralBand,
  isSpeakerOutputRoute,
  type AmbientChapterSetting,
  type AtmosphereKey,
  type AtmosphereVoiceSculpt,
  type AudioMixConfig,
  type AudioTelemetry,
  type BinauralConfig,
  type BinauralDeliveryMode,
  type BinauralToneStyle,
  type EnsemblePalette,
  type LofiGrooveSetting,
  type LofiTimbreSetting,
  type MentalMode,
  type MusicConfig,
  type NeuralDspConfig,
  type NoiseMixerConfig,
  type SavedPreset,
  type UiFoleyKind,
} from '../types/audio';
import { postNativeHaptic } from '../native/macBridge';
import { LabFlaskGlyph } from './LabTriggerIcon';

export type PinnedAtmosphereSlots = AtmosphereKey[];

type LabTabId = 'atmosphere' | 'music' | 'neural';

interface LabModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  inlinePage?: boolean;
  config: AudioMixConfig;
  telemetry: AudioTelemetry;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onSelectMode: (mode: MentalMode) => void;
  onResetCurrentMode?: () => void;
  onNoiseChange: (patch: Partial<NoiseMixerConfig>) => void;
  onNoiseWarmthChange: (warmth: number) => void;
  onNoiseMotionChange: (motion: number) => void;
  onNoiseMeanderChange?: (enabled: boolean) => void;
  onPerSoundSculptChange: (
    key: AtmosphereKey,
    patch: Partial<AtmosphereVoiceSculpt>,
  ) => void;
  onResetPerSoundSculpt: (key: AtmosphereKey) => void;
  onMusicChange: (patch: Partial<MusicConfig>) => void;
  onSoundscapeBalanceChange: (balance: number) => void;
  onBinauralChange: (patch: Partial<BinauralConfig>) => void;
  onNeuralChange: (patch: Partial<NeuralDspConfig>) => void;
  autoRelaxOnBreak: boolean;
  onToggleAutoRelax: () => void;
  pinnedAtmospheres: readonly AtmosphereKey[];
  onPinnedAtmospheresChange: (slots: PinnedAtmosphereSlots) => void;
  presets: SavedPreset[];
  onLoadPreset: (config: AudioMixConfig, name: string) => void;
  onSavePreset: (name: string, config: AudioMixConfig) => Promise<SavedPreset>;
  onToggleFavorite: (id: string) => Promise<void>;
  onDeletePreset: (id: string) => Promise<void>;
  onShareUrl: () => void;
  shareCopied: boolean;
  onNotify: (message: string) => void;
  onTriggerFoley?: (kind: UiFoleyKind) => void;
}

const GROOVE_OPTIONS: readonly { value: LofiGrooveSetting; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'boom-bap', label: 'Boom-Bap' },
  { value: 'halftime-rim', label: 'Half-Time' },
  { value: 'minimal-pulse', label: 'Minimal' },
  { value: 'broken-neosoul', label: 'Neo-Soul' },
];

const TIMBRE_OPTIONS: readonly { value: LofiTimbreSetting; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'felt-piano', label: 'Felt Piano' },
  { value: 'layered-keys', label: 'Layered' },
  { value: 'dusty-rhodes', label: 'Rhodes' },
];

const AMBIENT_CHAPTER_OPTIONS: readonly {
  value: AmbientChapterSetting;
  label: string;
}[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'warm-analog-cloud', label: 'Warm Cloud' },
  { value: 'felt-piano', label: 'Felt Piano' },
  { value: 'fifths-shimmer', label: 'Fifths' },
  { value: 'deep-sub-ocean', label: 'Sub Ocean' },
  { value: 'crystalline-pulse', label: 'Crystalline' },
];

const PALETTE_OPTIONS: readonly {
  value: EnsemblePalette;
  label: string;
  cue: string;
}[] = [
  { value: 'auto', label: 'Auto', cue: 'Mode-matched living rotation' },
  { value: 'tide', label: 'Tide', cue: 'Breath pads, strings & harp' },
  { value: 'felt', label: 'Felt', cue: 'Intimate felt piano & cello' },
  { value: 'hearth', label: 'Hearth', cue: 'Rhodes, upright bass & dusty kit' },
  { value: 'lattice', label: 'Lattice', cue: 'Marimba, kalimba & mallet pulse' },
  { value: 'ember', label: 'Ember', cue: 'Nylon guitar trio & brushes' },
  { value: 'halo', label: 'Halo', cue: 'Warm analog poly & soft arps' },
  { value: 'nocturne', label: 'Nocturne', cue: 'Deep drone, strings & bowl' },
];

const DELIVERY_MODE_OPTIONS: readonly {
  value: BinauralDeliveryMode;
  label: string;
}[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'binaural', label: 'Headphones' },
  { value: 'isochronic', label: 'Speakers' },
];

const KEY_OPTIONS: readonly { index: number; label: string; short: string }[] = [
  { index: 0, label: 'C minor', short: 'Cm' },
  { index: 1, label: 'D minor', short: 'Dm' },
  { index: 2, label: 'F major', short: 'F' },
  { index: 3, label: 'G minor', short: 'Gm' },
];

const TONE_STYLE_OPTIONS: readonly {
  value: BinauralToneStyle;
  label: string;
}[] = [
  { value: 'velvet', label: 'Velvet' },
  { value: 'pure', label: 'Pure' },
];

/**
 * Custom hand-drawn 28x28 Acoustic Print line-art SVG icon for all 10 procedural textures.
 */
function AtmosphereIcon({
  kind,
  active,
}: {
  kind: AtmosphereKey;
  active: boolean;
}) {
  const strokeColor = active ? 'var(--accent)' : 'currentColor';
  return (
    <svg
      width="28"
      height="28"
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      className="ink-multiply shrink-0 transition-colors"
      style={{ color: strokeColor }}
    >
      {kind === 'brown' ? (
        <>
          <path
            d="M 3 15.5 C 7 8.5, 12 8.5, 15.5 14 C 19 19.5, 22.5 18.5, 25 13.5"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
          <path
            d="M 4 20.5 C 9 17.5, 19 22.5, 24 19"
            stroke="currentColor"
            strokeWidth="1.15"
            strokeLinecap="round"
            opacity="0.6"
          />
        </>
      ) : null}

      {kind === 'pink' ? (
        <>
          <path
            d="M 3.5 14 C 6.2 9.5, 8.8 9.5, 11 14 C 13.2 18.5, 15.8 18.5, 18 14 C 20.2 9.5, 22.5 10.5, 24.5 14"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinecap="round"
          />
          <circle cx="7.2" cy="18.8" r="0.8" fill="currentColor" opacity="0.6" />
          <circle cx="14.5" cy="9.2" r="0.8" fill="currentColor" opacity="0.6" />
          <circle cx="21.4" cy="18.6" r="0.8" fill="currentColor" opacity="0.6" />
        </>
      ) : null}

      {kind === 'white' ? (
        <>
          <path
            d="M 4.5 11.5 L 11.5 11.5 M 15.5 11.5 L 23.5 11.5"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeLinecap="round"
          />
          <path
            d="M 6.5 16.5 L 14.5 16.5 M 18.5 16.5 L 22.5 16.5"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeLinecap="round"
            opacity="0.7"
          />
          <circle cx="13.5" cy="11.5" r="0.85" fill="currentColor" />
          <circle cx="16.5" cy="16.5" r="0.85" fill="currentColor" />
          <circle cx="9.2" cy="7.5" r="0.75" fill="currentColor" opacity="0.6" />
          <circle cx="18.8" cy="7.8" r="0.75" fill="currentColor" opacity="0.6" />
          <circle cx="12.2" cy="20.8" r="0.75" fill="currentColor" opacity="0.6" />
          <circle cx="20.4" cy="20.4" r="0.75" fill="currentColor" opacity="0.6" />
        </>
      ) : null}

      {kind === 'rain' ? (
        <>
          <path
            d="M 8 15.5 H 20.2 C 22.2 15.5 23.6 14.2 23.6 12.3 C 23.6 10.5 22.3 9.2 20.5 9.1 C 19.9 6.7 17.7 5 15.1 5 C 12.2 5 9.9 7.1 9.6 9.8 C 7.5 10 6 11.3 6 13 C 6 14.5 6.9 15.5 8 15.5 Z"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 9.8 18.4 L 8.5 22.2 M 14.6 18.4 L 13.3 22.8 M 19.2 18.4 L 17.9 22.2"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinecap="round"
          />
        </>
      ) : null}

      {kind === 'vinyl' ? (
        <>
          <circle
            cx="13.5"
            cy="14.2"
            r="8.8"
            stroke="currentColor"
            strokeWidth="1.25"
          />
          <path
            d="M 8.6 10.2 A 6.2 6.2 0 0 1 17.6 9.6"
            stroke="currentColor"
            strokeWidth="1"
            strokeLinecap="round"
            opacity="0.65"
          />
          <circle
            cx="13.5"
            cy="14.2"
            r="2.1"
            stroke="currentColor"
            strokeWidth="1.2"
          />
          <path
            d="M 23.5 6.5 L 22.8 12.2 L 19.2 16.4"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      ) : null}

      {kind === 'fire' ? (
        <>
          <path
            d="M 14.2 4.6 C 14.8 8.8 19.8 11.2 19.8 16.4 C 19.8 20.1 17.2 22.8 14 22.8 C 10.4 22.8 8.2 20.2 8.2 16.8 C 8.2 14.2 9.4 12.1 11 10.6 C 11 12.4 12 13.4 12.8 13.4 C 11.8 10.6 12.4 7.2 14.2 4.6 Z"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 14 14.6 C 15.6 16.1 16.2 17.6 16.2 19 C 16.2 20.4 15.2 21.4 14 21.4 C 12.7 21.4 11.8 20.4 11.8 19.1 C 11.8 17.7 12.8 16.3 14 14.6 Z"
            stroke="currentColor"
            strokeWidth="1.15"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.72"
          />
          <circle cx="19.6" cy="7.4" r="0.8" fill="currentColor" opacity="0.65" />
          <circle cx="9.2" cy="8.8" r="0.7" fill="currentColor" opacity="0.55" />
        </>
      ) : null}

      {kind === 'wind' ? (
        <>
          <path
            d="M 4 11 H 17.5 C 19.6 11 21 9.6 21 7.9 C 21 6.3 19.8 5.2 18.2 5.2 C 16.9 5.2 16 6.1 15.9 7.2"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinecap="round"
          />
          <path
            d="M 3.5 15.2 H 21.2 C 23 15.2 24.3 16.4 24.3 18 C 24.3 19.6 23 20.8 21.4 20.8 C 20.2 20.8 19.3 20 19.1 19"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinecap="round"
          />
          <path
            d="M 6.5 19.5 H 14.2"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeLinecap="round"
            opacity="0.68"
          />
        </>
      ) : null}

      {kind === 'waves' ? (
        <>
          <path
            d="M 3.5 11.6 C 6.2 8.2, 9.6 8.2, 12 11.2 C 14.2 13.8, 17.4 13.8, 19.8 10.8 C 21.3 9, 23 9.2, 24.5 11"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinecap="round"
          />
          <path
            d="M 3.5 16.8 C 6.2 13.4, 9.6 13.4, 12 16.4 C 14.2 19, 17.4 19, 19.8 16 C 21.3 14.2, 23 14.4, 24.5 16.2"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinecap="round"
          />
          <path
            d="M 5.5 21.4 C 8.5 19.4, 12 19.6, 14.8 21.2 C 17.4 22.6, 20.4 22.2, 22.5 20.6"
            stroke="currentColor"
            strokeWidth="1.1"
            strokeLinecap="round"
            opacity="0.65"
          />
        </>
      ) : null}

      {kind === 'thunder' ? (
        <>
          <path
            d="M 7.8 14.8 H 10.2 M 18 14.8 H 20.2 C 22 14.8 23.4 13.5 23.4 11.8 C 23.4 10.1 22.1 8.9 20.4 8.8 C 19.8 6.5 17.7 5 15.2 5 C 12.4 5 10.2 7 9.8 9.6 C 7.7 9.8 6.2 11 6.2 12.6 C 6.2 13.9 6.9 14.8 7.8 14.8"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 15.2 12.2 L 11.8 17.6 H 15.1 L 13.3 23.2 L 18.2 16.3 H 14.9 L 16.4 12.2"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      ) : null}

      {kind === 'bowl' ? (
        <>
          <path
            d="M 5.2 14.2 H 22.8 C 22.5 19.2 18.8 22 14 22 C 9.2 22 5.5 19.2 5.2 14.2 Z"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 9.8 22.2 H 18.2"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinecap="round"
          />
          <path
            d="M 15.6 12.4 L 22.8 6.4"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinecap="round"
          />
          <path
            d="M 8.6 10.4 C 10.1 8.5, 12.7 8.5, 14.2 10.4"
            stroke="currentColor"
            strokeWidth="1.1"
            strokeLinecap="round"
            opacity="0.72"
          />
          <path
            d="M 10.2 7.2 C 11.2 6.2, 12.6 6.2, 13.6 7.2"
            stroke="currentColor"
            strokeWidth="1.05"
            strokeLinecap="round"
            opacity="0.5"
          />
        </>
      ) : null}
    </svg>
  );
}

/** Mechanical Acoustic Print v2 toggle switch */
function InkSwitch({
  checked,
  onChange,
  ariaLabel,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={() => {
        postNativeHaptic('tap');
        onChange(!checked);
      }}
      className={`sone-tactile appearance-none relative inline-flex items-center shrink-0 w-[38px] h-[20px] p-[2px] rounded-[2px] border cursor-pointer outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] focus-visible:outline-offset-2 ${
        checked
          ? 'border-[var(--accent)] bg-[var(--accent)]'
          : 'border-[var(--ink-muted)] bg-[var(--paper-deep)]'
      }`}
    >
      <span
        aria-hidden="true"
        className={`block w-[14px] h-[14px] rounded-[1px] transition-transform duration-150 ${
          checked
            ? 'translate-x-[18px] bg-[var(--paper)]'
            : 'translate-x-0 bg-[var(--ink)]'
        }`}
      />
    </button>
  );
}

/** Hairline horizontal ink range fader with capillary forest fill */
function InkRange({
  value,
  min,
  max,
  step,
  onChange,
  ariaLabel,
  disabled = false,
  fillColor,
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (next: number) => void;
  ariaLabel: string;
  disabled?: boolean;
  fillColor?: string;
}) {
  const pct =
    max > min ? Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100)) : 0;
  const style = {
    '--lab-fill': `${pct.toFixed(2)}%`,
    ...(fillColor ? { '--lab-fill-color': fillColor } : {}),
  } as CSSProperties;

  return (
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      disabled={disabled}
      aria-label={ariaLabel}
      onChange={(e) => {
        const parsed = Number(e.target.value);
        if (Number.isFinite(parsed)) {
          onChange(parsed);
        }
      }}
      className="lab-ink-range"
      style={style}
    />
  );
}

export function LabModal({
  open,
  onOpenChange,
  inlinePage = false,
  config,
  telemetry,
  isPlaying,
  onTogglePlay,
  onSelectMode,
  onResetCurrentMode,
  onNoiseChange,
  onNoiseWarmthChange,
  onNoiseMotionChange,
  onNoiseMeanderChange,
  onPerSoundSculptChange,
  onResetPerSoundSculpt,
  onMusicChange,
  onSoundscapeBalanceChange,
  onBinauralChange,
  onNeuralChange,
  autoRelaxOnBreak: _autoRelaxOnBreak,
  onToggleAutoRelax: _onToggleAutoRelax,
  pinnedAtmospheres,
  onPinnedAtmospheresChange,
  presets,
  onLoadPreset,
  onSavePreset,
  onToggleFavorite,
  onDeletePreset,
  onShareUrl,
  shareCopied,
  onNotify,
  onTriggerFoley,
}: LabModalProps) {
  const [activeTab, setActiveTab] = useState<LabTabId>('atmosphere');
  const [sculptKey, setSculptKey] = useState<AtmosphereKey | null>(null);
  const [mixName, setMixName] = useState('');
  const [savingMix, setSavingMix] = useState(false);
  const [mixesOpen, setMixesOpen] = useState(false);

  const lastAtmoLevelsRef = useRef<Record<AtmosphereKey, number>>({
    brown: ATMOSPHERE_CATALOG.brown.defaultLevel,
    pink: ATMOSPHERE_CATALOG.pink.defaultLevel,
    white: ATMOSPHERE_CATALOG.white.defaultLevel,
    rain: ATMOSPHERE_CATALOG.rain.defaultLevel,
    vinyl: ATMOSPHERE_CATALOG.vinyl.defaultLevel,
    fire: ATMOSPHERE_CATALOG.fire.defaultLevel,
    wind: ATMOSPHERE_CATALOG.wind.defaultLevel,
    waves: ATMOSPHERE_CATALOG.waves.defaultLevel,
    thunder: ATMOSPHERE_CATALOG.thunder.defaultLevel,
    bowl: ATMOSPHERE_CATALOG.bowl.defaultLevel,
  });

  for (const key of ATMOSPHERE_KEYS) {
    const lvl = config.noise[key];
    if (lvl > 0.005) {
      lastAtmoLevelsRef.current[key] = lvl;
    }
  }

  // Escape to close + lock body scroll while modal is open (skipped in inline iOS tab page mode)
  useEffect(() => {
    if (!open || inlinePage) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onOpenChange(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, inlinePage, onOpenChange]);

  if (!open) return null;

  const activeAtmoCount = ATMOSPHERE_KEYS.filter(
    (k) => config.noise[k] > 0.005,
  ).length;
  const isPureMode = config.mode === 'pure';
  const noiseTone = config.noiseTone ?? DEFAULT_NOISE_TONE;
  const isDefaultPins =
    pinnedAtmospheres.length === DEFAULT_PINNED_ATMOSPHERES.length &&
    DEFAULT_PINNED_ATMOSPHERES.every((k, idx) => pinnedAtmospheres[idx] === k);

  const soundscapeBalance =
    config.music.source === 'ambient'
      ? 0
      : config.music.source === 'lofi'
        ? 1
        : Math.max(0, Math.min(1, config.music.hybridBalance));
  const soundscapeLabel =
    config.music.source === 'ambient'
      ? 'Ambient'
      : config.music.source === 'lofi'
        ? 'Lo-Fi'
        : 'Hybrid';
  const isLofiMuted = config.music.source === 'ambient';
  const isAmbientMuted = config.music.source === 'lofi';

  const bandInfo = getBinauralBand(config.binaural.beatHz);
  const displayCarrier =
    isPlaying && telemetry.activeCarrierHz > 0
      ? telemetry.activeCarrierHz
      : config.binaural.carrierHz;
  const displayLeftHz =
    isPlaying && telemetry.leftEarHz > 0
      ? telemetry.leftEarHz
      : Math.max(40, displayCarrier - config.binaural.beatHz / 2);
  const displayRightHz =
    isPlaying && telemetry.rightEarHz > 0
      ? telemetry.rightEarHz
      : displayCarrier + config.binaural.beatHz / 2;

  const handleToggleAtmosphere = (key: AtmosphereKey) => {
    const current = config.noise[key];
    if (current > 0.005) {
      lastAtmoLevelsRef.current[key] = current;
      onNoiseChange({ [key]: 0 });
    } else {
      const restore = Math.max(
        0.06,
        lastAtmoLevelsRef.current[key] || ATMOSPHERE_CATALOG[key].defaultLevel,
      );
      onNoiseChange({ [key]: restore });
    }
  };

  const handleUnpin = (key: AtmosphereKey) => {
    if (!pinnedAtmospheres.includes(key)) return;
    onTriggerFoley?.('toggle');
    onPinnedAtmospheresChange(pinnedAtmospheres.filter((k) => k !== key));
  };

  const handlePinToggle = (key: AtmosphereKey) => {
    if (pinnedAtmospheres.includes(key)) {
      handleUnpin(key);
      return;
    }

    if (pinnedAtmospheres.length >= 3) {
      onNotify('Unpin one sound first (max 3)');
      return;
    }

    onTriggerFoley?.('toggle');
    onPinnedAtmospheresChange([...pinnedAtmospheres, key]);
  };

  const handleResetPins = () => {
    if (isDefaultPins) return;
    onTriggerFoley?.('toggle');
    onPinnedAtmospheresChange([...DEFAULT_PINNED_ATMOSPHERES]);
    onNotify('Pinned sounds reset to Brown, Rain, Vinyl');
  };

  const handleSaveMixSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (savingMix) return;
    const trimmed = mixName.trim();
    const fallbackName = `${MODE_META[config.mode].name}${
      !config.music.drumsEnabled ? ' Drumless' : ''
    } Mix`;
    const finalName = trimmed || fallbackName;
    setSavingMix(true);
    try {
      await onSavePreset(finalName, config);
      setMixName('');
      onTriggerFoley?.('stamp');
      onNotify(`Saved "${finalName}"`);
      setMixesOpen(true);
    } finally {
      setSavingMix(false);
    }
  };

  const labTabsRow = (
    <nav
      role="tablist"
      aria-label="The Lab Sections"
      className="flex items-center gap-5 sm:gap-7"
    >
      {(
        [
          {
            id: 'atmosphere' as const,
            label: 'Atmosphere',
            badge: activeAtmoCount > 0 ? String(activeAtmoCount) : null,
          },
          {
            id: 'music' as const,
            label: 'Music',
            badge: null,
          },
          {
            id: 'neural' as const,
            label: 'Tone',
            badge: config.binaural.enabled ? `${config.binaural.beatHz}Hz` : null,
          },
        ] as const
      ).map((tab) => {
        const selected = activeTab === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`lab-tab-${tab.id}`}
            aria-selected={selected}
            aria-controls={`lab-panel-${tab.id}`}
            onClick={() => {
              postNativeHaptic('tick');
              setActiveTab(tab.id);
            }}
            className={`sone-tactile appearance-none relative inline-flex items-center gap-1.5 py-2.5 px-0.5 bg-transparent border-0 border-b-2 font-mono-tech text-[11px] uppercase tracking-[0.11em] cursor-pointer outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] -mb-px ${
              selected
                ? 'border-[var(--accent)] text-[var(--accent)] font-bold'
                : 'border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]'
            }`}
          >
            <span>{tab.label}</span>
            {tab.badge ? (
              <span
                className={`font-mono-tech text-[10px] normal-case tracking-normal px-1 py-px rounded-[2px] border ${
                  selected
                    ? 'border-[var(--accent)]/40 bg-[var(--accent-wash)] text-[var(--accent)]'
                    : 'border-[var(--rule)] text-[var(--ink-faint)]'
                }`}
              >
                {tab.badge}
              </span>
            ) : null}
          </button>
        );
      })}
    </nav>
  );

  const labHeader = inlinePage ? (
    <header className="flex items-start justify-between gap-3 pb-1">
      <div className="flex items-center gap-2.5 min-w-0">
        <LabFlaskGlyph isPlaying={isPlaying} active size={20} />
        <div className="flex flex-col min-w-0">
          <h2
            id="lab-modal-title"
            className="ink-multiply font-display text-[26px] font-normal leading-none text-[var(--ink)] m-0"
          >
            The Lab
          </h2>
          <p className="font-display italic text-[13.5px] leading-snug text-[var(--ink-muted)] m-0 mt-0.5 truncate">
            Acoustic tuning, textures &amp; saved mixes
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2.5 shrink-0 pt-0.5">
        {onResetCurrentMode ? (
          <button
            type="button"
            onClick={onResetCurrentMode}
            title={`Reset ${MODE_META[config.mode].name} mode to factory defaults`}
            className="appearance-none bg-transparent border-0 px-1 py-1 font-mono-tech text-[11px] text-[var(--ink-faint)] hover:text-[var(--ink)] cursor-pointer underline-offset-4 hover:underline outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] transition-colors whitespace-nowrap"
          >
            Reset {MODE_META[config.mode].name}
          </button>
        ) : null}
        <button
          type="button"
          onClick={onShareUrl}
          aria-label="Copy shareable mix URL"
          title="Share Mix URL"
          className={`appearance-none inline-flex items-center justify-center h-8 w-8 rounded-[2px] border cursor-pointer outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] transition-colors ${
            shareCopied
              ? 'border-[var(--accent)] bg-[var(--accent-wash)] text-[var(--accent)]'
              : 'border-[var(--rule)] bg-transparent text-[var(--ink-muted)] hover:border-[var(--ink)] hover:text-[var(--ink)]'
          }`}
        >
          {shareCopied ? (
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>
      </div>
    </header>
  ) : (
    <header className="shrink-0 flex items-center justify-between gap-3 px-4 sm:px-6 pt-3.5 pb-2.5 sm:pt-4 sm:pb-3 border-b border-[var(--rule)]">
      <div className="flex items-center gap-3 min-w-0">
        <LabFlaskGlyph isPlaying={isPlaying} active size={21} />
        <div className="flex flex-col min-w-0">
          <h2
            id="lab-modal-title"
            className="ink-multiply font-display text-[22px] sm:text-[24px] font-normal leading-none text-[var(--ink)] m-0"
          >
            The Lab
          </h2>
          <p className="font-display italic text-[13px] sm:text-[13.5px] leading-snug text-[var(--ink-muted)] m-0 mt-0.5 truncate">
            Acoustic tuning, textures &amp; saved mixes
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onTogglePlay}
          aria-label={isPlaying ? 'Pause live audio' : 'Play live audio'}
          aria-pressed={isPlaying}
          className={`appearance-none inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[2px] border font-mono-tech text-[11px] uppercase tracking-[0.06em] cursor-pointer outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] transition-colors ${
            isPlaying
              ? 'border-[var(--accent)] bg-[var(--accent-wash)] text-[var(--accent)]'
              : 'border-[var(--rule)] bg-transparent text-[var(--ink-muted)] hover:border-[var(--ink)] hover:text-[var(--ink)]'
          }`}
        >
          {isPlaying ? (
            <Pause className="h-3 w-3 fill-current" aria-hidden="true" />
          ) : (
            <Play
              className="h-3 w-3 fill-current translate-x-[0.5px]"
              aria-hidden="true"
            />
          )}
          <span className="hidden sm:inline">
            {isPlaying ? 'Playing' : 'Listen'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onOpenChange(false)}
          aria-label="Close The Lab"
          title="Close (Esc)"
          className="appearance-none inline-flex items-center justify-center h-8 w-8 rounded-[2px] border border-[var(--rule)] bg-transparent text-[var(--ink-muted)] hover:border-[var(--ink)] hover:text-[var(--ink)] cursor-pointer outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] transition-colors"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </header>
  );

  const labTabBar = inlinePage ? (
    <div className="flex items-center justify-between gap-3 border-b border-[var(--rule)]">
      {labTabsRow}
    </div>
  ) : (
    <div
      className="shrink-0 flex items-center justify-between gap-3 px-4 sm:px-6 border-b border-[var(--rule)]"
      style={{ backgroundColor: 'var(--paper-elevated)' }}
    >
      {labTabsRow}

      {onResetCurrentMode ? (
        <button
          type="button"
          onClick={onResetCurrentMode}
          title={`Reset ${MODE_META[config.mode].name} mode to factory defaults`}
          className="appearance-none bg-transparent border-0 px-1 py-1 font-mono-tech text-[10.5px] text-[var(--ink-faint)] hover:text-[var(--ink)] cursor-pointer underline-offset-4 hover:underline outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] transition-colors whitespace-nowrap shrink-0"
        >
          Reset {MODE_META[config.mode].name}
        </button>
      ) : null}
    </div>
  );

  const labCore = (
    <>
      {labHeader}
      {labTabBar}

      {/* Scrollable Body (modal) or Natural Page Flow (inline iOS tab) */}
      <div
        id={`lab-panel-${activeTab}`}
        role="tabpanel"
        aria-labelledby={`lab-tab-${activeTab}`}
        className={
          inlinePage
            ? 'flex flex-col'
            : 'flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6 py-4 sm:py-5'
        }
      >
          {/* TAB 1: ATMOSPHERE (10 Procedural Stereo Textures + Unnumbered Max-3 Pinning) */}
          {activeTab === 'atmosphere' ? (
            <div className="flex flex-col gap-4">
              {/* Top Sanctuary Pin Summary Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-[2px] border border-[var(--rule)]/80 bg-[var(--paper-elevated)]">
                <div className="flex flex-wrap items-center gap-2 font-mono-tech text-[11px]">
                  <span className="text-[var(--ink-muted)]">
                    Pinned (max 3 slots):
                  </span>
                  {pinnedAtmospheres.length === 0 ? (
                    <span className="font-display italic text-[13px] text-[var(--ink-faint)]">
                      None pinned — tap any pin below
                    </span>
                  ) : (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {pinnedAtmospheres.map((key) => {
                        const meta = ATMOSPHERE_CATALOG[key];
                        return (
                          <button
                            key={key}
                            type="button"
                            onClick={() => handleUnpin(key)}
                            aria-label={`Unpin ${meta.label} from main strip`}
                            title={`Unpin ${meta.label}`}
                            className="appearance-none inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[2px] border border-[var(--accent)]/40 bg-[var(--accent-wash)] text-[var(--accent)] hover:border-[var(--accent)] text-[10.5px] cursor-pointer outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] transition-colors"
                          >
                            <span>{meta.shortLabel}</span>
                            <X
                              className="h-2.5 w-2.5 opacity-75"
                              aria-hidden="true"
                            />
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleResetPins}
                  disabled={isDefaultPins}
                  className="appearance-none bg-transparent border-0 p-0 font-mono-tech text-[11px] text-[var(--ink-faint)] hover:text-[var(--ink)] disabled:opacity-40 disabled:cursor-default cursor-pointer underline-offset-4 hover:underline transition-colors"
                >
                  Reset defaults
                </button>
              </div>

              {/* Living Atmosphere Meander Toggle */}
              {onNoiseMeanderChange ? (
                <div className="flex items-center justify-between gap-4 px-3.5 py-2.5 rounded-[2px] border border-[var(--rule)] bg-[var(--paper-elevated)]/70">
                  <div className="flex flex-col gap-0.5 min-w-0">
                    <span className="font-mono-tech text-[11px] font-bold uppercase tracking-[0.09em] text-[var(--ink)]">
                      Meander
                    </span>
                    <span className="font-display italic text-[13px] text-[var(--ink-muted)]">
                      Gently swell and fade active sounds over time
                    </span>
                  </div>
                  <InkSwitch
                    checked={Boolean(noiseTone.meander)}
                    onChange={(enabled) => onNoiseMeanderChange(enabled)}
                    ariaLabel="Toggle Atmosphere Meander"
                  />
                </div>
              ) : null}

              {/* Per-Sound Tone & Motion Sculpt Panel (opens directly above the 10-card grid) */}
              {sculptKey ? (() => {
                const sMeta = ATMOSPHERE_CATALOG[sculptKey];
                const voiceSculpt = noiseTone.perSound?.[sculptKey];
                const toneVal =
                  typeof voiceSculpt?.tone === 'number' ? voiceSculpt.tone : 0.5;
                const motionVal =
                  typeof voiceSculpt?.motion === 'number'
                    ? voiceSculpt.motion
                    : 0.5;
                const isBalanced =
                  Math.abs(toneVal - 0.5) <= 0.015 &&
                  Math.abs(motionVal - 0.5) <= 0.015;

                return (
                  <section
                    aria-label={`Sculpt ${sMeta.label}`}
                    className="flex flex-col gap-3 px-3.5 py-3 rounded-[2px] border border-[var(--accent)]/60 bg-[var(--paper-elevated)]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-baseline gap-2">
                        <span className="font-mono-tech text-xs font-bold uppercase tracking-[0.08em] text-[var(--accent)]">
                          Sculpt: {sMeta.label}
                        </span>
                        <span className="hidden sm:inline font-display italic text-[13px] text-[var(--ink-muted)]">
                          Fine-tune tonal warmth &amp; organic motion
                        </span>
                      </div>
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            onTriggerFoley?.('toggle');
                            onResetPerSoundSculpt(sculptKey);
                          }}
                          disabled={isBalanced}
                          className="appearance-none bg-transparent border-0 p-0 font-mono-tech text-[11px] text-[var(--ink-faint)] hover:text-[var(--ink)] disabled:opacity-40 disabled:cursor-default cursor-pointer underline-offset-4 hover:underline transition-colors"
                        >
                          Reset
                        </button>
                        <button
                          type="button"
                          onClick={() => setSculptKey(null)}
                          aria-label={`Close ${sMeta.label} sculptor`}
                          className="appearance-none inline-flex items-center justify-center h-6 w-6 rounded-[2px] border border-transparent text-[var(--ink-faint)] hover:border-[var(--rule)] hover:text-[var(--ink)] bg-transparent cursor-pointer outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] transition-colors"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3">
                      <div className="flex flex-col gap-1">
                        <div className="flex items-baseline justify-between font-mono-tech text-[11px]">
                          <span className="uppercase tracking-[0.09em] text-[var(--ink-muted)]">
                            Tone
                          </span>
                          <span className="font-bold text-[var(--ink)]">
                            {Math.round(toneVal * 100)}%
                          </span>
                        </div>
                        <InkRange
                          value={toneVal}
                          min={0}
                          max={1}
                          step={0.01}
                          onChange={(tone) =>
                            onPerSoundSculptChange(sculptKey, { tone })
                          }
                          ariaLabel={`${sMeta.label} tone from Deep to Bright`}
                        />
                        <div className="flex justify-between font-mono-tech text-[10px] text-[var(--ink-faint)]">
                          <span>Deep</span>
                          <span>Bright</span>
                        </div>
                      </div>

                      <div className="flex flex-col gap-1">
                        <div className="flex items-baseline justify-between font-mono-tech text-[11px]">
                          <span className="uppercase tracking-[0.09em] text-[var(--ink-muted)]">
                            Motion
                          </span>
                          <span className="font-bold text-[var(--ink)]">
                            {Math.round(motionVal * 100)}%
                          </span>
                        </div>
                        <InkRange
                          value={motionVal}
                          min={0}
                          max={1}
                          step={0.01}
                          onChange={(motion) =>
                            onPerSoundSculptChange(sculptKey, { motion })
                          }
                          ariaLabel={`${sMeta.label} motion from Still to Drift`}
                        />
                        <div className="flex justify-between font-mono-tech text-[10px] text-[var(--ink-faint)]">
                          <span>Still</span>
                          <span>Drift</span>
                        </div>
                      </div>
                    </div>
                  </section>
                );
              })() : null}

              {/* 2-col Mobile / 5-col Desktop Expressive Icon & Fader Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                {ATMOSPHERE_KEYS.map((key) => {
                  const meta = ATMOSPHERE_CATALOG[key];
                  const level = config.noise[key] ?? 0;
                  const active = level > 0.005;
                  const isPinned = pinnedAtmospheres.includes(key);
                  const atPinLimit = !isPinned && pinnedAtmospheres.length >= 3;
                  const voiceSculpt = noiseTone.perSound?.[key];
                  const hasCustomSculpt =
                    (typeof voiceSculpt?.tone === 'number' &&
                      Math.abs(voiceSculpt.tone - 0.5) > 0.015) ||
                    (typeof voiceSculpt?.motion === 'number' &&
                      Math.abs(voiceSculpt.motion - 0.5) > 0.015);
                  const isSculptOpen = sculptKey === key;

                  return (
                    <div
                      key={key}
                      data-atmosphere-card={key}
                      data-active={active ? 'true' : 'false'}
                      className={`relative flex flex-col justify-between gap-2 rounded-[2px] border px-2.5 pt-2.5 pb-2 transition-colors ${
                        active
                          ? 'border-[var(--accent)] bg-[var(--accent-wash)]'
                          : 'border-[var(--rule)]/70 bg-[var(--paper-elevated)]/65 hover:border-[var(--rule-strong)]'
                      }`}
                    >
                      {/* Top-left Per-Sound Sculpt / Tune Toggle */}
                      <button
                        type="button"
                        onClick={() =>
                          setSculptKey((prev) => (prev === key ? null : key))
                        }
                        aria-pressed={isSculptOpen}
                        aria-label={`Sculpt ${meta.label} tone and motion`}
                        title={`Sculpt ${meta.label} tone & motion`}
                        className={`appearance-none absolute top-1.5 left-1.5 inline-flex items-center justify-center w-[20px] h-[20px] rounded-[2px] border cursor-pointer outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] transition-colors ${
                          isSculptOpen
                            ? 'border-[var(--accent)] bg-[var(--accent-wash)] text-[var(--accent)]'
                            : 'border-transparent bg-transparent text-[var(--ink-faint)] hover:border-[var(--rule)] hover:text-[var(--ink)]'
                        }`}
                      >
                        <SlidersHorizontal
                          className="h-3 w-3"
                          strokeWidth={1.35}
                          aria-hidden="true"
                        />
                        {hasCustomSculpt ? (
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute top-0.5 right-0.5 w-[4px] h-[4px] rounded-full bg-[var(--accent)]"
                          />
                        ) : null}
                      </button>

                      {/* Top-right Unnumbered Pin / Unpin Toggle */}
                      <button
                        type="button"
                        onClick={() => handlePinToggle(key)}
                        aria-pressed={isPinned}
                        aria-label={
                          isPinned
                            ? `Unpin ${meta.label} from main strip`
                            : `Pin ${meta.label} to main strip`
                        }
                        title={
                          isPinned
                            ? 'Unpin from main strip'
                            : atPinLimit
                              ? 'Max 3 pinned — unpin one first'
                              : 'Pin to main strip'
                        }
                        className={`appearance-none absolute top-1.5 right-1.5 inline-flex items-center justify-center w-[20px] h-[20px] rounded-[2px] border cursor-pointer outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] transition-colors ${
                          isPinned
                            ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--paper)]'
                            : 'border-transparent bg-transparent text-[var(--ink-faint)] hover:border-[var(--rule)] hover:text-[var(--ink)]'
                        }`}
                      >
                        <Pin
                          className="h-3 w-3"
                          strokeWidth={isPinned ? 1.65 : 1.35}
                          aria-hidden="true"
                        />
                      </button>

                      {/* Clickable Icon + Label Toggle */}
                      <button
                        type="button"
                        onClick={() => handleToggleAtmosphere(key)}
                        aria-pressed={active}
                        title={`${meta.label} — ${meta.cue}`}
                        className="appearance-none flex flex-col items-center text-center gap-1.5 pt-1 bg-transparent border-0 p-0 cursor-pointer outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)]"
                      >
                        <AtmosphereIcon kind={key} active={active} />
                        <span
                          className={`font-mono-tech text-[11.5px] leading-tight transition-colors ${
                            active
                              ? 'text-[var(--accent)] font-bold'
                              : 'text-[var(--ink)]'
                          }`}
                        >
                          {meta.label}
                        </span>
                      </button>

                      {/* Hairline Horizontal Ink Fader + Live Readout */}
                      <div className="flex flex-col gap-0.5">
                        <InkRange
                          value={level}
                          min={0}
                          max={1}
                          step={0.01}
                          onChange={(next) => onNoiseChange({ [key]: next })}
                          ariaLabel={`${meta.label} volume`}
                        />
                        <div className="flex items-center justify-between font-mono-tech text-[9.5px] leading-none text-[var(--ink-faint)]">
                          <span className="truncate pr-1">{meta.cue.split(' ')[0]}</span>
                          <span
                            className={
                              active ? 'text-[var(--accent)] font-bold' : ''
                            }
                          >
                            {Math.round(level * 100)}%
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Global Atmosphere Master Warmth & Motion Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 px-3.5 py-2.5 rounded-[2px] border border-[var(--rule)]/80 bg-[var(--paper-elevated)]">
                <div className="flex flex-col gap-1">
                  <div className="flex items-baseline justify-between font-mono-tech text-[11px]">
                    <span className="uppercase tracking-[0.09em] text-[var(--ink-muted)]">
                      Master Warmth
                    </span>
                    <span className="font-bold text-[var(--ink)]">
                      {Math.round(noiseTone.warmth * 100)}%
                    </span>
                  </div>
                  <InkRange
                    value={noiseTone.warmth}
                    min={0}
                    max={1}
                    step={0.01}
                    onChange={onNoiseWarmthChange}
                    ariaLabel="Master atmosphere warmth from Deep to Bright"
                  />
                  <div className="flex justify-between font-mono-tech text-[10px] text-[var(--ink-faint)]">
                    <span>Deep</span>
                    <span>Bright</span>
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <div className="flex items-baseline justify-between font-mono-tech text-[11px]">
                    <span className="uppercase tracking-[0.09em] text-[var(--ink-muted)]">
                      Master Motion
                    </span>
                    <span className="font-bold text-[var(--ink)]">
                      {Math.round(noiseTone.motion * 100)}%
                    </span>
                  </div>
                  <InkRange
                    value={noiseTone.motion}
                    min={0}
                    max={1}
                    step={0.01}
                    onChange={onNoiseMotionChange}
                    ariaLabel="Master atmosphere motion from Still to Drift"
                  />
                  <div className="flex justify-between font-mono-tech text-[10px] text-[var(--ink-faint)]">
                    <span>Still</span>
                    <span>Drift</span>
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {/* TAB 2: MUSIC (Soundscape Blend + Lo-Fi + Ambient + Shared Instrument Bench) */}
          {activeTab === 'music' ? (
            <div className="flex flex-col gap-4">
              {isPureMode ? (
                <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-[2px] border border-[var(--accent)]/50 bg-[var(--accent-wash)]">
                  <div className="flex flex-col gap-0.5">
                    <span className="font-mono-tech text-[11px] font-bold uppercase tracking-[0.09em] text-[var(--accent)]">
                      Silenced in Pure mode
                    </span>
                    <span className="font-display italic text-[13.5px] text-[var(--ink-muted)]">
                      Pure plays atmosphere &amp; noise only for quiet rest
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onSelectMode('relax')}
                    className="appearance-none h-7 px-2.5 rounded-[2px] border border-[var(--accent)] bg-[var(--paper)] font-mono-tech text-[11px] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-[var(--paper)] cursor-pointer outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] transition-colors whitespace-nowrap"
                  >
                    Switch to Drift
                  </button>
                </div>
              ) : null}

              <div
                className={`flex flex-col gap-4 transition-opacity ${
                  isPureMode ? 'opacity-55' : 'opacity-100'
                }`}
              >
              {/* Slim Soundscape Blend Bar (Ambient <-> Lo-Fi) */}
              <div className="flex flex-col gap-1.5 px-3.5 py-2.5 rounded-[2px] border border-[var(--rule)] bg-[var(--paper-elevated)]">
                <div className="flex items-baseline justify-between gap-2 font-mono-tech text-[11px]">
                  <span className="uppercase tracking-[0.09em] text-[var(--ink-muted)]">
                    Soundscape Blend
                  </span>
                  <span className="font-bold text-[var(--accent)]">
                    {soundscapeLabel}
                  </span>
                </div>
                <InkRange
                  value={soundscapeBalance}
                  min={0}
                  max={1}
                  step={0.01}
                  onChange={onSoundscapeBalanceChange}
                  ariaLabel="Soundscape blend from Ambient to Lo-Fi"
                />
                <div className="flex justify-between font-mono-tech text-[10px] text-[var(--ink-faint)]">
                  <span>Ambient</span>
                  <span>Lo-Fi</span>
                </div>
              </div>

              {/* Group 1: Lo-Fi Instrument Bench */}
              <section
                aria-label="Ensemble Palette"
                className="flex flex-col gap-2.5 p-3.5 rounded-[2px] border border-[var(--rule)] bg-[var(--paper-elevated)]/75"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-mono-tech text-xs font-bold uppercase tracking-[0.08em] text-[var(--ink)]">
                    Ensemble Palette
                  </span>
                  <span className="font-display italic text-[13px] text-[var(--ink-muted)]">
                    {PALETTE_OPTIONS.find(
                      (opt) => opt.value === (config.music.palette ?? 'auto'),
                    )?.cue ?? 'Mode-matched living rotation'}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {PALETTE_OPTIONS.map((opt) => {
                    const active = (config.music.palette ?? 'auto') === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => onMusicChange({ palette: opt.value })}
                        className={`appearance-none px-2.5 py-1.5 rounded-[2px] border font-mono-tech text-[11px] leading-none cursor-pointer outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] transition-colors ${
                          active
                            ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--paper)] font-bold'
                            : 'border-[var(--rule)] bg-transparent text-[var(--ink-muted)] hover:border-[var(--ink)] hover:text-[var(--ink)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </section>

              <section
                aria-label="Lo-Fi Controls"
                className="flex flex-col gap-3.5 p-3.5 rounded-[2px] border border-[var(--rule)] bg-[var(--paper-elevated)]/75"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono-tech text-xs font-bold uppercase tracking-[0.08em] text-[var(--ink)]">
                    Lo-Fi
                  </span>
                  {isLofiMuted ? (
                    <div className="flex items-center gap-2">
                      <span className="font-mono-tech text-[10.5px] text-[var(--ink-faint)]">
                        Muted at 100% Ambient
                      </span>
                      <button
                        type="button"
                        onClick={() => onSoundscapeBalanceChange(0.55)}
                        className="appearance-none h-6 px-2 rounded-[2px] border border-[var(--accent)] bg-[var(--accent-wash)] font-mono-tech text-[10.5px] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-[var(--paper)] cursor-pointer outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] transition-colors"
                      >
                        Blend in Lo-Fi
                      </button>
                    </div>
                  ) : null}
                </div>

                <div
                  className={`flex flex-col gap-3.5 transition-opacity ${
                    isLofiMuted ? 'opacity-65' : 'opacity-100'
                  }`}
                >
                  {/* Clean Drums Toggle (no redundant ON/DRUMLESS pill badge) */}
                  <div className="flex items-center justify-between gap-4">
                    <div className="flex flex-col gap-0.5">
                      <span className="font-mono-tech text-[11px] uppercase tracking-[0.09em] text-[var(--ink)]">
                        Drums
                      </span>
                      <span className="font-display italic text-[13.5px] text-[var(--ink-muted)]">
                        Turn off for pure drumless Lo-Fi chords, bass &amp; kalimba
                      </span>
                    </div>

                    <InkSwitch
                      checked={config.music.drumsEnabled}
                      onChange={(next) => onMusicChange({ drumsEnabled: next })}
                      ariaLabel="Toggle Lo-Fi Drums"
                    />
                  </div>

                  {/* Groove Pocket & Keys Timbre */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div
                      className={`flex flex-col gap-2 transition-opacity ${
                        config.music.drumsEnabled ? 'opacity-100' : 'opacity-45'
                      }`}
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-mono-tech text-[11px] uppercase tracking-[0.09em] text-[var(--ink-muted)]">
                          Groove Pocket
                        </span>
                        {!config.music.drumsEnabled ? (
                          <span className="font-mono-tech text-[10px] text-[var(--ink-faint)]">
                            Drums off
                          </span>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {GROOVE_OPTIONS.map((opt) => {
                          const active = config.music.lofiGroove === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              aria-pressed={active}
                              onClick={() =>
                                onMusicChange({ lofiGroove: opt.value })
                              }
                              className={`appearance-none px-2.5 py-1.5 rounded-[2px] border font-mono-tech text-[11px] leading-none cursor-pointer outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] transition-colors ${
                                active
                                  ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--paper)] font-bold'
                                  : 'border-[var(--rule)] bg-transparent text-[var(--ink-muted)] hover:border-[var(--ink)] hover:text-[var(--ink)]'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex flex-col gap-2">
                      <span className="font-mono-tech text-[11px] uppercase tracking-[0.09em] text-[var(--ink-muted)]">
                        Keys Timbre
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {TIMBRE_OPTIONS.map((opt) => {
                          const active = config.music.lofiTimbre === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              aria-pressed={active}
                              onClick={() =>
                                onMusicChange({ lofiTimbre: opt.value })
                              }
                              className={`appearance-none px-2.5 py-1.5 rounded-[2px] border font-mono-tech text-[11px] leading-none cursor-pointer outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] transition-colors ${
                                active
                                  ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--paper)] font-bold'
                                  : 'border-[var(--rule)] bg-transparent text-[var(--ink-muted)] hover:border-[var(--ink)] hover:text-[var(--ink)]'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Tempo (BPM 60 - 96) */}
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-baseline justify-between font-mono-tech text-[11px]">
                      <span className="uppercase tracking-[0.09em] text-[var(--ink-muted)]">
                        Tempo
                      </span>
                      <span className="font-bold text-[var(--ink)]">
                        {Math.round(config.music.bpm)} BPM
                      </span>
                    </div>
                    <InkRange
                      value={config.music.bpm}
                      min={60}
                      max={96}
                      step={1}
                      onChange={(bpm) => onMusicChange({ bpm })}
                      ariaLabel="Tempo BPM"
                    />
                    <div className="flex justify-between font-mono-tech text-[10px] text-[var(--ink-faint)]">
                      <span>60</span>
                      <span>96</span>
                    </div>
                  </div>
                </div>
              </section>

              {/* Group 2: Ambient Soundscape Bench */}
              <section
                aria-label="Ambient Controls"
                className="flex flex-col gap-2.5 p-3.5 rounded-[2px] border border-[var(--rule)] bg-[var(--paper-elevated)]/75"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono-tech text-xs font-bold uppercase tracking-[0.08em] text-[var(--ink)]">
                    Ambient
                  </span>
                  {isAmbientMuted ? (
                    <div className="flex items-center gap-2">
                      <span className="font-mono-tech text-[10.5px] text-[var(--ink-faint)]">
                        Muted at 100% Lo-Fi
                      </span>
                      <button
                        type="button"
                        onClick={() => onSoundscapeBalanceChange(0.45)}
                        className="appearance-none h-6 px-2 rounded-[2px] border border-[var(--accent)] bg-[var(--accent-wash)] font-mono-tech text-[10.5px] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-[var(--paper)] cursor-pointer outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] transition-colors"
                      >
                        Blend in Ambient
                      </button>
                    </div>
                  ) : null}
                </div>

                <div
                  className={`flex flex-col gap-2 transition-opacity ${
                    isAmbientMuted ? 'opacity-65' : 'opacity-100'
                  }`}
                >
                  <span className="font-mono-tech text-[11px] uppercase tracking-[0.09em] text-[var(--ink-muted)]">
                    Ambient Texture
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {AMBIENT_CHAPTER_OPTIONS.map((opt) => {
                      const active = config.music.ambientChapter === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() =>
                            onMusicChange({ ambientChapter: opt.value })
                          }
                          className={`appearance-none px-2.5 py-1.5 rounded-[2px] border font-mono-tech text-[11px] leading-none cursor-pointer outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] transition-colors ${
                            active
                              ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--paper)] font-bold'
                              : 'border-[var(--rule)] bg-transparent text-[var(--ink-muted)] hover:border-[var(--ink)] hover:text-[var(--ink)]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </section>

              {/* Group 3: Shared Musical Controls */}
              <section
                aria-label="Shared Musical Controls"
                className="flex flex-col gap-3.5 p-3.5 rounded-[2px] border border-[var(--rule)] bg-[var(--paper-elevated)]/75"
              >
                <span className="font-mono-tech text-xs font-bold uppercase tracking-[0.08em] text-[var(--ink)]">
                  Shared
                </span>

                {/* Melody Toggle */}
                <div className="flex items-center justify-between gap-4">
                  <div className="flex flex-col gap-0.5">
                    <span className="font-mono-tech text-[11px] uppercase tracking-[0.09em] text-[var(--ink)]">
                      Melody
                    </span>
                    <span className="font-display italic text-[13px] text-[var(--ink-muted)]">
                      Piano phrases, arpeggios &amp; melodic motifs
                    </span>
                  </div>
                  <InkSwitch
                    checked={config.music.melodyEnabled}
                    onChange={(next) => onMusicChange({ melodyEnabled: next })}
                    ariaLabel="Toggle Melody"
                  />
                </div>

                {/* Warmth/Brightness, Musical Key & Music Volume */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-baseline justify-between font-mono-tech text-[11px]">
                      <span className="uppercase tracking-[0.09em] text-[var(--ink-muted)]">
                        Warmth / Brightness
                      </span>
                      <span className="font-bold text-[var(--ink)]">
                        {Math.round(config.music.brightness * 100)}%
                      </span>
                    </div>
                    <InkRange
                      value={config.music.brightness}
                      min={0}
                      max={1}
                      step={0.01}
                      onChange={(brightness) => onMusicChange({ brightness })}
                      ariaLabel="Warmth and Brightness"
                    />
                    <div className="flex justify-between font-mono-tech text-[10px] text-[var(--ink-faint)]">
                      <span>Dark Warm</span>
                      <span>Open Air</span>
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-baseline justify-between font-mono-tech text-[11px]">
                      <span className="uppercase tracking-[0.09em] text-[var(--ink-muted)]">
                        Music Volume
                      </span>
                      <span className="font-bold text-[var(--ink)]">
                        {Math.round(config.music.volume * 100)}%
                      </span>
                    </div>
                    <InkRange
                      value={config.music.volume}
                      min={0}
                      max={1}
                      step={0.01}
                      onChange={(volume) => onMusicChange({ volume })}
                      ariaLabel="Music Volume"
                    />
                  </div>

                  <div className="sm:col-span-2 flex flex-col gap-2">
                    <span className="font-mono-tech text-[11px] uppercase tracking-[0.09em] text-[var(--ink-muted)]">
                      Musical Key
                    </span>
                    <div className="grid grid-cols-4 gap-1.5">
                      {KEY_OPTIONS.map((opt) => {
                        const active = config.music.keyIndex === opt.index;
                        return (
                          <button
                            key={opt.index}
                            type="button"
                            aria-pressed={active}
                            onClick={() =>
                              onMusicChange({ keyIndex: opt.index })
                            }
                            className={`appearance-none py-1.5 px-1 rounded-[2px] border font-mono-tech text-[11px] leading-none cursor-pointer outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] transition-colors ${
                              active
                                ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--paper)] font-bold'
                                : 'border-[var(--rule)] bg-transparent text-[var(--ink-muted)] hover:border-[var(--ink)] hover:text-[var(--ink)]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </section>
              </div>
            </div>
          ) : null}

          {/* TAB 3: NEURAL (Binaural Beats + Neural AM Pulse + Session Behavior) */}
          {activeTab === 'neural' ? (
            <div className="flex flex-col gap-4">
              {isPureMode ? (
                <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-[2px] border border-[var(--accent)]/50 bg-[var(--accent-wash)]">
                  <div className="flex flex-col gap-0.5">
                    <span className="font-mono-tech text-[11px] font-bold uppercase tracking-[0.09em] text-[var(--accent)]">
                      Silenced in Pure mode
                    </span>
                    <span className="font-display italic text-[13.5px] text-[var(--ink-muted)]">
                      Pure plays atmosphere &amp; noise only for quiet rest
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onSelectMode('relax')}
                    className="appearance-none h-7 px-2.5 rounded-[2px] border border-[var(--accent)] bg-[var(--paper)] font-mono-tech text-[11px] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-[var(--paper)] cursor-pointer outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] transition-colors whitespace-nowrap"
                  >
                    Switch to Drift
                  </button>
                </div>
              ) : null}

              <div
                className={`flex flex-col gap-4 transition-opacity ${
                  isPureMode ? 'opacity-55' : 'opacity-100'
                }`}
              >
              {/* Binaural Beats / Speaker Pulse Section */}
              <section
                aria-label="Focus Tone"
                className="flex flex-col gap-3.5 p-3.5 rounded-[2px] border border-[var(--rule)] bg-[var(--paper-elevated)]/75"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-col gap-0.5">
                    <span className="font-mono-tech text-xs font-bold uppercase tracking-[0.08em] text-[var(--ink)]">
                      {telemetry.activeDeliveryMode === 'isochronic'
                        ? 'Speaker Pulse'
                        : 'Binaural Tone'}
                    </span>
                    <span className="font-mono-tech text-[10.5px] text-[var(--ink-muted)]">
                      {telemetry.activeDeliveryMode === 'isochronic'
                        ? `${telemetry.activeBeatHz.toFixed(1)} Hz gentle pulse (${Math.round(telemetry.activeCarrierHz)} Hz)`
                        : `L ${displayLeftHz.toFixed(1)} Hz ↔ R ${displayRightHz.toFixed(1)} Hz`}
                    </span>
                  </div>
                  <InkSwitch
                    checked={config.binaural.enabled}
                    onChange={(enabled) => onBinauralChange({ enabled })}
                    ariaLabel="Toggle Focus Tone"
                  />
                </div>

                <div
                  className={`flex flex-col gap-3.5 transition-opacity ${
                    config.binaural.enabled ? 'opacity-100' : 'opacity-45'
                  }`}
                >
                  {/* Side-by-side Tone vs Music Balance (dial Tone down so Music shines!) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3">
                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-baseline justify-between font-mono-tech text-[11px]">
                        <span className="uppercase tracking-[0.09em] text-[var(--ink-muted)]">
                          Tone Volume
                        </span>
                        <span className="font-bold text-[var(--ink)]">
                          {Math.round(config.binaural.volume * 100)}%
                        </span>
                      </div>
                      <InkRange
                        value={config.binaural.volume}
                        min={0}
                        max={1}
                        step={0.01}
                        disabled={!config.binaural.enabled}
                        onChange={(volume) => onBinauralChange({ volume })}
                        ariaLabel="Tone Volume"
                      />
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-baseline justify-between font-mono-tech text-[11px]">
                        <span className="uppercase tracking-[0.09em] text-[var(--ink-muted)]">
                          Music Volume
                        </span>
                        <span className="font-bold text-[var(--ink)]">
                          {Math.round(config.music.volume * 100)}%
                        </span>
                      </div>
                      <InkRange
                        value={config.music.volume}
                        min={0}
                        max={1}
                        step={0.01}
                        onChange={(volume) => onMusicChange({ volume })}
                        ariaLabel="Music Volume"
                      />
                    </div>
                  </div>

                  {/* Beat Frequency 1 - 45 Hz */}
                  <div className="flex flex-col gap-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono-tech text-[11px]">
                      <div className="flex items-center gap-2">
                        <span className="uppercase tracking-[0.09em] text-[var(--ink-muted)]">
                          Focus Speed
                        </span>
                        <span className="px-1.5 py-px rounded-[2px] border border-[var(--accent)]/40 bg-[var(--accent-wash)] text-[var(--accent)] text-[10px] font-bold">
                          {bandInfo.label}
                        </span>
                      </div>
                      <span className="font-bold text-[var(--ink)]">
                        {config.binaural.beatHz.toFixed(1)} Hz
                      </span>
                    </div>
                    <InkRange
                      value={config.binaural.beatHz}
                      min={1}
                      max={45}
                      step={0.5}
                      disabled={!config.binaural.enabled}
                      onChange={(beatHz) => onBinauralChange({ beatHz })}
                      ariaLabel="Binaural Beat Frequency Hz"
                    />
                  </div>

                  {/* Listening On (Headphones vs Speakers) */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    <div className="flex flex-col">
                      <span className="font-mono-tech text-[11px] uppercase tracking-[0.09em] text-[var(--ink-muted)]">
                        Listening On
                      </span>
                      <span className="font-mono-tech text-[10px] text-[var(--ink-faint)]">
                        {(config.binaural.deliveryMode ?? 'auto') === 'auto'
                          ? isSpeakerOutputRoute(telemetry.audioOutputRoute)
                            ? 'Speakers — gentle pulse'
                            : 'Headphones — stereo tone'
                          : (config.binaural.deliveryMode ?? 'auto') === 'isochronic'
                            ? 'Works without headphones'
                            : 'Requires stereo headphones'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {DELIVERY_MODE_OPTIONS.map((opt) => {
                        const active =
                          (config.binaural.deliveryMode ?? 'auto') === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            disabled={!config.binaural.enabled}
                            aria-pressed={active}
                            onClick={() =>
                              onBinauralChange({ deliveryMode: opt.value })
                            }
                            className={`sone-tactile appearance-none px-2.5 py-1 rounded-[2px] border font-mono-tech text-[11px] leading-none cursor-pointer disabled:cursor-not-allowed outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] transition-colors ${
                              active
                                ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--paper)] font-bold'
                                : 'border-[var(--rule)] bg-transparent text-[var(--ink-muted)] hover:border-[var(--ink)] hover:text-[var(--ink)]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Tone Feel + Match Music Key */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-center">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-tech text-[11px] uppercase tracking-[0.09em] text-[var(--ink-muted)]">
                        Tone Feel
                      </span>
                      <div className="flex items-center gap-1.5">
                        {TONE_STYLE_OPTIONS.map((opt) => {
                          const active = config.binaural.toneStyle === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              disabled={!config.binaural.enabled}
                              aria-pressed={active}
                              onClick={() =>
                                onBinauralChange({ toneStyle: opt.value })
                              }
                              className={`appearance-none px-2.5 py-1 rounded-[2px] border font-mono-tech text-[11px] leading-none cursor-pointer disabled:cursor-not-allowed outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] transition-colors ${
                                active
                                  ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--paper)] font-bold'
                                  : 'border-[var(--rule)] bg-transparent text-[var(--ink-muted)] hover:border-[var(--ink)] hover:text-[var(--ink)]'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-col">
                        <span className="font-mono-tech text-[11px] uppercase tracking-[0.09em] text-[var(--ink-muted)]">
                          Match Music Key
                        </span>
                        <span className="font-mono-tech text-[10px] text-[var(--ink-faint)]">
                          {config.binaural.harmonicLock
                            ? 'Tuned to active chords'
                            : 'Manual base pitch'}
                        </span>
                      </div>
                      <InkSwitch
                        checked={config.binaural.harmonicLock}
                        onChange={(harmonicLock) =>
                          onBinauralChange({ harmonicLock })
                        }
                        ariaLabel="Toggle Match Music Key"
                      />
                    </div>
                  </div>

                  {/* Manual Base Pitch Slider (when unlocked) */}
                  {!config.binaural.harmonicLock ? (
                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-baseline justify-between font-mono-tech text-[11px]">
                        <span className="uppercase tracking-[0.09em] text-[var(--ink-muted)]">
                          Base Pitch
                        </span>
                        <span className="font-bold text-[var(--ink)]">
                          {Math.round(config.binaural.carrierHz)} Hz
                        </span>
                      </div>
                      <InkRange
                        value={config.binaural.carrierHz}
                        min={100}
                        max={350}
                        step={1}
                        disabled={!config.binaural.enabled}
                        onChange={(carrierHz) =>
                          onBinauralChange({ carrierHz })
                        }
                        ariaLabel="Base Pitch Hz"
                      />
                    </div>
                  ) : null}
                </div>
              </section>

              {/* Music Pulse Section (plain-English Neural AM) */}
              <section
                aria-label="Music Pulse"
                className="flex flex-col gap-3.5 p-3.5 rounded-[2px] border border-[var(--rule)] bg-[var(--paper-elevated)]/75"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex flex-col gap-0.5">
                    <span className="font-mono-tech text-xs font-bold uppercase tracking-[0.08em] text-[var(--ink)]">
                      Music Pulse
                    </span>
                    <span className="font-display italic text-[13px] text-[var(--ink-muted)]">
                      Subtle rhythmic pulse woven into the music
                    </span>
                  </div>
                  <InkSwitch
                    checked={config.neural.enabled}
                    onChange={(enabled) => onNeuralChange({ enabled })}
                    ariaLabel="Toggle Music Pulse"
                  />
                </div>

                <div
                  className={`grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3.5 transition-opacity ${
                    config.neural.enabled ? 'opacity-100' : 'opacity-45'
                  }`}
                >
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-baseline justify-between font-mono-tech text-[11px]">
                      <span className="uppercase tracking-[0.09em] text-[var(--ink-muted)]">
                        Pulse Speed
                      </span>
                      <span className="font-bold text-[var(--ink)]">
                        {config.neural.modRateHz.toFixed(1)} Hz
                      </span>
                    </div>
                    <InkRange
                      value={config.neural.modRateHz}
                      min={1}
                      max={40}
                      step={0.5}
                      disabled={!config.neural.enabled}
                      onChange={(modRateHz) => onNeuralChange({ modRateHz })}
                      ariaLabel="Music Pulse Speed Hz"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-baseline justify-between font-mono-tech text-[11px]">
                      <span className="uppercase tracking-[0.09em] text-[var(--ink-muted)]">
                        Strength
                      </span>
                      <span className="font-bold text-[var(--ink)]">
                        {Math.round(config.neural.depth * 100)}%
                      </span>
                    </div>
                    <InkRange
                      value={config.neural.depth}
                      min={0}
                      max={1}
                      step={0.01}
                      disabled={!config.neural.enabled}
                      onChange={(depth) => onNeuralChange({ depth })}
                      ariaLabel="Music Pulse Strength"
                    />
                  </div>

                  <div className="sm:col-span-2 flex items-center justify-between gap-3 pt-0.5">
                    <div className="flex flex-col">
                      <span className="font-mono-tech text-[11px] uppercase tracking-[0.09em] text-[var(--ink-muted)]">
                        Stereo Sway
                      </span>
                      <span className="font-display italic text-[13px] text-[var(--ink-muted)]">
                        Gentle left-to-right drift on headphones
                      </span>
                    </div>
                    <InkSwitch
                      checked={config.neural.spatialMotion}
                      onChange={(spatialMotion) =>
                        onNeuralChange({ spatialMotion })
                      }
                      ariaLabel="Toggle Stereo Sway"
                    />
                  </div>

                  <div className="sm:col-span-2 flex items-center justify-between gap-3 pt-0.5">
                    <div className="flex flex-col">
                      <span className="font-mono-tech text-[11px] uppercase tracking-[0.09em] text-[var(--ink-muted)]">
                        Rhythm-Locked Pulse
                      </span>
                      <span className="font-display italic text-[13px] text-[var(--ink-muted)]">
                        Align modulation cleanly to the musical subdivision
                      </span>
                    </div>
                    <InkSwitch
                      checked={Boolean(config.neural.rhythmLock)}
                      onChange={(rhythmLock) =>
                        onNeuralChange({ rhythmLock })
                      }
                      ariaLabel="Toggle Rhythm-Locked Pulse"
                    />
                  </div>
                </div>
              </section>

              </div>
            </div>
          ) : null}
        </div>

        {/* Expandable Saved Mixes Tray (always expanded inline on iOS, collapsible above footer in modal) */}
        {inlinePage || mixesOpen ? (
          <section
            aria-label="Saved Mixes"
            className={
              inlinePage
                ? 'flex flex-col gap-3 pt-4 border-t border-[var(--rule)]'
                : 'shrink-0 max-h-[196px] overflow-y-auto border-t border-[var(--rule)] px-4 sm:px-6 py-3'
            }
            style={
              inlinePage ? undefined : { backgroundColor: 'var(--paper-elevated)' }
            }
          >
            {inlinePage ? (
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-mono-tech text-[11px] uppercase tracking-[0.11em] text-[var(--ink-muted)]">
                  Saved Mixes ({presets.length})
                </span>
              </div>
            ) : null}

            {inlinePage ? (
              <form
                onSubmit={(e) => {
                  void handleSaveMixSubmit(e);
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  value={mixName}
                  onChange={(e) => setMixName(e.target.value)}
                  placeholder="Name this mix..."
                  aria-label="Name this mix"
                  maxLength={48}
                  className="flex-1 min-w-0 h-9 px-2.5 rounded-[2px] border border-[var(--rule)] bg-[var(--paper-elevated)]/80 font-mono-tech text-xs text-[var(--ink)] placeholder:text-[var(--ink-faint)] focus:border-[var(--ink)] outline-none"
                />
                <button
                  type="submit"
                  disabled={savingMix}
                  className="appearance-none h-9 px-3.5 rounded-[2px] border border-[var(--accent)] bg-[var(--accent)] font-mono-tech text-[11px] text-[var(--paper)] hover:opacity-90 disabled:opacity-50 cursor-pointer outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] transition-opacity whitespace-nowrap"
                >
                  Save Mix
                </button>
              </form>
            ) : null}

            {presets.length === 0 ? (
              <p className="font-display italic text-[13.5px] text-[var(--ink-muted)] m-0 text-center py-2">
                Save your current textures, drumless Lo-Fi, or neural tuning as a
                reusable mix.
              </p>
            ) : (
              <ul className="flex flex-col gap-1.5 list-none m-0 p-0">
                {presets.map((preset) => {
                  const modeName = MODE_META[preset.config.mode].name;
                  const keyShort =
                    KEY_OPTIONS[preset.config.music.keyIndex]?.short ?? 'Cm';
                  const isDrumless = preset.config.music.drumsEnabled === false;

                  return (
                    <li
                      key={preset.id}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[2px] border border-[var(--rule)]/70 bg-[var(--paper-elevated)]/70"
                    >
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0">
                        <span className="font-mono-tech text-xs font-bold text-[var(--ink)] truncate">
                          {preset.name}
                        </span>
                        <span className="font-mono-tech text-[10px] uppercase tracking-[0.06em] text-[var(--ink-faint)]">
                          {modeName}
                        </span>
                        <span className="font-mono-tech text-[10px] text-[var(--ink-faint)]">
                          {keyShort}
                        </span>
                        {isDrumless ? (
                          <span className="font-mono-tech text-[10px] text-[var(--accent)]">
                            Drumless
                          </span>
                        ) : null}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            onTriggerFoley?.('mode');
                            onLoadPreset(preset.config, preset.name);
                          }}
                          className="appearance-none h-6 px-2 rounded-[2px] border border-[var(--rule)] bg-transparent font-mono-tech text-[10.5px] text-[var(--ink)] hover:border-[var(--accent)] hover:text-[var(--accent)] cursor-pointer transition-colors"
                        >
                          Load
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void onToggleFavorite(preset.id);
                          }}
                          aria-label={
                            preset.favorite
                              ? `Unfavorite ${preset.name}`
                              : `Favorite ${preset.name}`
                          }
                          aria-pressed={preset.favorite}
                          className={`appearance-none inline-flex items-center justify-center h-6 w-6 rounded-[2px] border bg-transparent cursor-pointer transition-colors ${
                            preset.favorite
                              ? 'border-[var(--rust)]/50 text-[var(--rust)]'
                              : 'border-transparent text-[var(--ink-faint)] hover:text-[var(--ink)]'
                          }`}
                        >
                          <Star
                            className={`h-3 w-3 ${
                              preset.favorite ? 'fill-current' : ''
                            }`}
                            aria-hidden="true"
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void onDeletePreset(preset.id);
                            onNotify(`Deleted "${preset.name}"`);
                          }}
                          aria-label={`Delete ${preset.name}`}
                          className="appearance-none inline-flex items-center justify-center h-6 w-6 rounded-[2px] border border-transparent bg-transparent text-[var(--ink-faint)] hover:text-[var(--rust)] cursor-pointer transition-colors"
                        >
                          <Trash2 className="h-3 w-3" aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        ) : null}

        {/* Fixed Quiet Footer (Modal Mode Only) */}
        {!inlinePage ? (
          <footer
            className="shrink-0 border-t border-[var(--rule)] px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-2.5"
            style={{ backgroundColor: 'var(--paper-elevated)' }}
          >
            <button
              type="button"
              onClick={() => setMixesOpen((prev) => !prev)}
              aria-expanded={mixesOpen}
              className="appearance-none inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[2px] border border-[var(--rule)] bg-transparent font-mono-tech text-[11px] text-[var(--ink-muted)] hover:border-[var(--ink)] hover:text-[var(--ink)] cursor-pointer outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] transition-colors whitespace-nowrap"
            >
              <span>Saved ({presets.length})</span>
              {mixesOpen ? (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>

            <form
              onSubmit={(e) => {
                void handleSaveMixSubmit(e);
              }}
              className="flex flex-1 min-w-[200px] items-center gap-1.5"
            >
              <input
                type="text"
                value={mixName}
                onChange={(e) => setMixName(e.target.value)}
                placeholder="Name this mix..."
                aria-label="Name this mix"
                maxLength={48}
                className="flex-1 min-w-0 h-8 px-2.5 rounded-[2px] border border-[var(--rule)] bg-[var(--paper)] font-mono-tech text-xs text-[var(--ink)] placeholder:text-[var(--ink-faint)] focus:border-[var(--ink)] outline-none"
              />
              <button
                type="submit"
                disabled={savingMix}
                className="appearance-none h-8 px-3 rounded-[2px] border border-[var(--accent)] bg-[var(--accent)] font-mono-tech text-[11px] text-[var(--paper)] hover:opacity-90 disabled:opacity-50 cursor-pointer outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] transition-opacity whitespace-nowrap"
              >
                Save Mix
              </button>
            </form>

            <button
              type="button"
              onClick={onShareUrl}
              aria-label="Copy shareable mix URL"
              className={`appearance-none inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[2px] border font-mono-tech text-[11px] cursor-pointer outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] transition-colors whitespace-nowrap ${
                shareCopied
                  ? 'border-[var(--accent)] bg-[var(--accent-wash)] text-[var(--accent)]'
                  : 'border-[var(--rule)] bg-transparent text-[var(--ink-muted)] hover:border-[var(--ink)] hover:text-[var(--ink)]'
              }`}
            >
              {shareCopied ? (
                <>
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Share Mix</span>
                </>
              )}
            </button>
          </footer>
        ) : null}
    </>
  );

  if (inlinePage) {
    return (
      <main
        aria-label="The Lab"
        className="w-full max-w-2xl mx-auto flex-1 px-4 pt-3 pb-44 flex flex-col gap-4 text-[var(--ink)]"
      >
        {labCore}
      </main>
    );
  }

  const modalContent = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3"
      style={{
        backgroundColor: 'rgba(22, 24, 29, 0.36)',
        backdropFilter: 'blur(3px)',
        WebkitBackdropFilter: 'blur(3px)',
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onOpenChange(false);
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="lab-modal-title"
        className="w-full max-w-[760px] max-h-[82dvh] sm:max-h-[min(86vh,760px)] flex flex-col rounded-[3px] border border-[var(--rule-strong)] text-[var(--ink)] overflow-hidden"
        style={{ backgroundColor: 'var(--paper)' }}
      >
        {labCore}
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
}
