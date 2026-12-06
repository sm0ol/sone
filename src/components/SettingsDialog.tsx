import { X } from 'lucide-react';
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
}

/**
 * Flat Acoustic Print v2 Settings sheet & native iOS inline page.
 * Quiet hairline-divided preference rows — Notifications & iOS Live Activities default OFF.
 */
export function SettingsDialog({
  open,
  onOpenChange,
  inlinePage = false,
  isIOSNative,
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
}: SettingsDialogProps) {
  const rows = (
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
            Alerts, Lock Screen, and session behavior.
          </p>
        </header>

        <section
          aria-label="Preferences"
          className="border-b border-[var(--rule)] -mt-2"
        >
          {rows}
        </section>

        <footer className="flex items-center justify-between font-mono-tech text-[0.6875rem] text-[var(--ink-faint)] pt-1">
          <span>Stored locally on this device</span>
          <span>100% Offline</span>
        </footer>
      </main>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogBackdrop />
      <DialogContent
        aria-label="Settings"
        className="!bg-[var(--paper-elevated)] !border-[var(--ink)] !shadow-none max-w-[26rem]"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[var(--rule)] px-5 py-4">
          <div className="flex flex-col gap-0.5">
            <DialogTitle className="ink-multiply font-display text-[23px] font-normal text-[var(--ink)] leading-tight m-0">
              Settings
            </DialogTitle>
            <DialogDescription className="font-mono-tech text-[0.7rem] text-[var(--ink-muted)] mt-0">
              Alerts, Lock Screen, and session behavior.
            </DialogDescription>
          </div>
          <DialogClose
            aria-label="Close settings"
            className="appearance-none h-8 w-8 px-0 border-[var(--rule)] hover:border-[var(--ink)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </DialogClose>
        </div>

        {/* Hairline Preference Rows */}
        <div className="px-5 py-1">{rows}</div>

        {/* Quiet Colophon Footer */}
        <div className="border-t border-[var(--rule)] px-5 py-3 flex items-center justify-between font-mono-tech text-[0.65rem] text-[var(--ink-faint)]">
          <span>Stored locally on this device</span>
          <span>Offline</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
