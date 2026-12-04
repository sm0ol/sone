import { X } from 'lucide-react';
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@ui-sdk/react/dialog';
import type { WeeklyStats } from '../hooks/usePersistence';
import { MODE_META, type FocusSessionRecord } from '../types/audio';
import { InkStamp } from './InkStamp';

interface LedgerSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  stats: WeeklyStats;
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

/**
 * Flat Acoustic Print v2 Session Ledger modal.
 * Showcases each completed session's unique wave-etched Hanko seal alongside
 * a vintage hairline Ledger Table. Zero drop shadows, zero pure black/white.
 */
export function LedgerSheet({ open, onOpenChange, stats }: LedgerSheetProps) {
  const completed = stats.completedSessions;
  const totalCompleted = completed.length;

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
            <DialogDescription className="font-mono-tech text-xs text-[var(--ink-muted)] mt-0">
              Collected acoustic wave seals pressed from completed focus blocks.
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
          {/* Quiet 3-Metric Hairline Summary Strip */}
          <div className="grid grid-cols-3 border border-[var(--rule)] rounded-[2px] divide-x divide-[var(--rule)] bg-[var(--paper)]">
            <div className="p-3.5 flex flex-col gap-0.5">
              <span className="font-mono-tech text-[0.65rem] uppercase tracking-[0.1em] text-[var(--ink-faint)]">
                Today
              </span>
              <span className="font-mono-tech text-lg font-bold text-[var(--ink)]">
                {stats.todayMinutes} min
              </span>
            </div>

            <div className="p-3.5 flex flex-col gap-0.5">
              <span className="font-mono-tech text-[0.65rem] uppercase tracking-[0.1em] text-[var(--ink-faint)]">
                7 Days
              </span>
              <span className="font-mono-tech text-lg font-bold text-[var(--ink)]">
                {stats.weekMinutes} min
              </span>
            </div>

            <div className="p-3.5 flex flex-col gap-0.5">
              <span className="font-mono-tech text-[0.65rem] uppercase tracking-[0.1em] text-[var(--ink-faint)]">
                Completed
              </span>
              <div className="flex items-baseline gap-2 flex-wrap">
                <span className="font-mono-tech text-lg font-bold text-[var(--accent)]">
                  {totalCompleted}
                </span>
                {stats.streakDays > 0 ? (
                  <span className="font-mono-tech text-[0.6875rem] text-[var(--ink-muted)]">
                    {stats.streakDays}d streak
                  </span>
                ) : null}
              </div>
            </div>
          </div>

          {/* Collected Acoustic Seals Gallery */}
          <section aria-label="Collected Acoustic Seals" className="flex flex-col gap-3">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono-tech text-[0.6875rem] uppercase tracking-[0.12em] text-[var(--ink-muted)]">
                Collected Acoustic Seals
              </span>
              {stats.completedPomodoros > 0 ? (
                <span className="font-mono-tech text-[0.65rem] text-[var(--rust)]">
                  {stats.completedPomodoros}{' '}
                  {stats.completedPomodoros === 1 ? 'Pomodoro' : 'Pomodoros'}
                </span>
              ) : null}
            </div>

            {completed.length === 0 ? (
              <div className="border border-dashed border-[var(--rule)] rounded-[2px] py-8 px-4 text-center font-mono-tech text-xs text-[var(--ink-faint)]">
                Finish a timed session to press your first wave-etched seal onto paper.
              </div>
            ) : (
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-3">
                {completed.map((session, idx) => {
                  const mins = Math.max(1, Math.round(session.durationSec / 60));
                  const seed = deriveFallbackSeed(session, idx);
                  const ordinal = session.cycleNumber ?? totalCompleted - idx;
                  return (
                    <div
                      key={session.id ?? `${session.endedAt}-${idx}`}
                      className="rounded-[2px] border border-[var(--rule)] bg-[var(--paper)] px-2.5 py-3 flex flex-col items-center text-center gap-2"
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
                      <div className="flex flex-col items-center gap-0.5 min-w-0 w-full">
                        <span className="font-display text-base leading-tight text-[var(--ink)] truncate max-w-full">
                          {MODE_META[session.mode].name}
                        </span>
                        <span className="font-mono-tech text-[0.65rem] text-[var(--ink-muted)]">
                          {mins}m
                        </span>
                        <span className="font-mono-tech text-[0.625rem] text-[var(--ink-faint)]">
                          {formatShortDate(session.endedAt || session.startedAt)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Vintage Ledger Table */}
          <section aria-label="Session History Table" className="flex flex-col gap-2">
            <span className="font-mono-tech text-[0.6875rem] uppercase tracking-[0.12em] text-[var(--ink-muted)]">
              Ledger Entries
            </span>

            {completed.length === 0 ? (
              <div className="border-t border-b border-[var(--ink)] py-5 text-center font-mono-tech text-xs text-[var(--ink-faint)]">
                No completed blocks recorded yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left">
                  <thead>
                    <tr className="border-t border-b border-[var(--ink)] font-mono-tech text-[0.6875rem] uppercase tracking-[0.08em] text-[var(--ink-muted)]">
                      <th className="py-2 pr-3 font-normal">Mode</th>
                      <th className="py-2 px-3 font-normal">Seal</th>
                      <th className="py-2 px-3 font-normal text-right">Duration</th>
                      <th className="py-2 pl-3 font-normal text-right">Recorded</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--rule)]">
                    {completed.map((session, idx) => {
                      const mins = Math.max(1, Math.round(session.durationSec / 60));
                      const isPomodoro = session.timerMode === 'pomodoro';
                      return (
                        <tr key={session.id ?? `row-${session.endedAt}-${idx}`}>
                          <td className="py-2 pr-3 font-display text-base text-[var(--ink)]">
                            {MODE_META[session.mode].name}
                          </td>
                          <td className="py-2 px-3 font-mono-tech text-xs">
                            <span
                              className={
                                isPomodoro
                                  ? 'text-[var(--rust)]'
                                  : 'text-[var(--accent)]'
                              }
                            >
                              {isPomodoro ? 'Pomodoro' : 'Countdown'}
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
            )}
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
