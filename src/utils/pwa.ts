import type { FocusSessionRecord, MentalMode } from '../types/audio';

const NOTIFICATIONS_ENABLED_KEY = 'sone:notifications-enabled';

const VALID_LAUNCH_MODES: readonly MentalMode[] = [
  'relax',
  'focus',
  'adhd-beta',
  'adhd-gamma',
];

type BadgingNavigator = Omit<Navigator, 'setAppBadge' | 'clearAppBadge'> & {
  setAppBadge?: (contents?: number) => Promise<void>;
  clearAppBadge?: () => Promise<void>;
};

function getDefaultIconUrl(): string {
  const meta = import.meta as ImportMeta & { env?: { BASE_URL?: string } };
  const base = meta.env?.BASE_URL ?? '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  return `${normalizedBase}pwa-192.png`;
}

function isLaunchMentalMode(value: string | null): value is MentalMode {
  return (
    value !== null &&
    (VALID_LAUNCH_MODES as readonly string[]).includes(value)
  );
}

/**
 * Counts sessions whose `endedAt` (or `startedAt` fallback) falls on the
 * current local calendar day (year/month/day).
 */
export function countTodaySessions(
  sessions: readonly FocusSessionRecord[],
): number {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const day = now.getDate();

  let count = 0;
  for (const session of sessions) {
    const ts =
      Number.isFinite(session.endedAt) && session.endedAt > 0
        ? session.endedAt
        : session.startedAt;
    if (!Number.isFinite(ts)) {
      continue;
    }
    const date = new Date(ts);
    if (
      date.getFullYear() === year &&
      date.getMonth() === month &&
      date.getDate() === day
    ) {
      count += 1;
    }
  }
  return count;
}

/**
 * Syncs today's completed session count to the OS PWA App Badge when supported.
 */
export async function syncTodayAppBadge(
  sessions: readonly FocusSessionRecord[],
): Promise<void> {
  if (typeof navigator === 'undefined') {
    return;
  }
  const nav = navigator as BadgingNavigator;
  const count = countTodaySessions(sessions);

  try {
    if (count > 0 && typeof nav.setAppBadge === 'function') {
      await nav.setAppBadge(count);
    } else if (count === 0 && typeof nav.clearAppBadge === 'function') {
      await nav.clearAppBadge();
    }
  } catch {
    // Ignore unsupported platform or permission errors silently.
  }
}

export function isNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getNotificationPermission():
  | NotificationPermission
  | 'unsupported' {
  if (!isNotificationSupported()) {
    return 'unsupported';
  }
  return Notification.permission;
}

export function readNotificationsEnabled(): boolean {
  try {
    if (typeof localStorage === 'undefined') {
      return true;
    }
    const raw = localStorage.getItem(NOTIFICATIONS_ENABLED_KEY);
    if (raw === null) {
      return true;
    }
    return raw !== '0';
  } catch {
    return true;
  }
}

export function writeNotificationsEnabled(enabled: boolean): void {
  try {
    if (typeof localStorage === 'undefined') {
      return;
    }
    localStorage.setItem(NOTIFICATIONS_ENABLED_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export async function requestNotificationPermission(): Promise<
  NotificationPermission | 'unsupported'
> {
  if (!isNotificationSupported()) {
    return 'unsupported';
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export async function sendSessionNotification(opts: {
  title: string;
  body: string;
  icon?: string;
  silent?: boolean;
  tag?: string;
}): Promise<void> {
  if (!isNotificationSupported() || Notification.permission !== 'granted') {
    return;
  }

  const icon = opts.icon || getDefaultIconUrl();
  const notificationOptions: NotificationOptions = {
    body: opts.body,
    icon,
    badge: icon,
    silent: opts.silent,
    tag: opts.tag,
  };

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const reg = navigator.serviceWorker.controller
        ? await navigator.serviceWorker.ready
        : await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(opts.title, notificationOptions);
        return;
      }
    } catch {
      // Fall through to desktop Notification constructor.
    }
  }

  try {
    new Notification(opts.title, notificationOptions);
  } catch {
    // Ignore environments where window.Notification constructor is disallowed.
  }
}

/**
 * Reads `?mode=` launch query parameter (e.g. from PWA app shortcuts), removes
 * only `mode` via history.replaceState while preserving other query params and
 * `#mix=` hashes, and returns the matched MentalMode or null.
 */
export function consumeLaunchModeParam(): MentalMode | null {
  if (typeof window === 'undefined') {
    return null;
  }

  try {
    const params = new URLSearchParams(window.location.search);
    const mode = params.get('mode');
    if (!isLaunchMentalMode(mode)) {
      return null;
    }

    params.delete('mode');
    const nextSearch = params.toString();
    const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
    window.history.replaceState(window.history.state, '', nextUrl);
    return mode;
  } catch {
    return null;
  }
}

const SW_UPDATE_THROTTLE_MS = 30_000;

/**
 * Manually registers Sone's production service worker with `updateViaCache: 'none'`
 * so GitHub Pages HTTP caching never holds back fresh deploys, and reloads seamlessly
 * when an update activates while audio is not playing (or notifies the UI if playing).
 */
export function registerSoneServiceWorker(opts: {
  isAudioPlaying: () => boolean;
  onUpdateReady?: () => void;
}): () => void {
  const meta = import.meta as ImportMeta & {
    env?: { PROD?: boolean; BASE_URL?: string };
  };
  if (
    !meta.env?.PROD ||
    typeof navigator === 'undefined' ||
    !('serviceWorker' in navigator)
  ) {
    return () => {};
  }

  const rawBase = meta.env.BASE_URL ?? '/';
  const base = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
  const hadController = Boolean(navigator.serviceWorker.controller);

  let disposed = false;
  let reloading = false;
  let registration: ServiceWorkerRegistration | null = null;
  let lastUpdateCheckMs = 0;

  const checkForUpdate = (force = false) => {
    if (disposed || !registration) {
      return;
    }
    const now = Date.now();
    if (!force && now - lastUpdateCheckMs < SW_UPDATE_THROTTLE_MS) {
      return;
    }
    lastUpdateCheckMs = now;
    void registration.update().catch(() => {
      // Ignore offline or transient SW update errors.
    });
  };

  const handleControllerChange = () => {
    if (disposed || reloading || !hadController) {
      return;
    }
    if (!opts.isAudioPlaying()) {
      reloading = true;
      window.location.reload();
    } else {
      opts.onUpdateReady?.();
    }
  };

  const handleVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      checkForUpdate(false);
    }
  };

  const handleOnline = () => {
    checkForUpdate(false);
  };

  navigator.serviceWorker.addEventListener(
    'controllerchange',
    handleControllerChange,
  );
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('online', handleOnline);
  }

  void navigator.serviceWorker
    .register(`${base}sw.js`, {
      scope: base,
      updateViaCache: 'none',
    })
    .then((reg) => {
      if (disposed) {
        return;
      }
      registration = reg;
      checkForUpdate(true);
    })
    .catch(() => {
      // Ignore registration failures in unsupported/private contexts.
    });

  return () => {
    disposed = true;
    navigator.serviceWorker.removeEventListener(
      'controllerchange',
      handleControllerChange,
    );
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', handleOnline);
    }
  };
}
