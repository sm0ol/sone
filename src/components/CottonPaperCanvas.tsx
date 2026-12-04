import { useEffect } from 'react';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generateCottonPaperDataUrl(): string | null {
  const size = 420;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const rand = mulberry32(20260412);

  // Base cotton writing paper (#F1EDE4 -> 241, 237, 228)
  const imageData = ctx.createImageData(size, size);
  const data = imageData.data;

  for (let i = 0; i < data.length; i += 4) {
    const grain = (rand() - 0.5) * 14;
    const warmShift = (rand() - 0.5) * 3;
    data[i] = Math.max(0, Math.min(255, Math.round(241 + grain + warmShift)));
    data[i + 1] = Math.max(0, Math.min(255, Math.round(237 + grain)));
    data[i + 2] = Math.max(0, Math.min(255, Math.round(228 + grain - warmShift)));
    data[i + 3] = 255;
  }
  ctx.putImageData(imageData, 0, 0);

  // ~680 wrapped curved cotton & linen fibers for seamless tiling
  ctx.lineCap = 'round';
  for (let i = 0; i < 680; i++) {
    const x0 = rand() * size;
    const y0 = rand() * size;
    const length = 8 + rand() * 26;
    const angle = rand() * Math.PI * 2;
    const bend = (rand() - 0.5) * 10;

    const x1 = x0 + Math.cos(angle) * length;
    const y1 = y0 + Math.sin(angle) * length;
    const cx = (x0 + x1) * 0.5 - Math.sin(angle) * bend;
    const cy = (y0 + y1) * 0.5 + Math.cos(angle) * bend;

    const isLightLinen = rand() > 0.48;
    const alpha = isLightLinen ? 0.08 + rand() * 0.1 : 0.04 + rand() * 0.07;
    ctx.strokeStyle = isLightLinen
      ? `rgba(250, 247, 240, ${alpha.toFixed(3)})`
      : `rgba(176, 166, 148, ${alpha.toFixed(3)})`;
    ctx.lineWidth = 0.5 + rand() * 0.65;

    // Draw wrapped across tile borders for invisible seams
    for (let ox = -size; ox <= size; ox += size) {
      for (let oy = -size; oy <= size; oy += size) {
        if (
          x0 + ox < -40 ||
          x0 + ox > size + 40 ||
          y0 + oy < -40 ||
          y0 + oy > size + 40
        ) {
          continue;
        }
        ctx.beginPath();
        ctx.moveTo(x0 + ox, y0 + oy);
        ctx.quadraticCurveTo(cx + ox, cy + oy, x1 + ox, y1 + oy);
        ctx.stroke();
      }
    }
  }

  // ~85 subtle organic pulp flecks
  for (let i = 0; i < 85; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 0.45 + rand() * 0.9;
    const alpha = 0.05 + rand() * 0.08;
    ctx.fillStyle = `rgba(118, 108, 92, ${alpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  return canvas.toDataURL('image/png');
}

export function CottonPaperCanvas() {
  useEffect(() => {
    const dataUrl = generateCottonPaperDataUrl();
    if (!dataUrl) return;

    const prevImage = document.body.style.backgroundImage;
    const prevRepeat = document.body.style.backgroundRepeat;
    const prevSize = document.body.style.backgroundSize;

    document.body.style.backgroundImage = `url(${dataUrl})`;
    document.body.style.backgroundRepeat = 'repeat';
    document.body.style.backgroundSize = '420px 420px';

    return () => {
      document.body.style.backgroundImage = prevImage;
      document.body.style.backgroundRepeat = prevRepeat;
      document.body.style.backgroundSize = prevSize;
    };
  }, []);

  return (
    <svg
      width="0"
      height="0"
      className="pointer-events-none absolute"
      aria-hidden="true"
    >
      <defs>
        <filter id="ink-bleed" x="-5%" y="-5%" width="110%" height="110%">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.04"
            numOctaves="2"
            seed="7"
            result="noise"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="noise"
            scale="0.55"
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>
        <filter id="ink-rule" x="-2%" y="-50%" width="104%" height="200%">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.025"
            numOctaves="2"
            seed="13"
            result="noise"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="noise"
            scale="0.9"
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>
        <filter id="ink-smudge" x="-40%" y="-8%" width="180%" height="116%">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.065 0.032"
            numOctaves="3"
            seed="29"
            result="smudgeNoise"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="smudgeNoise"
            scale="2.1"
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>
      </defs>
    </svg>
  );
}

export function VerticalInkSmudgeDivider({
  seedVariant = 0,
}: {
  seedVariant?: 0 | 1;
}) {
  const offset = seedVariant === 0 ? 0 : 0.4;
  return (
    <div
      className="flex items-center justify-center h-full select-none pointer-events-none"
      data-ink-smudge-divider="true"
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 14 48"
        className="ink-multiply h-12 w-3.5 overflow-visible"
      >
        <g filter="url(#ink-smudge)">
          {/* Soft outer graphite / charcoal halo tapering to 0 at top & bottom */}
          <path
            d={`M ${7 + offset} 2 C ${9.4 + offset} 12, ${9.2 - offset} 36, ${7 - offset} 46 C ${4.8 - offset} 36, ${4.6 + offset} 12, ${7 + offset} 2 Z`}
            fill="#262420"
            fillOpacity="0.11"
          />
          {/* Mid-density dry lead body */}
          <path
            d={`M ${7 - offset * 0.5} 5 C ${8.3 + offset} 16, ${8.1 - offset} 32, ${7 + offset * 0.5} 43 C ${5.9 - offset} 32, ${5.8 + offset} 16, ${7 - offset * 0.5} 5 Z`}
            fill="#262420"
            fillOpacity="0.21"
          />
          {/* Fine uneven carbon core stroke */}
          <path
            d={`M ${7} 8 C ${7.5 + offset} 18, ${6.5 - offset} 30, ${7} 40 C ${6.6} 30, ${7.4} 18, ${7} 8 Z`}
            fill="#262420"
            fillOpacity="0.34"
          />
          {/* Subtle graphite paper-tooth dust flecks */}
          <circle cx={5.4 + offset} cy="15" r="0.6" fill="#262420" fillOpacity="0.24" />
          <circle cx={8.6 - offset} cy="24" r="0.55" fill="#262420" fillOpacity="0.22" />
          <circle cx={5.9 - offset} cy="33" r="0.5" fill="#262420" fillOpacity="0.18" />
        </g>
      </svg>
    </div>
  );
}

export function TaperedRule({ className = '' }: { className?: string }) {
  return <div className={`tapered-rule ${className}`} role="separator" />;
}

export function ChapterRule({ className = '' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 800 6"
      preserveAspectRatio="none"
      className={`svg-chapter-rule ${className}`}
      aria-hidden="true"
    >
      <line
        x1="0"
        y1="3"
        x2="800"
        y2="3"
        stroke="#262420"
        strokeOpacity="0.24"
        strokeWidth="1"
        filter="url(#ink-rule)"
      />
    </svg>
  );
}
