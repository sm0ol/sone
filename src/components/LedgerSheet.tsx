import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Play, X } from 'lucide-react';
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@ui-sdk/react/dialog';
import type { SkyBucket, WeeklyStats } from '../hooks/usePersistence';
import { MODE_META, type AudioMixConfig, type FocusSessionRecord, type MentalMode } from '../types/audio';
import { TaperedRule } from './CottonPaperCanvas';
import { describeMix } from '../lighting/mixIdentity';
import { decodeMixFromHash } from '../storage/durability';
import { InkStamp } from './InkStamp';

interface LedgerSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  stats: WeeklyStats;
  onListenAgain: (config: AudioMixConfig, name?: string) => void;
  inlinePage?: boolean;
  standardBuildSec?: number;
  standardBuildGoalSec?: number;
  standardChainCount?: number;
}

const MODE_ORDER: readonly MentalMode[] = [
  'pure',
  'relax',
  'focus',
  'adhd-beta',
  'adhd-gamma',
];

const SKY_ORDER: readonly SkyBucket[] = [
  'Dawn',
  'Daylight',
  'Golden',
  'Moonlit',
];

const SPECIMEN_SEALS: readonly {
  id: string;
  seed: number;
  mode: FocusSessionRecord['mode'];
  durationSec: number;
  timerMode: 'countdown' | 'pomodoro' | 'infinite';
  cycleNumber: number;
  subtitle: string;
  waveSignature: number[];
}[] = [
  {
    id: 'specimen-standard-01',
    seed: 410821,
    mode: 'focus',
    durationSec: 1500,
    timerMode: 'countdown',
    cycleNumber: 1,
    subtitle: '25m Standard',
    waveSignature: [
      0.04, 0.34, 0.62, 0.78, 0.68, 0.36, -0.05, -0.44, -0.71, -0.76, -0.54,
      -0.16, 0.28, 0.64, 0.82, 0.74, 0.42, -0.04, -0.46, -0.73, -0.68, -0.42,
      -0.12, 0.06,
    ],
  },
  {
    id: 'specimen-pomo-02',
    seed: 892347,
    mode: 'adhd-beta',
    durationSec: 1500,
    timerMode: 'pomodoro',
    cycleNumber: 2,
    subtitle: '25m Pomodoro',
    waveSignature: [
      -0.08, 0.48, 0.88, 0.56, -0.18, -0.76, -0.84, -0.28, 0.46, 0.91, 0.68,
      -0.06, -0.72, -0.89, -0.36, 0.38, 0.85, 0.62, -0.14, -0.74, -0.81, -0.32,
      0.24, 0.08,
    ],
  },
  {
    id: 'specimen-deep-03',
    seed: 635194,
    mode: 'pure',
    durationSec: 5400,
    timerMode: 'infinite',
    cycleNumber: 3,
    subtitle: '90m Tier III',
    waveSignature: [
      0.08, 0.28, 0.44, 0.38, 0.14, -0.18, -0.42, -0.36, -0.08, 0.26, 0.48,
      0.42, 0.12, -0.22, -0.44, -0.32, -0.04, 0.28, 0.46, 0.34, 0.08, -0.18,
      -0.24, -0.04,
    ],
  },
];

function formatDurationCompact(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  if (safe < 60) return `${safe}m`;
  const hrs = Math.floor(safe / 60);
  const rem = safe % 60;
  return rem === 0 ? `${hrs}h` : `${hrs}h ${rem}m`;
}

