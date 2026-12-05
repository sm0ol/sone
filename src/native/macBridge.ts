import type { TimerPhase } from '../hooks/useTimer';
import type { MentalMode, TimerMode } from '../types/audio';

interface MacWebKitWindow extends Window {
  webkit?: {
    messageHandlers?: {
      sone?: {
        postMessage: (msg: unknown) => void;
      };
    };
  };
  __soneBridge?: {
    togglePlay: () => void;
    play: () => void;
    pause: () => void;
    setMode: (mode: MentalMode) => void;
    nextVariation: () => void;
    setMasterVolume: (volume: number) => void;
    togglePomodoro: () => void;
    openLab: () => void;
  };
}

const VALID_MODES: readonly MentalMode[] = [
  'pure',
  'relax',
  'focus',
  'adhd-beta',
  'adhd-gamma',
];

export function isMacNativeApp(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as MacWebKitWindow;
  return (
    Boolean(w.webkit?.messageHandlers?.sone) ||
    window.location.protocol === 'sone:'
  );
}

export interface MacBridgeStateSnapshot {
  isPlaying: boolean;
  mode: MentalMode;
  modeName: string;
  modeCue: string;
  masterVolume: number;
  timerMode: TimerMode;
  timerPhase: TimerPhase;
  timerRunning: boolean;
  formattedTime: string;
  skyPhase: string;
  paperBase: string;
  inkHex: string;
  accentHex: string;
  rustHex: string;
}

export interface MacBridgeActions {
  togglePlay: () => void;
  play: () => void;
  pause: () => void;
  setMode: (mode: MentalMode) => void;
  nextVariation: () => void;
  setMasterVolume: (volume: number) => void;
  togglePomodoro: () => void;
  openLab: () => void;
}

let lastPostedStateJson: string | null = null;

function postRawToSwift(message: unknown): void {
  if (typeof window === 'undefined') return;
  const w = window as unknown as MacWebKitWindow;
  const handler = w.webkit?.messageHandlers?.sone;
  if (!handler || typeof handler.postMessage !== 'function') return;
  try {
    handler.postMessage(message);
  } catch {
    // Ignore transient WKWebView message channel errors
  }
}

export function postMacState(snapshot: MacBridgeStateSnapshot): void {
  if (!isMacNativeApp()) return;
  const serialized = JSON.stringify(snapshot);
  if (serialized === lastPostedStateJson) return;
  lastPostedStateJson = serialized;
  postRawToSwift({ type: 'state', payload: snapshot });
}

export function registerMacBridgeActions(
  actions: MacBridgeActions,
): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }

  const native = isMacNativeApp();
  if (native && typeof document !== 'undefined') {
    document.documentElement.classList.add('is-macos-app');
  }

  const w = window as unknown as MacWebKitWindow;
  w.__soneBridge = {
    togglePlay: () => {
      actions.togglePlay();
    },
    play: () => {
      actions.play();
    },
    pause: () => {
      actions.pause();
    },
    setMode: (mode: MentalMode) => {
      if ((VALID_MODES as readonly string[]).includes(mode)) {
        actions.setMode(mode);
      }
    },
    nextVariation: () => {
      actions.nextVariation();
    },
    setMasterVolume: (volume: number) => {
      if (typeof volume === 'number' && Number.isFinite(volume)) {
        actions.setMasterVolume(Math.max(0, Math.min(1, volume)));
      }
    },
    togglePomodoro: () => {
      actions.togglePomodoro();
    },
    openLab: () => {
      actions.openLab();
    },
  };

  if (native) {
    lastPostedStateJson = null;
    postRawToSwift({ type: 'ready' });
  }

  return () => {
    delete w.__soneBridge;
  };
}
