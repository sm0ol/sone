import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  EXPLORE_STYLES,
  type ExploreChoice,
  type ExploreStyle,
  type ExploreStyleId,
} from '../audio/styleCatalog';
import type { AudioMixConfig, MentalMode } from '../types/audio';
import { AtmosphereIcon } from './lab/AtmosphereIcon';

export interface ExploreViewProps {
  onSelectChoice: (
    modeConfigs: Record<MentalMode, AudioMixConfig>,
    initialMode: MentalMode,
  ) => void;
  onDismiss?: () => void;
  canDismiss?: boolean;
}

const MODE_WAVE_PATHS: Record<MentalMode, string> = {
  pure: 'M 4 10 C 12 9.5, 24 9.5, 32 10',
  relax: 'M 4 12 C 11 12, 14 5, 18 5 C 22 5, 25 12, 32 12',
  focus: 'M 4 10 C 8 4, 13 16, 18 10 C 23 4, 28 16, 32 10',
  'adhd-beta': 'M 4 10 C 7 3, 10 17, 14 10 C 18 3, 21 17, 25 10 C 28 5, 30 12, 32 10',
  'adhd-gamma': 'M 4 10 L 7 5 L 10 15 L 13 5 L 16 15 L 19 5 L 22 15 L 25 5 L 28 15 L 32 10',
};

function StyleGlyph({ id }: { id: ExploreStyleId }) {
  switch (id) {
    case 'lofi':
      return <AtmosphereIcon kind="vinyl" active={false} />;
    case 'ambient':
      return <AtmosphereIcon kind="bowl" active={false} />;
    case 'acoustic':
      return (
        <svg
          width="28"
          height="28"
          viewBox="0 0 28 28"
          fill="none"
          aria-hidden="true"
          className="ink-multiply shrink-0"
        >
          <path
            d="M 4.5 19 C 8 11.5, 12.5 11.5, 16 16.5 C 18.5 20, 21.5 18, 23.5 12.5"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
          <path
            d="M 6 8.2 H 22 M 6 11.4 H 17"
            stroke="currentColor"
            strokeWidth="1.15"
            strokeLinecap="round"
            opacity="0.58"
          />
        </svg>
      );
    case 'nature':
      return <AtmosphereIcon kind="rain" active={false} />;
    case 'noise':
      return <AtmosphereIcon kind="brown" active={false} />;
  }
}

