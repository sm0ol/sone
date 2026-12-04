import {
  Slider,
  SliderControl,
  SliderIndicator,
  SliderThumb,
  SliderTrack,
} from '@ui-sdk/react/slider';

interface StudioSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  displayValue: string;
  sublabel?: string;
  badge?: string;
  disabled?: boolean;
  onChange: (value: number) => void;
  ariaLabel?: string;
  compact?: boolean;
}

export function StudioSlider({
  label,
  value,
  min,
  max,
  step = 0.01,
  displayValue,
  sublabel,
  badge,
  disabled = false,
  onChange,
  ariaLabel,
  compact = false,
}: StudioSliderProps) {
  return (
    <div className={compact ? 'flex flex-col gap-1' : 'flex flex-col gap-1.5'}>
      <div className="flex items-baseline justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`font-mono-tech tracking-tight truncate ${
              compact
                ? 'text-xs text-[var(--ink-muted)]'
                : 'text-[0.8125rem] text-[var(--ink)]'
            } ${disabled ? 'opacity-45' : ''}`}
          >
            {label}
          </span>
          {badge ? (
            <span className="shrink-0 rounded-[2px] px-1.5 py-0.5 font-mono-tech text-[0.625rem] uppercase tracking-[0.08em] bg-[var(--accent-wash)] text-[var(--accent)] border border-[var(--accent)]/35">
              {badge}
            </span>
          ) : null}
        </div>
        <span
          className={`font-mono-tech shrink-0 ${
            compact ? 'text-[0.72rem]' : 'text-xs'
          } ${disabled ? 'text-[var(--ink-faint)]' : 'text-[var(--ink)]'}`}
        >
          {displayValue}
        </span>
      </div>

      <Slider
        value={value}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        onValueChange={(nextValue) => {
          if (typeof nextValue === 'number' && Number.isFinite(nextValue)) {
            onChange(nextValue);
          }
        }}
      >
        <SliderControl>
          <SliderTrack>
            <SliderIndicator />
            <SliderThumb aria-label={ariaLabel ?? label} />
          </SliderTrack>
        </SliderControl>
      </Slider>

      {sublabel ? (
        <span className="text-[0.7rem] text-[var(--ink-faint)] leading-snug">
          {sublabel}
        </span>
      ) : null}
    </div>
  );
}
