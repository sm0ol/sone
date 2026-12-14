import type { AtmosphereKey } from '../../types/audio';

/**
 * Custom hand-drawn 28x28 Acoustic Print line-art SVG icon for all 10 procedural textures.
 */
export function AtmosphereIcon({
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
