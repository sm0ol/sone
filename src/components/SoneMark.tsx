import type { RefObject } from 'react';

interface SoneMarkProps {
  isPlaying: boolean;
  compact?: boolean;
  iconSlotRef?: RefObject<HTMLSpanElement | null>;
  hideIcon?: boolean;
}

/**
 * Bespoke Sone editorial brand mark:
 * An open asymmetric damped sine curve passing through a faint calligraphic
 * resonance arc, paired with "Sone" in EB Garamond (or emblem-only when compact).
 * Restraint-first ink physics: softens into rag paper when paused, pulls crisp
 * and taut in deep forest ink when playing.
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
      height="20"
      viewBox="0 0 28 20"
      fill="none"
      aria-hidden="true"
      className="ink-multiply shrink-0 overflow-visible"
    >
      {/* Faint open calligraphic resonance parenthesis/arc */}
      <path
        d="M 10.6 2.5 C 6.4 6.1, 6.4 13.9, 10.6 17.5"
        stroke="var(--ink)"
        strokeWidth="0.95"
        strokeLinecap="round"
        style={{
          opacity: isPlaying ? 0.34 : 0.24,
          transition: 'opacity 500ms ease',
        }}
      />

      {/* Subtle paused capillary ink halo that wicks away when playing (skip CPU filter in compact mode) */}
      <path
        d="M 1.5 10 C 4.2 2.4, 7.6 2.4, 10.6 10 C 13.0 16.0, 15.8 16.0, 18.2 10 C 20.0 6.2, 22.0 6.2, 23.6 10 C 24.7 11.9, 25.8 11.7, 26.8 10"
        stroke="var(--ink)"
        strokeWidth={compact ? '2.2' : '2.1'}
        strokeLinecap="round"
        filter={compact ? undefined : 'url(#ink-bleed)'}
        style={{
          opacity: isPlaying ? 0 : compact ? 0.14 : 0.18,
          transition: 'opacity 600ms ease',
        }}
      />

      {/* Primary asymmetric damped sine stroke (GPU-fast pure SVG stroke in compact floating mode) */}
      <path
        d="M 1.5 10 C 4.2 2.4, 7.6 2.4, 10.6 10 C 13.0 16.0, 15.8 16.0, 18.2 10 C 20.0 6.2, 22.0 6.2, 23.6 10 C 24.7 11.9, 25.8 11.7, 26.8 10"
        stroke={isPlaying ? 'var(--accent)' : 'var(--ink)'}
        strokeWidth={compact ? 1.25 : isPlaying ? 1.25 : 1.15}
        strokeLinecap="round"
        filter={compact || isPlaying ? undefined : 'url(#ink-bleed)'}
        style={{
          opacity: isPlaying ? 0.96 : compact ? 0.72 : 0.62,
          transition:
            'stroke 420ms ease, opacity 520ms ease, stroke-width 420ms ease',
        }}
      />
    </svg>
  );

  if (compact) {
    return (
      <span className="inline-flex items-center justify-center w-[28px] h-[20px] select-none">
        {emblem}
      </span>
    );
  }

  return (
    <div className="inline-flex items-center gap-2.5 select-none">
      <span
        ref={iconSlotRef}
        className="inline-flex items-center justify-center w-[28px] h-[20px] shrink-0"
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
