import { useRef, useState } from 'react';
import {
  BarChart3,
  Bookmark,
  Check,
  Copy,
  Database,
  Download,
  HardDrive,
  Play,
  Plus,
  ShieldCheck,
  Smartphone,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Button } from '@ui-sdk/react/button';
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@ui-sdk/react/dialog';
import {
  Meter,
  MeterIndicator,
  MeterLabel,
  MeterTrack,
  MeterValue,
} from '@ui-sdk/react/meter';
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs';
import type { StorageStatus, WeeklyStats } from '../hooks/usePersistence';
import { encodeMixToHash } from '../storage/durability';
import {
  type AudioMixConfig,
  type MentalMode,
  type SavedPreset,
  getBinauralBand,
} from '../types/audio';

interface VaultDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentConfig: AudioMixConfig;
  presets: SavedPreset[];
  onLoadPreset: (config: AudioMixConfig) => void;
  onSavePreset: (
    name: string,
    config: AudioMixConfig,
    favorite?: boolean,
  ) => Promise<SavedPreset>;
  onToggleFavorite: (id: string) => Promise<void>;
  onDeletePreset: (id: string) => Promise<void>;
  stats: WeeklyStats;
  storageStatus: StorageStatus;
  onRequestPersistence: () => Promise<boolean>;
  onExportJson: () => Promise<string>;
  onImportJson: (raw: string) => Promise<{ presets: number; sessions: number }>;
  onNotify?: (message: string) => void;
}

type VaultTab = 'presets' | 'stats' | 'storage';

