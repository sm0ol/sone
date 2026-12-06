import { useState, type FormEvent } from 'react';
import { Check, Copy, RefreshCw, X } from 'lucide-react';
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@ui-sdk/react/dialog';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';

interface SettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  inlinePage?: boolean;
  isIOSNative: boolean;
  isNative: boolean;
  notificationsSupported: boolean;
  notificationsDenied: boolean;
  notificationsEnabled: boolean;
  onToggleNotifications: () => void;
  liveActivitiesEnabled: boolean;
  onToggleLiveActivities: (enabled: boolean) => void;
  autoRelaxOnBreak: boolean;
  onToggleAutoRelax: (enabled: boolean) => void;
  use24HourClock: boolean;
  onToggleUse24HourClock: (enabled: boolean) => void;
  iCloudAvailable: boolean;
  syncPhrase: string | null;
  syncBusy: boolean;
  syncError: string | null;
  lastSyncedAt: number | null;
  onCreateSyncPhrase: () => Promise<void>;
  onConnectSyncPhrase: (rawPhrase: string) => Promise<void>;
  onDisconnectSyncPhrase: () => void;
  onManualSync: () => Promise<void>;
}

function formatSyncTime(timestamp: number | null): string | null {
  if (!timestamp) return null;
  const elapsedSec = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (elapsedSec < 45) return 'just now';
  if (elapsedSec < 3600) return `${Math.round(elapsedSec / 60)}m ago`;
  return new Date(timestamp).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
}

/**
 * Flat Acoustic Print v2 Settings sheet & native iOS inline page.
 * Quiet hairline-divided preference rows + iCloud & Zero-Account Sync Phrase.
 */
