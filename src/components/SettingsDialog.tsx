import { LISTENING_DELAY_SECONDS } from '../hooks/useListeningView';
import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { Check, ChevronDown, ChevronUp, Copy, RefreshCw, X } from 'lucide-react';
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@ui-sdk/react/dialog';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { postNativeHaptic } from '../native/macBridge';
import type { WebOutputRoutePref } from '../utils/pwa';

const OUTPUT_ROUTE_OPTIONS: ReadonlyArray<{
  value: WebOutputRoutePref;
  label: string;
  caption: string;
}> = [
  { value: 'auto', label: 'Auto', caption: 'Balanced for speakers & headphones' },
  {
    value: 'headphones',
    label: 'Headphones',
    caption: 'Full deep sub-bass down to 25 Hz',
  },
  {
    value: 'speakers',
    label: 'Speakers',
    caption: 'Clean low-end rolled off for built-in speakers',
  },
];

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
  mixWithOtherAudio: boolean;
  onToggleMixWithOtherAudio: (enabled: boolean) => void;
  masterWarmth: number;
  onMasterWarmthChange: (tilt: number) => void;
  webOutputRoutePref: WebOutputRoutePref;
  onWebOutputRoutePrefChange: (pref: WebOutputRoutePref) => void;
  autoRelaxOnBreak: boolean;
  onToggleAutoRelax: (enabled: boolean) => void;
  settleControls: boolean;
  onToggleSettleControls: (enabled: boolean) => void;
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
  onOpenAbout?: () => void;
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
  mixWithOtherAudio,
  onToggleMixWithOtherAudio,
  masterWarmth,
  onMasterWarmthChange,
  webOutputRoutePref,
  onWebOutputRoutePrefChange,
  autoRelaxOnBreak,
  onToggleAutoRelax,
  settleControls,
  onToggleSettleControls,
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
  onOpenAbout,
}: SettingsDialogProps) {
  const [enteringPhrase, setEnteringPhrase] = useState(false);
  const [phraseInput, setPhraseInput] = useState('');
  const [copiedPhrase, setCopiedPhrase] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [linerNotesOpen, setLinerNotesOpen] = useState(false);
  const [, setTimeTick] = useState(0);
  const phraseInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open || !lastSyncedAt) return;
    const id = window.setInterval(() => setTimeTick((n) => n + 1), 30_000);
    return () => window.clearInterval(id);
  }, [open, lastSyncedAt]);

  useEffect(() => {
    if (enteringPhrase) {
      phraseInputRef.current?.focus();
    }
  }, [enteringPhrase]);

  useEffect(() => {
    if (!confirmDisconnect) return;
    const id = window.setTimeout(() => setConfirmDisconnect(false), 4000);
    return () => window.clearTimeout(id);
  }, [confirmDisconnect]);

  const syncedLabel = formatSyncTime(lastSyncedAt);
  const warmthLabel =
    masterWarmth <= -0.6
      ? 'Deep Warm'
      : masterWarmth <= -0.15
        ? 'Warm'
        : masterWarmth >= 0.6
          ? 'Open Crisp'
          : masterWarmth >= 0.15
            ? 'Airy'
            : 'Neutral';
  const isWarmthAdjusted = Math.abs(masterWarmth) >= 0.02;
  const warmthLeftPct = masterWarmth < 0 ? 50 + masterWarmth * 50 : 50;
  const warmthWidthPct = Math.abs(masterWarmth) * 50;

  const handleCopyPhrase = async () => {
    if (!syncPhrase) return;
    try {
      await navigator.clipboard.writeText(syncPhrase);
      setCopyError(false);
      setCopiedPhrase(true);
      window.setTimeout(() => setCopiedPhrase(false), 1800);
    } catch {
      setCopyError(true);
      window.setTimeout(() => setCopyError(false), 2400);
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
            <span className="font-mono-tech text-xs leading-relaxed text-[var(--ink-faint)]">
              {notificationsDenied
                ? isIOSNative
                  ? 'Blocked in iOS Settings.'
                  : 'Blocked in browser settings.'
                : 'Alert when a timer or Pomodoro ends.'}
            </span>
          </div>
          <Switch
            checked={notificationsEnabled}
            disabled={notificationsDenied}
            onCheckedChange={() => {
              postNativeHaptic('tap');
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
              Live activities
            </span>
            <span className="font-mono-tech text-xs leading-relaxed text-[var(--ink-faint)]">
              Show Sone on your Lock Screen while playing.
            </span>
          </div>
          <Switch
            checked={liveActivitiesEnabled}
            onCheckedChange={(checked) => {
              postNativeHaptic('tap');
              onToggleLiveActivities(checked);
            }}
            aria-label="Toggle Live Activities"
            className="shrink-0"
          >
            <SwitchThumb />
          </Switch>
        </div>
      ) : null}

      {/* 2a. iOS Mix Under Other Audio (Spotify, Podcasts, YouTube, Audiobooks) */}
      {isIOSNative ? (
        <div className="py-4 flex items-center justify-between gap-4">
          <div className="flex flex-col gap-1 min-w-0">
            <span className="font-mono-tech text-xs text-[var(--ink)]">
              Play under other audio
            </span>
            <span className="font-mono-tech text-xs leading-relaxed text-[var(--ink-faint)]">
              Layer Sone beneath Spotify, Podcasts, or YouTube without interrupting them.
            </span>
          </div>
          <Switch
            checked={mixWithOtherAudio}
            onCheckedChange={(checked) => {
              postNativeHaptic('tap');
              onToggleMixWithOtherAudio(checked);
            }}
            aria-label="Toggle Play under other audio"
            className="shrink-0"
          >
            <SwitchThumb />
          </Switch>
        </div>
      ) : null}

      {/* 2b. Master Ear-Warmth Tilt (Bipolar center-zero comfort EQ) */}
      <div className="py-4 flex flex-col gap-2.5">
        <div className="flex items-baseline justify-between gap-3">
          <div className="flex flex-col gap-0.5 min-w-0">
            <span className="font-mono-tech text-xs text-[var(--ink)]">
              Ear warmth
            </span>
            <span className="font-mono-tech text-xs leading-relaxed text-[var(--ink-faint)]">
              Soften bright headphones or open up dark speakers.
            </span>
          </div>
          <div className="flex items-baseline gap-2 shrink-0">
            <span
              className={`font-mono-tech text-xs ${
                isWarmthAdjusted
                  ? 'text-[var(--accent)] font-bold'
                  : 'text-[var(--ink-muted)]'
              }`}
            >
              {warmthLabel}
            </span>
            {isWarmthAdjusted ? (
              <button
                type="button"
                onClick={() => {
                  postNativeHaptic('detent');
                  onMasterWarmthChange(0);
                }}
                className="appearance-none bg-transparent border-0 p-0 font-mono-tech text-xs text-[var(--ink-faint)] hover:text-[var(--ink)] underline underline-offset-4 cursor-pointer transition-colors"
              >
                Reset
              </button>
            ) : null}
          </div>
        </div>

        <div className="relative flex items-center h-5">
          {/* Hairline neutral track + center detent tick + bipolar accent fill */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 h-[1.5px] bg-[var(--rule)]"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 -translate-y-1/2 h-[1.5px] bg-[var(--accent)]"
            style={{
              left: `${warmthLeftPct.toFixed(2)}%`,
              width: `${warmthWidthPct.toFixed(2)}%`,
            }}
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-px h-[7px] bg-[var(--ink-muted)]/60"
          />
          <input
            type="range"
            min={-1}
            max={1}
            step={0.05}
            value={masterWarmth}
            aria-label="Master ear warmth tilt from Warm to Crisp"
            onChange={(e) => {
              const raw = Number(e.target.value);
              if (!Number.isFinite(raw)) return;
              const snapped = Math.abs(raw) < 0.07 ? 0 : raw;
              if (snapped === 0 && masterWarmth !== 0) {
                postNativeHaptic('detent');
              }
              onMasterWarmthChange(snapped);
            }}
            className="lab-ink-range relative z-10"
            style={
              {
                '--lab-fill': '0%',
                '--lab-fill-color': 'transparent',
              } as CSSProperties
            }
          />
        </div>
        <div className="flex items-center justify-between font-mono-tech text-xs text-[var(--ink-faint)]">
          <span>Warm</span>
          <span>Neutral</span>
          <span>Crisp</span>
        </div>
      </div>

      {/* 2c. Audio output (web only — native shells detect the route themselves) */}
      {!isNative ? (
        <div className="py-4 flex flex-col gap-2.5">
          <div className="flex flex-col gap-0.5">
            <span className="font-mono-tech text-xs text-[var(--ink)]">
              Audio output
            </span>
            <span className="font-mono-tech text-xs leading-relaxed text-[var(--ink-faint)]">
              {OUTPUT_ROUTE_OPTIONS.find((opt) => opt.value === webOutputRoutePref)?.caption}
            </span>
          </div>
          <div
            role="group"
            aria-label="Audio output"
            className="flex items-center gap-1.5"
          >
            {OUTPUT_ROUTE_OPTIONS.map((opt) => {
              const active = webOutputRoutePref === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onWebOutputRoutePrefChange(opt.value)}
                  className={`sone-tactile appearance-none px-2.5 py-1 rounded-[2px] border font-mono-tech text-xs leading-none cursor-pointer outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] transition-colors ${
                    active
                      ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--paper)] font-bold'
                      : 'border-[var(--rule)] bg-transparent text-[var(--ink-muted)] hover:border-[var(--ink)] hover:text-[var(--ink)]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* 3. Auto-switch to Drift on Pomodoro breaks */}
      <div className="py-4 flex items-center justify-between gap-4">
        <div className="flex flex-col gap-1 min-w-0">
          <span className="font-mono-tech text-xs text-[var(--ink)]">
            Drift on Pomodoro breaks
          </span>
          <span className="font-mono-tech text-xs leading-relaxed text-[var(--ink-faint)]">
            Switch to calm Drift during Pomodoro breaks.
          </span>
        </div>
        <Switch
          checked={autoRelaxOnBreak}
          onCheckedChange={(checked) => {
            postNativeHaptic('tap');
            onToggleAutoRelax(checked);
          }}
          aria-label="Toggle Drift on Pomodoro breaks"
          className="shrink-0"
        >
          <SwitchThumb />
        </Switch>
      </div>

      <div className="py-4 flex items-center justify-between gap-4">
        <div className="flex flex-col gap-1 min-w-0">
          <span className="font-mono-tech text-xs text-[var(--ink)]">Soften controls while listening</span>
          <span className="font-mono-tech text-xs leading-relaxed text-[var(--ink-muted)]">
            After {LISTENING_DELAY_SECONDS} seconds without input, the controls fade. Touch or move to bring them back.
          </span>
        </div>
        <Switch
          checked={settleControls}
          onCheckedChange={(checked) => {
            postNativeHaptic('tap');
            onToggleSettleControls(checked);
          }}
          aria-label="Soften controls while listening"
          className="shrink-0"
        >
          <SwitchThumb />
        </Switch>
      </div>

      {/* 24-hour clock */}
      <div className="py-4 flex items-center justify-between gap-4">
        <div className="flex flex-col gap-1 min-w-0">
          <span className="font-mono-tech text-xs text-[var(--ink)]">
            24-hour clock
          </span>
          <span className="font-mono-tech text-xs leading-relaxed text-[var(--ink-faint)]">
            Use 24-hour time (20:30 instead of 8:30 PM).
          </span>
        </div>
        <Switch
          checked={use24HourClock}
          onCheckedChange={(checked) => {
            postNativeHaptic('tap');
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
              <span className="inline-flex items-center gap-1.5 font-mono-tech text-xs">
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
            <span className="font-mono-tech text-xs leading-relaxed text-[var(--ink-faint)]">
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
              className="sone-tactile appearance-none shrink-0 inline-flex items-center gap-1.5 h-7 px-2.5 rounded-[2px] border border-[var(--rule)] hover:border-[var(--ink)] bg-transparent font-mono-tech text-xs text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer disabled:opacity-50"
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
              <span className="font-mono-tech text-xs text-[var(--accent)]">
                {syncBusy
                  ? 'Syncing...'
                  : syncedLabel
                    ? `Encrypted — ${syncedLabel}`
                    : 'Encrypted'}
              </span>
            ) : null}
          </div>
          <span className="font-mono-tech text-xs leading-relaxed text-[var(--ink-faint)]">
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
                className="sone-tactile appearance-none shrink-0 inline-flex items-center gap-1 bg-transparent border-0 p-0 font-mono-tech text-xs text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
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
                className="sone-tactile appearance-none inline-flex items-center gap-1.5 h-7 px-2.5 rounded-[2px] border border-[var(--rule)] hover:border-[var(--ink)] bg-transparent font-mono-tech text-xs text-[var(--ink)] cursor-pointer disabled:opacity-50"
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
                onClick={() => {
                  if (!confirmDisconnect) {
                    postNativeHaptic('warning');
                    setConfirmDisconnect(true);
                    return;
                  }
                  setConfirmDisconnect(false);
                  onDisconnectSyncPhrase();
                }}
                className={`sone-tactile appearance-none bg-transparent border-0 p-0 font-mono-tech text-xs cursor-pointer underline-offset-4 hover:underline ${
                  confirmDisconnect
                    ? 'text-[var(--rust)] font-bold'
                    : 'text-[var(--ink-faint)] hover:text-[var(--rust)]'
                }`}
              >
                {confirmDisconnect ? 'Tap again to disconnect' : 'Disconnect'}
              </button>
            </div>
            {copyError ? (
              <span className="font-mono-tech text-xs text-[var(--rust)]">
                Could not access clipboard — select and copy the phrase above.
              </span>
            ) : null}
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
                ref={phraseInputRef}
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
                className="sone-tactile appearance-none h-8 px-3 rounded-[2px] border border-[var(--accent)] bg-[var(--accent)] font-mono-tech text-xs text-[var(--paper)] cursor-pointer disabled:opacity-45"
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
              className="self-start appearance-none bg-transparent border-0 p-0 font-mono-tech text-xs text-[var(--ink-faint)] hover:text-[var(--ink)] cursor-pointer"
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
              className="sone-tactile appearance-none h-8 px-3 rounded-[2px] border border-[var(--ink)] bg-transparent hover:border-[var(--accent)] hover:text-[var(--accent)] font-mono-tech text-xs text-[var(--ink)] cursor-pointer disabled:opacity-50"
            >
              {syncBusy ? 'Creating...' : 'Create Phrase'}
            </button>
            <button
              type="button"
              disabled={syncBusy}
              onClick={() => setEnteringPhrase(true)}
              className="sone-tactile appearance-none h-8 px-3 rounded-[2px] border border-[var(--rule)] hover:border-[var(--ink)] bg-transparent font-mono-tech text-xs text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer disabled:opacity-50"
            >
              Enter Phrase
            </button>
          </div>
        )}

        {syncError ? (
          <span className="font-mono-tech text-xs text-[var(--rust)]">
            {syncError}
          </span>
        ) : null}
      </div>
    </div>
  );

  const linerNotesSection = (
    <div className="py-3">
      <button
        type="button"
        aria-expanded={linerNotesOpen}
        onClick={() => {
          postNativeHaptic('tap');
          setLinerNotesOpen((prev) => !prev);
        }}
        className="appearance-none w-full flex items-center justify-between gap-3 bg-transparent border-0 p-0 cursor-pointer text-left"
      >
        <div className="flex flex-col gap-0.5">
          <span className="font-mono-tech text-xs text-[var(--ink)]">
            How Sone Works
          </span>
          <span className="font-mono-tech text-xs text-[var(--ink-faint)]">
            Modes, headphones vs. speakers, and privacy.
          </span>
        </div>
        {linerNotesOpen ? (
          <ChevronUp className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)]" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)]" aria-hidden="true" />
        )}
      </button>

      {linerNotesOpen ? (
        <div className="mt-3.5 pt-3 border-t border-[var(--rule)] flex flex-col gap-3.5 text-[var(--ink)]">
          <div className="flex flex-col gap-1.5">
            <span className="font-mono-tech text-xs uppercase tracking-[0.08em] text-[var(--ink-muted)]">
              The 5 Modes
            </span>
            <dl className="m-0 grid grid-cols-[60px_1fr] gap-x-2.5 gap-y-1.5 font-mono-tech text-xs leading-relaxed">
              <dt className="text-[var(--ink)] font-bold">Pure</dt>
              <dd className="m-0 text-[var(--ink-muted)]">
                Noise &amp; atmosphere only — ideal for reading or sleep.
              </dd>
              <dt className="text-[var(--ink)] font-bold">Drift</dt>
              <dd className="m-0 text-[var(--ink-muted)]">
                Slow calm waves (8 Hz) to unwind and reset.
              </dd>
              <dt className="text-[var(--ink)] font-bold">Steady</dt>
              <dd className="m-0 text-[var(--ink-muted)]">
                Balanced focus (14 Hz) for long deep-work blocks.
              </dd>
              <dt className="text-[var(--ink)] font-bold">Pulse</dt>
              <dd className="m-0 text-[var(--ink-muted)]">
                Upbeat drive (18 Hz) to kick-start focus on hard tasks.
              </dd>
              <dt className="text-[var(--ink)] font-bold">Lucid</dt>
              <dd className="m-0 text-[var(--ink-muted)]">
                Crisp alertness (40 Hz) for sharp analytical work.
              </dd>
            </dl>
          </div>

          <div className="flex flex-col gap-1">
            <span className="font-mono-tech text-xs uppercase tracking-[0.08em] text-[var(--ink-muted)]">
              Headphones vs. Speakers
            </span>
            <p className="m-0 font-display text-[14px] leading-relaxed text-[var(--ink-muted)]">
              Binaural tones send a slightly different pitch to each ear, so they need headphones. Auto uses a gentle pulse on known speaker outputs. In a browser, choose Speakers or select Pulse in the Lab.
            </p>
          </div>

          <div className="flex flex-col gap-1">
            <span className="font-mono-tech text-xs uppercase tracking-[0.08em] text-[var(--ink-muted)]">
              Offline &amp; Private
            </span>
            <p className="m-0 font-display text-[14px] leading-relaxed text-[var(--ink-muted)]">
              All audio is generated directly on your device with no accounts or tracking. Sync Phrase data is encrypted before it ever leaves your phone or Mac.
            </p>
          </div>
        </div>
      ) : null}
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
            Audio comfort, alerts, clock, and device sync.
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
          <span className="font-mono-tech text-xs uppercase tracking-[0.08em] text-[var(--ink-muted)]">
            Device Sync
          </span>
          {syncSection}
        </section>

        <section
          aria-label="Acoustic Liner Notes"
          className="border-b border-[var(--rule)] -mt-2"
        >
          {linerNotesSection}
        </section>

        <footer className="flex items-center justify-between font-mono-tech text-xs text-[var(--ink-faint)] pt-1">
          <span>Offline-first on this device</span>
          <span>No accounts</span>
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
            <DialogDescription className="font-display italic text-[14px] text-[var(--ink-muted)] mt-0">
              Audio comfort, alerts, clock, and device sync.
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
            <span className="font-mono-tech text-xs uppercase tracking-[0.08em] text-[var(--ink-muted)]">
              Device sync
            </span>
            {syncSection}
          </div>
          {isNative ? (
            <div className="border-t border-[var(--rule)] mt-1">
              {linerNotesSection}
            </div>
          ) : onOpenAbout ? (
            <div className="border-t border-[var(--rule)] mt-1 py-3.5 flex items-center justify-between gap-3">
              <span className="font-mono-tech text-xs text-[var(--ink-faint)]">
                Modes, acoustics, and downloads
              </span>
              <button
                type="button"
                onClick={() => {
                  onOpenChange(false);
                  onOpenAbout();
                }}
                className="appearance-none bg-transparent border-0 p-0 font-mono-tech text-xs text-[var(--ink-muted)] hover:text-[var(--ink)] underline underline-offset-4 cursor-pointer transition-colors"
              >
                About Sone
              </button>
            </div>
          ) : null}
        </div>

        {/* Quiet Colophon Footer */}
        <div className="border-t border-[var(--rule)] px-5 py-3 flex items-center justify-between font-mono-tech text-xs text-[var(--ink-faint)]">
          <span>On this device</span>
          <span>No accounts</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