function formatShortDate(timestamp: number): string {
  const date = new Date(timestamp);
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

function formatLedgerTimestamp(timestamp: number): string {
  const date = new Date(timestamp);
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function deriveFallbackSeed(session: FocusSessionRecord, index: number): number {
  if (typeof session.stampSeed === 'number' && Number.isFinite(session.stampSeed)) {
    return session.stampSeed >>> 0;
  }
  const base = (session.endedAt || session.startedAt || 1) ^ ((index + 1) * 2654435761);
  return (base >>> 0) || 1;
}

function sealKind(session: FocusSessionRecord) {
  return session.timerMode === 'pomodoro' ? 'Pomodoro'
    : session.timerMode === 'infinite' ? 'Continuous' : 'Standard';
}

interface SealSelection {
  session: FocusSessionRecord;
  seed: number;
  ordinal: number;
}

export function SealDetail({
  selection: { session, seed, ordinal }, onBack, onListenAgain, backLabel,
}: {
  selection: SealSelection;
  onBack: () => void;
  onListenAgain: LedgerSheetProps['onListenAgain'];
  backLabel: string;
}) {
  const mix = session.mixHash ? decodeMixFromHash(session.mixHash) : null;
  const mode = MODE_META[session.mode].name;
  const title = session.mixName || mode;
  const date = new Date(session.endedAt).toLocaleString(undefined, {
    day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit',
  });
  const oldSource = session.mode === 'pure' ? 'Atmosphere only'
    : { hybrid: 'Ambient and lo-fi', ambient: 'Ambient', lofi: 'Lo-fi' }[session.source];
  return (
    <section aria-label={`Seal ${ordinal}, ${title}`} className="flex flex-col gap-5">
      <button type="button" autoFocus onClick={onBack}
        className="inline-flex items-center gap-2 self-start min-h-10 font-mono-tech text-xs text-[var(--ink-muted)] border-0 bg-transparent cursor-pointer hover:text-[var(--ink)]">
        <ArrowLeft size={15} aria-hidden="true" /> Back to {backLabel}
      </button>
      <div className="flex flex-col items-center text-center gap-3 pb-2">
        <InkStamp seed={seed} waveSignature={session.waveSignature} mode={session.mode}
          durationSec={session.durationSec} timerMode={session.timerMode} cycleNumber={ordinal} size={114} />
        <span className="font-mono-tech text-xs uppercase tracking-[0.1em] text-[var(--ink-muted)]">
          {sealKind(session)} · {formatDurationCompact(session.durationSec / 60)}{session.mixName ? ` · ${mode}` : ''}
        </span>
        <h3 className="m-0 font-display font-normal text-[30px] leading-tight max-w-full [overflow-wrap:anywhere]">{title}</h3>
        <p className="m-0 max-w-sm font-display italic text-lg leading-snug text-[var(--ink-muted)]">
          {mix ? describeMix(mix, true) : oldSource + (session.binauralHz ? `, ${session.binauralHz} Hz` : '')}
        </p>
        <span className="font-mono-tech text-xs text-[var(--ink-muted)]">Sealed {date}</span>
      </div>
      <TaperedRule />
      <div className="flex flex-col items-center gap-3 text-center">
        {mix ? (
          <>
            <button type="button" onClick={() => onListenAgain(mix, session.mixName)}
              className="sone-tactile inline-flex gap-2.5 items-center min-h-12 px-6 rounded-[2px] bg-[var(--accent)] text-[var(--paper)] border-0 cursor-pointer font-display text-xl">
              <Play size={15} fill="currentColor" aria-hidden="true" /> Listen again
            </button>
            <p className="m-0 font-display italic text-[15px] leading-snug text-[var(--ink-muted)] max-w-xs">
              Hear the mix as it was when sealed, at your current volume.
              {mix.mode !== 'pure' && mix.music.volume > 0 ? ' The music plays anew each time.' : ''}
            </p>
          </>
        ) : (
          <p className="m-0 font-display italic text-[16px] text-[var(--ink-muted)]">
            This seal has no saved mix. New seals will keep their mix for replay.
          </p>
        )}
      </div>
    </section>
  );
}

/**
 * Flat Acoustic Print v2 Session Ledger & Quiet Listening Archive.
 * - Forest-pine circular Standard seals (Tier I -> II -> III as sessions build up)
 * - Vermilion-rust square Hanko Pomodoro seals
 * - Quiet all-time listening archive tucked underneath the ledger
 */
export function LedgerSheet({
  open,
  onOpenChange,
  stats,
  onListenAgain,
  inlinePage = false,
  standardBuildSec = 0,
  standardBuildGoalSec = 1500,
  standardChainCount = 0,
}: LedgerSheetProps) {
  const [ledgerTab, setLedgerTab] = useState<'seals' | 'log'>('seals');
  const [pages, setPages] = useState(1);
  const [selected, setSelected] = useState<SealSelection | null>(null);
  const returnTo = useRef<string | null>(null);

  useEffect(() => {
    if (!open) {
      returnTo.current = null;
      setSelected(null);
    } else if (!selected && returnTo.current) {
      const button = document.getElementById(returnTo.current);
      button?.focus();
      returnTo.current = null;
    }
  }, [open, selected]);

  const completed = stats.completedSessions;
  const totalCompleted = completed.length;
  const isSpecimenMode = totalCompleted === 0;
  const pageSize = ledgerTab === 'seals' ? 24 : 12;
  const visibleRows = completed.slice(0, pageSize * pages);

  function openSeal(session: FocusSessionRecord, index: number, button: HTMLButtonElement) {
    returnTo.current = button.id;
    setSelected({
      session, seed: deriveFallbackSeed(session, index),
      ordinal: session.cycleNumber ?? totalCompleted - index,
    });
  }

  const buildProgress = Math.max(
    0,
    Math.min(1, standardBuildSec / Math.max(1, standardBuildGoalSec)),
  );
  const buildMins = Math.floor(standardBuildSec / 60);
  const buildGoalMins = Math.max(1, Math.round(standardBuildGoalSec / 60));
  const nextTierLabel =
    standardChainCount >= 2
      ? 'Tier III'
      : standardChainCount === 1
        ? 'Tier II'
        : 'Tier I';

  const maxModeMinutes = Math.max(
    1,
    ...MODE_ORDER.map((m) => stats.allTimeByModeMin[m] ?? 0),
  );
  const totalSkyMinutes = SKY_ORDER.reduce(
    (sum, k) => sum + (stats.allTimeBySkyMin[k] ?? 0),
    0,
  );

  const ledgerBody = selected ? (
    <SealDetail selection={selected} onBack={() => setSelected(null)}
      backLabel={ledgerTab} onListenAgain={onListenAgain} />
  ) : (
    <>
      {/* Quiet 3-Metric Hairline Summary Strip */}
      <div className="grid grid-cols-3 border border-[var(--rule)] rounded-[2px] divide-x divide-[var(--rule)] bg-[var(--paper-elevated)]/70">
        <div className="p-3.5 flex flex-col gap-0.5">
          <span className="font-mono-tech text-xs uppercase tracking-[0.1em] text-[var(--ink-faint)]">
            Today
          </span>
          <span className="font-mono-tech text-lg font-bold text-[var(--ink)]">
            {formatDurationCompact(stats.todayMinutes)}
          </span>
        </div>

        <div className="p-3.5 flex flex-col gap-0.5">
          <span className="font-mono-tech text-xs uppercase tracking-[0.1em] text-[var(--ink-faint)]">
            7 Days
          </span>
          <span className="font-mono-tech text-lg font-bold text-[var(--ink)]">
            {formatDurationCompact(stats.weekMinutes)}
          </span>
        </div>

        <div className="p-3.5 flex flex-col gap-0.5">
          <span className="font-mono-tech text-xs uppercase tracking-[0.1em] text-[var(--ink-faint)]">
            Seals
          </span>
          <div className="flex items-baseline gap-2 flex-wrap">
            <span className="font-mono-tech text-lg font-bold text-[var(--accent)]">
              {totalCompleted}
            </span>
            {stats.streakDays > 0 ? (
              <span className="font-mono-tech text-xs text-[var(--ink-muted)]">
                {stats.streakDays}d streak
              </span>
            ) : null}
          </div>
        </div>
      </div>

      {/* Live Standard Seal Build-Up Progress (forest-pine open-ended listening charge) */}
      {standardBuildSec > 0 ? (
        <div className="rounded-[2px] border border-[var(--rule)] bg-[var(--paper-elevated)]/55 px-3.5 py-2.5 flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-2 font-mono-tech text-xs">
            <span className="text-[var(--accent)]">
              Building Standard Seal ({nextTierLabel})
            </span>
            <span className="text-[var(--ink-muted)]">
              {buildMins}m / {buildGoalMins}m
            </span>
          </div>
          <div className="relative h-[3px] w-full bg-[var(--rule)] overflow-hidden">
            <div
              className="absolute inset-y-0 left-0 bg-[var(--accent)] transition-[width] duration-500 ease-out"
              style={{ width: `${(buildProgress * 100).toFixed(1)}%` }}
            />
          </div>
        </div>
      ) : null}

      {/* Collected Acoustic Seals Gallery / Session Log (or Specimen Preview when 0 real sessions) */}
      <section aria-label="Collected Acoustic Seals" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono-tech text-xs uppercase tracking-[0.1em] text-[var(--ink-muted)]">
            {isSpecimenMode
              ? 'Specimen Seals'
              : ledgerTab === 'seals'
                ? 'Collected Acoustic Seals'
                : 'Session Log'}
          </span>

          {isSpecimenMode ? (
            <span className="font-display italic text-[13px] text-[var(--ink-faint)]">
              Pine for focus blocks, vermilion for Pomodoros
            </span>
          ) : (
            <div className="flex items-center gap-3">
              <div className="hidden sm:flex items-baseline gap-2.5 font-mono-tech text-xs">
                {stats.completedStandard > 0 ? (
                  <span className="text-[var(--accent)]">
                    {stats.completedStandard} Standard
                  </span>
                ) : null}
                {stats.completedPomodoros > 0 ? (
                  <span className="text-[var(--vermilion)]">
                    {stats.completedPomodoros}{' '}
                    {stats.completedPomodoros === 1 ? 'Pomodoro' : 'Pomodoros'}
                  </span>
                ) : null}
              </div>
              <div
                role="tablist"
                aria-label="Ledger View"
                className="inline-flex items-center rounded-[2px] border border-[var(--rule)] overflow-hidden"
              >
                {(['seals', 'log'] as const).map((tab) => {
                  const active = ledgerTab === tab;
                  return (
                    <button
                      key={tab}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setLedgerTab(tab)}
                      className={`appearance-none px-2.5 py-1 border-0 font-mono-tech text-xs uppercase tracking-[0.08em] cursor-pointer transition-colors ${
                        active
                          ? 'bg-[var(--accent)] text-[var(--paper)] font-bold'
                          : 'bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]'
                      }`}
                    >
                      {tab === 'seals' ? 'Seals' : 'Log'}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {isSpecimenMode ? (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {SPECIMEN_SEALS.map((specimen) => {
                const isPomodoro = specimen.timerMode === 'pomodoro';
                return (
                  <div
                    key={specimen.id}
                    className="rounded-[2px] border border-dashed border-[var(--rule)] bg-[var(--paper-elevated)]/55 px-3 py-4 flex flex-col items-center text-center gap-2.5"
                  >
                    <InkStamp
                      seed={specimen.seed}
                      waveSignature={specimen.waveSignature}
                      mode={specimen.mode}
                      durationSec={specimen.durationSec}
                      timerMode={specimen.timerMode}
                      cycleNumber={specimen.cycleNumber}
                      size={54}
                    />
                    <div className="flex flex-col items-center gap-0.5 min-w-0 w-full">
                      <span className="font-display text-base leading-tight text-[var(--ink)]">
                        {MODE_META[specimen.mode].name}
                      </span>
                      <span
                        className={`font-mono-tech text-xs ${
                          isPomodoro
                            ? 'text-[var(--vermilion)]'
                            : 'text-[var(--accent)]'
                        }`}
                      >
                        {specimen.subtitle}
                      </span>
                      <span className="font-mono-tech text-xs text-[var(--ink-faint)]">
                        Specimen {String(specimen.cycleNumber).padStart(2, '0')}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="m-0 border-t border-b border-[var(--rule)] py-4 text-center font-display italic text-[14px] text-[var(--ink-muted)] leading-relaxed">
              Every 25 minutes of open listening presses a pine seal (Tier I to Tier III). Every completed Pomodoro presses a vermilion seal etched with that session&apos;s wave.
            </p>
          </>
        ) : ledgerTab === 'seals' ? (
          <div className="grid grid-cols-3 sm:grid-cols-4 gap-3">
            {visibleRows.map((session, idx) => {
              const mins = Math.max(1, Math.round(session.durationSec / 60));
              const seed = deriveFallbackSeed(session, idx);
              const ordinal = session.cycleNumber ?? totalCompleted - idx;
              const isPomodoro = session.timerMode === 'pomodoro';
              return (
                <button
                  type="button"
                  id={`seal-${session.id ?? idx}`}
                  onClick={(event) => openSeal(session, idx, event.currentTarget)}
                  aria-label={`Open ${session.mixName || MODE_META[session.mode].name} seal, ${mins} minutes, ${formatLedgerTimestamp(session.endedAt)}`}
                  key={session.id ?? `${session.endedAt}-${idx}`}
                  className="min-w-0 cursor-pointer hover:border-[var(--accent)] rounded-[2px] border border-[var(--rule)] bg-[var(--paper-elevated)]/55 px-2.5 py-3 flex flex-col items-center text-center gap-2"
                >
                  <InkStamp
                    seed={seed}
                    waveSignature={session.waveSignature}
                    mode={session.mode}
                    durationSec={session.durationSec}
                    timerMode={session.timerMode}
                    cycleNumber={ordinal}
                    size={54}
                  />
                  <span className="flex flex-col items-center gap-0.5 min-w-0 w-full">
                    <span className="font-display text-base leading-tight text-[var(--ink)] truncate max-w-full">
                      {session.mixName || MODE_META[session.mode].name}
                    </span>
                    <span
                      className={`font-mono-tech text-xs ${
                        isPomodoro
                          ? 'text-[var(--vermilion)]'
                          : 'text-[var(--accent)]'
                      }`}
                    >
                      {session.mixName ? `${MODE_META[session.mode].name} · ` : ''}{mins}m
                    </span>
                    <span className="font-mono-tech text-xs text-[var(--ink-faint)]">
                      {formatShortDate(session.endedAt || session.startedAt)}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-t border-b border-[var(--ink)] font-mono-tech text-xs uppercase tracking-[0.08em] text-[var(--ink-muted)]">
                    <th className="py-2 pr-3 font-normal">Mode</th>
                    <th className="py-2 px-3 font-normal">Seal</th>
                    <th className="py-2 px-3 font-normal text-right">Duration</th>
                    <th className="py-2 pl-3 font-normal text-right">Recorded</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--rule)]">
                  {visibleRows.map((session, idx) => {
                    const mins = Math.max(1, Math.round(session.durationSec / 60));
                    const isPomodoro = session.timerMode === 'pomodoro';
                    return (
                      <tr className="relative hover:bg-[var(--rule)]/20" key={session.id ?? `row-${session.endedAt}-${idx}`}>
                        <td className="py-2 pr-3 font-display text-base text-[var(--ink)]">
                          <button type="button" id={`entry-${session.id ?? idx}`}
                            onClick={(event) => openSeal(session, idx, event.currentTarget)}
                            aria-label={`Open ${session.mixName || MODE_META[session.mode].name} session, ${formatLedgerTimestamp(session.endedAt)}`}
                            className="cursor-pointer border-0 bg-transparent text-[var(--accent)] px-0 py-1 underline underline-offset-4 after:absolute after:inset-0">
                            {MODE_META[session.mode].name}
                          </button>
                        </td>
                        <td className="py-2 px-3 font-mono-tech text-xs">
                          <span
                            className={
                              isPomodoro
                                ? 'text-[var(--vermilion)]'
                                : 'text-[var(--accent)]'
                            }
                          >
                            {sealKind(session)}
                          </span>
                        </td>
                        <td className="py-2 px-3 font-mono-tech text-xs font-bold text-[var(--ink)] text-right">
                          {mins} min
                        </td>
                        <td className="py-2 pl-3 font-mono-tech text-xs text-[var(--ink-faint)] text-right whitespace-nowrap">
                          {formatLedgerTimestamp(
                            session.endedAt || session.startedAt,
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
        {visibleRows.length < totalCompleted && (
          <button type="button" onClick={() => setPages(n => n + 1)}
            className="self-center min-h-11 bg-transparent border-0 font-mono-tech text-xs text-[var(--ink-muted)] hover:text-[var(--ink)] underline underline-offset-4 cursor-pointer">
            Show older {ledgerTab === 'seals' ? 'seals' : 'entries'} ({visibleRows.length} of {totalCompleted})
          </button>
        )}
      </section>

      {/* Quiet Listening Archive & Lifetime Statistics (shown once user has listening history) */}
      {stats.allTimeMinutes > 0 ? (
        <>
          <TaperedRule />

          <section aria-label="Listening Archive Statistics" className="flex flex-col gap-4">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono-tech text-xs uppercase tracking-[0.08em] text-[var(--ink-muted)]">
                Listening Archive
              </span>
              <span className="font-mono-tech text-xs text-[var(--ink-faint)]">
                All-time on this device
              </span>
            </div>

            {/* 4-Cell Hairline Metric Ledger */}
            <div className="grid grid-cols-2 sm:grid-cols-4 border border-[var(--rule)] rounded-[2px] bg-[var(--paper-elevated)]/55">
              <div className="p-3 flex flex-col gap-0.5 border-b sm:border-b-0 border-r border-[var(--rule)]">
                <span className="font-mono-tech text-xs uppercase tracking-[0.09em] text-[var(--ink-faint)]">
                  Total Listened
                </span>
                <span className="font-mono-tech text-sm font-bold text-[var(--ink)]">
                  {formatDurationCompact(stats.allTimeMinutes)}
                </span>
              </div>

              <div className="p-3 flex flex-col gap-0.5 border-b sm:border-b-0 sm:border-r border-[var(--rule)]">
                <span className="font-mono-tech text-xs uppercase tracking-[0.09em] text-[var(--ink-faint)]">
                  Longest Stretch
                </span>
                <span className="font-mono-tech text-sm font-bold text-[var(--ink)]">
                  {formatDurationCompact(stats.longestSessionMinutes)}
                </span>
              </div>

              <div className="p-3 flex flex-col gap-0.5 border-r border-[var(--rule)]">
                <span className="font-mono-tech text-xs uppercase tracking-[0.09em] text-[var(--ink-faint)]">
                  Best Streak
                </span>
                <span className="font-mono-tech text-sm font-bold text-[var(--ink)]">
                  {stats.bestStreakDays} {stats.bestStreakDays === 1 ? 'day' : 'days'}
                </span>
              </div>

              <div className="p-3 flex flex-col gap-0.5">
                <span className="font-mono-tech text-xs uppercase tracking-[0.09em] text-[var(--ink-faint)]">
                  Active Days
                </span>
                <span className="font-mono-tech text-sm font-bold text-[var(--ink)]">
                  {stats.activeDaysCount}
                  {stats.stretchesCount > 0 ? (
                    <span className="font-normal text-xs text-[var(--ink-faint)] ml-1.5">
                      ({stats.stretchesCount} plays)
                    </span>
                  ) : null}
                </span>
              </div>
            </div>

            {/* Mode Listening Breakdown */}
            <div className="flex flex-col gap-2">
              <span className="font-mono-tech text-xs uppercase tracking-[0.1em] text-[var(--ink-faint)]">
                Time by Mode
              </span>
              <div className="flex flex-col gap-2">
                {MODE_ORDER.map((modeId) => {
                  const mins = stats.allTimeByModeMin[modeId] ?? 0;
                  const pct = mins > 0 ? Math.max(4, (mins / maxModeMinutes) * 100) : 0;
                  return (
                    <div
                      key={modeId}
                      className="grid grid-cols-[62px_1fr_52px] items-center gap-3 font-mono-tech text-xs"
                    >
                      <span className="font-display text-[15px] leading-none text-[var(--ink)]">
                        {MODE_META[modeId].name}
                      </span>
                      <div className="h-[3px] w-full bg-[var(--rule)] overflow-hidden">
                        <div
                          className="h-full bg-[var(--accent)] transition-[width] duration-300"
                          style={{ width: `${pct.toFixed(1)}%` }}
                        />
                      </div>
                      <span className="text-right text-xs text-[var(--ink-muted)]">
                        {formatDurationCompact(mins)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Circadian Sky Breakdown */}
            <div className="flex flex-col gap-2">
              <span className="font-mono-tech text-xs uppercase tracking-[0.1em] text-[var(--ink-faint)]">
                Time by Sky
              </span>
              <div className="grid grid-cols-4 border border-[var(--rule)] rounded-[2px] divide-x divide-[var(--rule)] bg-[var(--paper-elevated)]/45">
                {SKY_ORDER.map((sky) => {
                  const mins = stats.allTimeBySkyMin[sky] ?? 0;
                  const share =
                    totalSkyMinutes > 0
                      ? Math.round((mins / totalSkyMinutes) * 100)
                      : 0;
                  return (
                    <div
                      key={sky}
                      className="px-2 py-2.5 flex flex-col items-center text-center gap-0.5"
                    >
                      <span className="font-mono-tech text-xs text-[var(--ink-faint)]">
                        {sky}
                      </span>
                      <span className="font-mono-tech text-xs font-bold text-[var(--ink)]">
                        {formatDurationCompact(mins)}
                      </span>
                      {share > 0 ? (
                        <span className="font-mono-tech text-[0.6rem] text-[var(--ink-faint)]">
                          {share}%
                        </span>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        </>
      ) : null}
    </>
  );

  if (inlinePage) {
    if (!open) return null;
    return (
      <main
        aria-label="Session Ledger"
        className="w-full max-w-2xl mx-auto flex-1 px-4 pt-3 pb-44 flex flex-col gap-6 text-[var(--ink)]"
      >
        <header className="flex flex-col gap-1 border-b border-[var(--rule)] pb-3">
          <h2 className="ink-multiply font-display text-[26px] font-normal text-[var(--ink)] leading-none m-0">
            Session Ledger
          </h2>
          <p className="font-display italic text-[14px] text-[var(--ink-muted)] m-0">
            {isSpecimenMode ? 'Collected acoustic seals and listening archive.' : 'Open a seal to revisit its session.'}
          </p>
        </header>

        {ledgerBody}
      </main>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogBackdrop />
      <DialogContent
        aria-label="Session Ledger"
        className="!bg-[var(--paper-elevated)] !border-[var(--ink)] !shadow-none max-w-[40rem]"
      >
        {/* Sheet Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[var(--rule)] px-6 py-4">
          <div className="flex flex-col gap-0.5">
            <DialogTitle className="ink-multiply font-display text-[24px] font-normal text-[var(--ink)] leading-tight m-0">
              Session Ledger
            </DialogTitle>
            <DialogDescription className="font-display italic text-[14px] text-[var(--ink-muted)] mt-0">
              {isSpecimenMode ? 'Collected acoustic seals and listening archive.' : 'Open a seal to revisit its session.'}
            </DialogDescription>
          </div>
          <DialogClose
            aria-label="Close session ledger"
            className="appearance-none h-8 w-8 px-0 border-[var(--rule)] hover:border-[var(--ink)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </DialogClose>
        </div>

        <div className="px-6 py-5 flex flex-col gap-6 max-h-[78vh] overflow-y-auto">
          {ledgerBody}
        </div>
      </DialogContent>
    </Dialog>
  );
}