export function SettingsDialog({
  open,
  onOpenChange,
  inlinePage = false,
  isIOSNative,
  isNative,
  notificationsSupported,
  notificationsDenied,
  notificationsEnabled,
  onToggleNotifications,
  liveActivitiesEnabled,
  onToggleLiveActivities,
  autoRelaxOnBreak,
  onToggleAutoRelax,
  use24HourClock,
  onToggleUse24HourClock,
  iCloudAvailable,
  syncPhrase,
  syncBusy,
  syncError,
  lastSyncedAt,
  onCreateSyncPhrase,
  onConnectSyncPhrase,
  onDisconnectSyncPhrase,
  onManualSync,
}: SettingsDialogProps) {
  const [enteringPhrase, setEnteringPhrase] = useState(false);
  const [phraseInput, setPhraseInput] = useState('');
  const [copiedPhrase, setCopiedPhrase] = useState(false);

  const syncedLabel = formatSyncTime(lastSyncedAt);

  const handleCopyPhrase = async () => {
    if (!syncPhrase) return;
    try {
      await navigator.clipboard.writeText(syncPhrase);
      setCopiedPhrase(true);
      window.setTimeout(() => setCopiedPhrase(false), 1800);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  const handleSubmitPhrase = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = phraseInput.trim();
    if (trimmed.length < 8 || syncBusy) return;
    await onConnectSyncPhrase(trimmed);
    setPhraseInput('');
    setEnteringPhrase(false);
  };

  const preferenceRows = (
    <div className="divide-y divide-[var(--rule)]">
      {/* 1. Session Notifications */}
      {notificationsSupported ? (
        <div className="py-4 flex items-center justify-between gap-4">
          <div className="flex flex-col gap-1 min-w-0">
            <span className="font-mono-tech text-xs text-[var(--ink)]">
              Notifications
            </span>
            <span className="font-mono-tech text-[0.6875rem] leading-relaxed text-[var(--ink-faint)]">
              {notificationsDenied
                ? isIOSNative
                  ? 'Blocked in iOS Settings for Sone.'
                  : 'Blocked in browser notification settings.'
                : 'Alert when a timed session or Pomodoro phase ends.'}
            </span>
          </div>
          <Switch
            checked={notificationsEnabled}
            disabled={notificationsDenied}
            onCheckedChange={() => {
              onToggleNotifications();
            }}
            aria-label="Toggle session notifications"
            className="shrink-0"
          >
            <SwitchThumb />
          </Switch>
        </div>
      ) : null}

      {/* 2. iOS Live Activities (Lock Screen & Dynamic Island) */}
      {isIOSNative ? (
        <div className="py-4 flex items-center justify-between gap-4">
          <div className="flex flex-col gap-1 min-w-0">
            <span className="font-mono-tech text-xs text-[var(--ink)]">
              Live Activities
            </span>
            <span className="font-mono-tech text-[0.6875rem] leading-relaxed text-[var(--ink-faint)]">
              Show Sone on the Lock Screen and Dynamic Island while playing.
            </span>
          </div>
          <Switch
            checked={liveActivitiesEnabled}
            onCheckedChange={(checked) => {
              onToggleLiveActivities(checked);
            }}
            aria-label="Toggle Live Activities"
            className="shrink-0"
          >
            <SwitchThumb />
          </Switch>
        </div>
      ) : null}

      {/* 3. Auto-switch to Drift on Pomodoro breaks */}
      <div className="py-4 flex items-center justify-between gap-4">
        <div className="flex flex-col gap-1 min-w-0">
          <span className="font-mono-tech text-xs text-[var(--ink)]">
            Drift on Pomodoro breaks
          </span>
          <span className="font-mono-tech text-[0.6875rem] leading-relaxed text-[var(--ink-faint)]">
            Automatically soften the soundscape during Pomodoro breaks.
          </span>
        </div>
        <Switch
          checked={autoRelaxOnBreak}
          onCheckedChange={(checked) => {
            onToggleAutoRelax(checked);
          }}
          aria-label="Toggle Drift on Pomodoro breaks"
          className="shrink-0"
        >
          <SwitchThumb />
        </Switch>
      </div>

      {/* 4. 24-Hour Clock Format (defaults to 12-hour) */}
      <div className="py-4 flex items-center justify-between gap-4">
        <div className="flex flex-col gap-1 min-w-0">
          <span className="font-mono-tech text-xs text-[var(--ink)]">
            24-hour clock
          </span>
          <span className="font-mono-tech text-[0.6875rem] leading-relaxed text-[var(--ink-faint)]">
            Display circadian time in 24-hour format (20:30 instead of 8:30 PM).
          </span>
        </div>
        <Switch
          checked={use24HourClock}
          onCheckedChange={(checked) => {
            onToggleUse24HourClock(checked);
          }}
          aria-label="Toggle 24-hour clock format"
          className="shrink-0"
        >
          <SwitchThumb />
        </Switch>
      </div>
    </div>
  );

  const syncSection = (
    <div className="divide-y divide-[var(--rule)]">
      {/* Apple iCloud Sync (native iOS & macOS) */}
      {isNative ? (
        <div className="py-4 flex items-start justify-between gap-4">
          <div className="flex flex-col gap-1 min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-mono-tech text-xs text-[var(--ink)]">
                iCloud Sync
              </span>
              <span className="inline-flex items-center gap-1.5 font-mono-tech text-[0.65rem]">
                <span
                  aria-hidden="true"
                  className={`w-[5px] h-[5px] rounded-full ${
                    iCloudAvailable
                      ? 'bg-[var(--accent)]'
                      : 'bg-[var(--ink-faint)]/60'
                  }`}
                />
                <span
                  className={
                    iCloudAvailable
                      ? 'text-[var(--accent)]'
                      : 'text-[var(--ink-faint)]'
                  }
                >
                  {iCloudAvailable ? 'Active' : 'Local only'}
                </span>
              </span>
            </div>
            <span className="font-mono-tech text-[0.6875rem] leading-relaxed text-[var(--ink-faint)]">
              {iCloudAvailable
                ? 'Automatically syncs Seals, archive, presets, and settings across your Apple devices.'
                : isIOSNative
                  ? 'Sign in to iCloud in iOS Settings to enable automatic Apple sync.'
                  : 'Automatic iCloud sync activates in Apple-signed builds. Use Sync Phrase below to sync right now.'}
            </span>
          </div>
          {iCloudAvailable ? (
            <button
              type="button"
              disabled={syncBusy}
              onClick={() => {
                void onManualSync();
              }}
              aria-label="Sync iCloud now"
              className="sone-tactile appearance-none shrink-0 inline-flex items-center gap-1.5 h-7 px-2.5 rounded-[2px] border border-[var(--rule)] hover:border-[var(--ink)] bg-transparent font-mono-tech text-[0.6875rem] text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3 w-3 ${syncBusy ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Sync</span>
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Cross-Platform Zero-Account Encrypted Sync Phrase */}
      <div className="py-4 flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-mono-tech text-xs text-[var(--ink)]">
              Sync Phrase
            </span>
            {syncPhrase ? (
              <span className="font-mono-tech text-[0.65rem] text-[var(--accent)]">
                {syncBusy
                  ? 'Syncing...'
                  : syncedLabel
                    ? `Encrypted — ${syncedLabel}`
                    : 'Encrypted'}
              </span>
            ) : null}
          </div>
          <span className="font-mono-tech text-[0.6875rem] leading-relaxed text-[var(--ink-faint)]">
            End-to-end encrypted sync across Web, Mac, and iPhone with no account.
          </span>
        </div>

        {syncPhrase ? (
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2 rounded-[2px] border border-[var(--rule)] bg-[var(--paper)]/70 px-3 py-2">
              <code className="font-mono-tech text-xs text-[var(--ink)] tracking-[0.02em] select-all truncate">
                {syncPhrase}
              </code>
              <button
                type="button"
                onClick={() => {
                  void handleCopyPhrase();
                }}
                aria-label="Copy sync phrase"
                className="sone-tactile appearance-none shrink-0 inline-flex items-center gap-1 bg-transparent border-0 p-0 font-mono-tech text-[0.6875rem] text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
              >
                {copiedPhrase ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[var(--accent)]" />
                    <span className="text-[var(--accent)]">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>

            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                disabled={syncBusy}
                onClick={() => {
                  void onManualSync();
                }}
                className="sone-tactile appearance-none inline-flex items-center gap-1.5 h-7 px-2.5 rounded-[2px] border border-[var(--rule)] hover:border-[var(--ink)] bg-transparent font-mono-tech text-[0.6875rem] text-[var(--ink)] cursor-pointer disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3 w-3 ${syncBusy ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Sync now</span>
              </button>

              <button
                type="button"
                disabled={syncBusy}
                onClick={onDisconnectSyncPhrase}
                className="sone-tactile appearance-none bg-transparent border-0 p-0 font-mono-tech text-[0.6875rem] text-[var(--ink-faint)] hover:text-[var(--rust)] cursor-pointer underline-offset-4 hover:underline"
              >
                Disconnect
              </button>
            </div>
          </div>
        ) : enteringPhrase ? (
          <form
            onSubmit={(e) => {
              void handleSubmitPhrase(e);
            }}
            className="flex flex-col gap-2"
          >
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={phraseInput}
                onChange={(e) => setPhraseInput(e.target.value)}
                placeholder="e.g. cedar-mist-pine-4821"
                aria-label="Enter existing sync phrase"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className="flex-1 min-w-0 h-8 px-2.5 rounded-[2px] border border-[var(--rule)] bg-[var(--paper)]/70 font-mono-tech text-xs text-[var(--ink)] placeholder:text-[var(--ink-faint)] focus:border-[var(--ink)] outline-none"
              />
              <button
                type="submit"
                disabled={syncBusy || phraseInput.trim().length < 8}
                className="sone-tactile appearance-none h-8 px-3 rounded-[2px] border border-[var(--accent)] bg-[var(--accent)] font-mono-tech text-[0.7rem] text-[var(--paper)] cursor-pointer disabled:opacity-45"
              >
                Connect
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                setEnteringPhrase(false);
                setPhraseInput('');
              }}
              className="self-start appearance-none bg-transparent border-0 p-0 font-mono-tech text-[0.65rem] text-[var(--ink-faint)] hover:text-[var(--ink)] cursor-pointer"
            >
              Cancel
            </button>
          </form>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={syncBusy}
              onClick={() => {
                void onCreateSyncPhrase();
              }}
              className="sone-tactile appearance-none h-8 px-3 rounded-[2px] border border-[var(--ink)] bg-transparent hover:border-[var(--accent)] hover:text-[var(--accent)] font-mono-tech text-[0.7rem] text-[var(--ink)] cursor-pointer disabled:opacity-50"
            >
              {syncBusy ? 'Creating...' : 'Create Phrase'}
            </button>
            <button
              type="button"
              disabled={syncBusy}
              onClick={() => setEnteringPhrase(true)}
              className="sone-tactile appearance-none h-8 px-3 rounded-[2px] border border-[var(--rule)] hover:border-[var(--ink)] bg-transparent font-mono-tech text-[0.7rem] text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer disabled:opacity-50"
            >
              Enter Phrase
            </button>
          </div>
        )}

        {syncError ? (
          <span className="font-mono-tech text-[0.65rem] text-[var(--rust)]">
            {syncError}
          </span>
        ) : null}
      </div>
    </div>
  );

  if (inlinePage) {
    if (!open) return null;
    return (
      <main
        aria-label="Settings"
        className="w-full max-w-2xl mx-auto flex-1 px-4 pt-3 pb-44 flex flex-col gap-5 text-[var(--ink)]"
      >
        <header className="flex flex-col gap-1 border-b border-[var(--rule)] pb-3">
          <h2 className="ink-multiply font-display text-[26px] font-normal text-[var(--ink)] leading-none m-0">
            Settings
          </h2>
          <p className="font-display italic text-[14px] text-[var(--ink-muted)] m-0">
            Alerts, Lock Screen, clock, and device sync.
          </p>
        </header>

        <section
          aria-label="Preferences"
          className="border-b border-[var(--rule)] -mt-2"
        >
          {preferenceRows}
        </section>

        <section
          aria-label="Sync"
          className="flex flex-col gap-1 border-b border-[var(--rule)]"
        >
          <span className="font-mono-tech text-[0.6875rem] uppercase tracking-[0.12em] text-[var(--ink-muted)]">
            Device Sync
          </span>
          {syncSection}
        </section>

        <footer className="flex items-center justify-between font-mono-tech text-[0.6875rem] text-[var(--ink-faint)] pt-1">
          <span>Offline-first on this device</span>
          <span>Zero Accounts</span>
        </footer>
      </main>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogBackdrop />
      <DialogContent
        aria-label="Settings"
        className="!bg-[var(--paper-elevated)] !border-[var(--ink)] !shadow-none max-w-[28rem]"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[var(--rule)] px-5 py-4">
          <div className="flex flex-col gap-0.5">
            <DialogTitle className="ink-multiply font-display text-[23px] font-normal text-[var(--ink)] leading-tight m-0">
              Settings
            </DialogTitle>
            <DialogDescription className="font-mono-tech text-[0.7rem] text-[var(--ink-muted)] mt-0">
              Alerts, clock, and encrypted device sync.
            </DialogDescription>
          </div>
          <DialogClose
            aria-label="Close settings"
            className="appearance-none h-8 w-8 px-0 border-[var(--rule)] hover:border-[var(--ink)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </DialogClose>
        </div>

        {/* Scrollable Body */}
        <div className="px-5 py-1 max-h-[72vh] overflow-y-auto">
          {preferenceRows}
          <div className="border-t border-[var(--rule)] pt-4 mt-1">
            <span className="font-mono-tech text-[0.65rem] uppercase tracking-[0.12em] text-[var(--ink-muted)]">
              Device Sync
            </span>
            {syncSection}
          </div>
        </div>

        {/* Quiet Colophon Footer */}
        <div className="border-t border-[var(--rule)] px-5 py-3 flex items-center justify-between font-mono-tech text-[0.65rem] text-[var(--ink-faint)]">
          <span>Offline-first</span>
          <span>Zero Accounts</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