const MODE_LABELS: Record<MentalMode, string> = {
  focus: 'Focus',
  'adhd-beta': 'ADHD Beta',
  'adhd-gamma': 'ADHD Gamma',
  relax: 'Relax',
};

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatSessionDate(timestamp: number): string {
  const date = new Date(timestamp);
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function VaultDialog({
  open,
  onOpenChange,
  currentConfig,
  presets,
  onLoadPreset,
  onSavePreset,
  onToggleFavorite,
  onDeletePreset,
  stats,
  storageStatus,
  onRequestPersistence,
  onExportJson,
  onImportJson,
  onNotify,
}: VaultDialogProps) {
  const [activeTab, setActiveTab] = useState<VaultTab>('presets');
  const [presetName, setPresetName] = useState('');
  const [saveAsFavorite, setSaveAsFavorite] = useState(true);
  const [saving, setSaving] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [backupMessage, setBackupMessage] = useState<{
    kind: 'ok' | 'error';
    text: string;
  } | null>(null);
  const [persisting, setPersisting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleSavePreset = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = presetName.trim();
    if (!trimmed) return;
    setSaving(true);
    try {
      await onSavePreset(trimmed, currentConfig, saveAsFavorite);
      setPresetName('');
      onNotify?.(`Saved "${trimmed}" to Library`);
    } finally {
      setSaving(false);
    }
  };

  const handleCopyPresetUrl = async (preset: SavedPreset) => {
    const hash = encodeMixToHash(preset.config);
    const url = `${window.location.origin}${window.location.pathname}${hash}`;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      window.location.hash = hash;
    }
    setCopiedId(preset.id);
    onNotify?.(`Copied link for "${preset.name}"`);
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === preset.id ? null : prev));
    }, 2000);
  };

  const handleExport = async () => {
    try {
      const json = await onExportJson();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const day = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `sone-backup-${day}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setBackupMessage({
        kind: 'ok',
        text: 'Exported JSON backup of saved mixes and focus ledger.',
      });
    } catch {
      setBackupMessage({
        kind: 'error',
        text: 'Could not export backup file.',
      });
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const result = await onImportJson(text);
      setBackupMessage({
        kind: 'ok',
        text: `Imported ${result.presets} mix${result.presets === 1 ? '' : 'es'} and ${result.sessions} session${result.sessions === 1 ? '' : 's'}.`,
      });
    } catch (err) {
      setBackupMessage({
        kind: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Invalid Sone JSON backup file.',
      });
    }
  };

  const handleRequestPersist = async () => {
    setPersisting(true);
    try {
      const granted = await onRequestPersistence();
      setBackupMessage({
        kind: granted ? 'ok' : 'error',
        text: granted
          ? 'Persistent IndexedDB storage granted by browser.'
          : 'Browser kept standard storage. Installing Sone as a PWA improves durability.',
      });
    } finally {
      setPersisting(false);
    }
  };

  const totalModeMinutes = Math.max(
    1,
    stats.byMode.focus +
      stats.byMode['adhd-beta'] +
      stats.byMode['adhd-gamma'] +
      stats.byMode.relax,
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogBackdrop />
      <DialogContent aria-label="Sone Library">
        {/* Paper-Sheet Dialog Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[var(--rule)] px-6 py-4">
          <div className="flex flex-col gap-0.5">
            <DialogTitle className="ink-multiply font-display text-2xl font-normal text-[var(--ink)] leading-tight">
              Library
            </DialogTitle>
            <DialogDescription className="font-mono-tech text-xs text-[var(--ink-muted)] mt-0">
              Local IndexedDB presets, focus ledger, and offline backups.
            </DialogDescription>
          </div>
          <DialogClose
            aria-label="Close library"
            className="h-8 w-8 px-0 border-[var(--rule)] hover:border-[var(--ink)]"
          >
            <X className="h-4 w-4" />
          </DialogClose>
        </div>

        {/* Tabs */}
        <Tabs<VaultTab>
          value={activeTab}
          onValueChange={(next) => {
            if (next) setActiveTab(next);
          }}
          className="flex flex-col"
        >
          <TabsList className="px-6 bg-[var(--paper)]">
            <TabsTab value="presets">
              <Bookmark className="h-3.5 w-3.5" />
              Saved Mixes ({presets.length})
            </TabsTab>
            <TabsTab value="stats">
              <BarChart3 className="h-3.5 w-3.5" />
              Focus Ledger
            </TabsTab>
            <TabsTab value="storage">
              <Database className="h-3.5 w-3.5" />
              Storage &amp; Backup
            </TabsTab>
          </TabsList>

          {/* TAB 1: Saved Mixes & Favorites */}
          <TabsPanel value="presets" className="px-6 py-5 flex flex-col gap-5">
            <form
              onSubmit={(e) => {
                void handleSavePreset(e);
              }}
              className="paper-well p-3 flex flex-col sm:flex-row gap-2.5"
            >
              <input
                type="text"
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
                placeholder="Name current mix (e.g. Morning 14 Hz Velvet)"
                maxLength={80}
                className="flex-1 rounded-[2px] border border-[var(--rule)] bg-[var(--paper-elevated)] px-3 py-1.5 font-mono-tech text-xs text-[var(--ink)] placeholder:text-[var(--ink-faint)] focus:border-[var(--ink)] focus:outline-none"
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSaveAsFavorite((prev) => !prev)}
                  aria-label="Star new mix as favorite"
                  aria-pressed={saveAsFavorite}
                  className={`flex h-8 w-8 items-center justify-center rounded-[2px] border transition-colors cursor-pointer ${
                    saveAsFavorite
                      ? 'border-[var(--accent)] bg-[var(--accent-wash)] text-[var(--accent)]'
                      : 'border-[var(--rule)] bg-[var(--paper-elevated)] text-[var(--ink-faint)]'
                  }`}
                >
                  <Star
                    className={`h-3.5 w-3.5 ${saveAsFavorite ? 'fill-current' : ''}`}
                  />
                </button>
                <Button
                  type="submit"
                  disabled={!presetName.trim() || saving}
                  className="h-8 px-3 text-xs gap-1.5 border-[var(--accent)] bg-[var(--accent)] text-[var(--paper)] hover:bg-[var(--accent)] hover:border-[var(--accent)]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Save Mix
                </Button>
              </div>
            </form>

            <div className="flex flex-col gap-2 max-h-[21rem] overflow-y-auto pr-1">
              {presets.length === 0 ? (
                <div className="border border-dashed border-[var(--rule)] rounded-[2px] p-8 text-center font-mono-tech text-xs text-[var(--ink-faint)]">
                  No saved mixes yet. Dial in a soundscape and save it here.
                </div>
              ) : (
                presets.map((preset) => {
                  const band = getBinauralBand(preset.config.binaural.beatHz);
                  const modeLabel = MODE_LABELS[preset.config.mode];
                  const isCopied = copiedId === preset.id;

                  return (
                    <div
                      key={preset.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-[2px] border border-[var(--rule)] bg-[var(--paper)] px-3.5 py-3 hover:border-[var(--ink-muted)] transition-colors"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <button
                          type="button"
                          onClick={() => {
                            void onToggleFavorite(preset.id);
                          }}
                          aria-label={
                            preset.favorite
                              ? `Remove ${preset.name} from favorites`
                              : `Favorite ${preset.name}`
                          }
                          className={`mt-1 shrink-0 bg-transparent border-0 p-0 cursor-pointer transition-colors ${
                            preset.favorite
                              ? 'text-[var(--accent)]'
                              : 'text-[var(--ink-faint)] hover:text-[var(--ink)]'
                          }`}
                        >
                          <Star
                            className={`h-3.5 w-3.5 ${
                              preset.favorite ? 'fill-current' : ''
                            }`}
                          />
                        </button>

                        <div className="flex flex-col gap-1 min-w-0">
                          <span className="font-display text-lg leading-tight text-[var(--ink)] truncate">
                            {preset.name}
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5 font-mono-tech text-[0.65rem] text-[var(--ink-muted)]">
                            <span className="rounded-[2px] px-1.5 py-0.5 border border-[var(--accent)]/40 bg-[var(--accent-wash)] text-[var(--accent)]">
                              {modeLabel}
                            </span>
                            <span className="rounded-[2px] border border-[var(--rule)] px-1.5 py-0.5">
                              {preset.config.binaural.enabled
                                ? `${preset.config.binaural.beatHz} Hz ${band.label}`
                                : 'Binaural Off'}
                            </span>
                            <span className="rounded-[2px] border border-[var(--rule)] px-1.5 py-0.5 uppercase">
                              {preset.config.music.source}
                            </span>
                            {preset.config.neural.enabled ? (
                              <span className="rounded-[2px] border border-[var(--rule)] px-1.5 py-0.5">
                                NEL {Math.round(preset.config.neural.depth * 100)}%
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                        <Button
                          onClick={() => {
                            onLoadPreset(preset.config);
                            onOpenChange(false);
                          }}
                          className="h-7 px-2.5 text-xs gap-1.5 border-[var(--accent)] text-[var(--accent)] hover:bg-[var(--accent-wash)] hover:border-[var(--accent)]"
                        >
                          <Play className="h-3 w-3 fill-current" />
                          Load
                        </Button>
                        <Button
                          onClick={() => {
                            void handleCopyPresetUrl(preset);
                          }}
                          aria-label={`Copy shareable URL for ${preset.name}`}
                          className="h-7 px-2 text-xs gap-1"
                        >
                          {isCopied ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-[var(--accent)]" />
                              <span className="text-[var(--accent)]">Copied</span>
                            </>
                          ) : (
                            <Copy className="h-3.5 w-3.5 text-[var(--ink-muted)]" />
                          )}
                        </Button>
                        <Button
                          onClick={() => {
                            void onDeletePreset(preset.id);
                          }}
                          aria-label={`Delete ${preset.name}`}
                          className="h-7 w-7 px-0 text-[var(--ink-muted)] hover:text-[var(--rust)] hover:border-[var(--rust)] hover:bg-[var(--rust-wash)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </TabsPanel>

          {/* TAB 2: Focus Ledger (Stats + Ledger Table) */}
          <TabsPanel value="stats" className="px-6 py-5 flex flex-col gap-5">
            <div className="grid grid-cols-2 sm:grid-cols-4 border border-[var(--rule)] rounded-[2px] divide-y sm:divide-y-0 sm:divide-x divide-[var(--rule)] bg-[var(--paper)]">
              <div className="p-3.5 flex flex-col gap-0.5">
                <span className="font-mono-tech text-[0.65rem] uppercase tracking-[0.1em] text-[var(--ink-faint)]">
                  Today
                </span>
                <span className="font-mono-tech text-xl font-bold text-[var(--ink)]">
                  {stats.todayMinutes}m
                </span>
              </div>

              <div className="p-3.5 flex flex-col gap-0.5">
                <span className="font-mono-tech text-[0.65rem] uppercase tracking-[0.1em] text-[var(--ink-faint)]">
                  7-Day Total
                </span>
                <span className="font-mono-tech text-xl font-bold text-[var(--ink)]">
                  {stats.weekMinutes}m
                </span>
              </div>

              <div className="p-3.5 flex flex-col gap-0.5">
                <span className="font-mono-tech text-[0.65rem] uppercase tracking-[0.1em] text-[var(--ink-faint)]">
                  Streak
                </span>
                <span className="font-mono-tech text-xl font-bold text-[var(--accent)]">
                  {stats.streakDays}d
                </span>
              </div>

              <div className="p-3.5 flex flex-col gap-0.5">
                <span className="font-mono-tech text-[0.65rem] uppercase tracking-[0.1em] text-[var(--ink-faint)]">
                  Sessions
                </span>
                <span className="font-mono-tech text-xl font-bold text-[var(--ink)]">
                  {stats.totalSessions}
                </span>
              </div>
            </div>

            {/* 7-Day Mode Distribution */}
            <div className="paper-well p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <span className="font-mono-tech text-[0.6875rem] uppercase tracking-[0.1em] text-[var(--ink-muted)]">
                  7-Day Mode Distribution
                </span>
                <span className="font-mono-tech text-[0.65rem] uppercase text-[var(--ink-faint)]">
                  Minutes
                </span>
              </div>

              <div className="flex flex-col gap-2.5">
                {(Object.keys(MODE_LABELS) as MentalMode[]).map((m) => {
                  const mins = stats.byMode[m];
                  const pct = Math.round((mins / totalModeMinutes) * 100);
                  return (
                    <Meter key={m} value={pct} min={0} max={100}>
                      <MeterLabel className="font-display text-base text-[var(--ink)]">
                        {MODE_LABELS[m]}
                      </MeterLabel>
                      <MeterValue className="font-mono-tech text-xs text-[var(--ink-muted)]">
                        {mins} min
                      </MeterValue>
                      <MeterTrack>
                        <MeterIndicator />
                      </MeterTrack>
                    </Meter>
                  );
                })}
              </div>
            </div>

            {/* Ledger-Style Session History Table */}
            <div className="flex flex-col gap-2">
              <span className="font-mono-tech text-[0.6875rem] uppercase tracking-[0.1em] text-[var(--ink-muted)]">
                Session Ledger
              </span>
              {stats.recentSessions.length === 0 ? (
                <div className="border-t border-b border-[var(--ink)] py-6 text-center font-mono-tech text-xs text-[var(--ink-faint)]">
                  Complete a session timer block to record entries in your ledger.
                </div>
              ) : (
                <div className="max-h-48 overflow-y-auto">
                  <table className="w-full border-collapse text-left">
                    <thead>
                      <tr className="border-t border-b border-[var(--ink)] font-mono-tech text-[0.6875rem] uppercase tracking-[0.08em] text-[var(--ink-muted)]">
                        <th className="py-2 pr-3 font-normal">Mode</th>
                        <th className="py-2 px-3 font-normal">Profile</th>
                        <th className="py-2 px-3 font-normal text-right">
                          Duration
                        </th>
                        <th className="py-2 pl-3 font-normal text-right">
                          Recorded
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--rule)]">
                      {stats.recentSessions.map((session, index) => {
                        const mins = Math.max(
                          1,
                          Math.round(session.durationSec / 60),
                        );
                        return (
                          <tr
                            key={session.id ?? `${session.startedAt}-${index}`}
                          >
                            <td className="py-2 pr-3 font-display text-base text-[var(--ink)]">
                              {MODE_LABELS[session.mode]}
                            </td>
                            <td className="py-2 px-3 font-mono-tech text-xs text-[var(--ink-muted)]">
                              {session.binauralHz > 0
                                ? `${session.binauralHz} Hz`
                                : 'Binaural Off'}{' '}
                              / {session.source}
                            </td>
                            <td className="py-2 px-3 font-mono-tech text-xs font-bold text-[var(--ink)] text-right">
                              {mins} min
                            </td>
                            <td className="py-2 pl-3 font-mono-tech text-xs text-[var(--ink-faint)] text-right whitespace-nowrap">
                              {formatSessionDate(session.startedAt)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </TabsPanel>

          {/* TAB 3: Storage & Backup */}
          <TabsPanel value="storage" className="px-6 py-5 flex flex-col gap-4">
            <div className="paper-well p-4 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <HardDrive className="h-4 w-4 text-[var(--accent)]" />
                  <span className="font-display text-lg text-[var(--ink)]">
                    IndexedDB Durability
                  </span>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-[2px] px-2 py-0.5 font-mono-tech text-[0.6875rem] uppercase tracking-[0.08em] border ${
                    storageStatus.persisted
                      ? 'border-[var(--accent)] bg-[var(--accent-wash)] text-[var(--accent)]'
                      : 'border-[var(--rule)] bg-[var(--paper-elevated)] text-[var(--ink-muted)]'
                  }`}
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  {storageStatus.persisted ? 'Persisted' : 'Standard'}
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 font-mono-tech text-xs text-[var(--ink-muted)]">
                <span>
                  Local usage:{' '}
                  <strong className="text-[var(--ink)]">
                    {formatBytes(storageStatus.usageBytes)}
                  </strong>
                  {storageStatus.quotaBytes > 0
                    ? ` of ${formatBytes(storageStatus.quotaBytes)}`
                    : ''}
                </span>
                <span>
                  Runtime:{' '}
                  <strong className="text-[var(--ink)]">
                    {storageStatus.isStandalonePwa
                      ? 'Installed PWA'
                      : 'Browser Tab'}
                  </strong>
                </span>
              </div>

              {!storageStatus.persisted ? (
                <Button
                  onClick={() => {
                    void handleRequestPersist();
                  }}
                  disabled={persisting}
                  className="self-start h-8 px-3 text-xs gap-1.5 border-[var(--accent)] text-[var(--accent)] hover:bg-[var(--accent-wash)] hover:border-[var(--accent)]"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  {persisting ? 'Requesting...' : 'Request Persistent Storage'}
                </Button>
              ) : null}
            </div>

            {!storageStatus.isStandalonePwa ? (
              <div className="rounded-[2px] border border-[var(--rule)] bg-[var(--paper)] p-3.5 flex items-start gap-3">
                <Smartphone className="h-4 w-4 text-[var(--ink-muted)] shrink-0 mt-0.5" />
                <div className="flex flex-col gap-0.5 text-xs">
                  <span className="font-bold text-[var(--ink)]">
                    Safari and iOS Durability Note
                  </span>
                  <p className="text-[var(--ink-muted)] leading-relaxed m-0">
                    Safari can evict browser-tab IndexedDB after 7 days of
                    inactivity. Install Sone via{' '}
                    <strong className="text-[var(--ink)]">
                      Add to Dock / Home Screen
                    </strong>{' '}
                    for permanent offline storage.
                  </p>
                </div>
              </div>
            ) : null}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Button
                onClick={() => {
                  void handleExport();
                }}
                className="h-9 px-4 text-xs gap-2"
              >
                <Download className="h-3.5 w-3.5 text-[var(--accent)]" />
                Export JSON Backup
              </Button>

              <Button
                onClick={() => fileInputRef.current?.click()}
                className="h-9 px-4 text-xs gap-2"
              >
                <Upload className="h-3.5 w-3.5 text-[var(--ink-muted)]" />
                Import JSON Backup
              </Button>

              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                onChange={(e) => {
                  void handleImportFile(e);
                }}
                className="hidden"
                aria-label="Import Sone JSON backup file"
              />
            </div>

            {backupMessage ? (
              <div
                role="status"
                className={`rounded-[2px] px-3.5 py-2.5 font-mono-tech text-xs border ${
                  backupMessage.kind === 'ok'
                    ? 'border-[var(--accent)] bg-[var(--accent-wash)] text-[var(--accent)]'
                    : 'border-[var(--rust)] bg-[var(--rust-wash)] text-[var(--rust)]'
                }`}
              >
                {backupMessage.text}
              </div>
            ) : null}
          </TabsPanel>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
