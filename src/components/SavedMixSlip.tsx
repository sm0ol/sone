import { useMemo, useState } from 'react';
import { Star, Trash2 } from 'lucide-react';
import { MODE_META, type SavedPreset } from '../types/audio';
import { describeMix, mixImpression } from '../lighting/mixIdentity';

interface SavedMixSlipProps {
  preset: SavedPreset;
  onLoad: () => void;
  onFavorite: () => void;
  onDelete: () => Promise<void>;
}

export function SavedMixSlip({ preset, onLoad, onFavorite, onDelete }: SavedMixSlipProps) {
  const [confirming, setConfirming] = useState(false);
  const { name, config, favorite } = preset;
  const [line, echo] = useMemo(() => mixImpression(config), [config]);
  const date = new Date(preset.createdAt).toLocaleDateString(undefined, {
    day: 'numeric', month: 'short', year: 'numeric',
  });

  return (
    <li className="flex items-center gap-1 border-b border-[var(--rule)] py-1.5">
      <button type="button" onClick={onLoad} aria-label={`Load ${name}, ${describeMix(config)}`}
        className="group flex flex-1 min-w-0 items-center gap-3 sm:gap-5 text-left bg-transparent border-0 p-0 py-2 cursor-pointer">
        <span className="flex flex-col items-center w-[23%] max-w-28 shrink-0 text-[var(--accent)]">
          <svg viewBox="0 0 160 88" className="w-full ink-multiply" aria-hidden="true"
            fill="none" stroke="currentColor" strokeLinejoin="round">
            <path d={echo} strokeWidth="1.8" opacity="0.46" />
            <path d={line} strokeWidth="2.7" />
          </svg>
          <span className="font-mono-tech text-[11px] uppercase tracking-[0.12em] group-hover:underline underline-offset-4">Load</span>
        </span>
        <span className="min-w-0 flex flex-col gap-1">
          <span className="font-display text-[21px] text-[var(--ink)] leading-tight [overflow-wrap:anywhere] group-hover:text-[var(--accent)]">{name}</span>
          <span className="font-display italic text-[15px] leading-tight text-[var(--ink-muted)]">{describeMix(config)}</span>
          <span className="flex flex-wrap gap-x-3 font-mono-tech uppercase tracking-[0.08em] text-[11px] text-[var(--ink-faint)]">
            <span>{MODE_META[config.mode].name}</span><span>{date}</span>
          </span>
        </span>
      </button>
      <div className="flex flex-col shrink-0">
        {confirming ? (
          <>
            <button type="button" onClick={() => void onDelete()} aria-label={`Confirm deletion of ${name}`}
              className="h-11 text-[var(--vermilion)] bg-transparent border-0 font-mono-tech text-xs cursor-pointer">Delete</button>
            <button type="button" onClick={() => setConfirming(false)}
              className="h-11 text-[var(--ink)] bg-transparent border-0 font-mono-tech text-xs cursor-pointer">Cancel</button>
          </>
        ) : (
          <>
            <button type="button" onClick={onFavorite} aria-pressed={favorite}
              aria-label={`${favorite ? 'Unfavorite' : 'Favorite'} ${name}`}
              className={`grid place-items-center h-11 w-11 bg-transparent border-0 cursor-pointer ${favorite ? 'text-[var(--accent)]' : 'text-[var(--ink-faint)] hover:text-[var(--ink)]'}`}>
              <Star className={`h-4 w-4 -rotate-12 ${favorite ? 'fill-current' : ''}`} aria-hidden="true" />
            </button>
            <button type="button" onClick={() => setConfirming(true)} aria-label={`Delete ${name}`}
              className="grid place-items-center h-11 w-11 bg-transparent border-0 cursor-pointer text-[var(--ink-faint)] hover:text-[var(--vermilion)]">
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </>
        )}
      </div>
    </li>
  );
}
