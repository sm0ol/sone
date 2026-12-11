import {
  Component,
  Suspense,
  createElement,
  lazy,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import { audioEngine } from './audio/engine';
import { sleepEnvelope } from './audio/sleepEnvelope';
import { completionAction, followsPlayback, STANDARD_SEAL_GOAL_SEC } from './audio/sessionPolicy';
import { CottonPaperCanvas } from './components/CottonPaperCanvas';
import { FieldNoteFooter } from './components/FieldNoteFooter';
import {
  SanctuaryView,
  type IntensityLevel,
} from './components/SanctuaryView';
import { SoneHeader } from './components/SoneHeader';
import { samplesFromKey, shareMixUrl } from './lighting/mixIdentity';
import { encodePrint } from './lighting/printCodec';
import { useAudioEngine } from './hooks/useAudioEngine';
import { useListeningView } from './hooks/useListeningView';
import { useDocumentPiP } from './hooks/useDocumentPiP';
import { usePersistence } from './hooks/usePersistence';
import {
  useTimer,
  type TimerCompletionInfo,
  type TimerPhase,
} from './hooks/useTimer';
import {
  computeCelestialState,
  formatMinutesHHMM,
  getCurrentLocalMinutes,
} from './lighting/celestial';
import {
  isHostHidden,
  isIOSNativeApp,
  isNativeApp,
  copyMixLink,
  postMacState,
  postNativeCloudPull,
  postNativeCloudPush,
  postNativeHaptic,
  postNativeOpenHome,
  postWidgetLibrary,
  postNativeMixWithOtherAudio,
  postNativeNotificationPermissionRequest,
  postNativeToast,
  registerMacBridgeActions,
  subscribeHostVisibility,
  type NativeIOSTab,
} from './native/macBridge';
import {
  findSeoRoute,
  normalizePathname,
  type SeoRouteDef,
} from './routes/seoRoutes';
import { atCurrentVolume, decodeMixFromHash, encodeMixToHash, mixKey, sanitizeAudioMixConfig } from './storage/durability';
import {
  areSyncSnapshotsEquivalent,
  generateSyncPhrase,
  getSyncSlotId,
  mergeSyncSnapshots,
  normalizeSyncPhrase,
  parseSyncSnapshotJson,
  pullEncryptedSyncSnapshot,
  pushEncryptedSyncSnapshot,
  readSyncPhrase,
  writeSyncPhrase,
  type SoneSyncSnapshot,
} from './storage/sync';
import {
  ATMOSPHERE_KEYS,
  DEFAULT_NOISE_TONE,
  DEFAULT_PINNED_ATMOSPHERES,
  MODE_META,
  MODE_PRESETS,
  type AtmosphereKey,
  type AtmosphereVoiceSculpt,
  type AudioMixConfig,
  type AudioOutputRoute,
  type BinauralConfig,
  type MentalMode,
  type MusicConfig,
  type NeuralDspConfig,
  type NoiseMixerConfig,
  type SoundSourceMode,
  type TimerMode,
  type UiFoleyKind,
} from './types/audio';
import {
  generateMediaArtworkDataUrl,
  updateDynamicFavicon,
} from './utils/liveArtwork';
import {
  consumeSharedMomentParams,
  getNotificationPermission,
  isNotificationSupported,
  readAutoRelaxOnBreak,
  readLiveActivitiesEnabled,
  readMasterWarmth,
  readMixWithOtherAudio,
  readNotificationsEnabled,
  readSleepFadeEnabled,
  readUse24HourClock,
  readWebOutputRoutePref,
  registerSoneServiceWorker,
  requestNotificationPermission,
  sendSessionNotification,
  syncTodayAppBadge,
  writeAutoRelaxOnBreak,
  writeLiveActivitiesEnabled,
  writeMasterWarmth,
  writeMixWithOtherAudio,
  writeNotificationsEnabled,
  writeSleepFadeEnabled,
  writeUse24HourClock,
  writeWebOutputRoutePref,
  type WebOutputRoutePref,
} from './utils/pwa';

function cloneConfig(config: AudioMixConfig): AudioMixConfig {
  const srcTone = config.noiseTone ?? DEFAULT_NOISE_TONE;
  const perSound: NonNullable<AudioMixConfig['noiseTone']>['perSound'] = {};
  for (const key of ATMOSPHERE_KEYS) {
    const entry = srcTone.perSound?.[key];
    if (entry) {
      perSound[key] = { ...entry };
    }
  }
  return {
    ...config,
    music: { ...config.music },
    binaural: { ...config.binaural },
    neural: { ...config.neural },
    noise: { ...config.noise },
    noiseTone: {
      warmth: srcTone.warmth,
      motion: srcTone.motion,
      meander: Boolean(srcTone.meander),
      perSound,
    },
  };
}

const INTENSITY_MAP: Record<
  IntensityLevel,
  { binauralVolume: number; neuralDepth: number }
> = {
  subtle: { binauralVolume: 0.22, neuralDepth: 0.24 },
  balanced: { binauralVolume: 0.36, neuralDepth: 0.48 },
  strong: { binauralVolume: 0.48, neuralDepth: 0.78 },
};

/**
 * `React.lazy` with an explicit preload. A preloaded chunk renders synchronously,
 * so `flushSync` inside a view transition never captures the Suspense fallback.
 */
function lazyWithPreload<P extends object>(
  load: () => Promise<ComponentType<P>>,
) {
  type Loaded = { default: ComponentType<P> };
  let loaded: Loaded | null = null;
  let pending: Promise<Loaded> | null = null;

  const preload = (): Promise<Loaded> => {
    pending ??= load().then(
      (view) => (loaded = { default: view }),
      (error: unknown) => {
        pending = null;
        throw error;
      },
    );
    return pending;
  };
  const createLazy = () =>
    lazy(() => {
      const ready = loaded;
      if (!ready) return preload();
      // A synchronous thenable: React reads the module without suspending.
      return {
        then: (resolve: (module: Loaded) => void) => resolve(ready),
      } as unknown as Promise<Loaded>;
    });
  let Inner = createLazy();

  return {
    View: (props: P) =>
      createElement(Inner as unknown as ComponentType<P>, props),
    isLoaded: () => loaded !== null,
    preload,
    // `lazy` caches a rejection. Call this after the error reaches a boundary,
    // never before: React would retry a fresh instance without end.
    reset: () => {
      if (!loaded) Inner = createLazy();
    },
  };
}

/** Keeps a failed chunk load (offline, replaced deploy) from unmounting the app. */
class ChunkBoundary extends Component<
  { children: ReactNode; fallback?: ReactNode; onError?: () => void },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onError?.();
  }

  render() {
    return this.state.failed
      ? (this.props.fallback ?? null)
      : this.props.children;
  }
}

function LazySlot({
  chunk,
  children,
  fallback,
  onError,
}: {
  chunk: { reset: () => void };
  children: ReactNode;
  fallback?: ReactNode;
  onError?: () => void;
}) {
  return (
    <ChunkBoundary
      fallback={fallback}
      onError={() => {
        chunk.reset();
        onError?.();
      }}
    >
      <Suspense fallback={null}>{children}</Suspense>
    </ChunkBoundary>
  );
}

/**
 * Mounts a dialog closed, then opens it. @ui-sdk dialogs that mount already open
 * skip the initial focus move. Must sit inside the same Suspense boundary.
 */
function OpenAfterMount({
  open,
  children,
}: {
  open: boolean;
  children: (open: boolean) => ReactNode;
}) {
  const [mounted, setMounted] = useState(false);
  useLayoutEffect(() => setMounted(true), []);
  return children(mounted && open);
}

function scheduleIdle(task: () => void): () => void {
  if (typeof window.requestIdleCallback === 'function') {
    const idleId = window.requestIdleCallback(task, { timeout: 4000 });
    return () => window.cancelIdleCallback(idleId);
  }
  // Safari and WKWebView have no requestIdleCallback.
  const timeoutId = window.setTimeout(task, 1200);
  return () => window.clearTimeout(timeoutId);
}

function preloadQuietly(chunk: { preload: () => Promise<unknown> }): void {
  void chunk.preload().catch(() => {
    // The open path reports the failure.
  });
}

const AboutChunk = lazyWithPreload(() =>
  import('./components/AboutView').then((m) => m.AboutView),
);
const EmbedChunk = lazyWithPreload(() =>
  import('./components/EmbedSlipView').then((m) => m.EmbedSlipView),
);
const LabChunk = lazyWithPreload(() =>
  import('./components/LabModal').then((m) => m.LabModal),
);
const LedgerChunk = lazyWithPreload(() =>
  import('./components/LedgerSheet').then((m) => m.LedgerSheet),
);
const MiniSlipChunk = lazyWithPreload(() =>
  import('./components/MiniSlipPiP').then((m) => m.MiniSlipPiP),
);
const SettingsChunk = lazyWithPreload(() =>
  import('./components/SettingsDialog').then((m) => m.SettingsDialog),
);

const IOS_TAB_CHUNKS: Partial<
  Record<NativeIOSTab, { isLoaded: () => boolean; preload: () => Promise<unknown> }>
> = {
  lab: LabChunk,
  seals: LedgerChunk,
  settings: SettingsChunk,
};

// Standalone routes: request the view chunk before the first render.
if (typeof window !== 'undefined' && !isNativeApp()) {
  const initialPath = normalizePathname(window.location.pathname);
  if (initialPath === '/embed') preloadQuietly(EmbedChunk);
  if (initialPath === '/about') preloadQuietly(AboutChunk);
}

const routeLoadErrorFallback = (
  <button
    type="button"
    onClick={() => window.location.reload()}
    className="relative z-10 m-auto paper-toast cursor-pointer"
  >
    Could not load — Tap to reload
  </button>
);

function currentSkyState(
  rendered: ReturnType<typeof computeCelestialState>,
  liveClock: boolean,
): ReturnType<typeof computeCelestialState> {
  // The live clock pauses while hidden, so read wall-clock time then.
  return liveClock && isHostHidden()
    ? computeCelestialState(getCurrentLocalMinutes())
    : rendered;
}

const IOS_TAB_ORDER: readonly NativeIOSTab[] = [
  'home',
  'lab',
  'seals',
  'settings',
];

type DocumentViewTransition = {
  finished: Promise<void>;
  skipTransition?: () => void;
};

type ViewTransitionDocument = Document & {
  startViewTransition?: (updateCallback: () => void) => DocumentViewTransition;
};

const SKY_PARAM_MINUTES: Record<string, number> = {
  dawn: 390,
  day: 720,
  golden: 1080,
  moonlit: 1380,
};

function parseEmbedQueryParams(): {
  skyMinutes?: number;
  timerMin?: number | 'infinite';
} {
  if (typeof window === 'undefined') return {};
  try {
    const params = new URLSearchParams(window.location.search);
    const rawSky = params.get('sky')?.trim().toLowerCase() ?? '';
    const skyMinutes = SKY_PARAM_MINUTES[rawSky];
    const rawTimer = params.get('timer')?.trim().toLowerCase() ?? '';
    let timerMin: number | 'infinite' | undefined;
    if (rawTimer === 'infinite' || rawTimer === 'inf') {
      timerMin = 'infinite';
    } else if (rawTimer === '25' || rawTimer === '50' || rawTimer === '90') {
      timerMin = Number(rawTimer);
    }
    return { skyMinutes, timerMin };
  } catch {
    return {};
  }
}

const DEFAULT_DOCUMENT_TITLE =
  'Sone: Free Generative Focus Audio & Binaural Calm';

