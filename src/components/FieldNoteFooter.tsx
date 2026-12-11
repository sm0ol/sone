import type { MouseEvent } from 'react';
import { SEO_ROUTES, type SeoRouteDef } from '../routes/seoRoutes';
import { TaperedRule } from './CottonPaperCanvas';

export interface FieldNoteFooterProps {
  route: SeoRouteDef;
  onNavigate: (path: string) => void;
}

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

function selectRelatedRoutes(current: SeoRouteDef): SeoRouteDef[] {
  const idx = SEO_ROUTES.findIndex((r) => r.slug === current.slug);
  const others = SEO_ROUTES.filter((r) => r.slug !== current.slug);
  if (idx < 0 || others.length <= 4) return others.slice(0, 4);
  const picked: SeoRouteDef[] = [];
  for (let offset = 1; offset <= 4; offset += 1) {
    picked.push(others[(idx + offset - 1) % others.length]);
  }
  return picked;
}

export function FieldNoteFooter({ route, onNavigate }: FieldNoteFooterProps) {
  const related = selectRelatedRoutes(route);

  return (
    <section
      aria-label={route.heading}
      className="relative z-10 w-full max-w-[780px] mx-auto px-5 sm:px-8 pt-6 pb-16"
    >
      <div className="max-w-[580px] mx-auto">
        <TaperedRule className="mb-8" />

        <div className="font-mono-tech text-xs tracking-[0.08em] text-[var(--ink-faint)] mb-2.5">
          <span>Field note</span>
        </div>

        <h2 className="font-display text-[1.55rem] font-normal text-[var(--ink)] leading-snug mb-3 mt-0 ink-multiply">
          {route.heading}
        </h2>

        {route.paragraphs.map((paragraph, index) => (
          <p
            key={index}
            className="font-display text-[1.02rem] leading-[1.6] text-[var(--ink-muted)] mb-3"
          >
            {paragraph}
          </p>
        ))}

        {route.faq.length > 0 ? (
          <div className="mt-6">
            {route.faq.map((entry) => (
              <details
                key={entry.question}
                className="group border-b border-[var(--rule)] py-3"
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
              </details>
            ))}
          </div>
        ) : null}

        <nav
          aria-label="Related soundscapes"
          className="flex flex-wrap gap-x-5 gap-y-2.5 mt-8 font-mono-tech text-xs"
        >
          {related.map((item) => (
            <a
              key={item.slug}
              href={item.slug}
              onClick={(e) => handleSpaNavigation(e, item.slug, onNavigate)}
              className="text-[var(--ink-muted)] hover:text-[var(--ink)] underline-offset-4 hover:underline transition-colors"
            >
              {item.shortLabel}
            </a>
          ))}

          <a
            href="/about"
            onClick={(e) => handleSpaNavigation(e, '/about', onNavigate)}
            className="text-[var(--accent)] hover:text-[var(--ink)] underline underline-offset-4 transition-colors"
          >
            All soundscapes &amp; About
          </a>
        </nav>
      </div>
    </section>
  );
}
