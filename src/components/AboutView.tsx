import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { ABOUT_FAQ, SEO_ROUTES } from '../routes/seoRoutes';
import type { MentalMode } from '../types/audio';
import { TaperedRule } from './CottonPaperCanvas';
import { SoneMark } from './SoneMark';

export interface AboutViewProps {
  onNavigate: (path: string) => void;
  onSelectModeAndPlay: (mode: MentalMode) => void;
}

const MODE_ENTRIES: readonly {
  mode: MentalMode;
  name: string;
  hz: string;
  primary: string;
  secondary: string;
}[] = [
  {
    mode: 'pure',
    name: 'Pure',
    hz: '0 Hz',
    primary: 'M 7 14.4 C 21 13.8, 43 13.8, 57 14.4',
    secondary: 'M 12 16.6 C 24 16.3, 40 16.3, 52 16.6',
  },
  {
    mode: 'relax',
    name: 'Drift',
    hz: '8 Hz',
    primary:
      'M 7 15.8 C 18 15.8, 23 8.8, 32 8.8 C 41 8.8, 46 15.8, 57 15.8',
    secondary: 'M 10.5 15.6 C 21 18.8, 43 18.8, 53.5 15.6',
  },
  {
    mode: 'focus',
    name: 'Steady',
    hz: '14 Hz',
    primary:
      'M 7 14 C 12 7.2, 18.2 7.2, 23.6 14 C 29 20.8, 35.2 20.8, 40.4 14 C 45.4 7.8, 51.4 8.2, 57 14',
    secondary:
      'M 10 14 C 19 10.2, 27 17.8, 36 14 C 44 10.8, 50 16.6, 54 14',
  },
  {
    mode: 'adhd-beta',
    name: 'Pulse',
    hz: '18 Hz',
    primary:
      'M 7 14.2 C 11.2 14.2, 14.4 6.6, 19.2 6.6 C 23.8 6.6, 26.8 21.2, 32 21.2 C 37.2 21.2, 40.2 6.6, 44.8 6.6 C 49.6 6.6, 52.8 14.2, 57 14.2',
    secondary:
      'M 10 14 C 16 9.8, 22 18.2, 32 14 C 42 9.8, 48 18.2, 54 14',
  },
  {
    mode: 'adhd-gamma',
    name: 'Lucid',
    hz: '40 Hz',
    primary:
      'M 7 14 C 8.8 11.2, 12.2 11.2, 14.1 14 C 16.0 19.4, 19.4 19.4, 21.3 14 C 23.2 7.2, 26.6 7.2, 28.4 14 C 30.3 21.0, 33.7 21.0, 35.6 14 C 37.5 7.4, 40.9 7.4, 42.7 14 C 44.6 19.0, 48.0 19.0, 49.9 14 C 51.8 11.4, 55.1 11.4, 57 14',
    secondary:
      'M 10 14 C 17 10.2, 25 17.8, 32 14 C 39 10.2, 47 17.8, 54 14',
  },
];

const SOUND_LEDGER: readonly { label: string; detail: string }[] = [
  {
    label: 'Binaural beats',
    detail:
      'Separate left and right sine oscillators lock harmonically to the active key. Over speakers instead of headphones, Sone switches to gentle isochronic pulses.',
  },
  {
    label: 'Neural modulation',
    detail:
      'A 3-band Linkwitz-Riley crossover keeps piano fundamentals and sub-bass steady while pulsing upper harmonics between 1.2 and 5.5 kHz.',
  },
  {
    label: 'Atmospheres',
    detail:
      'Ten sound layers (brown, pink, and white noise, rain, vinyl, fire, wind, waves, thunder, and singing bowl) crossfade with macro-granular drift so you do not hear repeating loops.',
  },
];

function handleSpaNavigation(
  event: MouseEvent<HTMLAnchorElement>,
  path: string,
  onNavigate: (path: string) => void,
) {
  if (
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey &&
    event.button === 0
  ) {
    event.preventDefault();
    onNavigate(path);
  }
}

