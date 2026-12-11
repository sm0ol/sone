import type { TimerPhase, TimerResumeSnapshot } from '../hooks/useTimer';
import type { AudioOutputRoute, MentalMode, TimerMode } from '../types/audio';

export type NativePlatform = 'web' | 'macos' | 'ios';
export type NativeHapticKind =
  | 'prepare'
  | 'tick'
  | 'detent'
  | 'tap'
  | 'tab'
  | 'seal'
  | 'success'
  | 'warning'
  | 'error';
export type NativeIOSTab = 'home' | 'lab' | 'seals' | 'settings';

interface NativeWebKitWindow extends Window {
  __SONE_PLATFORM__?: NativePlatform;
  webkit?: {
    messageHandlers?: {
      sone?: {
        postMessage: (msg: unknown) => void;
      };
    };
  };
  __soneBridge?: {
    togglePlay: (silent?: boolean) => void;
    play: (silent?: boolean) => void;
    pause: (silent?: boolean) => void;
    setMode: (mode: MentalMode, silent?: boolean) => void;
    nextVariation: (silent?: boolean) => void;
    setMasterVolume: (volume: number) => void;
    togglePomodoro: () => void;
    startPomodoro: (minutes?: number) => void;
    startTimer: (timerMode: TimerMode, minutes?: number) => void;
    openLab: () => void;
    openSettings: () => void;
    setTab: (tab: NativeIOSTab) => void;
    scrollToTop: () => void;
    setNotificationPermission: (permission: 'default' | 'granted' | 'denied') => void;
    setICloudAvailable: (available: boolean) => void;
    receiveCloudSnapshot: (base64Json: string) => void;
    setAudioOutputRoute: (route: AudioOutputRoute) => void;
    setHostHidden: (hidden: boolean) => void;
    restoreSession: (mix: unknown, timer: TimerResumeSnapshot) => void;
  };
}

const VALID_MODES: readonly MentalMode[] = [
  'pure',
  'relax',
  'focus',
  'adhd-beta',
  'adhd-gamma',
];

const VALID_IOS_TABS: readonly NativeIOSTab[] = [
  'home',
  'lab',
  'seals',
  'settings',
];

export function getNativePlatform(): NativePlatform {
  if (typeof window === 'undefined') return 'web';
  const w = window as unknown as NativeWebKitWindow;
  if (w.__SONE_PLATFORM__ === 'ios') return 'ios';
  if (w.__SONE_PLATFORM__ === 'macos') return 'macos';

  const hasNativeBridge =
    Boolean(w.webkit?.messageHandlers?.sone) ||
    window.location.protocol === 'sone:';
  if (!hasNativeBridge) return 'web';

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  return /iPhone|iPad|iPod/i.test(ua) ? 'ios' : 'macos';
}

export function isMacNativeApp(): boolean {
  return getNativePlatform() === 'macos';
}

export function isIOSNativeApp(): boolean {
  return getNativePlatform() === 'ios';
}

export function isNativeApp(): boolean {
  return getNativePlatform() !== 'web';
}

// The native shell can hide its window without changing `document.hidden`
// (macOS: closed to the menu bar or miniaturized), so it reports that state here.
let nativeHostHidden = false;
let lastReportedHidden = false;
const hostVisibilityListeners = new Set<(hidden: boolean) => void>();

/** True when the document or the native host window is not on screen. */
export function isHostHidden(): boolean {
  return nativeHostHidden || (typeof document !== 'undefined' && document.hidden);
}

function emitHostVisibility(): void {
  const hidden = isHostHidden();
  if (hidden === lastReportedHidden) return;
  lastReportedHidden = hidden;
  for (const listener of Array.from(hostVisibilityListeners)) {
    listener(hidden);
  }
}

/** Calls `cb` each time the combined document + native host visibility changes. */
export function subscribeHostVisibility(
  cb: (hidden: boolean) => void,
): () => void {
  if (hostVisibilityListeners.size === 0 && typeof document !== 'undefined') {
    lastReportedHidden = isHostHidden();
    document.addEventListener('visibilitychange', emitHostVisibility);
  }
  hostVisibilityListeners.add(cb);
  return () => {
    hostVisibilityListeners.delete(cb);
    if (hostVisibilityListeners.size === 0 && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', emitHostVisibility);
    }
  };
}

