import { isNativeApp, postNativeNotification } from '../native/macBridge';
import type { FocusSessionRecord, MentalMode } from '../types/audio';

const NOTIFICATIONS_ENABLED_KEY = 'sone:notifications-enabled';
const LIVE_ACTIVITIES_ENABLED_KEY = 'sone:live-activities-enabled';
const AUTO_RELAX_ON_BREAK_KEY = 'sone:auto-relax-on-break';
const CLOCK_24H_KEY = 'sone:clock-24h';
const MASTER_WARMTH_KEY = 'sone:master-warmth';
const MIX_WITH_OTHER_AUDIO_KEY = 'sone:mix-with-other-audio';
const SLEEP_FADE_KEY = 'sone:sleep-fade';
const OUTPUT_ROUTE_PREF_KEY = 'sone:output-route-pref';

const VALID_LAUNCH_MODES: readonly MentalMode[] = [
  'pure',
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

const MODE_ALIASES: Record<string, MentalMode> = {
  pure: 'pure',
  drift: 'relax',
  relax: 'relax',
  steady: 'focus',
  focus: 'focus',
  pulse: 'adhd-beta',
  'adhd-beta': 'adhd-beta',
  lucid: 'adhd-gamma',
  'adhd-gamma': 'adhd-gamma',
};

function parseLaunchMentalMode(value: string | null): MentalMode | undefined {
  if (!value) return undefined;
  const key = value.trim().toLowerCase();
  return Object.hasOwn(MODE_ALIASES, key) ? MODE_ALIASES[key] : undefined;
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
      return false;
    }
    return localStorage.getItem(NOTIFICATIONS_ENABLED_KEY) === '1';
  } catch {
    return false;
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

export function readLiveActivitiesEnabled(): boolean {
  try {
    if (typeof localStorage === 'undefined') {
      return false;
    }
    return localStorage.getItem(LIVE_ACTIVITIES_ENABLED_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeLiveActivitiesEnabled(enabled: boolean): void {
  try {
    if (typeof localStorage === 'undefined') {
      return;
    }
    localStorage.setItem(LIVE_ACTIVITIES_ENABLED_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export function readAutoRelaxOnBreak(): boolean {
  try {
    if (typeof localStorage === 'undefined') {
      return true;
    }
    const raw = localStorage.getItem(AUTO_RELAX_ON_BREAK_KEY);
    if (raw === null) {
      return true;
    }
    return raw !== '0';
  } catch {
    return true;
  }
}

export function writeAutoRelaxOnBreak(enabled: boolean): void {
  try {
    if (typeof localStorage === 'undefined') {
      return;
    }
    localStorage.setItem(AUTO_RELAX_ON_BREAK_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export function readUse24HourClock(): boolean {
  try {
    if (typeof localStorage === 'undefined') {
      return false;
    }
    return localStorage.getItem(CLOCK_24H_KEY) === '1';
  } catch {
    return false;
  }
}

export function readMasterWarmth(): number {
  try {
    if (typeof localStorage === 'undefined') return 0;
    const raw = Number(localStorage.getItem(MASTER_WARMTH_KEY));
    if (!Number.isFinite(raw)) return 0;
    return Math.max(-1, Math.min(1, raw));
  } catch {
    return 0;
  }
}

export function writeMasterWarmth(tilt: number): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const clamped = Math.max(-1, Math.min(1, tilt));
    localStorage.setItem(MASTER_WARMTH_KEY, clamped.toFixed(2));
  } catch {
    // Ignore
  }
}

export type WebOutputRoutePref = 'auto' | 'headphones' | 'speakers';

export function readWebOutputRoutePref(): WebOutputRoutePref {
  try {
    if (typeof localStorage === 'undefined') return 'auto';
    const raw = localStorage.getItem(OUTPUT_ROUTE_PREF_KEY);
    return raw === 'headphones' || raw === 'speakers' ? raw : 'auto';
  } catch {
    return 'auto';
  }
}

export function writeWebOutputRoutePref(pref: WebOutputRoutePref): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(OUTPUT_ROUTE_PREF_KEY, pref);
  } catch {
    // Ignore
  }
}

export function readMixWithOtherAudio(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(MIX_WITH_OTHER_AUDIO_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeMixWithOtherAudio(enabled: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(MIX_WITH_OTHER_AUDIO_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore
  }
}

export function readSleepFadeEnabled(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(SLEEP_FADE_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeSleepFadeEnabled(enabled: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(SLEEP_FADE_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore
  }
}

export function writeUse24HourClock(enabled: boolean): void {
  try {
    if (typeof localStorage === 'undefined') {
      return;
    }
    localStorage.setItem(CLOCK_24H_KEY, enabled ? '1' : '0');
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
  if (
    postNativeNotification({
      title: opts.title,
      body: opts.body,
      silent: opts.silent,
    })
  ) {
    return;
  }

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
 * Encodes up to 16 sampled points of a normalized [-1, 1] wave into a compact
 * base36 string ('0'..'z') for shareable URL query parameters.
 */
export function encodeWaveParam(wave?: number[]): string {
  if (!Array.isArray(wave) || wave.length === 0) {
    return '';
  }

  const targetCount = Math.min(16, wave.length);
  let out = '';
  for (let i = 0; i < targetCount; i += 1) {
    const idx =
      targetCount === 1
        ? 0
        : Math.round((i / (targetCount - 1)) * (wave.length - 1));
    const raw = wave[idx];
    const clamped =
      typeof raw === 'number' && Number.isFinite(raw)
        ? Math.max(-1, Math.min(1, raw))
        : 0;
    const q = Math.round(((clamped + 1) * 0.5) * 35);
    out += q.toString(36);
  }
  return out;
}

/**
 * Decodes a compact base36 wave parameter back into a normalized [-1, 1] array.
 */
export function decodeWaveParam(raw: string | null): number[] | undefined {
  if (!raw || typeof raw !== 'string') {
    return undefined;
  }
  const cleaned = raw.trim().toLowerCase();
  if (!/^[0-9a-z]{4,32}$/.test(cleaned)) {
    return undefined;
  }

  const out: number[] = new Array(cleaned.length);
  for (let i = 0; i < cleaned.length; i += 1) {
    const q = parseInt(cleaned[i], 36);
    if (!Number.isFinite(q) || q < 0 || q > 35) {
      return undefined;
    }
    const normalized = (q / 35) * 2 - 1;
    out[i] = Math.round(normalized * 1000) / 1000;
  }
  return out;
}

function parseMinutesParam(raw: string | null): number | undefined {
  if (!raw || typeof raw !== 'string') {
    return undefined;
  }
  const trimmed = raw.trim();
  if (!/^\d{1,4}$/.test(trimmed)) {
    return undefined;
  }

  // Support 4-digit HHMM when unambiguous (leading zero like "0630" or >= 1440 like "1930")
  const numeric = parseInt(trimmed, 10);
  if (
    trimmed.length === 4 &&
    (trimmed.startsWith('0') || numeric >= 1440)
  ) {
    const hh = parseInt(trimmed.slice(0, 2), 10);
    const mm = parseInt(trimmed.slice(2, 4), 10);
    if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
      return hh * 60 + mm;
    }
    return undefined;
  }

  if (numeric >= 0 && numeric <= 1439) {
    return numeric;
  }
  return undefined;
}

export interface SharedMomentParams {
  mode?: MentalMode;
  minutesOfDay?: number;
  waveSignature?: number[];
}

/**
 * Reads shared-moment query params (`?mode=`, `?m=`, `?w=`), strips ONLY those
 * 3 params via history.replaceState (preserving `#mix=` and other params), and
 * returns the parsed fields or null if none were valid.
 */
export function consumeSharedMomentParams(): SharedMomentParams | null {
  if (typeof window === 'undefined') {
    return null;
  }

  try {
    const params = new URLSearchParams(window.location.search);
    const mode = parseLaunchMentalMode(params.get('mode'));
    const minutesOfDay = parseMinutesParam(params.get('m'));
    const waveSignature = decodeWaveParam(params.get('w'));

    if (
      mode === undefined &&
      minutesOfDay === undefined &&
      waveSignature === undefined
    ) {
      return null;
    }

    // Preserve ?mode= and ?sky= on /embed so reloading a Notion iframe keeps its configuration.
    const normalizedPath = window.location.pathname.replace(/\/+$/, '').toLowerCase();
    if (normalizedPath !== '/embed') {
      params.delete('mode');
      params.delete('m');
      params.delete('w');
      params.delete('print');
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState(window.history.state, '', nextUrl);
    }

    return {
      ...(mode !== undefined ? { mode } : {}),
      ...(minutesOfDay !== undefined ? { minutesOfDay } : {}),
      ...(waveSignature !== undefined ? { waveSignature } : {}),
    };
  } catch {
    return null;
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
 * so CDN and browser HTTP caching never hold back fresh deploys, and reloads seamlessly
 * when an update activates while audio is not playing (or notifies the UI if playing).
 */
export function registerSoneServiceWorker(opts: {
  isAudioPlaying: () => boolean;
  onUpdateReady?: () => void;
}): () => void {
  if (
    isNativeApp() ||
    (typeof window !== 'undefined' &&
      window.location.protocol !== 'https:' &&
      window.location.protocol !== 'http:')
  ) {
    return () => {};
  }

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
