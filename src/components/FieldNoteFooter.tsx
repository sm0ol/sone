import type { MouseEvent } from 'react';
import { SEO_ROUTES, type SeoRouteDef } from '../routes/seoRoutes';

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

export function FieldNoteFooter({ route, onNavigate }: FieldNoteFooterProps) {
  return (
    <section
      aria-label={route.heading}
      className="relative z-10 w-full max-w-[780px] mx-auto px-5 sm:px-8 pt-10 pb-16"
    >
      <div className="max-w-[580px] mx-auto">
        <div className="flex items-baseline justify-between gap-4 font-mono-tech text-[0.7rem] tracking-[0.08em] text-[var(--ink-faint)] mb-2.5">
          <span>Field note</span>
          <span>{`sone.audio${route.slug}`}</span>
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

        <nav
          aria-label="Presets and about"
          className="flex flex-wrap gap-x-4 gap-y-2 mt-5 font-mono-tech text-xs"
        >
          {SEO_ROUTES.map((item) => {
            const isActive = item.slug === route.slug;
            return (
              <a
                key={item.slug}
                href={item.slug}
                aria-current={isActive ? 'page' : undefined}
                onClick={(e) => handleSpaNavigation(e, item.slug, onNavigate)}
                className={
                  isActive
                    ? 'text-[var(--accent)] underline decoration-[var(--accent)] underline-offset-4 transition-colors'
                    : 'text-[var(--ink-muted)] hover:text-[var(--ink)] underline-offset-4 hover:underline transition-colors'
                }
              >
                {item.shortLabel}
              </a>
            );
          })}

          <a
            href="/about"
            onClick={(e) => handleSpaNavigation(e, '/about', onNavigate)}
            className="text-[var(--ink-muted)] hover:text-[var(--ink)] underline-offset-4 hover:underline transition-colors"
          >
            About Sone
          </a>
        </nav>
      </div>
    </section>
  );
}