export interface MacBridgeStateSnapshot {
  isPlaying: boolean;
  mode: MentalMode;
  modeName: string;
  mixPrint: string;
  modeCue: string;
  masterVolume: number;
  timerMode: TimerMode;
  timerPhase: TimerPhase;
  timerRunning: boolean;
  timerHeld: boolean;
  durationMinutes: number;
  breakMinutes: number;
  completedCycles: number;
  formattedTime: string;
  timerTotalSec?: number;
  timerRemainingSec?: number;
  skyPhase: string;
  isDarkSky?: boolean;
  paperBase: string;
  inkHex: string;
  accentHex: string;
  rustHex: string;
  liveActivitiesEnabled?: boolean;
}

export interface MacBridgeActions {
  restoreSession: (mix: unknown, timer: TimerResumeSnapshot) => void;
  togglePlay: (silent?: boolean) => void;
  play: (silent?: boolean) => void;
  pause: (silent?: boolean) => void;
  setMode: (mode: MentalMode, silent?: boolean) => void;
  nextVariation: (silent?: boolean) => void;
  setMasterVolume: (volume: number) => void;
  togglePomodoro: () => void;
  startPomodoro?: (minutes?: number) => void;
  startTimer?: (timerMode: TimerMode, minutes?: number) => void;
  openLab: () => void;
  openSettings?: () => void;
  setTab?: (tab: NativeIOSTab) => void;
  scrollToTop?: () => void;
  setNotificationPermission?: (permission: 'default' | 'granted' | 'denied') => void;
  setICloudAvailable?: (available: boolean) => void;
  receiveCloudSnapshot?: (jsonString: string) => void;
  setAudioOutputRoute?: (route: AudioOutputRoute) => void;
}

let lastPostedStateJson: string | null = null;

function postRawToSwift(message: unknown): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as NativeWebKitWindow;
  const handler = w.webkit?.messageHandlers?.sone;
  if (!handler || typeof handler.postMessage !== 'function') return false;
  try {
    handler.postMessage(message);
    return true;
  } catch {
    return false;
  }
}

export function postMacState(snapshot: MacBridgeStateSnapshot): void {
  if (!isNativeApp()) return;
  const serialized = JSON.stringify(snapshot);
  if (serialized === lastPostedStateJson) return;
  lastPostedStateJson = serialized;
  postRawToSwift({ type: 'state', payload: snapshot });
}

export function copyMixLink(url: string): Promise<void> {
  if (isNativeApp() && postRawToSwift({ type: 'copyMixLink', url })) {
    return Promise.resolve();
  }
  return navigator.clipboard.writeText(url);
}

export function postWidgetLibrary(library: {
  modes: Record<string, { config: string; mixPrint: string }>;
  activeMode: MentalMode;
  preferredNoise: string;
  masterVolume: number;
  masterWarmth: number;
  mixWithOtherAudio: boolean;
  sleepFadeEnabled: boolean;
  liveActivitiesEnabled: boolean;
}): void {
  if (isIOSNativeApp()) postRawToSwift({ type: 'widgetLibrary', payload: library });
}

export function postNativeOpenHome(): void {
  if (isIOSNativeApp()) postRawToSwift({ type: 'openHome' });
}

export function postNativeHaptic(kind: NativeHapticKind): void {
  if (!isIOSNativeApp()) return;
  postRawToSwift({ type: 'haptic', kind });
}

export function postNativeToast(message: string): boolean {
  if (!isIOSNativeApp()) return false;
  postRawToSwift({ type: 'toast', message });
  return true;
}

export function postNativeNotificationPermissionRequest(): boolean {
  if (!isNativeApp()) return false;
  postRawToSwift({ type: 'requestNotificationPermission' });
  return true;
}

export function postNativeNotification(opts: {
  title: string;
  body: string;
  silent?: boolean;
}): boolean {
  if (!isNativeApp()) return false;
  postRawToSwift({
    type: 'notify',
    title: opts.title,
    body: opts.body,
    silent: Boolean(opts.silent),
  });
  return true;
}

