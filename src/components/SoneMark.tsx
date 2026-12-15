import type { RefObject } from 'react';

interface SoneMarkProps {
  isPlaying: boolean;
  compact?: boolean;
  iconSlotRef?: RefObject<HTMLSpanElement | null>;
  hideIcon?: boolean;
}

const PRIMARY_WAVE_D =
  'M 3.6 18 C 5.8 10.2, 8.6 10.2, 11.2 18 C 13.8 25.4, 16.4 25.4, 19.0 18 C 21.4 11.8, 23.8 11.8, 26.2 18 C 28.2 22.2, 30.2 21.6, 32.4 18';

const SECONDARY_WAVE_D =
  'M 4.4 18 C 9.2 14.0, 13.4 14.0, 18.0 18 C 22.4 21.6, 26.8 21.6, 31.6 18';

/**
 * Unified Sone Acoustic Print brand mark:
 * Transparent circular timepiece-sine emblem (outer faint circle, inner dotted
 * alignment ring, vermilion 12-o'clock origin bead, and dual capillary damped-sine
 * waves), paired with "Sone" in EB Garamond (or emblem-only when compact).
 */
export function SoneMark({
  isPlaying,
  compact = false,
  iconSlotRef,
  hideIcon = false,
}: SoneMarkProps) {
  const emblem = (
    <svg
      width="28"
      height="28"
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
      className="ink-multiply shrink-0 overflow-visible"
    >
      {/* Outer faint timepiece circle */}
      <circle
        cx="18"
        cy="18"
        r="14.5"
        stroke="var(--ink)"
        strokeWidth="0.78"
        style={{
          opacity: isPlaying ? 0.28 : 0.2,
          transition: 'opacity 480ms ease',
        }}
      />

      {/* Delicate solid inner contour (matches Play Seal & Woodblock Stamps, zero dashes) */}
      <circle
        cx="18"
        cy="18"
        r="12.2"
        stroke={isPlaying ? 'var(--accent)' : 'var(--ink)'}
        strokeWidth="0.55"
        style={{
          opacity: isPlaying ? 0.24 : 0.14,
          transition: 'stroke 420ms ease, opacity 480ms ease',
        }}
      />

      {/* Vermilion 12-o'clock origin bead */}
      <circle
        cx="18"
        cy="3.5"
        r="1.25"
        fill="var(--rust)"
        style={{
          opacity: isPlaying ? 0.92 : 0.78,
          transition: 'opacity 420ms ease',
        }}
      />

      {/* Secondary harmonic ghost wave */}
      <path
        d={SECONDARY_WAVE_D}
        stroke={isPlaying ? 'var(--accent)' : 'var(--ink)'}
        strokeWidth="0.72"
        strokeLinecap="round"
        style={{
          opacity: isPlaying ? 0.3 : 0.22,
          transition: 'stroke 420ms ease, opacity 480ms ease',
        }}
      />

      {/* Primary capillary damped-sine wave: soft capillary soak pass */}
      <path
        d={PRIMARY_WAVE_D}
        stroke={isPlaying ? 'var(--accent)' : 'var(--ink)'}
        strokeWidth="2.9"
        strokeLinecap="round"
        style={{
          opacity: isPlaying ? 0.14 : 0.16,
          transition: 'stroke 420ms ease, opacity 520ms ease',
        }}
      />

      {/* Primary capillary damped-sine wave: crisp core stroke */}
      <path
        d={PRIMARY_WAVE_D}
        stroke={isPlaying ? 'var(--accent)' : 'var(--ink)'}
        strokeWidth="1.45"
        strokeLinecap="round"
        style={{
          opacity: isPlaying ? 0.96 : 0.78,
          transition: 'stroke 420ms ease, opacity 480ms ease',
        }}
      />
    </svg>
  );

  if (compact) {
    return (
      <span className="inline-flex items-center justify-center w-[28px] h-[28px] select-none">
        {emblem}
      </span>
    );
  }

  return (
    <div className="inline-flex items-center gap-2.5 select-none">
      <span
        ref={iconSlotRef}
        className="inline-flex items-center justify-center w-[28px] h-[28px] shrink-0"
        style={{ visibility: hideIcon ? 'hidden' : 'visible' }}
      >
        {emblem}
      </span>

      <h1 className="ink-display text-[30px] leading-none font-normal tracking-[-0.025em] text-[var(--ink)] select-none m-0">
        Sone
      </h1>
    </div>
  );
}