export function App() {
  const persistence = usePersistence();
  const pip = useDocumentPiP();
  const embedQueryRef = useRef<ReturnType<typeof parseEmbedQueryParams> | undefined>(
    undefined,
  );
  if (embedQueryRef.current === undefined) {
    embedQueryRef.current = parseEmbedQueryParams();
  }
  const sharedMomentRef = useRef<
    ReturnType<typeof consumeSharedMomentParams> | undefined
  >(undefined);
  if (sharedMomentRef.current === undefined) {
    sharedMomentRef.current = consumeSharedMomentParams();
  }
  const sharedMomentAppliedRef = useRef<boolean>(false);
  const appliedSeoSlugRef = useRef<string | null>(null);
  const [pathname, setPathname] = useState<string>(() =>
    typeof window === 'undefined' ? '/' : normalizePathname(window.location.pathname),
  );

  const [ledgerOpen, setLedgerOpen] = useState(false);
  const [labOpen, setLabOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [iosTab, setIosTab] = useState<NativeIOSTab>('home');
  const iosTabRef = useRef<NativeIOSTab>('home');
  const tabScrollYRef = useRef<Record<NativeIOSTab, number>>({
    home: 0,
    lab: 0,
    seals: 0,
    settings: 0,
  });
  const activeTabTransitionRef = useRef<DocumentViewTransition | null>(null);
  iosTabRef.current = iosTab;
  const [freshStampKey, setFreshStampKey] = useState<number | null>(null);
  const [shareCopied, setShareCopied] = useState(false);
  const [momentCopied, setMomentCopied] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [updateReady, setUpdateReady] = useState(false);
  const [timerHeld, setTimerHeld] = useState(false);
  const [autoRelaxOnBreak, setAutoRelaxOnBreak] = useState<boolean>(() =>
    readAutoRelaxOnBreak(),
  );
  const initialPinnedMinutes =
    sharedMomentRef.current?.minutesOfDay ?? embedQueryRef.current?.skyMinutes;
  const [liveClock, setLiveClock] = useState(
    () => typeof initialPinnedMinutes !== 'number',
  );
  const [fontsReady, setFontsReady] = useState(false);
  const isNative = useMemo(() => isNativeApp(), []);
  const isIOSNative = useMemo(() => isIOSNativeApp(), []);
  const isEmbedRoute = !isNative && pathname === '/embed';
  const isAboutRoute = !isNative && pathname === '/about';
  const activeSeoRoute: SeoRouteDef | null = useMemo(
    () => (isNative ? null : findSeoRoute(pathname)),
    [isNative, pathname],
  );
  const displayedPinnedAtmospheres = useMemo((): readonly AtmosphereKey[] => {
    const routeAtm = activeSeoRoute?.preset.atmospheres;
    if (!routeAtm) return persistence.pinnedAtmospheres;
    const activeKeys = ATMOSPHERE_KEYS.filter((k) => (routeAtm[k] ?? 0) > 0).sort(
      (a, b) => (routeAtm[b] ?? 0) - (routeAtm[a] ?? 0),
    );
    if (activeKeys.length === 0) return persistence.pinnedAtmospheres;
    const merged: AtmosphereKey[] = [...activeKeys];
    for (const k of persistence.pinnedAtmospheres) {
      if (merged.length >= 3) break;
      if (!merged.includes(k)) merged.push(k);
    }
    return merged.slice(0, 3);
  }, [activeSeoRoute, persistence.pinnedAtmospheres]);
  const [notifPermission, setNotifPermission] = useState<
    NotificationPermission | 'unsupported'
  >(() => (isNative ? 'default' : getNotificationPermission()));
  const [notifPrefEnabled, setNotifPrefEnabled] = useState<boolean>(() =>
    readNotificationsEnabled(),
  );
  const [liveActivitiesEnabled, setLiveActivitiesEnabled] = useState<boolean>(
    () => readLiveActivitiesEnabled(),
  );
  const [mixWithOtherAudio, setMixWithOtherAudio] = useState<boolean>(() =>
    readMixWithOtherAudio(),
  );
  const [use24HourClock, setUse24HourClock] = useState<boolean>(() =>
    readUse24HourClock(),
  );
  const [masterWarmth, setMasterWarmth] = useState<number>(() =>
    readMasterWarmth(),
  );
  const [webOutputRoutePref, setWebOutputRoutePref] =
    useState<WebOutputRoutePref>(() => readWebOutputRoutePref());
  const [sleepFadeEnabled, setSleepFadeEnabled] = useState<boolean>(() =>
    readSleepFadeEnabled(),
  );
  const [iCloudAvailable, setICloudAvailable] = useState<boolean>(false);
  const [syncPhrase, setSyncPhrase] = useState<string | null>(() =>
    readSyncPhrase(),
  );
  const [syncBusy, setSyncBusy] = useState<boolean>(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [prefsSyncTick, setPrefsSyncTick] = useState<number>(0);
  const prefsUpdatedAtRef = useRef<number>((() => {
    try {
      const n = Number(localStorage.getItem('sone:prefs-updated-at') ?? '0');
      return Number.isFinite(n) && n > 0 ? n : 0;
    } catch {
      return 0;
    }
  })());
  const standardBuildUpdatedAtRef = useRef<number>((() => {
    try {
      const n = Number(localStorage.getItem('sone:standard-build-updated-at') ?? '0');
      return Number.isFinite(n) && n > 0 ? n : 0;
    } catch {
      return 0;
    }
  })());
  const isApplyingRemoteSyncRef = useRef<boolean>(false);
  const phraseSyncInFlightRef = useRef<boolean>(false);
  const phraseSyncQueuedRef = useRef<boolean>(false);
  const urgentSyncPendingRef = useRef<boolean>(false);
  const lastPassiveSyncAtRef = useRef<number>(0);
  const lastBroadcastSyncAtRef = useRef<number>(0);
  const phraseDirtyRef = useRef<boolean>(false);
  const phraseDirtyGenRef = useRef<number>(0);
  const hideFlushInFlightRef = useRef<boolean>(false);
  const lastPhrasePushAtRef = useRef<number>(0);
  const lastICloudPassivePushAtRef = useRef<number>(0);
  const lastSyncedIvRef = useRef<string | null>(null);
  const lastSyncedPhraseRef = useRef<string | null>(null);
  const lastRemoteSnapshotRef = useRef<SoneSyncSnapshot | null>(null);
  const syncChannelRef = useRef<BroadcastChannel | null>(null);
  const prevSyncPlayingRef = useRef<boolean>(false);
  const pendingCloudJsonRef = useRef<string | null>(null);
  const syncPhraseRef = useRef<string | null>(syncPhrase);
  const iCloudAvailableRef = useRef<boolean>(iCloudAvailable);
  const use24HourClockRef = useRef<boolean>(use24HourClock);
  const masterWarmthRef = useRef<number>(masterWarmth);
  const sleepFadeEnabledRef = useRef<boolean>(sleepFadeEnabled);
  syncPhraseRef.current = syncPhrase;
  iCloudAvailableRef.current = iCloudAvailable;
  use24HourClockRef.current = use24HourClock;
  masterWarmthRef.current = masterWarmth;
  sleepFadeEnabledRef.current = sleepFadeEnabled;
  // The ref is the source of truth for the Standard Seal build. A change re-renders
  // the app only while the Ledger is on screen; opening it reads the live ref.
  const [initialStandardBuildSec] = useState<number>(() => {
    try {
      const raw = Number(localStorage.getItem('sone:standard-seal-build-sec') ?? '0');
      return Number.isFinite(raw) && raw >= 0 && raw < 1500 ? Math.floor(raw) : 0;
    } catch {
      return 0;
    }
  });
  const [standardChainCount, setStandardChainCount] = useState<number>(0);
  const currentStretchSecRef = useRef<number>(0);
  const standardBuildSecRef = useRef<number>(initialStandardBuildSec);
  const standardChainCountRef = useRef<number>(0);
  const ledgerVisibleRef = useRef<boolean>(false);
  ledgerVisibleRef.current = ledgerOpen || (isIOSNative && iosTab === 'seals');
  const [, setStandardBuildRevision] = useState<number>(0);
  const setStandardBuildSec = useCallback((next: number) => {
    standardBuildSecRef.current = next;
    if (ledgerVisibleRef.current) {
      setStandardBuildRevision((revision) => revision + 1);
    }
  }, []);
  standardChainCountRef.current = standardChainCount;
  const [minutesOfDay, setMinutesOfDay] = useState<number>(
    () => initialPinnedMinutes ?? getCurrentLocalMinutes(),
  );
  const toastTimerRef = useRef<number | null>(null);
  const momentCopiedTimerRef = useRef<number | null>(null);
  const waveSnapshotRef = useRef<(() => number[]) | null>(null);
  const latestArtworkUrlRef = useRef<string>('');
  const pendingNativeNotifEnableRef = useRef<boolean>(false);

  const notificationsSupported = isNative || isNotificationSupported();
  const notificationsDenied = notifPermission === 'denied';
  const notificationsEnabled =
    notifPermission === 'granted' && notifPrefEnabled;

  useEffect(() => {
    let active = true;
    const fontSet = typeof document !== 'undefined' ? document.fonts : undefined;
    if (!fontSet) {
      setFontsReady(true);
      return;
    }
    void fontSet.ready.then(() => {
      if (active) setFontsReady(true);
    });
    return () => {
      active = false;
    };
  }, []);

  // Register production Service Worker with updateViaCache: 'none' for instant PWA deploys
  useEffect(() => {
    return registerSoneServiceWorker({
      isAudioPlaying: () => isPlayingRef.current,
      onUpdateReady: () => setUpdateReady(true),
    });
  }, []);

  useEffect(() => {
    if (!liveClock) return;
    let intervalId: number | null = null;
    const refresh = () => setMinutesOfDay(getCurrentLocalMinutes());
    const stop = () => {
      if (intervalId !== null) {
        window.clearInterval(intervalId);
        intervalId = null;
      }
    };
    const sync = () => {
      // A floating PiP slip stays on screen while the main tab is hidden.
      if (isHostHidden() && !pip.isOpen) {
        stop();
        return;
      }
      if (intervalId !== null) return;
      refresh();
      intervalId = window.setInterval(refresh, 30_000);
    };
    const unsubscribe = subscribeHostVisibility(sync);
    sync();
    return () => {
      unsubscribe();
      stop();
    };
  }, [liveClock, pip.isOpen]);

  const celestial = useMemo(
    () => computeCelestialState(minutesOfDay),
    [minutesOfDay],
  );
  const celestialRef = useRef(celestial);
  celestialRef.current = celestial;
  const liveClockRef = useRef(liveClock);
  liveClockRef.current = liveClock;

  const audio = useAudioEngine(
    persistence.lastConfig,
    persistence.saveLastConfig,
    persistence.modeConfigs,
    undefined,
    isNative,
  );

  const [loadedMix, setLoadedMix] = useState<{ key: string; name?: string } | null>(null);
  const printKey = useMemo(() => mixKey(audio.config), [audio.config]);
  const activeMix = loadedMix?.key === printKey ? loadedMix : null;
  // Keep the previous print during a fader drag. Transport and mode changes
  // still reach the shell immediately, without invalidating art on volume ticks.
  const [print, setPrint] = useState(() => ({
    key: printKey, mode: audio.config.mode, samples: samplesFromKey(printKey),
  }));
  const printMode = audio.config.mode;
  useEffect(() => {
    if (print.key === printKey) return;
    const update = () => setPrint({
      key: printKey, mode: printMode, samples: samplesFromKey(printKey),
    });
    if (print.mode !== printMode) return update();
    const id = window.setTimeout(update, 320);
    return () => window.clearTimeout(id);
  }, [print, printKey, printMode]);
  const printCode = useMemo(() => encodePrint(print.samples), [print]);
  const mixLibraryRef = useRef({ activeMix, presets: persistence.presets });
  mixLibraryRef.current = { activeMix, presets: persistence.presets };

  // Refs for timer callbacks so they always read fresh config & handlers
  const configRef = useRef<AudioMixConfig>(audio.config);
  const isPlayingRef = useRef<boolean>(audio.isPlaying);
  const timerHeldRef = useRef<boolean>(timerHeld);
  const autoRelaxRef = useRef<boolean>(autoRelaxOnBreak);
  const notificationsEnabledRef = useRef<boolean>(notificationsEnabled);
  const savedWorkMixRef = useRef<AudioMixConfig | null>(null);
  const triggerChimeRef = useRef(audio.triggerChime);
  const setConfigRef = useRef(audio.setConfig);
  const stopAudioRef = useRef(audio.stop);
  const logSessionRef = useRef(persistence.logSession);

  configRef.current = audio.config;
  isPlayingRef.current = audio.isPlaying;
  timerHeldRef.current = timerHeld;
  autoRelaxRef.current = autoRelaxOnBreak;
  notificationsEnabledRef.current = notificationsEnabled;
  triggerChimeRef.current = audio.triggerChime;
  setConfigRef.current = audio.setConfig;
  stopAudioRef.current = audio.stop;
  logSessionRef.current = persistence.logSession;

  // Apply persisted Ear-Warmth master tilt on mount / change
  const setEngineMasterWarmth = audio.setMasterWarmth;
  useEffect(() => {
    setEngineMasterWarmth(masterWarmth);
  }, [masterWarmth, setEngineMasterWarmth]);

  // Web only: native shells own the route via CoreAudio / AVAudioSession.
  const setEngineOutputRoute = audio.setAudioOutputRoute;
  useEffect(() => {
    if (isNative) return;
    if (webOutputRoutePref !== 'speakers') {
      setEngineOutputRoute(webOutputRoutePref);
      return;
    }
    const isPhone = /iPhone|iPod|Android.*Mobile/i.test(navigator.userAgent);
    setEngineOutputRoute(isPhone ? 'phone' : 'laptop');
  }, [isNative, webOutputRoutePref, setEngineOutputRoute]);

  const triggerUiFoley = useCallback((kind: UiFoleyKind) => {
    if (!isPlayingRef.current) return;
    audioEngine.playUiFoley(kind);
  }, []);

  const showToast = useCallback((message: string) => {
    if (postNativeToast(message)) {
      return;
    }
    setToastMessage(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 2400);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      if (momentCopiedTimerRef.current !== null) {
        window.clearTimeout(momentCopiedTimerRef.current);
      }
    };
  }, []);

  const handleTimerComplete = useCallback(
    (info: TimerCompletionInfo) => {
      const action = completionAction(info.mode, sleepFadeEnabledRef.current);
      if (action === 'stop') {
        // Silent Bedside Sleep completion: zero chime, zero notification buzz, smooth pause into rest
        stopAudioRef.current();
      } else if (action === 'alert') {
        if (info.mode !== 'pomodoro') {
          postNativeHaptic('success');
          triggerChimeRef.current(
            info.phase === 'work' ? 'focus-end' : 'break-end',
          );
        }
      }

      if (info.phase === 'work' && info.durationSec >= 60) {
        const now = Date.now();
        const cfg = configRef.current;
        const waveSignature = waveSnapshotRef.current?.();
        const mins = Math.max(1, Math.round(info.durationSec / 60));

        setFreshStampKey(now);
        if (action === 'alert') {
          triggerUiFoley('stamp');
          showToast(`Session stamped  ${mins}m ${MODE_META[cfg.mode].name}`);

          if (info.mode !== 'pomodoro' && notificationsEnabledRef.current) {
            void sendSessionNotification({
              title: 'Session stamped',
              body: `${mins}m ${MODE_META[cfg.mode].name} complete`,
              icon: latestArtworkUrlRef.current || undefined,
              silent: isPlayingRef.current,
              tag: 'sone-session',
            });
          }
        }

        const { activeMix, presets } = mixLibraryRef.current;
        const key = mixKey(cfg);
        const mixName = activeMix?.name ?? presets.find(p => mixKey(p.config) === key)?.name;
        void logSessionRef.current({
          mixHash: encodeMixToHash(cfg),
          mixName,
          mode: cfg.mode,
          source: cfg.music.source,
          binauralHz: cfg.binaural.enabled ? cfg.binaural.beatHz : 0,
          startedAt: now - info.durationSec * 1000,
          endedAt: now,
          durationSec: info.durationSec,
          completed: true,
          timerMode: info.mode,
          waveSignature,
        });
      }
    },
    [showToast, triggerUiFoley],
  );

  const handlePomodoroPhaseChange = useCallback((nextPhase: TimerPhase, minutes: number) => {
    postNativeHaptic('success');
    triggerChimeRef.current(nextPhase === 'break' ? 'focus-end' : 'break-end');

    let nextMode: MentalMode = configRef.current.mode;

    if (autoRelaxRef.current) {
      const currentMasterVolume = configRef.current.masterVolume;

      if (nextPhase === 'break') {
        if (configRef.current.mode !== 'relax') {
          savedWorkMixRef.current = cloneConfig(configRef.current);
        }
        const relaxMix = cloneConfig(MODE_PRESETS.relax);
        relaxMix.masterVolume = currentMasterVolume;
        nextMode = relaxMix.mode;
        setConfigRef.current(relaxMix);
      } else if (savedWorkMixRef.current) {
        const restoredMix = cloneConfig(savedWorkMixRef.current);
        restoredMix.masterVolume = currentMasterVolume;
        nextMode = restoredMix.mode;
        setConfigRef.current(restoredMix);
        savedWorkMixRef.current = null;
      }
    }

    if (notificationsEnabledRef.current) {
      if (nextPhase === 'break') {
        void sendSessionNotification({
          title: 'Work session complete',
          body: `${minutes}m break started — ${MODE_META[nextMode].name}`,
          icon: latestArtworkUrlRef.current || undefined,
          silent: isPlayingRef.current,
          tag: 'sone-session',
        });
      } else {
        void sendSessionNotification({
          title: 'Break complete',
          body: `Back to ${MODE_META[nextMode].name} — ${minutes}m work`,
          icon: latestArtworkUrlRef.current || undefined,
          silent: isPlayingRef.current,
          tag: 'sone-session',
        });
      }
    }
  }, []);

  const timer = useTimer({
    onComplete: handleTimerComplete,
    onPomodoroPhaseChange: handlePomodoroPhaseChange,
  });

  const timerStateRef = useRef(timer.state);
  timerStateRef.current = timer.state;

  // Coupled Play Seal: starts/pauses timer with audio unless timer is explicitly held
  const audioTogglePlay = audio.togglePlay;
  const timerStart = timer.start;
  const timerPause = timer.pause;
  const timerReset = timer.reset;
  const timerSkipPhase = timer.skipPhase;
  const timerSetMode = timer.setTimerMode;
  const timerSetDuration = timer.setDurationMinutes;

  const handleTogglePlay = useCallback(
    (silent = false) => {
      if (silent !== true) {
        postNativeHaptic('seal');
        triggerUiFoley('toggle');
      }
      if (!isPlayingRef.current) {
        void audioTogglePlay();
        if (followsPlayback(timerStateRef.current.mode, timerHeldRef.current)) {
          timerStart();
        }
      } else {
        void audioTogglePlay();
        if (timerStateRef.current.isRunning) {
          timerPause();
        }
      }
    },
    [audioTogglePlay, timerStart, timerPause, triggerUiFoley],
  );

  // Passive Listening Archive tracker & Continuous Standard Seal Builder (ticks every 5s while playing)
  const recordListeningTick = persistence.recordListeningTick;
  const recordStretchStarted = persistence.recordStretchStarted;
  useEffect(() => {
    if (!audio.isPlaying) {
      currentStretchSecRef.current = 0;
      setStandardChainCount(0);
      standardChainCountRef.current = 0;
      return;
    }

    recordStretchStarted();
    let lastTickMs = Date.now();

    const intervalId = window.setInterval(() => {
      const now = Date.now();
      const deltaSec = Math.max(1, Math.min(60, Math.round((now - lastTickMs) / 1000)));
      lastTickMs = now;

      const cfg = configRef.current;
      currentStretchSecRef.current += deltaSec;
      recordListeningTick(
        deltaSec,
        cfg.mode,
        currentSkyState(celestialRef.current, liveClockRef.current).phaseLabel,
        currentStretchSecRef.current,
      );

      // Standard open-ended listening (∞) continuously builds Forest-Pine Standard Seals!
      const isOpenStandard = timerStateRef.current.mode === 'infinite';
      if (!isOpenStandard) return;

      const nextBuild = standardBuildSecRef.current + deltaSec;
      if (nextBuild >= STANDARD_SEAL_GOAL_SEC) {
        const remainder = nextBuild % STANDARD_SEAL_GOAL_SEC;
        const nextChain = standardChainCountRef.current + 1;
        standardBuildSecRef.current = remainder;
        standardBuildUpdatedAtRef.current = now;
        standardChainCountRef.current = nextChain;
        setStandardBuildSec(remainder);
        setStandardChainCount(nextChain);
        try {
          localStorage.setItem('sone:standard-seal-build-sec', String(remainder));
          localStorage.setItem('sone:standard-build-updated-at', String(now));
        } catch {
          // Ignore storage quota errors
        }

        handleTimerComplete({
          mode: 'infinite',
          phase: 'work',
          durationSec: nextChain * STANDARD_SEAL_GOAL_SEC,
        });
      } else {
        standardBuildSecRef.current = nextBuild;
        standardBuildUpdatedAtRef.current = now;
        setStandardBuildSec(nextBuild);
        try {
          localStorage.setItem('sone:standard-seal-build-sec', String(nextBuild));
          localStorage.setItem('sone:standard-build-updated-at', String(now));
        } catch {
          // Ignore storage quota errors
        }
      }
    }, 5000);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [
    audio.isPlaying,
    recordListeningTick,
    recordStretchStarted,
    handleTimerComplete,
  ]);

  // Mirror external transport changes without releasing a deliberate timer hold.
  const prevIsPlayingRef = useRef<boolean>(audio.isPlaying);
  useEffect(() => {
    if (
      prevIsPlayingRef.current &&
      !audio.isPlaying &&
      timerStateRef.current.isRunning
    ) {
      timerPause();
    }
    if (
      !prevIsPlayingRef.current &&
      audio.isPlaying &&
      followsPlayback(timerStateRef.current.mode, timerHeldRef.current)
    ) {
      timerStart();
    }
    prevIsPlayingRef.current = audio.isPlaying;
  }, [audio.isPlaying, timerPause, timerStart]);

  // Tap-the-digits Hold / Resume (audio continues uninterrupted!)
  const handleTimerToggle = useCallback(() => {
    if (timerStateRef.current.isRunning) {
      timerPause();
      setTimerHeld(true);
    } else {
      setTimerHeld(false);
      timerStart();
    }
  }, [timerPause, timerStart]);

  const handleTimerReset = useCallback(() => {
    setTimerHeld(false);
    timerReset();
    if (isPlayingRef.current) {
      timerStart();
    }
  }, [timerReset, timerStart]);

  const handleSkipPhase = useCallback(() => {
    setTimerHeld(false);
    timerSkipPhase();
    if (isPlayingRef.current) {
      timerStart();
    }
  }, [timerSkipPhase, timerStart]);

  // Apply shared-moment (?m=, ?mode=, ?w=), embed (?timer=), or SEO route presets after persistence settles
  const applyMode = audio.applyMode;
  const setAudioConfig = audio.setConfig;
  useEffect(() => {
    if (!persistence.ready || sharedMomentAppliedRef.current) return;
    sharedMomentAppliedRef.current = true;
    const shared = sharedMomentRef.current;
    if (shared) {
      if (shared.mode && !decodeMixFromHash(window.location.hash)) {
        applyMode(shared.mode);
      }
      if (typeof shared.minutesOfDay === 'number') {
        setLiveClock(false);
        setMinutesOfDay(shared.minutesOfDay);
        showToast(`Shared moment: ${formatMinutesHHMM(shared.minutesOfDay)}`);
      }
    }
    const embedTimer = embedQueryRef.current?.timerMin;
    if (embedTimer === 'infinite') {
      timerSetMode('infinite');
    } else if (typeof embedTimer === 'number') {
      if (shared?.mode === 'pure') setSleepFadeEnabled(true);
      timerSetMode('countdown');
      timerSetDuration(embedTimer);
    }
  }, [persistence.ready, applyMode, showToast, timerSetMode, timerSetDuration]);

  useEffect(() => {
    if (typeof window === 'undefined' || isNative) return;
    const handlePopState = () => {
      setPathname(normalizePathname(window.location.pathname));
    };
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [isNative]);

  useEffect(() => {
    if (typeof document === 'undefined' || isNative) return;
    if (isAboutRoute) {
      document.title = 'Sone: Free, open-source focus and white noise audio';
    } else if (isEmbedRoute) {
      document.title = 'Sone Embed Player';
    } else if (activeSeoRoute) {
      document.title = activeSeoRoute.pageTitle;
    } else {
      document.title = DEFAULT_DOCUMENT_TITLE;
    }
  }, [isNative, isAboutRoute, isEmbedRoute, activeSeoRoute]);

  useEffect(() => {
    if (!persistence.ready || !activeSeoRoute) return;
    if (appliedSeoSlugRef.current === activeSeoRoute.slug) return;
    const isInitialLoad = appliedSeoSlugRef.current === null;
    appliedSeoSlugRef.current = activeSeoRoute.slug;

    // Respect explicit shared moment mode or #mix hash on initial load
    if (
      isInitialLoad &&
      (sharedMomentRef.current?.mode ||
        (typeof window !== 'undefined' && window.location.hash.startsWith('#mix=')))
    ) {
      return;
    }

    const { preset } = activeSeoRoute;
    applyMode(preset.mode);
    if (activeSeoRoute.slug === '/40hz-gamma') {
      setAudioConfig((prev) => ({
        ...prev,
        binaural: { ...MODE_PRESETS['adhd-gamma'].binaural, deliveryMode: 'auto' },
      }));
    }
    if (preset.atmospheres) {
      const atmPatch = preset.atmospheres;
      setAudioConfig((prev) => ({
        ...prev,
        noise: {
          ...prev.noise,
          ...atmPatch,
        },
      }));
    }
    if (preset.timerMode) {
      setTimerHeld(false);
      timerSetMode(preset.timerMode);
    }
    if (typeof preset.durationMin === 'number') {
      timerSetDuration(preset.durationMin);
    }
    if (typeof preset.sleepFade === 'boolean') {
      writeSleepFadeEnabled(preset.sleepFade);
      setSleepFadeEnabled(preset.sleepFade);
    }
  }, [
    persistence.ready,
    activeSeoRoute,
    applyMode,
    setAudioConfig,
    timerSetMode,
    timerSetDuration,
  ]);

  const navigateToPath = useCallback((nextPath: string) => {
    const normalized = normalizePathname(nextPath);
    if (typeof window !== 'undefined') {
      if (normalizePathname(window.location.pathname) !== normalized) {
        window.history.pushState(null, '', normalized);
      }
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
    setPathname(normalized);
  }, []);

  const handleCycleEmbedTimer = useCallback(() => {
    postNativeHaptic('tap');
    triggerUiFoley('toggle');
    setTimerHeld(false);
    const current = timerStateRef.current;
    if (configRef.current.mode === 'pure') setSleepFadeEnabled(true);
    if (current.mode === 'infinite') {
      timerSetMode('countdown');
      timerSetDuration(25);
      if (isPlayingRef.current) {
        timerStart();
      }
    } else if (current.durationMinutes <= 25) {
      timerSetMode('countdown');
      timerSetDuration(50);
      if (isPlayingRef.current) {
        timerStart();
      }
    } else if (current.durationMinutes <= 50) {
      timerSetMode('countdown');
      timerSetDuration(90);
      if (isPlayingRef.current) {
        timerStart();
      }
    } else {
      timerSetMode('infinite');
    }
  }, [timerSetMode, timerSetDuration, timerStart, triggerUiFoley]);

  // Sync PWA home-screen App Badge with today's completed session count
  useEffect(() => {
    void syncTodayAppBadge(persistence.stats.completedSessions);
  }, [persistence.stats.completedSessions]);

  const handleToggleNotifications = useCallback(async () => {
    if (isNative) {
      postNativeHaptic('tap');
      if (notifPermission === 'default') {
        pendingNativeNotifEnableRef.current = true;
        postNativeNotificationPermissionRequest();
        return;
      }
      if (notifPermission === 'denied') {
        showToast(
          isIOSNative
            ? 'Notifications blocked in iOS Settings'
            : 'Notifications blocked in macOS System Settings',
        );
        return;
      }
      const nextEnabled = !notifPrefEnabled;
      writeNotificationsEnabled(nextEnabled);
      setNotifPrefEnabled(nextEnabled);
      showToast(
        nextEnabled
          ? 'Session notifications enabled'
          : 'Session notifications off',
      );
      return;
    }

    if (!isNotificationSupported()) return;

    if (notifPermission === 'default') {
      const nextPerm = await requestNotificationPermission();
      setNotifPermission(nextPerm);
      if (nextPerm === 'granted') {
        writeNotificationsEnabled(true);
        setNotifPrefEnabled(true);
        showToast('Session notifications enabled');
      } else if (nextPerm === 'denied') {
        showToast('Notifications blocked in browser settings');
      }
      return;
    }

    if (notifPermission === 'granted') {
      const nextEnabled = !notifPrefEnabled;
      writeNotificationsEnabled(nextEnabled);
      setNotifPrefEnabled(nextEnabled);
      showToast(
        nextEnabled
          ? 'Session notifications enabled'
          : 'Session notifications off',
      );
    }
  }, [isNative, isIOSNative, notifPermission, notifPrefEnabled, showToast]);

  const handleToggleLiveActivities = useCallback(
    (enabled: boolean) => {
      postNativeHaptic('tap');
      writeLiveActivitiesEnabled(enabled);
      setLiveActivitiesEnabled(enabled);
      showToast(enabled ? 'Live Activities enabled' : 'Live Activities off');
    },
    [showToast],
  );

  const handleToggleMixWithOtherAudio = useCallback(
    (enabled: boolean) => {
      postNativeHaptic('tap');
      writeMixWithOtherAudio(enabled);
      setMixWithOtherAudio(enabled);
      postNativeMixWithOtherAudio(enabled);
      showToast(
        enabled ? 'Mixing under other audio enabled' : 'Primary audio mode',
      );
    },
    [showToast],
  );

  useEffect(() => {
    if (isIOSNative) {
      postNativeMixWithOtherAudio(mixWithOtherAudio);
    }
  }, [isIOSNative, mixWithOtherAudio]);

  const handleSetAutoRelaxOnBreak = useCallback((enabled: boolean) => {
    postNativeHaptic('tap');
    writeAutoRelaxOnBreak(enabled);
    setAutoRelaxOnBreak(enabled);
    const now = Date.now();
    prefsUpdatedAtRef.current = now;
    try {
      localStorage.setItem('sone:prefs-updated-at', String(now));
    } catch {
      // Ignore
    }
    setPrefsSyncTick((t) => t + 1);
  }, []);

  const handleSetUse24HourClock = useCallback((enabled: boolean) => {
    postNativeHaptic('tap');
    writeUse24HourClock(enabled);
    setUse24HourClock(enabled);
    const now = Date.now();
    prefsUpdatedAtRef.current = now;
    try {
      localStorage.setItem('sone:prefs-updated-at', String(now));
    } catch {
      // Ignore
    }
    setPrefsSyncTick((t) => t + 1);
  }, []);

  const handleMasterWarmthChange = useCallback((tilt: number) => {
    const clamped = Math.max(-1, Math.min(1, tilt));
    writeMasterWarmth(clamped);
    setMasterWarmth(clamped);
    const now = Date.now();
    prefsUpdatedAtRef.current = now;
    try {
      localStorage.setItem('sone:prefs-updated-at', String(now));
    } catch {
      // Ignore
    }
    setPrefsSyncTick((t) => t + 1);
  }, []);

  // Per-device hardware choice, so it stays out of preference sync.
  const handleWebOutputRoutePrefChange = useCallback(
    (pref: WebOutputRoutePref) => {
      writeWebOutputRoutePref(pref);
      setWebOutputRoutePref(pref);
    },
    [],
  );

  const handleToggleSleepFade = useCallback((enabled: boolean) => {
    postNativeHaptic('tap');
    writeSleepFadeEnabled(enabled);
    setSleepFadeEnabled(enabled);
  }, []);

  // Unified CRDT Sync Engine (Apple iCloud KVS + Zero-Account Encrypted Sync Phrase)
  const buildLocalSyncSnapshot = useCallback((): SoneSyncSnapshot => {
    return persistence.buildSyncSnapshot({
      preferences: {
        use24HourClock: use24HourClockRef.current,
        autoRelaxOnBreak: autoRelaxRef.current,
        masterWarmth: masterWarmthRef.current,
        updatedAt: prefsUpdatedAtRef.current,
      },
      standardBuildSec: standardBuildSecRef.current,
      standardBuildUpdatedAt: standardBuildUpdatedAtRef.current,
    });
  }, [persistence.buildSyncSnapshot]);

  const mergeAndApplyRemoteSnapshot = useCallback(
    async (
      remote: SoneSyncSnapshot,
    ): Promise<{ merged: SoneSyncSnapshot; localChanged: boolean }> => {
      const local = buildLocalSyncSnapshot();
      const merged = mergeSyncSnapshots(local, remote);
      const localChanged = !areSyncSnapshotsEquivalent(local, merged);
      if (!localChanged) {
        setLastSyncedAt(Date.now());
        return { merged, localChanged: false };
      }
      isApplyingRemoteSyncRef.current = true;
      try {
        await persistence.applySyncedSnapshot(merged);
        if (merged.preferences.updatedAt > prefsUpdatedAtRef.current) {
          prefsUpdatedAtRef.current = merged.preferences.updatedAt;
          try {
            localStorage.setItem(
              'sone:prefs-updated-at',
              String(merged.preferences.updatedAt),
            );
          } catch {
            // Ignore
          }
          writeUse24HourClock(merged.preferences.use24HourClock);
          setUse24HourClock(merged.preferences.use24HourClock);
          writeAutoRelaxOnBreak(merged.preferences.autoRelaxOnBreak);
          setAutoRelaxOnBreak(merged.preferences.autoRelaxOnBreak);
          if (typeof merged.preferences.masterWarmth === 'number') {
            writeMasterWarmth(merged.preferences.masterWarmth);
            setMasterWarmth(merged.preferences.masterWarmth);
          }
        }
        if (merged.standardBuildUpdatedAt > standardBuildUpdatedAtRef.current) {
          standardBuildUpdatedAtRef.current = merged.standardBuildUpdatedAt;
          standardBuildSecRef.current = merged.standardBuildSec;
          setStandardBuildSec(merged.standardBuildSec);
          try {
            localStorage.setItem(
              'sone:standard-seal-build-sec',
              String(merged.standardBuildSec),
            );
            localStorage.setItem(
              'sone:standard-build-updated-at',
              String(merged.standardBuildUpdatedAt),
            );
          } catch {
            // Ignore
          }
        }
        setLastSyncedAt(Date.now());
      } finally {
        window.setTimeout(() => {
          isApplyingRemoteSyncRef.current = false;
        }, 400);
      }
      return { merged, localChanged: true };
    },
    [buildLocalSyncSnapshot, persistence.applySyncedSnapshot],
  );

  const handleReceiveNativeCloudSnapshot = useCallback(
    async (jsonString: string) => {
      if (!persistence.ready) {
        pendingCloudJsonRef.current = jsonString;
        return;
      }
      const remote = parseSyncSnapshotJson(jsonString);
      if (!remote) return;
      const { merged } = await mergeAndApplyRemoteSnapshot(remote);
      if (
        iCloudAvailableRef.current &&
        !areSyncSnapshotsEquivalent(remote, merged)
      ) {
        postNativeCloudPush(JSON.stringify(merged));
      }
    },
    [persistence.ready, mergeAndApplyRemoteSnapshot],
  );

  // Multi-tab sync coordination: share synced remote snapshot/IV across open tabs so N tabs do 1 KV pull instead of N
  useEffect(() => {
    if (!syncPhrase || typeof BroadcastChannel === 'undefined') {
      syncChannelRef.current?.close();
      syncChannelRef.current = null;
      return;
    }
    let cancelled = false;
    let channel: BroadcastChannel | null = null;
    void getSyncSlotId(syncPhrase).then((slotId) => {
      if (cancelled) return;
      try {
        channel = new BroadcastChannel(`sone-sync-${slotId}`);
        syncChannelRef.current = channel;
        channel.onmessage = (event: MessageEvent) => {
          const msg = event.data as {
            type?: string;
            at?: number;
            iv?: string | null;
            remoteSnapshot?: SoneSyncSnapshot | null;
          } | null;
          if (!msg || msg.type !== 'synced') return;
          const activePhrase = syncPhraseRef.current;
          if (!activePhrase) return;
          if (typeof msg.at === 'number') {
            lastBroadcastSyncAtRef.current = Math.max(
              lastBroadcastSyncAtRef.current,
              msg.at,
            );
            lastPassiveSyncAtRef.current = Math.max(
              lastPassiveSyncAtRef.current,
              msg.at,
            );
            setLastSyncedAt(msg.at);
          }
          // Only cache the confirmed remote snapshot + IV; never run clear/reinsert out-of-lock
          // so another tab's unsynced IndexedDB writes are never overwritten.
          if (msg.remoteSnapshot && msg.iv) {
            lastSyncedPhraseRef.current = activePhrase;
            lastSyncedIvRef.current = msg.iv;
            lastRemoteSnapshotRef.current = msg.remoteSnapshot;
          }
        };
      } catch {
        // Ignore restricted BroadcastChannel environments
      }
    });
    return () => {
      cancelled = true;
      if (channel) {
        channel.close();
        if (syncChannelRef.current === channel) {
          syncChannelRef.current = null;
        }
      }
    };
  }, [syncPhrase]);

  const runPhraseSync = useCallback(
    async (
      phrase: string,
      options: {
        silent?: boolean;
        forcePush?: boolean;
        queueIfBusy?: boolean;
        pullOnly?: boolean;
        keepalive?: boolean;
      } = {},
    ): Promise<boolean> => {
      const {
        silent = true,
        forcePush = false,
        queueIfBusy = false,
        pullOnly = false,
        keepalive = false,
      } = options;
      if (phraseSyncInFlightRef.current) {
        if (forcePush || !silent || queueIfBusy) {
          phraseSyncQueuedRef.current = true;
        }
        return true;
      }
      phraseSyncInFlightRef.current = true;
      setSyncBusy(true);
      setSyncError(null);

      const executeSync = async (isConflictRetry = false): Promise<boolean> => {
        // If ANOTHER tab broadcast a fresh sync while we waited on the cross-tab lock, skip redundant pull
        if (
          pullOnly &&
          !forcePush &&
          !isConflictRetry &&
          lastSyncedPhraseRef.current === phrase &&
          Date.now() - lastBroadcastSyncAtRef.current < 5_000
        ) {
          return true;
        }

        const capturedDirtyGen = phraseDirtyGenRef.current;
        const hasCachedBase =
          !isConflictRetry &&
          lastSyncedPhraseRef.current === phrase &&
          Boolean(lastSyncedIvRef.current) &&
          lastRemoteSnapshotRef.current !== null;
        const haveIv = hasCachedBase
          ? (lastSyncedIvRef.current ?? undefined)
          : undefined;

        const pulled = await pullEncryptedSyncSnapshot(phrase, { haveIv });
        if (pulled.error) {
          setSyncError(pulled.error);
          if (!silent) showToast(pulled.error);
          return false;
        }

        let remoteBaseline: SoneSyncSnapshot | null = null;
        let toPush: SoneSyncSnapshot;
        let localChanged = false;

        if (pulled.notModified) {
          // 304 Not Modified: remote still matches lastRemoteSnapshotRef — NEVER treat as missing!
          remoteBaseline =
            lastSyncedPhraseRef.current === phrase
              ? lastRemoteSnapshotRef.current
              : null;
          if (pulled.iv) {
            lastSyncedPhraseRef.current = phrase;
            lastSyncedIvRef.current = pulled.iv;
          }
          const local = buildLocalSyncSnapshot();
          toPush = remoteBaseline
            ? mergeSyncSnapshots(local, remoteBaseline)
            : local;
        } else if (pulled.snapshot) {
          remoteBaseline = pulled.snapshot;
          const res = await mergeAndApplyRemoteSnapshot(pulled.snapshot);
          toPush = res.merged;
          localChanged = res.localChanged;
          lastSyncedPhraseRef.current = phrase;
          lastSyncedIvRef.current = pulled.iv ?? null;
          lastRemoteSnapshotRef.current = pulled.snapshot;
        } else {
          // Genuinely empty remote slot (404)
          lastSyncedPhraseRef.current = phrase;
          lastSyncedIvRef.current = null;
          lastRemoteSnapshotRef.current = null;
          toPush = buildLocalSyncSnapshot();
        }

        const differsFromRemote =
          !remoteBaseline || !areSyncSnapshotsEquivalent(remoteBaseline, toPush);
        const remoteNeedsUpdate =
          forcePush || !remoteBaseline || (!pullOnly && differsFromRemote);

        if (remoteNeedsUpdate) {
          const baseIv =
            lastSyncedPhraseRef.current === phrase && lastSyncedIvRef.current
              ? lastSyncedIvRef.current
              : undefined;
          const pushed = await pushEncryptedSyncSnapshot(toPush, phrase, {
            keepalive,
            baseIv,
          });
          if (pushed.conflict) {
            lastSyncedIvRef.current = null;
            if (!keepalive && !isConflictRetry) {
              return executeSync(true);
            }
            return false;
          }
          if (!pushed.ok) {
            setSyncError(pushed.error ?? 'Sync upload failed');
            if (!silent) showToast(pushed.error ?? 'Sync upload failed');
            return false;
          }
          lastSyncedPhraseRef.current = phrase;
          lastSyncedIvRef.current = pushed.iv ?? null;
          lastRemoteSnapshotRef.current = toPush;
          lastPhrasePushAtRef.current = Date.now();
          if (phraseDirtyGenRef.current === capturedDirtyGen) {
            phraseDirtyRef.current = false;
          }
        } else if (!differsFromRemote && phraseDirtyGenRef.current === capturedDirtyGen) {
          phraseDirtyRef.current = false;
        }

        const now = Date.now();
        lastPassiveSyncAtRef.current = now;
        setLastSyncedAt(now);
        // Broadcast only the confirmed remote snapshot matching lastSyncedIvRef (never an unpushed local merge)
        if (
          syncChannelRef.current &&
          syncPhraseRef.current === phrase &&
          lastSyncedIvRef.current &&
          lastRemoteSnapshotRef.current
        ) {
          try {
            syncChannelRef.current.postMessage({
              type: 'synced',
              at: now,
              iv: lastSyncedIvRef.current,
              remoteSnapshot: lastRemoteSnapshotRef.current,
            });
          } catch {
            // Ignore closed/unsupported BroadcastChannel
          }
        }
        if (iCloudAvailableRef.current && (localChanged || remoteNeedsUpdate)) {
          postNativeCloudPush(JSON.stringify(toPush));
        }
        return true;
      };

      try {
        if (
          !keepalive &&
          typeof navigator !== 'undefined' &&
          navigator.locks?.request
        ) {
          const slotId = await getSyncSlotId(phrase);
          return await navigator.locks.request(`sone-sync-${slotId}`, () =>
            executeSync(false),
          );
        }
        return await executeSync(false);
      } finally {
        phraseSyncInFlightRef.current = false;
        setSyncBusy(false);
        if (phraseSyncQueuedRef.current) {
          phraseSyncQueuedRef.current = false;
          const activePhrase = syncPhraseRef.current;
          if (activePhrase) {
            window.setTimeout(() => {
              void runPhraseSync(activePhrase, { silent: true });
            }, 300);
          }
        }
      }
    },
    [buildLocalSyncSnapshot, mergeAndApplyRemoteSnapshot, showToast],
  );

  const handleCreateSyncPhrase = useCallback(async () => {
    postNativeHaptic('tap');
    const fresh = generateSyncPhrase();
    setSyncBusy(true);
    setSyncError(null);
    try {
      const snapshot = buildLocalSyncSnapshot();
      const pushed = await pushEncryptedSyncSnapshot(snapshot, fresh);
      if (!pushed.ok) {
        setSyncError(pushed.error ?? 'Could not create sync phrase');
        showToast(pushed.error ?? 'Could not create sync phrase');
        return;
      }
      writeSyncPhrase(fresh);
      setSyncPhrase(fresh);
      const now = Date.now();
      lastSyncedPhraseRef.current = fresh;
      lastSyncedIvRef.current = pushed.iv ?? null;
      lastRemoteSnapshotRef.current = snapshot;
      lastPassiveSyncAtRef.current = now;
      lastPhrasePushAtRef.current = now;
      phraseDirtyRef.current = false;
      setLastSyncedAt(now);
      showToast('Encrypted sync phrase created');
    } finally {
      setSyncBusy(false);
    }
  }, [buildLocalSyncSnapshot, showToast]);

  const handleConnectSyncPhrase = useCallback(
    async (rawPhrase: string) => {
      const normalized = normalizeSyncPhrase(rawPhrase);
      if (normalized.length < 8) {
        setSyncError('Phrase must be at least 8 characters');
        return;
      }
      postNativeHaptic('tap');
      if (lastSyncedPhraseRef.current !== normalized) {
        lastSyncedPhraseRef.current = null;
        lastSyncedIvRef.current = null;
        lastRemoteSnapshotRef.current = null;
      }
      const ok = await runPhraseSync(normalized, {
        silent: false,
        forcePush: true,
      });
      if (ok) {
        writeSyncPhrase(normalized);
        setSyncPhrase(normalized);
        showToast('Devices synced with phrase');
      }
    },
    [runPhraseSync, showToast],
  );

  const handleDisconnectSyncPhrase = useCallback(() => {
    postNativeHaptic('tap');
    writeSyncPhrase(null);
    setSyncPhrase(null);
    setSyncError(null);
    lastSyncedPhraseRef.current = null;
    lastSyncedIvRef.current = null;
    lastRemoteSnapshotRef.current = null;
    showToast('Sync phrase disconnected');
  }, [showToast]);

  const handleManualSync = useCallback(async () => {
    postNativeHaptic('tap');
    if (iCloudAvailableRef.current) {
      postNativeCloudPull();
      postNativeCloudPush(JSON.stringify(buildLocalSyncSnapshot()));
      setLastSyncedAt(Date.now());
    }
    const phrase = syncPhraseRef.current;
    if (phrase) {
      const ok = await runPhraseSync(phrase, { silent: false, forcePush: true });
      if (ok) showToast('Synced cleanly');
    } else if (iCloudAvailableRef.current) {
      showToast('iCloud synced');
    }
  }, [buildLocalSyncSnapshot, runPhraseSync, showToast]);

  // Passive event-driven pull-only refresh (60s cooldown prevents Alt-Tab KV read/write churn)
  const triggerPassiveSync = useCallback(
    (bypassCooldown = false) => {
      if (!persistence.ready) return;
      const now = Date.now();
      if (!bypassCooldown && now - lastPassiveSyncAtRef.current < 60_000) {
        return;
      }
      lastPassiveSyncAtRef.current = now;
      if (iCloudAvailableRef.current) {
        postNativeCloudPull();
      }
      if (syncPhraseRef.current) {
        void runPhraseSync(syncPhraseRef.current, {
          silent: true,
          pullOnly: true,
        });
      }
    },
    [persistence.ready, runPhraseSync],
  );

  // Process any iCloud snapshot that arrived before IndexedDB finished hydrating + initial phrase pull
  const initialSyncDoneRef = useRef<boolean>(false);
  useEffect(() => {
    if (!persistence.ready) return;
    if (pendingCloudJsonRef.current) {
      const queued = pendingCloudJsonRef.current;
      pendingCloudJsonRef.current = null;
      void handleReceiveNativeCloudSnapshot(queued);
    }
    if (!initialSyncDoneRef.current) {
      initialSyncDoneRef.current = true;
      triggerPassiveSync(true);
    }
  }, [persistence.ready, handleReceiveNativeCloudSnapshot, triggerPassiveSync]);

  // Event-driven freshness + low-cost dirty flush on background/tab close (zero aggressive polling)
  useEffect(() => {
    const flushDirtyOnHide = () => {
      if (!persistence.ready || isApplyingRemoteSyncRef.current) return;
      if (!phraseDirtyRef.current) return;
      if (iCloudAvailableRef.current) {
        postNativeCloudPush(JSON.stringify(buildLocalSyncSnapshot()));
      }
      const phrase = syncPhraseRef.current;
      const now = Date.now();
      // Keep >= 2 min between passive background KV writes so rapid window switching never spams KV
      if (!phrase || now - lastPhrasePushAtRef.current < 120_000) return;
      if (phraseSyncInFlightRef.current || hideFlushInFlightRef.current) return;

      // Skip the KV GET on hide when we have a known base IV + snapshot: merge locally and send an
      // optimistic ?base= keepalive PUT (409 on conflict leaves data dirty for the next visible pull).
      if (
        lastSyncedPhraseRef.current === phrase &&
        lastSyncedIvRef.current &&
        lastRemoteSnapshotRef.current
      ) {
        const baseIv = lastSyncedIvRef.current;
        const capturedDirtyGen = phraseDirtyGenRef.current;
        const merged = mergeSyncSnapshots(
          buildLocalSyncSnapshot(),
          lastRemoteSnapshotRef.current,
        );
        if (areSyncSnapshotsEquivalent(lastRemoteSnapshotRef.current, merged)) {
          if (phraseDirtyGenRef.current === capturedDirtyGen) {
            phraseDirtyRef.current = false;
          }
          return;
        }
        hideFlushInFlightRef.current = true;
        void pushEncryptedSyncSnapshot(merged, phrase, {
          keepalive: true,
          baseIv,
        })
          .then((pushed) => {
            if (pushed.ok && syncPhraseRef.current === phrase) {
              const doneAt = Date.now();
              lastPhrasePushAtRef.current = doneAt;
              lastSyncedPhraseRef.current = phrase;
              lastSyncedIvRef.current = pushed.iv ?? null;
              lastRemoteSnapshotRef.current = merged;
              if (phraseDirtyGenRef.current === capturedDirtyGen) {
                phraseDirtyRef.current = false;
              }
              lastPassiveSyncAtRef.current = doneAt;
              setLastSyncedAt(doneAt);
              if (lastSyncedIvRef.current) {
                try {
                  syncChannelRef.current?.postMessage({
                    type: 'synced',
                    at: doneAt,
                    iv: lastSyncedIvRef.current,
                    remoteSnapshot: merged,
                  });
                } catch {
                  // Ignore
                }
              }
            } else if (pushed.conflict && syncPhraseRef.current === phrase) {
              lastSyncedIvRef.current = null;
            }
          })
          .finally(() => {
            hideFlushInFlightRef.current = false;
          });
        return;
      }

      void runPhraseSync(phrase, { silent: true, keepalive: true });
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        triggerPassiveSync(false);
      } else {
        flushDirtyOnHide();
      }
    };
    const onFocus = () => {
      triggerPassiveSync(false);
    };
    const onOnline = () => {
      triggerPassiveSync(true);
    };
    const onPageHide = () => {
      flushDirtyOnHide();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnline);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [persistence.ready, buildLocalSyncSnapshot, runPhraseSync, triggerPassiveSync]);

  // Quietly refresh synced seals/stats/settings when opening Seals or Settings
  const viewingSyncSurface =
    ledgerOpen ||
    settingsOpen ||
    (isIOSNative && (iosTab === 'seals' || iosTab === 'settings'));
  useEffect(() => {
    if (viewingSyncSurface) {
      triggerPassiveSync(false);
    }
  }, [viewingSyncSurface, triggerPassiveSync]);

  // Urgent auto-sync (4s debounce): Seals earned, Presets saved/edited/deleted, Pins, or Settings changed
  useEffect(() => {
    if (!persistence.ready || isApplyingRemoteSyncRef.current) return;
    if (persistence.syncRevision === 0 && prefsSyncTick === 0) return;
    if (!iCloudAvailable && !syncPhrase) return;

    if (syncPhrase) {
      phraseDirtyGenRef.current += 1;
      phraseDirtyRef.current = true;
      urgentSyncPendingRef.current = true;
    }
    const timerId = window.setTimeout(() => {
      urgentSyncPendingRef.current = false;
      if (isApplyingRemoteSyncRef.current) {
        phraseDirtyGenRef.current += 1;
        phraseDirtyRef.current = true;
        return;
      }
      if (iCloudAvailableRef.current) {
        postNativeCloudPush(JSON.stringify(buildLocalSyncSnapshot()));
        setLastSyncedAt(Date.now());
      }
      if (syncPhraseRef.current) {
        void runPhraseSync(syncPhraseRef.current, {
          silent: true,
          queueIfBusy: true,
        });
      }
    }, 4000);

    return () => {
      urgentSyncPendingRef.current = false;
      window.clearTimeout(timerId);
    };
  }, [
    persistence.ready,
    persistence.syncRevision,
    prefsSyncTick,
    iCloudAvailable,
    syncPhrase,
    buildLocalSyncSnapshot,
    runPhraseSync,
  ]);

  // Passive changes (listening archive ticks & fader tweaks): mark dirty without hammering Cloudflare KV!
  // Local IndexedDB still persists every 15s; iCloud KVS updates every ~45s (free local IPC);
  // Cloudflare KV flushes cleanly on pause, background/close, or 20-min long-session checkpoints.
  useEffect(() => {
    if (!persistence.ready || isApplyingRemoteSyncRef.current) return;
    if (persistence.passiveSyncRevision === 0) return;
    phraseDirtyGenRef.current += 1;
    phraseDirtyRef.current = true;
    const now = Date.now();
    if (
      iCloudAvailableRef.current &&
      now - lastICloudPassivePushAtRef.current >= 45_000
    ) {
      lastICloudPassivePushAtRef.current = now;
      postNativeCloudPush(JSON.stringify(buildLocalSyncSnapshot()));
    }
  }, [
    persistence.ready,
    persistence.passiveSyncRevision,
    buildLocalSyncSnapshot,
  ]);

  // Flush dirty passive archive/mix cleanly when user pauses playback (so Mac -> iPhone stays fresh)
  useEffect(() => {
    const wasPlaying = prevSyncPlayingRef.current;
    prevSyncPlayingRef.current = audio.isPlaying;
    if (!wasPlaying || audio.isPlaying) return;
    if (!persistence.ready || !phraseDirtyRef.current) return;
    if (iCloudAvailableRef.current) {
      postNativeCloudPush(JSON.stringify(buildLocalSyncSnapshot()));
      lastICloudPassivePushAtRef.current = Date.now();
    }
    const phrase = syncPhraseRef.current;
    // Skip duplicate pause write if an urgent sync (e.g. seal completion) is already armed for <= 4s
    if (
      phrase &&
      !urgentSyncPendingRef.current &&
      Date.now() - lastPhrasePushAtRef.current >= 30_000
    ) {
      void runPhraseSync(phrase, { silent: true });
    }
  }, [audio.isPlaying, persistence.ready, buildLocalSyncSnapshot, runPhraseSync]);

  // Long continuous session checkpoint: at most 1 Cloudflare KV write every 20 minutes while playing
  useEffect(() => {
    if (!persistence.ready || !audio.isPlaying || !syncPhrase) return;
    const intervalId = window.setInterval(() => {
      if (!phraseDirtyRef.current || isApplyingRemoteSyncRef.current) return;
      const phrase = syncPhraseRef.current;
      if (phrase) {
        void runPhraseSync(phrase, { silent: true });
      }
    }, 20 * 60 * 1000);
    return () => window.clearInterval(intervalId);
  }, [persistence.ready, audio.isPlaying, syncPhrase, runPhraseSync]);

  // Drive neuro-acoustic Brainwave Session Arc + Bedside Sleep Fade smoothly during timed sessions
  const setSessionArcProgress = audio.setSessionArcProgress;
  const setSleepFadeGain = audio.setSleepFadeGain;
  useEffect(() => {
    const isSleepCountdown =
      timer.state.mode === 'countdown' && sleepFadeEnabled;
    const arcEligible =
      timer.state.isRunning &&
      timer.state.mode !== 'infinite' &&
      (timer.state.mode !== 'pomodoro' || timer.state.phase === 'work') &&
      timer.state.totalSec > 0;

    if (arcEligible) {
      const arcProgress = Math.max(
        0,
        Math.min(1, timer.state.elapsedSec / Math.max(1, timer.state.totalSec)),
      );
      setSessionArcProgress(arcProgress, timer.state.totalSec, isSleepCountdown);
    } else {
      setSessionArcProgress(null, 0, false);
    }

    const fade = sleepEnvelope(timer.state, sleepFadeEnabled);
    setSleepFadeGain(fade.gain, fade.remainingSec, fade.windowSec);
  }, [
    setSessionArcProgress,
    setSleepFadeGain,
    timer.state.progress,
    sleepFadeEnabled,
    timer.state.isRunning,
    timer.state.mode,
    timer.state.phase,
    timer.state.elapsedSec,
    timer.state.remainingSec,
    timer.state.totalSec,
  ]);

  // Sync Document PiP theme with live circadian cotton paper & ink tokens
  const pipIsOpen = pip.isOpen;
  const pipSyncTheme = pip.syncTheme;
  useEffect(() => {
    if (!pipIsOpen) return;
    const rafId = window.requestAnimationFrame(() => {
      pipSyncTheme();
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [pipIsOpen, pipSyncTheme, celestial]);

  // Sync Lock Screen / MediaSession position state with finite timer
  const setMediaTimerState = audio.setMediaTimerState;
  useEffect(() => {
    setMediaTimerState({
      mode: timer.state.mode,
      phase: timer.state.phase,
      isRunning: timer.state.isRunning,
      totalSec: timer.state.totalSec,
      remainingSec: timer.state.remainingSec,
    });
  }, [
    setMediaTimerState,
    timer.state.mode,
    timer.state.phase,
    timer.state.isRunning,
    timer.state.totalSec,
    timer.state.remainingSec,
  ]);

  // Update dynamic cotton-paper favicon & MediaSession album artwork (debounced during sky scrubs)
  const setMediaArtwork = audio.setMediaArtwork;
  const lastArtworkImmediateKeyRef = useRef<string>('');
  useEffect(() => {
    if (print.mode !== audio.config.mode) return;
    const immediateKey = `${printCode}:${audio.isPlaying}:${fontsReady}`;
    const isImmediate = immediateKey !== lastArtworkImmediateKeyRef.current;
    lastArtworkImmediateKeyRef.current = immediateKey;

    const run = () => {
      const sky = currentSkyState(celestialRef.current, liveClockRef.current);
      if (!isNative) {
        updateDynamicFavicon({
          isPlaying: audio.isPlaying,
          celestial: sky,
        });
      }
      const artworkDataUrl = generateMediaArtworkDataUrl({
        samples: print.samples,
        isPlaying: audio.isPlaying,
        celestial: sky,
      });
      if (artworkDataUrl) {
        latestArtworkUrlRef.current = artworkDataUrl;
        setMediaArtwork(artworkDataUrl);
      }
    };

    if (isImmediate) {
      run();
      return;
    }

    const timerId = window.setTimeout(run, 360);
    return () => window.clearTimeout(timerId);
  }, [
    audio.config.mode,
    audio.isPlaying,
    celestial.phaseLabel,
    celestial.paperBase,
    fontsReady,
    print,
    printCode,
    isNative,
    setMediaArtwork,
  ]);

  // Global keyboard shortcuts: Space (play/pause), L (Lab), , (Settings), 1-5 (modes), N (next variation), M (mute), ↑/↓ (volume)
  const lastNonZeroVolumeRef = useRef<number>(0.78);
  useEffect(() => {
    if (audio.config.masterVolume > 0.005) {
      lastNonZeroVolumeRef.current = audio.config.masterVolume;
    }
  }, [audio.config.masterVolume]);

  useEffect(() => {
    const MODE_SHORTCUTS: Record<string, MentalMode> = {
      '1': 'pure',
      '2': 'relax',
      '3': 'focus',
      '4': 'adhd-beta',
      '5': 'adhd-gamma',
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      if (isAboutRoute || isEmbedRoute) return;

      const target = event.target as HTMLElement | null;
      const isTextInput =
        target !== null &&
        ((target.tagName === 'INPUT' &&
          (target as HTMLInputElement).type !== 'range') ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (isTextInput) return;

      if (event.key === ',' && !event.repeat && !ledgerOpen && !labOpen) {
        event.preventDefault();
        if (isIOSNative) {
          transitionToIosTab('settings');
        } else {
          setSettingsOpen((prev) => !prev);
        }
        return;
      }

      if (ledgerOpen || settingsOpen) return;

      if ((event.key === 'l' || event.key === 'L') && !event.repeat) {
        event.preventDefault();
        if (isIOSNative) {
          transitionToIosTab(iosTabRef.current === 'lab' ? 'home' : 'lab');
        } else {
          setLabOpen((prev) => !prev);
        }
        return;
      }

      if (event.code === 'Space' && !event.repeat) {
        if (
          target &&
          (target.tagName === 'BUTTON' ||
            target.getAttribute('role') === 'switch' ||
            target.getAttribute('role') === 'radio')
        ) {
          return;
        }
        event.preventDefault();
        handleTogglePlay();
        return;
      }

      if (labOpen) return;

      const modeFromDigit = MODE_SHORTCUTS[event.key];
      if (modeFromDigit && !event.repeat) {
        event.preventDefault();
        macActionsRef.current.setMode(modeFromDigit);
        return;
      }

      if ((event.key === 'n' || event.key === 'N') && !event.repeat) {
        if (isPlayingRef.current && configRef.current.mode !== 'pure') {
          event.preventDefault();
          macActionsRef.current.nextVariation();
        }
        return;
      }

      if ((event.key === 'm' || event.key === 'M') && !event.repeat) {
        event.preventDefault();
        const cur = configRef.current.masterVolume;
        macActionsRef.current.setMasterVolume(
          cur > 0.005 ? 0 : Math.max(0.15, lastNonZeroVolumeRef.current || 0.78),
        );
        return;
      }

      if (
        (event.key === 'ArrowUp' || event.key === 'ArrowDown') &&
        (!target ||
          (target.getAttribute('role') !== 'slider' &&
            target.tagName !== 'INPUT'))
      ) {
        event.preventDefault();
        const delta = event.key === 'ArrowUp' ? 0.05 : -0.05;
        const next = Math.max(
          0,
          Math.min(1, Math.round((configRef.current.masterVolume + delta) * 100) / 100),
        );
        macActionsRef.current.setMasterVolume(next);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleTogglePlay,
    isAboutRoute,
    isEmbedRoute,
    isIOSNative,
    labOpen,
    ledgerOpen,
    settingsOpen,
  ]);

  const handleBinauralChange = useCallback(
    (patch: Partial<BinauralConfig>) => {
      audio.setConfig((prev) => ({
        ...prev,
        binaural: { ...prev.binaural, ...patch },
      }));
    },
    [audio.setConfig],
  );

  const handleMusicChange = useCallback(
    (patch: Partial<MusicConfig>) => {
      const prevMusic = configRef.current.music;
      if (
        (typeof patch.drumsEnabled === 'boolean' &&
          patch.drumsEnabled !== prevMusic.drumsEnabled) ||
        (typeof patch.melodyEnabled === 'boolean' &&
          patch.melodyEnabled !== prevMusic.melodyEnabled)
      ) {
        triggerUiFoley('toggle');
      }
      audio.setConfig((prev) => ({
        ...prev,
        music: { ...prev.music, ...patch },
      }));
    },
    [audio.setConfig, triggerUiFoley],
  );

  const handleNeuralChange = useCallback(
    (patch: Partial<NeuralDspConfig>) => {
      audio.setConfig((prev) => ({
        ...prev,
        neural: { ...prev.neural, ...patch },
      }));
    },
    [audio.setConfig],
  );

  const handleNoiseChange = useCallback(
    (patch: Partial<NoiseMixerConfig>) => {
      const prevNoise = configRef.current.noise;
      let toggledLayer = false;
      for (const key of ATMOSPHERE_KEYS) {
        const nextVal = patch[key];
        if (typeof nextVal === 'number') {
          const wasOn = (prevNoise[key] ?? 0) > 0.005;
          const nowOn = nextVal > 0.005;
          if (wasOn !== nowOn) {
            toggledLayer = true;
            break;
          }
        }
      }
      if (toggledLayer) {
        triggerUiFoley('toggle');
      }
      audio.setConfig((prev) => ({
        ...prev,
        noise: { ...prev.noise, ...patch },
      }));
    },
    [audio.setConfig, triggerUiFoley],
  );

  const pinnedAtmospheresRef = useRef(persistence.pinnedAtmospheres);
  pinnedAtmospheresRef.current = persistence.pinnedAtmospheres;

  const lastPureWarmthAnchorRef = useRef<number | null>(null);
  const lastPureMotionAnchorRef = useRef<number | null>(null);

  const handleNoiseWarmthChange = useCallback(
    (rawWarmth: number) => {
      const warmth = Math.max(0, Math.min(1, rawWarmth));
      const hitAnchor =
        warmth <= 0.005 ? 0 : Math.abs(warmth - 0.5) <= 0.005 ? 0.5 : warmth >= 0.995 ? 1 : null;
      if (hitAnchor !== null && hitAnchor !== lastPureWarmthAnchorRef.current) {
        lastPureWarmthAnchorRef.current = hitAnchor;
        triggerUiFoley('toggle');
      } else if (hitAnchor === null) {
        lastPureWarmthAnchorRef.current = null;
      }
      audio.setConfig((prev) => {
        const cur = prev.noiseTone ?? DEFAULT_NOISE_TONE;
        return {
          ...prev,
          noiseTone: {
            warmth: Math.round(warmth * 1000) / 1000,
            motion: cur.motion,
            meander: cur.meander,
            perSound: cur.perSound,
          },
        };
      });
    },
    [audio.setConfig, triggerUiFoley],
  );

  const handleNoiseMotionChange = useCallback(
    (rawMotion: number) => {
      const motion = Math.max(0, Math.min(1, rawMotion));
      const hitAnchor =
        motion <= 0.005 ? 0 : Math.abs(motion - 0.5) <= 0.005 ? 0.5 : motion >= 0.995 ? 1 : null;
      if (hitAnchor !== null && hitAnchor !== lastPureMotionAnchorRef.current) {
        lastPureMotionAnchorRef.current = hitAnchor;
        triggerUiFoley('toggle');
      } else if (hitAnchor === null) {
        lastPureMotionAnchorRef.current = null;
      }
      audio.setConfig((prev) => {
        const cur = prev.noiseTone ?? DEFAULT_NOISE_TONE;
        return {
          ...prev,
          noiseTone: {
            warmth: cur.warmth,
            motion: Math.round(motion * 1000) / 1000,
            meander: cur.meander,
            perSound: cur.perSound,
          },
        };
      });
    },
    [audio.setConfig, triggerUiFoley],
  );

  const handleNoiseMeanderChange = useCallback(
    (meander: boolean) => {
      audio.setConfig((prev) => {
        const cur = prev.noiseTone ?? DEFAULT_NOISE_TONE;
        return {
          ...prev,
          noiseTone: {
            warmth: cur.warmth,
            motion: cur.motion,
            meander,
            perSound: cur.perSound,
          },
        };
      });
    },
    [audio.setConfig],
  );

  const handlePerSoundSculptChange = useCallback(
    (key: AtmosphereKey, patch: Partial<AtmosphereVoiceSculpt>) => {
      audio.setConfig((prev) => {
        const cur = prev.noiseTone ?? DEFAULT_NOISE_TONE;
        const existing = cur.perSound?.[key] ?? {};
        const nextEntry: Partial<AtmosphereVoiceSculpt> = { ...existing };
        if (typeof patch.tone === 'number' && Number.isFinite(patch.tone)) {
          nextEntry.tone = Math.round(Math.max(0, Math.min(1, patch.tone)) * 1000) / 1000;
        }
        if (typeof patch.motion === 'number' && Number.isFinite(patch.motion)) {
          nextEntry.motion =
            Math.round(Math.max(0, Math.min(1, patch.motion)) * 1000) / 1000;
        }
        return {
          ...prev,
          noiseTone: {
            warmth: cur.warmth,
            motion: cur.motion,
            meander: cur.meander,
            perSound: {
              ...cur.perSound,
              [key]: nextEntry,
            },
          },
        };
      });
    },
    [audio.setConfig],
  );

  const handleResetPerSoundSculpt = useCallback(
    (key: AtmosphereKey) => {
      audio.setConfig((prev) => {
        const cur = prev.noiseTone ?? DEFAULT_NOISE_TONE;
        if (!cur.perSound || !(key in cur.perSound)) {
          return prev;
        }
        const nextPerSound = { ...cur.perSound };
        delete nextPerSound[key];
        return {
          ...prev,
          noiseTone: {
            warmth: cur.warmth,
            motion: cur.motion,
            meander: cur.meander,
            perSound: nextPerSound,
          },
        };
      });
    },
    [audio.setConfig],
  );

  const handleSelectMode = useCallback(
    (mode: MentalMode, silent = false) => {
      if (silent !== true) {
        postNativeHaptic('tap');
        if (mode !== configRef.current.mode) {
          triggerUiFoley('mode');
        }
      }
      if (mode === 'pure') {
        audio.applyMode('pure');
        audio.setConfig((prev) => {
          if (prev.mode !== 'pure') return prev;
          const hasAnyNoise = ATMOSPHERE_KEYS.some(
            (k) => (prev.noise[k] ?? 0) > 0.005,
          );
          if (hasAnyNoise) return prev;
          const preferredKey: AtmosphereKey =
            pinnedAtmospheresRef.current[0] ?? 'brown';
          return {
            ...prev,
            noise: {
              ...prev.noise,
              [preferredKey]: 0.42,
            },
          };
        });
        return;
      }
      audio.applyMode(mode);
    },
    [audio.applyMode, audio.setConfig, triggerUiFoley],
  );

  const resetModeConfig = persistence.resetModeConfig;
  const audioResetMode = audio.resetMode;
  const handleResetCurrentMode = useCallback(() => {
    const mode = configRef.current.mode;
    resetModeConfig(mode);
    audioResetMode(mode);
    triggerUiFoley('toggle');
    showToast(`Reset ${MODE_META[mode].name} to defaults`);
  }, [resetModeConfig, audioResetMode, triggerUiFoley, showToast]);

  const handleNextVariation = useCallback(
    (silent = false) => {
      if (silent !== true) {
        triggerUiFoley('skip');
      }
      audio.nextVariation();
    },
    [audio.nextVariation, triggerUiFoley],
  );

  const handleTimerModeChange = useCallback(
    (mode: TimerMode) => {
      postNativeHaptic('tap');
      triggerUiFoley('toggle');
      setTimerHeld(false);
      timerSetMode(mode);
      if (mode !== 'infinite' && isPlayingRef.current) {
        timerStart();
      }
    },
    [timerSetMode, timerStart, triggerUiFoley],
  );

  const handleDurationChange = useCallback(
    (minutes: number) => {
      postNativeHaptic('tap');
      triggerUiFoley('toggle');
      setTimerHeld(false);
      if (timerStateRef.current.mode === 'infinite') {
        timerSetMode('countdown');
      }
      timerSetDuration(minutes);
      if (isPlayingRef.current) {
        timerStart();
      }
    },
    [timerSetMode, timerSetDuration, timerStart, triggerUiFoley],
  );

  const handleMasterVolumeChange = useCallback(
    (masterVolume: number) => {
      const wasMuted = configRef.current.masterVolume <= 0.005;
      const nowMuted = masterVolume <= 0.005;
      if (wasMuted !== nowMuted) {
        triggerUiFoley('toggle');
      }
      audio.setConfig((prev) => ({
        ...prev,
        masterVolume,
      }));
    },
    [audio.setConfig, triggerUiFoley],
  );

  const lastSoundscapeCenterRef = useRef<boolean>(false);

  const handleSoundscapeBalanceChange = useCallback(
    (rawBalance: number) => {
      const clamped = Math.max(0, Math.min(1, rawBalance));
      const nextSource: SoundSourceMode =
        clamped <= 0.04 ? 'ambient' : clamped >= 0.96 ? 'lofi' : 'hybrid';
      const nextHybridBalance =
        nextSource === 'ambient' ? 0 : nextSource === 'lofi' ? 1 : clamped;

      const atCenter = Math.abs(clamped - 0.5) <= 0.005;
      if (nextSource !== configRef.current.music.source) {
        triggerUiFoley('toggle');
      } else if (atCenter && !lastSoundscapeCenterRef.current) {
        triggerUiFoley('toggle');
      }
      lastSoundscapeCenterRef.current = atCenter;

      audio.setConfig((prev) => ({
        ...prev,
        music: {
          ...prev.music,
          source: nextSource,
          hybridBalance: nextHybridBalance,
        },
      }));
    },
    [audio.setConfig, triggerUiFoley],
  );

  const lastDepthAnchorRef = useRef<number | null>(null);

  const handleDepthChange = useCallback(
    (rawDepth: number) => {
      const d = Math.max(0, Math.min(1, rawDepth));
      let binauralVolume: number;
      let neuralDepth: number;

      if (d <= 0.5) {
        const u = d * 2;
        binauralVolume =
          INTENSITY_MAP.subtle.binauralVolume +
          (INTENSITY_MAP.balanced.binauralVolume -
            INTENSITY_MAP.subtle.binauralVolume) *
            u;
        neuralDepth =
          INTENSITY_MAP.subtle.neuralDepth +
          (INTENSITY_MAP.balanced.neuralDepth -
            INTENSITY_MAP.subtle.neuralDepth) *
            u;
      } else {
        const u = (d - 0.5) * 2;
        binauralVolume =
          INTENSITY_MAP.balanced.binauralVolume +
          (INTENSITY_MAP.strong.binauralVolume -
            INTENSITY_MAP.balanced.binauralVolume) *
            u;
        neuralDepth =
          INTENSITY_MAP.balanced.neuralDepth +
          (INTENSITY_MAP.strong.neuralDepth -
            INTENSITY_MAP.balanced.neuralDepth) *
            u;
      }

      const hitAnchor =
        d <= 0.005 ? 0 : Math.abs(d - 0.5) <= 0.005 ? 0.5 : d >= 0.995 ? 1 : null;
      if (hitAnchor !== null && hitAnchor !== lastDepthAnchorRef.current) {
        lastDepthAnchorRef.current = hitAnchor;
        triggerUiFoley('toggle');
      } else if (hitAnchor === null) {
        lastDepthAnchorRef.current = null;
      }

      audio.setConfig((prev) => ({
        ...prev,
        binaural: {
          ...prev.binaural,
          enabled: true,
          volume: Math.round(binauralVolume * 1000) / 1000,
        },
        neural: {
          ...prev.neural,
          enabled: true,
          depth: Math.round(neuralDepth * 1000) / 1000,
        },
      }));
    },
    [audio.setConfig, triggerUiFoley],
  );

  const handleIntensityChange = useCallback(
    (level: IntensityLevel) => {
      triggerUiFoley('toggle');
      const target = INTENSITY_MAP[level];
      audio.setConfig((prev) => ({
        ...prev,
        binaural: {
          ...prev.binaural,
          enabled: true,
          volume: target.binauralVolume,
        },
        neural: {
          ...prev.neural,
          enabled: true,
          depth: target.neuralDepth,
        },
      }));
    },
    [audio.setConfig, triggerUiFoley],
  );

  const handleShareMoment = useCallback(async () => {
    const sky = celestialRef.current;
    const mins = ((Math.round(sky.minutesOfDay) % 1440) + 1440) % 1440;
    const mode = configRef.current.mode;
    const url = shareMixUrl(configRef.current, mins);

    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function'
    ) {
      try {
        await navigator.share({
          title: `Sone — ${formatMinutesHHMM(mins)} ${sky.phaseLabel}`,
          text: `${MODE_META[mode].name} — ${MODE_META[mode].cue}`,
          url,
        });
        return;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return;
        }
        // Fall through to clipboard copy if native share failed
      }
    }

    try {
      await copyMixLink(url);
    } catch {
      showToast('Could not copy the sky link');
      return;
    }

    setMomentCopied(true);
    showToast('Shared sky link copied');
    if (momentCopiedTimerRef.current !== null) {
      window.clearTimeout(momentCopiedTimerRef.current);
    }
    momentCopiedTimerRef.current = window.setTimeout(() => {
      setMomentCopied(false);
      momentCopiedTimerRef.current = null;
    }, 2200);
  }, [showToast]);

  const handleShareUrl = useCallback(async () => {
    try {
      await copyMixLink(shareMixUrl(configRef.current));
    } catch {
      showToast('Could not copy the mix link');
      return;
    }
    setShareCopied(true);
    showToast('Shareable mix URL copied to clipboard');
    window.setTimeout(() => setShareCopied(false), 2000);
  }, [showToast]);

  // Stable callbacks so the memoized header skips timer-tick renders.
  const pipToggle = pip.togglePiP;
  const handleToggleLab = useCallback(() => setLabOpen((prev) => !prev), []);
  const handleToggleSettings = useCallback(() => {
    postNativeHaptic('tap');
    setSettingsOpen((prev) => !prev);
  }, []);
  const handleHeaderShareMoment = useCallback(() => {
    void handleShareMoment();
  }, [handleShareMoment]);
  const handleTogglePiP = useCallback(() => {
    preloadQuietly(MiniSlipChunk);
    // Do not await the chunk: requestWindow needs the live user gesture.
    void pipToggle({ width: 364, height: 116 });
  }, [pipToggle]);

  // Register native macOS & iOS WKWebView bridge actions (window.__soneBridge)
  const macActionsRef = useRef<{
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
    receiveCloudSnapshot: (jsonString: string) => void;
    setAudioOutputRoute: (route: AudioOutputRoute) => void;
  }>({
    togglePlay: () => {},
    play: () => {},
    pause: () => {},
    setMode: () => {},
    nextVariation: () => {},
    setMasterVolume: () => {},
    togglePomodoro: () => {},
    startPomodoro: () => {},
    startTimer: () => {},
    openLab: () => {},
    openSettings: () => {},
    setTab: () => {},
    scrollToTop: () => {},
    setNotificationPermission: () => {},
    setICloudAvailable: () => {},
    receiveCloudSnapshot: () => {},
    setAudioOutputRoute: () => {},
  });

  const performIosTabTransition = useCallback((nextTab: NativeIOSTab) => {
    const prevTab = iosTabRef.current;
    if (prevTab === nextTab) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    const prevScrollY = window.scrollY;
    tabScrollYRef.current[prevTab] = prevScrollY;
    const nextScrollY = tabScrollYRef.current[nextTab] ?? 0;

    const prevIdx = IOS_TAB_ORDER.indexOf(prevTab);
    const nextIdx = IOS_TAB_ORDER.indexOf(nextTab);
    const direction = nextIdx >= prevIdx ? 'forward' : 'backward';

    const applyTabState = () => {
      iosTabRef.current = nextTab;
      setIosTab(nextTab);
      setLabOpen(false);
      setLedgerOpen(false);
      setSettingsOpen(false);
    };

    const doc = document as ViewTransitionDocument;
    if (typeof doc.startViewTransition !== 'function') {
      applyTabState();
      window.scrollTo({ top: nextScrollY, behavior: 'instant' as ScrollBehavior });
      return;
    }

    activeTabTransitionRef.current?.skipTransition?.();

    const root = document.documentElement;
    root.dataset.tabDir = direction;
    root.classList.add('is-ios-tab-transitioning');
    const pinHeader = prevScrollY < 8 && nextScrollY < 8;
    if (pinHeader) {
      root.classList.add('sone-pin-header');
    } else {
      root.classList.remove('sone-pin-header');
    }

    const transition = doc.startViewTransition(() => {
      flushSync(() => {
        applyTabState();
      });
      window.scrollTo({ top: nextScrollY, behavior: 'instant' as ScrollBehavior });
    });
    activeTabTransitionRef.current = transition;

    void transition.finished.finally(() => {
      if (activeTabTransitionRef.current === transition) {
        activeTabTransitionRef.current = null;
        root.classList.remove('is-ios-tab-transitioning', 'sone-pin-header');
        delete root.dataset.tabDir;
      }
    });
  }, []);

  const requestedIosTabRef = useRef<NativeIOSTab>('home');
  const transitionToIosTab = useCallback(
    (nextTab: NativeIOSTab) => {
      requestedIosTabRef.current = nextTab;
      const chunk = IOS_TAB_CHUNKS[nextTab];
      if (!chunk || chunk.isLoaded()) {
        performIosTabTransition(nextTab);
        return;
      }
      // Load first, so the view transition captures the finished page.
      void chunk.preload().then(
        () => {
          if (requestedIosTabRef.current === nextTab) {
            performIosTabTransition(nextTab);
          }
        },
        () => showToast('Could not open that tab'),
      );
    },
    [performIosTabTransition, showToast],
  );

  async function saveMix(name: string, config: AudioMixConfig) {
    const saved = await persistence.savePreset(name, config);
    setLoadedMix({ key: mixKey(saved.config), name: saved.name });
    return saved;
  }

  function loadMix(config: AudioMixConfig, name?: string) {
    audio.setConfig(prev => atCurrentVolume(config, prev));
    setLoadedMix({ key: mixKey(config), name });
    if (isIOSNative) {
      tabScrollYRef.current.home = 0;
      postNativeOpenHome();
    } else {
      setLabOpen(false);
      setLedgerOpen(false);
    }
  }

  function listenAgain(config: AudioMixConfig, name?: string) {
    postNativeHaptic('tap');
    loadMix(config, name);
    // start() reads the new config synchronously and leaves an active transport alone.
    void audio.start().catch(() => showToast('Mix loaded. Tap play to start listening.'));
  }

  macActionsRef.current = {
    togglePlay: (silent = false) => handleTogglePlay(silent),
    play: (silent = false) => {
      if (!isPlayingRef.current) {
        handleTogglePlay(silent);
      }
    },
    pause: (silent = false) => {
      if (isPlayingRef.current) {
        handleTogglePlay(silent);
      }
    },
    setMode: (mode, silent = false) => handleSelectMode(mode, silent),
    nextVariation: (silent = false) => handleNextVariation(silent),
    setMasterVolume: handleMasterVolumeChange,
    togglePomodoro: () => {
      handleTimerModeChange(
        timerStateRef.current.mode === 'pomodoro' ? 'infinite' : 'pomodoro',
      );
    },
    startPomodoro: (minutes = 25) => {
      setTimerHeld(false);
      timerSetMode('pomodoro');
      timerSetDuration(minutes);
      timerStart();
    },
    startTimer: (timerMode: TimerMode, minutes?: number) => {
      if (timerMode === 'countdown' && configRef.current.mode === 'pure') {
        writeSleepFadeEnabled(true);
        setSleepFadeEnabled(true);
      }
      setTimerHeld(false);
      timerSetMode(timerMode);
      if (timerMode !== 'infinite' && typeof minutes === 'number' && minutes >= 1) {
        timerSetDuration(minutes);
      }
      if (timerMode !== 'infinite') {
        timerStart();
      }
    },
    openLab: () => {
      if (isIOSNative) {
        transitionToIosTab('lab');
      } else {
        setSettingsOpen(false);
        setLedgerOpen(false);
        setLabOpen(true);
      }
    },
    openSettings: () => {
      if (isIOSNative) {
        transitionToIosTab('settings');
      } else {
        setLabOpen(false);
        setLedgerOpen(false);
        setSettingsOpen(true);
      }
    },
    setTab: (tab: NativeIOSTab) => {
      transitionToIosTab(tab);
    },
    scrollToTop: () => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    setNotificationPermission: (permission) => {
      setNotifPermission(permission);
      if (pendingNativeNotifEnableRef.current) {
        pendingNativeNotifEnableRef.current = false;
        if (permission === 'granted') {
          writeNotificationsEnabled(true);
          setNotifPrefEnabled(true);
          showToast('Session notifications enabled');
        } else if (permission === 'denied') {
          writeNotificationsEnabled(false);
          setNotifPrefEnabled(false);
          showToast(
            isIOSNative
              ? 'Notifications blocked in iOS Settings'
              : 'Notifications blocked in macOS System Settings',
          );
        }
      }
    },
    setICloudAvailable: (available: boolean) => {
      setICloudAvailable(available);
    },
    receiveCloudSnapshot: (jsonString: string) => {
      void handleReceiveNativeCloudSnapshot(jsonString);
    },
    setAudioOutputRoute: (route: AudioOutputRoute) => {
      audio.setAudioOutputRoute(route);
    },
  };

  // Hydrate storage before reconnecting so the initial defaults can never
  // replace an overnight mix. Swift sends the live mix only to a new page.
  const bridgeReady = !isIOSNative || persistence.ready;
  const restoreTimer = timer.restore;
  useEffect(() => {
    if (!bridgeReady) return;
    return registerMacBridgeActions({
      restoreSession: (raw, snapshot) => {
        const mix = sanitizeAudioMixConfig(raw);
        if (!mix) return;
        flushSync(() => {
          setConfigRef.current(mix);
          setTimerHeld(snapshot.held);
          restoreTimer(snapshot);
        });
      },
      togglePlay: (silent) => macActionsRef.current.togglePlay(silent),
      play: (silent) => macActionsRef.current.play(silent),
      pause: (silent) => macActionsRef.current.pause(silent),
      setMode: (mode, silent) => flushSync(() => macActionsRef.current.setMode(mode, silent)),
      nextVariation: (silent) => macActionsRef.current.nextVariation(silent),
      setMasterVolume: (volume) => macActionsRef.current.setMasterVolume(volume),
      togglePomodoro: () => macActionsRef.current.togglePomodoro(),
      startPomodoro: (minutes) => macActionsRef.current.startPomodoro(minutes),
      startTimer: (timerMode, minutes) =>
        macActionsRef.current.startTimer(timerMode, minutes),
      openLab: () => macActionsRef.current.openLab(),
      openSettings: () => macActionsRef.current.openSettings(),
      setTab: (tab) => macActionsRef.current.setTab(tab),
      scrollToTop: () => macActionsRef.current.scrollToTop(),
      setNotificationPermission: (permission) =>
        macActionsRef.current.setNotificationPermission(permission),
      setICloudAvailable: (available) =>
        macActionsRef.current.setICloudAvailable(available),
      receiveCloudSnapshot: (jsonString) =>
        macActionsRef.current.receiveCloudSnapshot(jsonString),
      setAudioOutputRoute: (route) =>
        macActionsRef.current.setAudioOutputRoute(route),
    });
  }, [bridgeReady, restoreTimer]);

  // A Home Screen button can start the native player before WebKit exists.
  // Coalesce edits, but always save the final touch before iOS suspends us.
  const widgetLibraryReady = useRef(false);
  useEffect(() => {
    if (!isIOSNative || !bridgeReady) return;
    const publish = () => {
      const modes = Object.fromEntries((Object.keys(MODE_PRESETS) as MentalMode[]).map(mode => {
        const config = mode === audio.config.mode
          ? audio.config : persistence.modeConfigs[mode] ?? MODE_PRESETS[mode];
        return [mode, {
          config: JSON.stringify(config),
          mixPrint: encodePrint(samplesFromKey(mixKey(config))),
        }];
      }));
      postWidgetLibrary({
        modes, activeMode: audio.config.mode, masterVolume: audio.config.masterVolume,
        preferredNoise: persistence.pinnedAtmospheres[0] ?? 'brown',
        masterWarmth, mixWithOtherAudio, sleepFadeEnabled, liveActivitiesEnabled,
      });
      widgetLibraryReady.current = true;
    };
    const id = window.setTimeout(publish, widgetLibraryReady.current ? 240 : 0);
    const flush = () => {
      if (document.hidden) {
        window.clearTimeout(id);
        publish();
      }
    };
    document.addEventListener('visibilitychange', flush);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener('visibilitychange', flush);
    };
  }, [isIOSNative, bridgeReady, audio.config, persistence.modeConfigs, persistence.pinnedAtmospheres,
    masterWarmth, mixWithOtherAudio, sleepFadeEnabled, liveActivitiesEnabled]);

  // Sync live playback, mode, timer & circadian palette snapshot to Swift native shell (macOS & iOS)
  useEffect(() => {
    if (!bridgeReady || print.mode !== audio.config.mode) return;
    const modeMeta = MODE_META[audio.config.mode];
    const sky = currentSkyState(celestial, liveClockRef.current);
    postMacState({
      isPlaying: audio.isPlaying,
      mode: audio.config.mode,
      modeName: modeMeta.name,
      mixPrint: printCode,
      modeCue: modeMeta.cue,
      masterVolume: audio.config.masterVolume,
      timerMode: timer.state.mode,
      timerPhase: timer.state.phase,
      timerRunning: timer.state.isRunning,
      timerHeld,
      durationMinutes: timer.state.durationMinutes,
      breakMinutes: timer.state.breakMinutes,
      completedCycles: timer.state.completedCycles,
      formattedTime: timer.state.formattedTime,
      timerTotalSec: timer.state.totalSec,
      timerRemainingSec: timer.state.remainingSec,
      skyPhase: sky.phaseLabel,
      isDarkSky: sky.body === 'moon',
      paperBase: sky.paperBase,
      inkHex: sky.ink,
      accentHex: sky.accent,
      rustHex: sky.rust,
      liveActivitiesEnabled,
    });
  }, [
    bridgeReady,
    print.mode,
    printCode,
    timerHeld,
    timer.state.durationMinutes,
    timer.state.breakMinutes,
    timer.state.completedCycles,
    audio.isPlaying,
    audio.config.mode,
    audio.config.masterVolume,
    timer.state.mode,
    timer.state.phase,
    timer.state.isRunning,
    timer.state.formattedTime,
    timer.state.totalSec,
    timer.state.remainingSec,
    celestial.phaseLabel,
    celestial.body,
    celestial.paperBase,
    celestial.ink,
    celestial.accent,
    celestial.rust,
    liveActivitiesEnabled,
  ]);

  const activeLabCustomCount = useMemo(() => {
    let count = 0;
    const { music, noise, noiseTone } = audio.config;
    if (!music.drumsEnabled) count += 1;
    if (music.lofiGroove !== 'auto') count += 1;
    if (music.lofiTimbre !== 'auto') count += 1;
    if (!music.melodyEnabled) count += 1;
    if (music.ambientChapter !== 'auto') count += 1;
    for (const extraKey of [
      'white',
      'fire',
      'wind',
      'waves',
      'thunder',
      'bowl',
    ] as const) {
      if ((noise[extraKey] ?? 0) > 0.005) count += 1;
    }
    if (noiseTone?.perSound) {
      for (const key of ATMOSPHERE_KEYS) {
        const entry = noiseTone.perSound[key];
        if (!entry) continue;
        const customTone =
          typeof entry.tone === 'number' && Math.abs(entry.tone - 0.5) > 0.015;
        const customMotion =
          typeof entry.motion === 'number' &&
          Math.abs(entry.motion - 0.5) > 0.015;
        if (customTone || customMotion) {
          count += 1;
        }
      }
    }
    const pins = persistence.pinnedAtmospheres;
    if (
      pins.length !== DEFAULT_PINNED_ATMOSPHERES.length ||
      DEFAULT_PINNED_ATMOSPHERES.some((k, idx) => pins[idx] !== k)
    ) {
      count += 1;
    }
    return count;
  }, [audio.config, persistence.pinnedAtmospheres]);

  // Lazy dialogs mount on first open, then stay mounted to keep their state.
  const hasOpenedLabRef = useRef(false);
  const hasOpenedLedgerRef = useRef(false);
  const hasOpenedSettingsRef = useRef(false);
  if (labOpen) hasOpenedLabRef.current = true;
  if (ledgerOpen) hasOpenedLedgerRef.current = true;
  if (settingsOpen) hasOpenedSettingsRef.current = true;

  // Fetch secondary chunks once idle: first open is instant, and a later deploy
  // or lost network cannot strand this session without them.
  const pipSupported = !isNative && pip.isSupported;
  useEffect(() => {
    if (isEmbedRoute || isAboutRoute) return;
    return scheduleIdle(() => {
      preloadQuietly(LabChunk);
      preloadQuietly(LedgerChunk);
      preloadQuietly(SettingsChunk);
      if (!isNative) preloadQuietly(AboutChunk);
      if (pipSupported) preloadQuietly(MiniSlipChunk);
    });
  }, [isEmbedRoute, isAboutRoute, isNative, pipSupported]);

  const reportLoadFailure = () => {
    showToast('Could not load that view — reload and try again');
  };
  const handleIosPageLoadFailure = () => {
    reportLoadFailure();
    transitionToIosTab('home');
  };
  const mainViewOccluded = !isIOSNative && (labOpen || settingsOpen || ledgerOpen);
  const listening = useListeningView(
    audio.isPlaying && !mainViewOccluded && !isAboutRoute && !isEmbedRoute &&
    (!isIOSNative || iosTab === 'home'),
  );

  if (isEmbedRoute) {
    return (
      <div className="min-h-svh flex flex-col text-[var(--ink)] relative">
        <CottonPaperCanvas celestial={celestial} />
        <LazySlot chunk={EmbedChunk} fallback={routeLoadErrorFallback}>
          <EmbedChunk.View
            config={audio.config}
            telemetry={audio.telemetry}
            isPlaying={audio.isPlaying}
            onTogglePlay={handleTogglePlay}
            onSelectMode={handleSelectMode}
            onMasterVolumeChange={handleMasterVolumeChange}
            onNoiseChange={handleNoiseChange}
            timerState={timer.state}
            onTimerToggle={handleTimerToggle}
            onCycleTimerPreset={handleCycleEmbedTimer}
          />
        </LazySlot>
      </div>
    );
  }

  if (isAboutRoute) {
    return (
      <div className="min-h-svh flex flex-col text-[var(--ink)] relative">
        <CottonPaperCanvas celestial={celestial} />
        <div className="pwa-safe-frame relative z-10 min-h-svh flex flex-col">
          <LazySlot chunk={AboutChunk} fallback={routeLoadErrorFallback}>
            <AboutChunk.View
              onNavigate={navigateToPath}
              onSelectModeAndPlay={(mode) => {
                handleSelectMode(mode);
                navigateToPath('/');
              }}
            />
          </LazySlot>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-svh flex flex-col text-[var(--ink)] relative">
      <CottonPaperCanvas celestial={celestial} />

      <div data-listening={listening.settled} className="pwa-safe-frame relative z-10 min-h-svh flex flex-col">
        <SoneHeader
          isPlaying={audio.isPlaying}
          onOpenLab={handleToggleLab}
          hideLabTrigger={isIOSNative}
          labOpen={labOpen}
          activeLabCustomCount={activeLabCustomCount}
          onOpenSettings={handleToggleSettings}
          hideSettingsTrigger={isIOSNative}
          settingsOpen={settingsOpen}
          celestial={celestial}
          liveClock={liveClock}
          onLiveClockChange={setLiveClock}
          onMinutesChange={setMinutesOfDay}
          pipSupported={pipSupported}
          pipOpen={pip.isOpen}
          onTogglePiP={handleTogglePiP}
          onShareMoment={handleHeaderShareMoment}
          momentCopied={momentCopied}
          use24HourClock={use24HourClock}
        />

      {isIOSNative && iosTab === 'lab' ? (
        <LazySlot chunk={LabChunk} key="ios-lab" onError={handleIosPageLoadFailure}>
          <LabChunk.View
            open={true}
            inlinePage={true}
            onOpenChange={() => transitionToIosTab('home')}
            config={audio.config}
            telemetry={audio.telemetry}
            isPlaying={audio.isPlaying}
            onTogglePlay={handleTogglePlay}
            onSelectMode={handleSelectMode}
            onResetCurrentMode={handleResetCurrentMode}
            onNoiseChange={handleNoiseChange}
            onNoiseWarmthChange={handleNoiseWarmthChange}
            onNoiseMotionChange={handleNoiseMotionChange}
            onNoiseMeanderChange={handleNoiseMeanderChange}
            onPerSoundSculptChange={handlePerSoundSculptChange}
            onResetPerSoundSculpt={handleResetPerSoundSculpt}
            onMusicChange={handleMusicChange}
            onSoundscapeBalanceChange={handleSoundscapeBalanceChange}
            onBinauralChange={handleBinauralChange}
            onNeuralChange={handleNeuralChange}
            pinnedAtmospheres={persistence.pinnedAtmospheres}
            onPinnedAtmospheresChange={persistence.setPinnedAtmospheres}
            presets={persistence.presets}
            onLoadPreset={loadMix}
            onSavePreset={saveMix}
            onToggleFavorite={persistence.toggleFavorite}
            onDeletePreset={persistence.deletePreset}
            onShareUrl={() => {
              void handleShareUrl();
            }}
            shareCopied={shareCopied}
            onNotify={showToast}
            onTriggerFoley={triggerUiFoley}
          />
        </LazySlot>
      ) : isIOSNative && iosTab === 'seals' ? (
        <LazySlot chunk={LedgerChunk} key="ios-seals" onError={handleIosPageLoadFailure}>
          <LedgerChunk.View
            onListenAgain={listenAgain}
            open={true}
            inlinePage={true}
            onOpenChange={() => transitionToIosTab('home')}
            stats={persistence.stats}
            standardBuildSec={standardBuildSecRef.current}
            standardBuildGoalSec={1500}
            standardChainCount={standardChainCount}
          />
        </LazySlot>
      ) : isIOSNative && iosTab === 'settings' ? (
        <LazySlot chunk={SettingsChunk} key="ios-settings" onError={handleIosPageLoadFailure}>
          <SettingsChunk.View
            open={true}
            inlinePage={true}
            onOpenChange={() => transitionToIosTab('home')}
            isIOSNative={isIOSNative}
            isNative={isNative}
            notificationsSupported={notificationsSupported}
            notificationsDenied={notificationsDenied}
            notificationsEnabled={notificationsEnabled}
            onToggleNotifications={() => {
              void handleToggleNotifications();
            }}
            liveActivitiesEnabled={liveActivitiesEnabled}
            onToggleLiveActivities={handleToggleLiveActivities}
            mixWithOtherAudio={mixWithOtherAudio}
            onToggleMixWithOtherAudio={handleToggleMixWithOtherAudio}
            masterWarmth={masterWarmth}
            onMasterWarmthChange={handleMasterWarmthChange}
            webOutputRoutePref={webOutputRoutePref}
            onWebOutputRoutePrefChange={handleWebOutputRoutePrefChange}
            autoRelaxOnBreak={autoRelaxOnBreak}
            onToggleAutoRelax={handleSetAutoRelaxOnBreak}
            use24HourClock={use24HourClock}
            settleControls={listening.enabled}
            onToggleSettleControls={listening.toggle}
            onToggleUse24HourClock={handleSetUse24HourClock}
            iCloudAvailable={iCloudAvailable}
            syncPhrase={syncPhrase}
            syncBusy={syncBusy}
            syncError={syncError}
            lastSyncedAt={lastSyncedAt}
            onCreateSyncPhrase={handleCreateSyncPhrase}
            onConnectSyncPhrase={handleConnectSyncPhrase}
            onDisconnectSyncPhrase={handleDisconnectSyncPhrase}
            onManualSync={handleManualSync}
          />
        </LazySlot>
      ) : (
        <>
          <SanctuaryView
            loadedMix={activeMix}
            config={audio.config}
            telemetry={audio.telemetry}
            isPlaying={audio.isPlaying}
            onTogglePlay={handleTogglePlay}
            onSelectMode={handleSelectMode}
            onNextVariation={handleNextVariation}
            onSoundscapeBalanceChange={handleSoundscapeBalanceChange}
            onDepthChange={handleDepthChange}
            onNoiseWarmthChange={handleNoiseWarmthChange}
            onNoiseMotionChange={handleNoiseMotionChange}
            onIntensityChange={handleIntensityChange}
            onNoiseChange={handleNoiseChange}
            pinnedAtmospheres={displayedPinnedAtmospheres}
            onMasterVolumeChange={handleMasterVolumeChange}
            timerState={timer.state}
            timerHeld={timerHeld}
            onTimerModeChange={handleTimerModeChange}
            onDurationChange={handleDurationChange}
            onTimerToggle={handleTimerToggle}
            onTimerReset={handleTimerReset}
            onSkipPhase={handleSkipPhase}
            sleepFadeEnabled={sleepFadeEnabled}
            onToggleSleepFade={handleToggleSleepFade}
            onOpenLab={() => {
              if (isIOSNative) {
                transitionToIosTab('lab');
              } else {
                setLabOpen(true);
              }
            }}
            showLabLink={false}
            hideSealsLink={isIOSNative}
            completedSessions={persistence.stats.completedSessions}
            completedPomodoros={persistence.stats.completedPomodoros}
            freshStampKey={freshStampKey}
            onOpenLedger={() => setLedgerOpen(true)}
            onOpenAbout={!isNative ? () => navigateToPath('/about') : undefined}
            waveSnapshotRef={waveSnapshotRef}
            waveOccluded={mainViewOccluded}
          />
          {activeSeoRoute ? (
            <FieldNoteFooter
              route={activeSeoRoute}
              onNavigate={navigateToPath}
            />
          ) : null}
        </>
      )}
      </div>

      {/* Paper-Slip Update Prompt or Status Toast (portaled to document.body at z-[60] above modal backdrops) */}
      {updateReady
        ? createPortal(
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="fixed bottom-5 right-5 z-[60] paper-toast cursor-pointer hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors"
            >
              New version ready — Tap to reload
            </button>,
            document.body,
          )
        : toastMessage
          ? createPortal(
              <div
                role="status"
                aria-live="polite"
                className="fixed bottom-5 right-5 z-[60] paper-toast"
              >
                {toastMessage}
              </div>,
              document.body,
            )
          : null}

      {!isIOSNative ? (
        <>
          {hasOpenedLabRef.current ? (
            <LazySlot
              chunk={LabChunk}
              onError={() => {
                hasOpenedLabRef.current = false;
                setLabOpen(false);
                reportLoadFailure();
              }}
            >
              <OpenAfterMount open={labOpen}>
                {(open) => (
                  <LabChunk.View
                    open={open}
                    onOpenChange={setLabOpen}
                    config={audio.config}
                    telemetry={audio.telemetry}
                    isPlaying={audio.isPlaying}
                    onTogglePlay={handleTogglePlay}
                    onSelectMode={handleSelectMode}
                    onResetCurrentMode={handleResetCurrentMode}
                    onNoiseChange={handleNoiseChange}
                    onNoiseWarmthChange={handleNoiseWarmthChange}
                    onNoiseMotionChange={handleNoiseMotionChange}
                    onNoiseMeanderChange={handleNoiseMeanderChange}
                    onPerSoundSculptChange={handlePerSoundSculptChange}
                    onResetPerSoundSculpt={handleResetPerSoundSculpt}
                    onMusicChange={handleMusicChange}
                    onSoundscapeBalanceChange={handleSoundscapeBalanceChange}
                    onBinauralChange={handleBinauralChange}
                    onNeuralChange={handleNeuralChange}
                    pinnedAtmospheres={persistence.pinnedAtmospheres}
                    onPinnedAtmospheresChange={persistence.setPinnedAtmospheres}
                    presets={persistence.presets}
                    onLoadPreset={loadMix}
                    onSavePreset={saveMix}
                    onToggleFavorite={persistence.toggleFavorite}
                    onDeletePreset={persistence.deletePreset}
                    onShareUrl={() => {
                      void handleShareUrl();
                    }}
                    shareCopied={shareCopied}
                    onNotify={showToast}
                    onTriggerFoley={triggerUiFoley}
                  />
                )}
              </OpenAfterMount>
            </LazySlot>
          ) : null}

          {hasOpenedLedgerRef.current ? (
            <LazySlot
              chunk={LedgerChunk}
              onError={() => {
                hasOpenedLedgerRef.current = false;
                setLedgerOpen(false);
                reportLoadFailure();
              }}
            >
              <OpenAfterMount open={ledgerOpen}>
                {(open) => (
                  <LedgerChunk.View
                    onListenAgain={listenAgain}
                    open={open}
                    onOpenChange={setLedgerOpen}
                    stats={persistence.stats}
                    standardBuildSec={standardBuildSecRef.current}
                    standardBuildGoalSec={1500}
                    standardChainCount={standardChainCount}
                  />
                )}
              </OpenAfterMount>
            </LazySlot>
          ) : null}

          {hasOpenedSettingsRef.current ? (
            <LazySlot
              chunk={SettingsChunk}
              onError={() => {
                hasOpenedSettingsRef.current = false;
                setSettingsOpen(false);
                reportLoadFailure();
              }}
            >
              <OpenAfterMount open={settingsOpen}>
                {(open) => (
                  <SettingsChunk.View
                    open={open}
                    onOpenChange={setSettingsOpen}
                    isIOSNative={isIOSNative}
                    isNative={isNative}
                    notificationsSupported={notificationsSupported}
                    notificationsDenied={notificationsDenied}
                    notificationsEnabled={notificationsEnabled}
                    onToggleNotifications={() => {
                      void handleToggleNotifications();
                    }}
                    liveActivitiesEnabled={liveActivitiesEnabled}
                    onToggleLiveActivities={handleToggleLiveActivities}
                    mixWithOtherAudio={mixWithOtherAudio}
                    onToggleMixWithOtherAudio={handleToggleMixWithOtherAudio}
                    masterWarmth={masterWarmth}
                    onMasterWarmthChange={handleMasterWarmthChange}
                    webOutputRoutePref={webOutputRoutePref}
                    onWebOutputRoutePrefChange={handleWebOutputRoutePrefChange}
                    autoRelaxOnBreak={autoRelaxOnBreak}
                    onToggleAutoRelax={handleSetAutoRelaxOnBreak}
                    use24HourClock={use24HourClock}
                    settleControls={listening.enabled}
                    onToggleSettleControls={listening.toggle}
                    onToggleUse24HourClock={handleSetUse24HourClock}
                    iCloudAvailable={iCloudAvailable}
                    syncPhrase={syncPhrase}
                    syncBusy={syncBusy}
                    syncError={syncError}
                    lastSyncedAt={lastSyncedAt}
                    onCreateSyncPhrase={handleCreateSyncPhrase}
                    onConnectSyncPhrase={handleConnectSyncPhrase}
                    onDisconnectSyncPhrase={handleDisconnectSyncPhrase}
                    onManualSync={handleManualSync}
                    onOpenAbout={!isNative ? () => navigateToPath('/about') : undefined}
                  />
                )}
              </OpenAfterMount>
            </LazySlot>
          ) : null}
        </>
      ) : null}

      {pip.isOpen && pip.container
        ? createPortal(
            <LazySlot chunk={MiniSlipChunk} onError={reportLoadFailure}>
              <MiniSlipChunk.View
                config={audio.config}
                telemetry={audio.telemetry}
                isPlaying={audio.isPlaying}
                onTogglePlay={handleTogglePlay}
                onNextVariation={handleNextVariation}
                timerState={timer.state}
                onTimerToggle={handleTimerToggle}
                celestial={celestial}
              />
            </LazySlot>,
            pip.container,
          )
        : null}
    </div>
  );
}

export default App;