export function postNativeCloudPush(snapshotJson: string): boolean {
  if (!isNativeApp()) return false;
  postRawToSwift({ type: 'cloudPush', payload: snapshotJson });
  return true;
}

export function postNativeCloudPull(): boolean {
  if (!isNativeApp()) return false;
  postRawToSwift({ type: 'cloudPull' });
  return true;
}

export function postNativeMixWithOtherAudio(enabled: boolean): boolean {
  if (!isIOSNativeApp()) return false;
  postRawToSwift({ type: 'setMixWithOtherAudio', enabled: Boolean(enabled) });
  return true;
}

export function registerMacBridgeActions(
  actions: MacBridgeActions,
): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }

  const platform = getNativePlatform();
  if (typeof document !== 'undefined') {
    if (platform === 'macos') {
      document.documentElement.classList.add('is-macos-app');
    } else if (platform === 'ios') {
      document.documentElement.classList.add('is-ios-app');
    }
  }

  const w = window as unknown as NativeWebKitWindow;
  w.__soneBridge = {
    restoreSession: actions.restoreSession,
    togglePlay: (silent?: boolean) => {
      actions.togglePlay(silent);
    },
    play: (silent?: boolean) => {
      actions.play(silent);
    },
    pause: (silent?: boolean) => {
      actions.pause(silent);
    },
    setMode: (mode: MentalMode, silent?: boolean) => {
      if ((VALID_MODES as readonly string[]).includes(mode)) {
        actions.setMode(mode, silent);
      }
    },
    nextVariation: (silent?: boolean) => {
      actions.nextVariation(silent);
    },
    setMasterVolume: (volume: number) => {
      if (typeof volume === 'number' && Number.isFinite(volume)) {
        actions.setMasterVolume(Math.max(0, Math.min(1, volume)));
      }
    },
    togglePomodoro: () => {
      actions.togglePomodoro();
    },
    startPomodoro: (minutes?: number) => {
      const safe =
        typeof minutes === 'number' && Number.isFinite(minutes) && minutes >= 1
          ? Math.round(minutes)
          : 25;
      actions.startPomodoro?.(safe);
    },
    startTimer: (timerMode: TimerMode, minutes?: number) => {
      if (timerMode !== 'infinite' && timerMode !== 'countdown' && timerMode !== 'pomodoro') {
        return;
      }
      const safe =
        typeof minutes === 'number' && Number.isFinite(minutes) && minutes >= 1
          ? Math.round(minutes)
          : undefined;
      actions.startTimer?.(timerMode, safe);
    },
    openLab: () => {
      actions.openLab();
    },
    openSettings: () => {
      actions.openSettings?.();
    },
    setTab: (tab: NativeIOSTab) => {
      if ((VALID_IOS_TABS as readonly string[]).includes(tab)) {
        actions.setTab?.(tab);
      }
    },
    scrollToTop: () => {
      actions.scrollToTop?.();
    },
    setNotificationPermission: (permission: 'default' | 'granted' | 'denied') => {
      if (
        permission === 'default' ||
        permission === 'granted' ||
        permission === 'denied'
      ) {
        actions.setNotificationPermission?.(permission);
      }
    },
    setICloudAvailable: (available: boolean) => {
      actions.setICloudAvailable?.(Boolean(available));
    },
    receiveCloudSnapshot: (base64Json: string) => {
      if (typeof base64Json !== 'string' || base64Json.length === 0) return;
      try {
        const binary = atob(base64Json);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i);
        }
        const json = new TextDecoder().decode(bytes);
        actions.receiveCloudSnapshot?.(json);
      } catch {
        // Ignore malformed cloud payloads
      }
    },
    setAudioOutputRoute: (route: AudioOutputRoute) => {
      if (
        route === 'auto' ||
        route === 'headphones' ||
        route === 'laptop' ||
        route === 'phone' ||
        route === 'external' ||
        route === 'speakers'
      ) {
        actions.setAudioOutputRoute?.(route);
      }
    },
    setHostHidden: (hidden: boolean) => {
      nativeHostHidden = Boolean(hidden);
      emitHostVisibility();
    },
  };

  if (platform !== 'web') {
    lastPostedStateJson = null;
    postRawToSwift({ type: 'ready' });
  }

  return () => {
    delete w.__soneBridge;
  };
}
