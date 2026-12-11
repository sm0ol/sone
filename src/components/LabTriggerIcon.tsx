import { memo, useId, type Ref } from 'react';

interface LabFlaskGlyphProps {
  isPlaying: boolean;
  active?: boolean;
  size?: number;
  className?: string;
}

/**
 * Hand-drawn Acoustic Print Erlenmeyer laboratory flask with a living
 * sine-wave liquid meniscus inside the lower bulb.
 */
export const LabFlaskGlyph = memo(function LabFlaskGlyph({
  isPlaying,
  active = false,
  size = 17,
  className = '',
}: LabFlaskGlyphProps) {
  const clipId = useId();
  const accentLit = isPlaying || active;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden="true"
      className={`ink-multiply shrink-0 overflow-visible ${className}`}
    >
      <defs>
        <clipPath id={clipId}>
          <path d="M 8.85 7.4 L 4.75 14.95 C 4.4 15.6 4.85 16.55 5.6 16.55 L 14.4 16.55 C 15.15 16.55 15.6 15.6 15.25 14.95 L 11.15 7.4 Z" />
        </clipPath>
      </defs>

      {/* Clipped interior meniscus wave + whisper-soft liquid wash */}
      <g clipPath={`url(#${clipId})`}>
        <g className={isPlaying ? 'sone-flask-wave-active' : undefined}>
          {accentLit ? (
            <path
              d="M 0 12.25 Q 2 11.2 4 12.25 T 8 12.25 T 12 12.25 T 16 12.25 T 20 12.25 T 24 12.25 T 28 12.25 L 28 18 L 0 18 Z"
              fill="var(--accent)"
              fillOpacity={active ? 0.18 : 0.12}
            />
          ) : null}
          <path
            d="M 0 12.25 Q 2 11.2 4 12.25 T 8 12.25 T 12 12.25 T 16 12.25 T 20 12.25 T 24 12.25 T 28 12.25"
            stroke={accentLit ? 'var(--accent)' : 'currentColor'}
            strokeWidth="1.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={accentLit ? 0.95 : 0.68}
          />
        </g>
      </g>

      {/* Crisp flared lip */}
      <path
        d="M 7.25 2.55 L 12.75 2.55"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
      />

      {/* Conical Erlenmeyer body */}
      <path
        d="M 8.35 2.55 L 8.35 6.85 L 3.85 14.95 C 3.22 16.08 4.04 17.45 5.34 17.45 L 14.66 17.45 C 15.96 17.45 16.78 16.08 16.15 14.95 L 11.65 6.85 L 11.65 2.55"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
});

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
      ? `Open The Lab (${activeLabCustomCount} custom tuning active, shortcut L)`
      : 'Open The Lab (L)';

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
        title="The Lab (L)"
        className={`sone-tactile appearance-none relative inline-flex items-center justify-center w-[17px] h-[17px] p-0 bg-transparent border-0 cursor-pointer outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] focus-visible:outline-offset-2 transition-colors before:content-[''] before:absolute before:-inset-2.5 ${
          labOpen
            ? 'text-[var(--accent)]'
            : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
        }`}
      >
        <LabFlaskGlyph isPlaying={isPlaying} active={labOpen} size={17} />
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
      title="The Lab (L)"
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
        <LabFlaskGlyph isPlaying={isPlaying} active={labOpen} size={17} />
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