export function AboutView({
  onNavigate,
  onSelectModeAndPlay,
}: AboutViewProps) {
  const [copiedSnippet, setCopiedSnippet] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopySnippet = async (snippet: string) => {
    try {
      await navigator.clipboard.writeText(snippet);
      setCopiedSnippet(snippet);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedSnippet(null);
        copyTimerRef.current = null;
      }, 1800);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  };

  return (
    <main className="relative z-10 w-full max-w-[780px] mx-auto px-5 sm:px-8 pt-6 pb-16">
      <header className="flex items-center justify-between gap-4 pb-4">
        <a
          href="/"
          onClick={(e) => handleSpaNavigation(e, '/', onNavigate)}
          className="inline-flex items-center gap-2.5 text-[var(--ink)] no-underline"
        >
          <SoneMark isPlaying={false} compact />
          <span className="font-display text-2xl leading-none font-normal tracking-[-0.02em] text-[var(--ink)] ink-multiply">
            Sone
          </span>
        </a>

        <a
          href="/"
          onClick={(e) => handleSpaNavigation(e, '/', onNavigate)}
          className="font-mono-tech text-xs text-[var(--accent)] underline underline-offset-4 hover:text-[var(--ink)] transition-colors"
        >
          Back to player
        </a>
      </header>

      <TaperedRule />

      <article className="max-w-[580px] mx-auto pt-6">
        <h1 className="font-display text-[2rem] sm:text-[2.25rem] leading-[1.15] text-[var(--ink)] font-normal ink-multiply m-0">
          Focus and white noise audio, free and open source.
        </h1>

        <p className="font-display text-[1.1rem] leading-[1.62] text-[var(--ink)] mt-5 mb-0">
          Sone is a free, open-source focus and white noise app for the web,
          macOS, and iOS. You do not need an account, and there are no
          subscriptions, ads, or tracking.
        </p>

        <p className="font-display text-[1.1rem] leading-[1.62] text-[var(--ink)] mt-4 mb-0">
          Your device generates all the sound locally, including stereo binaural
          beats, multiband amplitude modulation, ten ambient sound layers, and
          generative ambient and lo-fi tracks. The paper background shifts
          through the day to match your local sky.
        </p>

        <section aria-labelledby="about-modes-heading" className="mt-10">
          <h2
            id="about-modes-heading"
            className="font-mono-tech text-[0.7rem] tracking-[0.08em] text-[var(--ink-faint)] font-normal mb-3"
          >
            The five modes
          </h2>

          <div className="grid grid-cols-2 sm:grid-cols-5">
            {MODE_ENTRIES.map((entry, index) => (
              <button
                key={entry.mode}
                type="button"
                onClick={() => onSelectModeAndPlay(entry.mode)}
                className={`mode-sig-btn group appearance-none bg-transparent border-t-0 border-l-0 border-[var(--rule)] px-2 py-3.5 flex flex-col items-center gap-1.5 cursor-pointer text-center ${
                  index < 4
                    ? 'border-b sm:border-b-0 sm:border-r'
                    : 'border-b-0 border-r-0'
                } ${index % 2 === 0 && index < 4 ? 'border-r' : 'border-r-0'}`}
              >
                <svg
                  width="56"
                  height="26"
                  viewBox="0 0 64 28"
                  fill="none"
                  aria-hidden="true"
                  className="mode-microwave ink-multiply w-[54px] h-[26px] overflow-hidden shrink-0 group-hover:text-[var(--accent)]"
                >
                  <path
                    d={entry.primary}
                    stroke="currentColor"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="mode-microwave-bleed-outer"
                  />
                  <path
                    d={entry.primary}
                    stroke="currentColor"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="mode-microwave-bleed-mid"
                  />
                  <path
                    d={entry.secondary}
                    stroke="currentColor"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="mode-microwave-secondary"
                  />
                  <path
                    d={entry.primary}
                    stroke="currentColor"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="mode-microwave-primary"
                  />
                </svg>

                <span className="font-display text-[1.05rem] leading-tight text-[var(--ink)] group-hover:text-[var(--accent)] group-hover:underline decoration-[var(--accent)] underline-offset-4 transition-colors">
                  {entry.name}
                </span>

                <span className="font-mono-tech text-[0.72rem] text-[var(--ink-faint)]">
                  {entry.hz}
                </span>
              </button>
            ))}
          </div>
        </section>

        <section aria-labelledby="about-sound-heading" className="mt-10">
          <h2
            id="about-sound-heading"
            className="font-mono-tech text-[0.7rem] tracking-[0.08em] text-[var(--ink-faint)] font-normal mb-2"
          >
            How the sound works
          </h2>

          <dl className="m-0">
            {SOUND_LEDGER.map((row) => (
              <div
                key={row.label}
                className="grid grid-cols-1 sm:grid-cols-[148px_1fr] gap-y-1 gap-x-4 py-3 border-b border-[var(--rule)]/50 last:border-b-0"
              >
                <dt className="font-mono-tech text-xs text-[var(--ink)] pt-0.5">
                  {row.label}
                </dt>
                <dd className="font-display text-[1.05rem] leading-[1.58] text-[var(--ink-muted)] m-0">
                  {row.detail}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        <section aria-labelledby="about-platforms-heading" className="mt-10">
          <h2
            id="about-platforms-heading"
            className="font-mono-tech text-[0.7rem] tracking-[0.08em] text-[var(--ink-faint)] font-normal mb-2"
          >
            Where to get Sone
          </h2>

          <div>
            <div className="grid grid-cols-1 sm:grid-cols-[100px_1fr_auto] gap-y-1 gap-x-3 py-2.5 border-b border-[var(--rule)]/50 items-baseline">
              <span className="font-mono-tech text-xs text-[var(--ink)]">
                Web
              </span>
              <span className="font-display text-[1.02rem] leading-[1.5] text-[var(--ink-muted)]">
                Runs in any browser and works offline
              </span>
              <a
                href="/"
                onClick={(e) => handleSpaNavigation(e, '/', onNavigate)}
                className="font-mono-tech text-xs text-[var(--accent)] underline underline-offset-4 hover:text-[var(--ink)] transition-colors"
              >
                sone.audio
              </a>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-[100px_1fr_auto] gap-y-1 gap-x-3 py-2.5 border-b border-[var(--rule)]/50 items-baseline">
              <span className="font-mono-tech text-xs text-[var(--ink)]">
                macOS
              </span>
              <span className="font-display text-[1.02rem] leading-[1.5] text-[var(--ink-muted)]">
                Native Swift desktop app with menu-bar controls and call
                auto-pause
              </span>
              <a
                href="https://github.com/sm0ol/sone/releases"
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono-tech text-xs text-[var(--accent)] underline underline-offset-4 hover:text-[var(--ink)] transition-colors"
              >
                Download DMG
              </a>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-[100px_1fr_auto] gap-y-1 gap-x-3 py-2.5 border-b border-[var(--rule)]/50 items-baseline">
              <span className="font-mono-tech text-xs text-[var(--ink)]">
                iOS
              </span>
              <span className="font-display text-[1.02rem] leading-[1.5] text-[var(--ink-muted)]">
                Native app with Lock Screen Live Activities and widgets
              </span>
              <span className="font-mono-tech text-xs text-[var(--ink-muted)]">
                App Store (soon)
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-[100px_1fr_auto] gap-y-1 gap-x-3 py-2.5 border-b border-[var(--rule)]/50 items-baseline">
              <span className="font-mono-tech text-xs text-[var(--ink)]">
                YouTube
              </span>
              <span className="font-display text-[1.02rem] leading-[1.5] text-[var(--ink-muted)]">
                Multi-hour sessions on @hearsone without mid-roll ads
              </span>
              <a
                href="https://www.youtube.com/@hearsone"
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono-tech text-xs text-[var(--accent)] underline underline-offset-4 hover:text-[var(--ink)] transition-colors"
              >
                Watch
              </a>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-[100px_1fr_auto] gap-y-1 gap-x-3 py-2.5 border-b border-[var(--rule)]/50 items-baseline">
              <span className="font-mono-tech text-xs text-[var(--ink)]">
                Notion embed
              </span>
              <span className="font-display text-[1.02rem] leading-[1.5] text-[var(--ink-muted)]">
                Compact cotton-paper player for study dashboards
              </span>
              <a
                href="/embed"
                onClick={(e) => handleSpaNavigation(e, '/embed', onNavigate)}
                className="font-mono-tech text-xs text-[var(--accent)] underline underline-offset-4 hover:text-[var(--ink)] transition-colors"
              >
                sone.audio/embed
              </a>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-[100px_1fr_auto] gap-y-1 gap-x-3 py-2.5 border-b border-[var(--rule)]/50 items-baseline">
              <span className="font-mono-tech text-xs text-[var(--ink)]">
                Source
              </span>
              <span className="font-display text-[1.02rem] leading-[1.5] text-[var(--ink-muted)]">
                MIT-licensed code on GitHub
              </span>
              <a
                href="https://github.com/sm0ol/sone"
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono-tech text-xs text-[var(--accent)] underline underline-offset-4 hover:text-[var(--ink)] transition-colors"
              >
                GitHub
              </a>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-[100px_1fr_auto] gap-y-1 gap-x-3 py-2.5 items-baseline">
              <span className="font-mono-tech text-xs text-[var(--ink)]">
                Pressings
              </span>
              <span className="font-display text-[1.02rem] leading-[1.5] text-[var(--ink-muted)]">
                Open call for CC0 ambient and lo-fi tracks
              </span>
              <a
                href="mailto:pressings@sone.audio"
                className="font-mono-tech text-xs text-[var(--accent)] underline underline-offset-4 hover:text-[var(--ink)] transition-colors"
              >
                pressings@sone.audio
              </a>
            </div>
          </div>
        </section>

        <section aria-labelledby="about-presets-heading" className="mt-10">
          <h2
            id="about-presets-heading"
            className="font-mono-tech text-[0.7rem] tracking-[0.08em] text-[var(--ink-faint)] font-normal mb-3"
          >
            Instant presets
          </h2>

          <nav
            aria-label="Instant presets"
            className="flex flex-wrap gap-x-5 gap-y-2.5 font-mono-tech text-xs"
          >
            {SEO_ROUTES.map((route) => (
              <a
                key={route.slug}
                href={route.slug}
                onClick={(e) => handleSpaNavigation(e, route.slug, onNavigate)}
                className="text-[var(--ink)] underline decoration-[var(--rule)] underline-offset-4 hover:text-[var(--accent)] hover:decoration-[var(--accent)] transition-colors"
              >
                {route.shortLabel}
              </a>
            ))}
          </nav>
        </section>

        <section aria-labelledby="about-faq-heading" className="mt-10">
          <h2
            id="about-faq-heading"
            className="font-mono-tech text-[0.7rem] tracking-[0.08em] text-[var(--ink-faint)] font-normal mb-2"
          >
            Questions
          </h2>

          <div>
            {ABOUT_FAQ.map((entry, index) => (
              <details
                key={entry.question}
                open={index === 0}
                className="group border-b border-[var(--rule)]/50 last:border-b-0 py-3"
              >
                <summary className="list-none [&::-webkit-details-marker]:hidden cursor-pointer flex items-baseline justify-between gap-4 select-none">
                  <span className="font-display text-[1.1rem] leading-snug text-[var(--ink)] group-hover:text-[var(--accent)] transition-colors">
                    {entry.question}
                  </span>
                  <span
                    aria-hidden="true"
                    className="font-mono-tech text-xs text-[var(--ink-faint)] shrink-0 group-open:hidden"
                  >
                    +
                  </span>
                  <span
                    aria-hidden="true"
                    className="font-mono-tech text-xs text-[var(--ink-faint)] shrink-0 hidden group-open:inline"
                  >
                    {'\u2212'}
                  </span>
                </summary>

                <p className="font-display text-[1.03rem] leading-[1.6] text-[var(--ink-muted)] mt-2 mb-0">
                  {entry.answer}
                </p>

                {entry.codeSnippet ? (
                  <div className="bg-[var(--paper-deep)]/60 border border-[var(--rule)] px-3 py-2 mt-2.5 flex items-center justify-between gap-3">
                    <code className="font-mono-tech text-xs text-[var(--ink)] break-all">
                      {entry.codeSnippet}
                    </code>
                    <button
                      type="button"
                      onClick={() => handleCopySnippet(entry.codeSnippet!)}
                      className="appearance-none bg-transparent border-0 p-0 cursor-pointer shrink-0 font-mono-tech text-xs text-[var(--accent)] underline underline-offset-4 hover:text-[var(--ink)] transition-colors"
                    >
                      {copiedSnippet === entry.codeSnippet ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                ) : null}
              </details>
            ))}
          </div>
        </section>

        <footer className="mt-12 pt-6">
          <TaperedRule />
          <div className="pt-4 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 font-mono-tech text-xs">
            <a
              href="mailto:hello@sone.audio"
              className="text-[var(--ink-faint)] hover:text-[var(--ink)] underline-offset-4 hover:underline transition-colors"
            >
              hello@sone.audio
            </a>
            <a
              href="/"
              onClick={(e) => handleSpaNavigation(e, '/', onNavigate)}
              className="text-[var(--accent)] underline underline-offset-4 hover:text-[var(--ink)] transition-colors"
            >
              Back to player
            </a>
          </div>
        </footer>
      </article>
    </main>
  );
}
