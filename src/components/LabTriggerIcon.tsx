import { memo, type Ref } from 'react';

interface TuneDialGlyphProps {
  isPlaying: boolean;
  active?: boolean;
  size?: number;
  className?: string;
}

/**
 * Concentric Acoustic Print attenuator glyph representing Tune
 * (open 270° broken arc, orbiting 1:30 marker bead, recessed inner dial + index notch).
 */
export const TuneDialGlyph = memo(function TuneDialGlyph({
  isPlaying,
  active = false,
  size = 17,
  className = '',
}: TuneDialGlyphProps) {
  const accentLit = isPlaying || active;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 25 25"
      fill="none"
      aria-hidden="true"
      className={`ink-multiply shrink-0 overflow-visible ${className}`}
    >
      {/* Open 270° broken outer attenuator arc (echoing Home & Seals' broken rings) */}
      <path
        d="M 5.86 19.57 A 9.7 9.7 0 0 1 16.63 3.72"
        stroke="currentColor"
        strokeWidth={active ? 1.5 : 1.3}
        strokeLinecap="round"
        opacity={accentLit ? 0.86 : 0.72}
      />
      <path
        d="M 21.52 8.93 A 9.7 9.7 0 0 1 19.14 19.57"
        stroke="currentColor"
        strokeWidth={active ? 1.5 : 1.3}
        strokeLinecap="round"
        opacity={accentLit ? 0.86 : 0.72}
      />

      {/* Orbiting marker bead in the 1:30 arc gap */}
      <circle
        cx="19.57"
        cy="5.86"
        r={active ? 1.6 : 1.35}
        fill={accentLit ? 'var(--accent)' : 'currentColor'}
      />

      {/* Concentric recessed inner dial */}
      <circle
        cx="12.5"
        cy="12.5"
        r="5.1"
        stroke="currentColor"
        strokeWidth={active ? 1.7 : 1.45}
        fill={active ? 'var(--accent)' : 'none'}
        fillOpacity={active ? 0.14 : 0}
        opacity={accentLit ? 0.94 : 0.82}
      />

      {/* Clean index notch pointing toward the orbiting bead */}
      <path
        d="M 12.7 12.3 L 15.1 9.9"
        stroke={accentLit ? 'var(--accent)' : 'currentColor'}
        strokeWidth={active ? 1.8 : 1.55}
        strokeLinecap="round"
      />
    </svg>
  );
});

/** Backwards-compatible export alias. */
export const LabFlaskGlyph = TuneDialGlyph;

interface LabTriggerIconProps {
  isPlaying: boolean;
  labOpen?: boolean;
  activeLabCustomCount?: number;
  compact?: boolean;
  disabled?: boolean;
  onClick: () => void;
  iconSlotRef?: Ref<HTMLSpanElement>;
  hideIcon?: boolean;
}

export function LabTriggerIcon({
  isPlaying,
  labOpen = false,
  activeLabCustomCount = 0,
  compact = false,
  disabled = false,
  onClick,
  iconSlotRef,
  hideIcon = false,
}: LabTriggerIconProps) {
  const showDot = labOpen || activeLabCustomCount > 0;
  const accessibleLabel =
    activeLabCustomCount > 0
      ? `Open Tune (${activeLabCustomCount} custom tuning active, shortcut L)`
      : 'Open Tune (L)';

  if (compact) {
    return (
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        tabIndex={disabled ? -1 : 0}
        aria-label={accessibleLabel}
        aria-expanded={labOpen}
        aria-haspopup="dialog"
        title="Tune (L)"
        className={`sone-tactile appearance-none relative inline-flex items-center justify-center w-[17px] h-[17px] p-0 bg-transparent border-0 cursor-pointer outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] focus-visible:outline-offset-2 transition-colors before:content-[''] before:absolute before:-inset-2.5 ${
          labOpen
            ? 'text-[var(--accent)]'
            : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
        }`}
      >
        <TuneDialGlyph isPlaying={isPlaying} active={labOpen} size={17} />
        {showDot ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -top-0.5 -right-0.5 w-[4px] h-[4px] rounded-full bg-[var(--accent)]"
          />
        ) : null}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      tabIndex={disabled ? -1 : 0}
      aria-label={accessibleLabel}
      aria-expanded={labOpen}
      aria-haspopup="dialog"
      title="Tune (L)"
      className={`sone-tactile appearance-none relative inline-flex items-center justify-center h-7 w-7 rounded-[2px] bg-transparent border border-transparent hover:border-[var(--rule)] cursor-pointer outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] focus-visible:outline-offset-2 transition-colors ${
        labOpen
          ? 'text-[var(--accent)] border-[var(--accent)]/45 bg-[var(--accent-wash)]'
          : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
      }`}
    >
      <span
        ref={iconSlotRef}
        style={{ visibility: hideIcon ? 'hidden' : 'visible' }}
        className="relative inline-flex items-center justify-center w-[17px] h-[17px]"
      >
        <TuneDialGlyph isPlaying={isPlaying} active={labOpen} size={17} />
        {showDot ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -top-0.5 -right-0.5 w-[4px] h-[4px] rounded-full bg-[var(--accent)]"
          />
        ) : null}
      </span>
    </button>
  );
}