export function ExploreView({
  onSelectChoice,
  onDismiss,
  canDismiss = false,
}: ExploreViewProps) {
  const [selectedStyle, setSelectedStyle] = useState<ExploreStyle | null>(null);

  const handlePickChoice = (choice: ExploreChoice) => {
    onSelectChoice(choice.buildPack(), choice.targetMode);
  };

  return (
    <main
      aria-label="Choose a sound"
      className="mx-auto w-full max-w-[540px] flex-1 px-4 sm:px-6 pt-7 sm:pt-10 pb-14 flex flex-col gap-6 text-[var(--ink)]"
    >
      {selectedStyle === null ? (
        <>
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-3">
              <span className="font-mono-tech text-[11px] uppercase tracking-[0.09em] text-[var(--ink-faint)]">
                Step 1 of 2
              </span>
              {canDismiss && onDismiss ? (
                <button
                  type="button"
                  onClick={onDismiss}
                  className="appearance-none bg-transparent border-0 p-0 cursor-pointer font-mono-tech text-xs text-[var(--ink-muted)] hover:text-[var(--ink)] underline-offset-4 hover:underline"
                >
                  Back to player
                </button>
              ) : null}
            </div>
            <h2 className="ink-display text-[30px] sm:text-[34px] leading-tight font-normal text-[var(--ink)] m-0">
              What do you want to hear?
            </h2>
            <p className="font-mono-tech text-xs text-[var(--ink-muted)] m-0">
              Pick a style to start. Everything is generated live on your device.
            </p>
          </div>

          <div className="flex flex-col gap-2.5" role="list">
            {EXPLORE_STYLES.map((style) => (
              <button
                key={style.id}
                type="button"
                role="listitem"
                onClick={() => setSelectedStyle(style)}
                className="sone-tactile group appearance-none w-full text-left flex items-center justify-between gap-3.5 px-4 py-3.5 rounded-[2px] border border-[var(--rule)] bg-[var(--paper-elevated)] hover:border-[var(--accent)] hover:bg-[var(--accent-wash)] cursor-pointer transition-colors"
              >
                <span className="flex items-center gap-3.5 min-w-0">
                  <span className="text-[var(--ink-muted)] group-hover:text-[var(--accent)] transition-colors">
                    <StyleGlyph id={style.id} />
                  </span>
                  <span className="flex flex-col gap-0.5 min-w-0">
                    <span className="font-display text-[20px] leading-snug text-[var(--ink)] group-hover:text-[var(--accent)] transition-colors">
                      {style.name}
                    </span>
                    <span className="font-mono-tech text-xs text-[var(--ink-muted)] leading-snug">
                      {style.description}
                    </span>
                  </span>
                </span>
                <ChevronRight
                  className="h-4 w-4 shrink-0 text-[var(--ink-faint)] group-hover:text-[var(--accent)] transition-colors"
                  strokeWidth={1.6}
                  aria-hidden="true"
                />
              </button>
            ))}
          </div>

          {!canDismiss && onDismiss ? (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={onDismiss}
                className="appearance-none bg-transparent border-0 p-1 cursor-pointer font-mono-tech text-xs text-[var(--ink-faint)] hover:text-[var(--ink)] underline-offset-4 hover:underline"
              >
                Skip straight to player
              </button>
            </div>
          ) : null}
        </>
      ) : (
        <>
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setSelectedStyle(null)}
                className="appearance-none inline-flex items-center gap-1 bg-transparent border-0 p-0 cursor-pointer font-mono-tech text-xs text-[var(--accent)] underline-offset-4 hover:underline"
              >
                <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
                <span>All styles</span>
              </button>
              <span className="font-mono-tech text-[11px] uppercase tracking-[0.09em] text-[var(--ink-faint)]">
                Step 2 of 2
              </span>
            </div>
            <h2 className="ink-display text-[30px] sm:text-[34px] leading-tight font-normal text-[var(--ink)] m-0">
              {selectedStyle.name}
            </h2>
            <p className="font-mono-tech text-xs text-[var(--ink-muted)] m-0">
              {selectedStyle.step2Prompt}
            </p>
          </div>

          <div className="flex flex-col gap-2.5" role="list">
            {selectedStyle.choices.map((choice) => (
              <button
                key={choice.id}
                type="button"
                role="listitem"
                onClick={() => handlePickChoice(choice)}
                className="sone-tactile group appearance-none w-full text-left flex items-center justify-between gap-3.5 px-4 py-3.5 rounded-[2px] border border-[var(--rule)] bg-[var(--paper-elevated)] hover:border-[var(--accent)] hover:bg-[var(--accent-wash)] cursor-pointer transition-colors"
              >
                <span className="flex items-center gap-3.5 min-w-0">
                  <span className="w-8 flex items-center justify-center shrink-0 text-[var(--ink-muted)] group-hover:text-[var(--accent)] transition-colors">
                    {choice.iconKey ? (
                      <AtmosphereIcon kind={choice.iconKey} active={false} />
                    ) : (
                      <svg
                        width="32"
                        height="18"
                        viewBox="0 0 36 20"
                        fill="none"
                        aria-hidden="true"
                        className="ink-multiply"
                      >
                        <path
                          d={MODE_WAVE_PATHS[choice.waveHint]}
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    )}
                  </span>
                  <span className="flex flex-col gap-0.5 min-w-0">
                    <span className="font-display text-[20px] leading-snug text-[var(--ink)] group-hover:text-[var(--accent)] transition-colors">
                      {choice.name}
                    </span>
                    <span className="font-mono-tech text-xs text-[var(--ink-muted)] leading-snug">
                      {choice.cue}
                    </span>
                  </span>
                </span>
                <ChevronRight
                  className="h-4 w-4 shrink-0 text-[var(--ink-faint)] group-hover:text-[var(--accent)] transition-colors"
                  strokeWidth={1.6}
                  aria-hidden="true"
                />
              </button>
            ))}
          </div>
        </>
      )}
    </main>
  );
}
