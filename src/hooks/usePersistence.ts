import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { creditedSeconds } from '../audio/sessionPolicy';
import {
  DEFAULT_PINNED_ATMOSPHERES,
  MODE_PRESETS,
  type AudioMixConfig,
  type FocusSessionRecord,
  type MentalMode,
  type SavedPreset,
} from '../types/audio';
import {
  cloneMixConfig,
  createEmptyListeningArchive,
  db,
  ensureDatabaseReady,
  getArchiveByDevice,
  getDeletedPresetIds,
  getKv,
  getListeningArchive,
  getModeConfigs,
  getPinnedAtmospheres,
  getSyncMeta,
  getViewMode,
  sanitizePinnedAtmospheres,
  setArchiveByDevice as persistArchiveByDevice,
  setDeletedPresetIds as persistDeletedPresetIds,
  setKv,
  setListeningArchive as persistListeningArchive,
  setModeConfigs as persistModeConfigs,
  setPinnedAtmospheres as persistPinnedAtmospheres,
  setSyncMeta as persistSyncMeta,
  setViewMode as persistViewMode,
  type ListeningArchive,
  type ModeConfigMap,
  type PinnedAtmospheres,
  type SkyBucket,
  type SyncMeta,
  type ViewMode,
} from '../storage/db';
import {
  capArchiveByDevice,
  getOrCreateDeviceId,
  stripSessionId,
  sumArchivesByDevice,
  SYNC_MAX_SESSIONS,
  type SoneSyncSnapshot,
  type SyncPreferences,
} from '../storage/sync';
import {
  decodeMixFromHash,
  exportBackupJson,
  getStorageStatus,
  importBackupJson,
  requestPersistentStorage,
  sanitizeAudioMixConfig,
  sanitizeWaveSignature,
  sanitizeSession,
  mergeStoredSessions,
  type StorageStatus,
} from '../storage/durability';

export type {
  ListeningArchive,
  ModeConfigMap,
  PinnedAtmospheres,
  SkyBucket,
  StorageStatus,
  ViewMode,
};

export interface WeeklyStats {
  todayMinutes: number;
  weekMinutes: number;
  allTimeMinutes: number;
  totalSessions: number;
  streakDays: number;
  bestStreakDays: number;
  activeDaysCount: number;
  longestSessionMinutes: number;
  stretchesCount: number;
  byMode: Record<MentalMode, number>;
  allTimeByModeMin: Record<MentalMode, number>;
  allTimeBySkyMin: Record<SkyBucket, number>;
  recentSessions: FocusSessionRecord[];
  completedSessions: FocusSessionRecord[];
  completedToday: number;
  completedPomodoros: number;
  completedStandard: number;
}

const LAST_CONFIG_KEY = 'lastConfig';
const DAY_MS = 86_400_000;
const ALL_MODES: readonly MentalMode[] = [
  'pure',
  'relax',
  'focus',
  'adhd-beta',
  'adhd-gamma',
];

function toLocalDayKey(timestamp: number): string {
  const date = new Date(timestamp);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function normalizePreset(preset: SavedPreset): SavedPreset {
  const sanitized = sanitizeAudioMixConfig(preset.config);
  return {
    ...preset,
    config: sanitized ?? cloneMixConfig(preset.config),
  };
}

function sortPresets(list: SavedPreset[]): SavedPreset[] {
  return list.map(normalizePreset).sort((a, b) => {
    if (a.favorite !== b.favorite) {
      return a.favorite ? -1 : 1;
    }
    return b.updatedAt - a.updatedAt;
  });
}

function normalizeSkyBucket(skyPhase: string): SkyBucket {
  const lower = skyPhase.toLowerCase();
  if (lower.includes('dawn') || lower.includes('morning')) return 'Dawn';
  if (lower.includes('gold') || lower.includes('dusk') || lower.includes('sunset')) {
    return 'Golden';
  }
  if (lower.includes('moon') || lower.includes('night') || lower.includes('twilight')) {
    return 'Moonlit';
  }
  return 'Daylight';
}

function computeBestStreak(activeDayKeys: Set<string>): number {
  if (activeDayKeys.size === 0) return 0;
  const sorted = Array.from(activeDayKeys).sort();
  let best = 1;
  let current = 1;
  for (let i = 1; i < sorted.length; i++) {
    const prevParts = sorted[i - 1].split('-').map(Number);
    const currParts = sorted[i].split('-').map(Number);
    const prevDate = Date.UTC(prevParts[0], prevParts[1] - 1, prevParts[2]);
    const currDate = Date.UTC(currParts[0], currParts[1] - 1, currParts[2]);
    if (currDate - prevDate === DAY_MS) {
      current += 1;
      if (current > best) best = current;
    } else if (currDate !== prevDate) {
      current = 1;
    }
  }
  return best;
}

function computeWeeklyStats(
  sessions: FocusSessionRecord[],
  archive: ListeningArchive,
): WeeklyStats {
  const now = new Date();
  const todayStart = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const weekStart = todayStart - 6 * DAY_MS;
  const todayKey = toLocalDayKey(todayStart);

  let sessionTodaySec = 0;
  let sessionWeekSec = 0;
  let sessionAllTimeSec = 0;
  let maxSessionSec = archive.longestStretchSec;
  const weekByModeSec: Record<MentalMode, number> = {
    pure: 0,
    focus: 0,
    'adhd-beta': 0,
    'adhd-gamma': 0,
    relax: 0,
  };
  const sessionAllModeSec: Record<MentalMode, number> = {
    pure: 0,
    focus: 0,
    'adhd-beta': 0,
    'adhd-gamma': 0,
    relax: 0,
  };

  const activeDays = new Set<string>();

  for (const [dayKey, sec] of Object.entries(archive.byDaySec)) {
    if (sec >= 30) {
      activeDays.add(dayKey);
    }
  }

  for (const session of sessions) {
    const duration = creditedSeconds(session.timerMode, Math.max(0, session.durationSec));
    if (duration > 0) {
      activeDays.add(toLocalDayKey(session.startedAt));
      sessionAllTimeSec += duration;
      sessionAllModeSec[session.mode] += duration;
      maxSessionSec = Math.max(maxSessionSec, session.durationSec);
    }
    if (session.startedAt >= todayStart) {
      sessionTodaySec += duration;
    }
    if (session.startedAt >= weekStart) {
      sessionWeekSec += duration;
      weekByModeSec[session.mode] += duration;
    }
  }

  // Archive today & 7-day sums (tracks passive/untimed listening too!)
  const archiveTodaySec = archive.byDaySec[todayKey] ?? 0;
  let archiveWeekSec = 0;
  for (let offset = 0; offset < 7; offset++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    archiveWeekSec += archive.byDaySec[toLocalDayKey(d.getTime())] ?? 0;
  }

  const todaySec = Math.max(sessionTodaySec, archiveTodaySec);
  const weekSec = Math.max(sessionWeekSec, archiveWeekSec);
  const allTimeSec = Math.max(sessionAllTimeSec, archive.totalSec);

  let streakDays = 0;
  const cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (!activeDays.has(toLocalDayKey(cursor.getTime()))) {
    cursor.setDate(cursor.getDate() - 1);
  }
  while (activeDays.has(toLocalDayKey(cursor.getTime()))) {
    streakDays += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  const bestStreakDays = Math.max(streakDays, computeBestStreak(activeDays));

  const recentSessions = [...sessions]
    .sort((a, b) => b.startedAt - a.startedAt)
    .slice(0, 12);

  const allCompleted = sessions.filter((s) => s.completed);
  const completedSessions = allCompleted.sort((a, b) => b.endedAt - a.endedAt);
  const completedToday = allCompleted.filter(
    (s) => s.startedAt >= todayStart,
  ).length;
  const completedPomodoros = allCompleted.filter(
    (s) => s.timerMode === 'pomodoro',
  ).length;
  const completedStandard = allCompleted.length - completedPomodoros;

  const allTimeByModeMin: Record<MentalMode, number> = {
    pure: Math.round(Math.max(sessionAllModeSec.pure, archive.byModeSec.pure) / 60),
    relax: Math.round(Math.max(sessionAllModeSec.relax, archive.byModeSec.relax) / 60),
    focus: Math.round(Math.max(sessionAllModeSec.focus, archive.byModeSec.focus) / 60),
    'adhd-beta': Math.round(
      Math.max(sessionAllModeSec['adhd-beta'], archive.byModeSec['adhd-beta']) / 60,
    ),
    'adhd-gamma': Math.round(
      Math.max(sessionAllModeSec['adhd-gamma'], archive.byModeSec['adhd-gamma']) / 60,
    ),
  };

  const allTimeBySkyMin: Record<SkyBucket, number> = {
    Dawn: Math.round(archive.bySkySec.Dawn / 60),
    Daylight: Math.round(archive.bySkySec.Daylight / 60),
    Golden: Math.round(archive.bySkySec.Golden / 60),
    Moonlit: Math.round(archive.bySkySec.Moonlit / 60),
  };

  return {
    todayMinutes: Math.round(todaySec / 60),
    weekMinutes: Math.round(weekSec / 60),
    allTimeMinutes: Math.round(allTimeSec / 60),
    totalSessions: sessions.length,
    streakDays,
    bestStreakDays,
    activeDaysCount: activeDays.size,
    longestSessionMinutes: Math.round(maxSessionSec / 60),
    stretchesCount: Math.max(archive.stretchesCount, sessions.length),
    byMode: {
      pure: Math.round(weekByModeSec.pure / 60),
      focus: Math.round(weekByModeSec.focus / 60),
      'adhd-beta': Math.round(weekByModeSec['adhd-beta'] / 60),
      'adhd-gamma': Math.round(weekByModeSec['adhd-gamma'] / 60),
      relax: Math.round(weekByModeSec.relax / 60),
    },
    allTimeByModeMin,
    allTimeBySkyMin,
    recentSessions,
    completedSessions,
    completedToday,
    completedPomodoros,
    completedStandard,
  };
}

function createStampSeed(): number {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.getRandomValues === 'function'
  ) {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return buf[0] || 1;
  }
  return ((Math.random() * 0xffffffff) >>> 0) || 1;
}

function createPresetId(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID();
  }
  return `preset-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function readStartupHashConfig(): AudioMixConfig | null {
  if (typeof window === 'undefined') {
    return null;
  }
  return decodeMixFromHash(window.location.hash);
}

const DEFAULT_STORAGE_STATUS: StorageStatus = {
  persisted: false,
  isStandalonePwa: false,
  usageBytes: 0,
  quotaBytes: 0,
};

export interface UsePersistenceResult {
  ready: boolean;
  hasSavedSession: boolean;
  lastConfig: AudioMixConfig;
  saveLastConfig: (config: AudioMixConfig) => void;
  saveModePack: (
    configs: Record<MentalMode, AudioMixConfig>,
    activeMode: MentalMode,
  ) => void;
  modeConfigs: ModeConfigMap;
  resetModeConfig: (mode: MentalMode) => void;
  viewMode: ViewMode;
  setViewMode: (mode: ViewMode) => void;
  pinnedAtmospheres: PinnedAtmospheres;
  setPinnedAtmospheres: (slots: PinnedAtmospheres) => void;
  presets: SavedPreset[];
  savePreset: (
    name: string,
    config: AudioMixConfig,
    favorite?: boolean,
  ) => Promise<SavedPreset>;
  toggleFavorite: (id: string) => Promise<void>;
  deletePreset: (id: string) => Promise<void>;
  logSession: (session: Omit<FocusSessionRecord, 'id'>) => Promise<number>;
  recordListeningTick: (
    deltaSec: number,
    mode: MentalMode,
    skyPhase: string,
    stretchSec: number,
  ) => void;
  recordStretchStarted: () => void;
  stats: WeeklyStats;
  storageStatus: StorageStatus;
  requestPersistence: () => Promise<boolean>;
  exportJson: () => Promise<string>;
  importJson: (raw: string) => Promise<{ presets: number; sessions: number }>;
  syncRevision: number;
  passiveSyncRevision: number;
  buildSyncSnapshot: (extras: {
    preferences: SyncPreferences;
    standardBuildSec: number;
    standardBuildUpdatedAt: number;
  }) => SoneSyncSnapshot;
  applySyncedSnapshot: (snapshot: SoneSyncSnapshot) => Promise<void>;
}

export function usePersistence(): UsePersistenceResult {
  const startupHashRef = useRef<AudioMixConfig | null | undefined>(undefined);
  if (startupHashRef.current === undefined) {
    startupHashRef.current = readStartupHashConfig();
  }

  const [ready, setReady] = useState(false);
  const [hasSavedSession, setHasSavedSession] = useState(false);
  const [lastConfig, setLastConfig] = useState<AudioMixConfig>(
    () => startupHashRef.current
      ? { ...startupHashRef.current, masterVolume: MODE_PRESETS.focus.masterVolume }
      : cloneMixConfig(MODE_PRESETS.focus),
  );
  const [modeConfigs, setModeConfigsState] = useState<ModeConfigMap>({});
  const [viewMode, setViewModeState] = useState<ViewMode>('sanctuary');
  const [pinnedAtmospheres, setPinnedAtmospheresState] =
    useState<PinnedAtmospheres>(() => [...DEFAULT_PINNED_ATMOSPHERES]);
  const deviceIdRef = useRef<string>(getOrCreateDeviceId());
  const [presets, setPresets] = useState<SavedPreset[]>([]);
  const [sessions, setSessions] = useState<FocusSessionRecord[]>([]);
  const [archiveByDevice, setArchiveByDeviceState] = useState<
    Record<string, ListeningArchive>
  >({});
  const archiveByDeviceRef = useRef<Record<string, ListeningArchive>>({});
  const deletedPresetIdsRef = useRef<Record<string, number>>({});
  const syncMetaRef = useRef<SyncMeta>({
    pinnedUpdatedAt: 0,
    modeConfigsUpdatedAt: 0,
  });
  const presetsRef = useRef<SavedPreset[]>([]);
  const sessionsRef = useRef<FocusSessionRecord[]>([]);
  const pinnedAtmospheresRef = useRef<PinnedAtmospheres>([
    ...DEFAULT_PINNED_ATMOSPHERES,
  ]);
  const [syncRevision, setSyncRevision] = useState<number>(0);
  const [passiveSyncRevision, setPassiveSyncRevision] = useState<number>(0);
  const archiveSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [storageStatus, setStorageStatus] = useState<StorageStatus>(
    DEFAULT_STORAGE_STATUS,
  );
  presetsRef.current = presets;
  sessionsRef.current = sessions;
  pinnedAtmospheresRef.current = pinnedAtmospheres;

  const autoPersistAttemptedRef = useRef(false);
  const viewModeOverriddenRef = useRef(false);
  const pinnedAtmospheresOverriddenRef = useRef(false);
  const modeConfigsRef = useRef<ModeConfigMap>({});
  const touchedModesRef = useRef<Set<MentalMode>>(new Set());
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingConfigRef = useRef<AudioMixConfig | null>(null);
  const pendingModeConfigsRef = useRef<ModeConfigMap | null>(null);

  const refreshStorageStatus = useCallback(async () => {
    const status = await getStorageStatus();
    setStorageStatus(status);
  }, []);

  const refreshCollections = useCallback(async () => {
    const [allPresets, allSessions] = await Promise.all([
      db.presets.toArray(),
      db.sessions.toArray(),
    ]);
    setPresets(sortPresets(allPresets));
    setSessions(allSessions);
  }, []);

  const silentlyRequestPersistenceOnce = useCallback(async () => {
    if (autoPersistAttemptedRef.current) {
      return;
    }
    autoPersistAttemptedRef.current = true;
    const granted = await requestPersistentStorage();
    if (granted) {
      await refreshStorageStatus();
    }
  }, [refreshStorageStatus]);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        await ensureDatabaseReady();
        const [
          allPresets,
          allSessions,
          storedConfigRaw,
          storedModeConfigsRaw,
          storedViewMode,
          storedPinned,
          storedArchive,
          storedArchiveByDevice,
          storedDeletedPresets,
          storedSyncMeta,
          status,
        ] = await Promise.all([
          db.presets.toArray(),
          db.sessions.toArray(),
          getKv<unknown>(LAST_CONFIG_KEY),
          getModeConfigs(),
          getViewMode(),
          getPinnedAtmospheres(),
          getListeningArchive(),
          getArchiveByDevice(),
          getDeletedPresetIds(),
          getSyncMeta(),
          getStorageStatus(),
        ]);

        if (cancelled) {
          return;
        }

        const myId = deviceIdRef.current;
        const hydratedByDevice: Record<string, ListeningArchive> = {
          ...storedArchiveByDevice,
        };
        if (!hydratedByDevice[myId] && storedArchive.totalSec > 0) {
          hydratedByDevice[myId] = storedArchive;
          void persistArchiveByDevice(hydratedByDevice);
        }

        setPresets(sortPresets(allPresets));
        setSessions(allSessions);
        archiveByDeviceRef.current = hydratedByDevice;
        setArchiveByDeviceState(hydratedByDevice);
        deletedPresetIdsRef.current = storedDeletedPresets;
        syncMetaRef.current = storedSyncMeta;
        setStorageStatus(status);
        if (!viewModeOverriddenRef.current) {
          setViewModeState(storedViewMode);
        }
        if (!pinnedAtmospheresOverriddenRef.current) {
          setPinnedAtmospheresState(storedPinned);
        }

        const validStored = sanitizeAudioMixConfig(storedConfigRaw);

        // Sanitize persisted per-mode configs and merge without clobbering in-session edits
        const hydratedModes: ModeConfigMap = {};
        for (const mode of ALL_MODES) {
          const entry = storedModeConfigsRaw[mode];
          const sanitized = sanitizeAudioMixConfig(entry);
          if (sanitized && sanitized.mode === mode) {
            hydratedModes[mode] = sanitized;
          }
        }
        if (validStored && !hydratedModes[validStored.mode]) {
          hydratedModes[validStored.mode] = validStored;
        }

        const mergedModes: ModeConfigMap = { ...hydratedModes };
        for (const touched of touchedModesRef.current) {
          const current = modeConfigsRef.current[touched];
          if (current) {
            mergedModes[touched] = current;
          } else {
            delete mergedModes[touched];
          }
        }
        modeConfigsRef.current = mergedModes;
        setModeConfigsState(mergedModes);

        // URL #mix= hash has higher priority than saved lastConfig
        if (validStored) {
          setHasSavedSession(true);
          const shared = startupHashRef.current;
          setLastConfig(shared ? { ...shared, masterVolume: validStored.masterVolume } : validStored);
        }
      } finally {
        if (!cancelled) {
          setReady(true);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (archiveSaveTimerRef.current !== null) {
        clearTimeout(archiveSaveTimerRef.current);
        archiveSaveTimerRef.current = null;
        void persistArchiveByDevice(archiveByDeviceRef.current);
        void persistListeningArchive(sumArchivesByDevice(archiveByDeviceRef.current));
      }
      if (saveTimerRef.current !== null) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
        const flushConfig = pendingConfigRef.current;
        const flushModes = pendingModeConfigsRef.current;
        pendingConfigRef.current = null;
        pendingModeConfigsRef.current = null;
        if (flushConfig) {
          void setKv(LAST_CONFIG_KEY, flushConfig);
        }
        if (flushModes) {
          void persistModeConfigs(flushModes);
        }
      }
    };
  }, []);

  const saveLastConfig = useCallback((config: AudioMixConfig) => {
    const cloned = cloneMixConfig(config);
    setLastConfig(cloned);
    pendingConfigRef.current = cloned;

    const nextModes: ModeConfigMap = {
      ...modeConfigsRef.current,
      [cloned.mode]: cloned,
    };
    touchedModesRef.current.add(cloned.mode);
    modeConfigsRef.current = nextModes;
    setModeConfigsState(nextModes);
    pendingModeConfigsRef.current = nextModes;

    if (saveTimerRef.current !== null) {
      clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      const toPersist = pendingConfigRef.current;
      const modesToPersist = pendingModeConfigsRef.current;
      pendingConfigRef.current = null;
      pendingModeConfigsRef.current = null;
      if (toPersist || modesToPersist) {
        if (modesToPersist) {
          syncMetaRef.current = {
            ...syncMetaRef.current,
            modeConfigsUpdatedAt: Date.now(),
          };
          setPassiveSyncRevision((r) => r + 1);
        }
        void ensureDatabaseReady()
          .then(async () => {
            if (toPersist) {
              await setKv(LAST_CONFIG_KEY, toPersist);
            }
            if (modesToPersist) {
              await persistModeConfigs(modesToPersist);
              await persistSyncMeta(syncMetaRef.current);
            }
          })
          .catch(() => {
            // Ignore transient IndexedDB write errors.
          });
      }
    }, 250);
  }, []);

  const saveModePack = useCallback(
    (configs: Record<MentalMode, AudioMixConfig>, activeMode: MentalMode) => {
      const nextModes: ModeConfigMap = {};
      for (const mode of ALL_MODES) {
        const entry = configs[mode];
        if (entry) {
          nextModes[mode] = cloneMixConfig(entry);
          touchedModesRef.current.add(mode);
        }
      }
      const active = nextModes[activeMode] ?? cloneMixConfig(MODE_PRESETS[activeMode]);
      setLastConfig(active);
      pendingConfigRef.current = active;
      modeConfigsRef.current = nextModes;
      setModeConfigsState(nextModes);
      pendingModeConfigsRef.current = nextModes;

      if (saveTimerRef.current !== null) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      syncMetaRef.current = {
        ...syncMetaRef.current,
        modeConfigsUpdatedAt: Date.now(),
      };
      setPassiveSyncRevision((r) => r + 1);
      setHasSavedSession(true);

      void ensureDatabaseReady()
        .then(async () => {
          await setKv(LAST_CONFIG_KEY, active);
          await persistModeConfigs(nextModes);
          await persistSyncMeta(syncMetaRef.current);
        })
        .catch(() => {
          // Ignore transient IndexedDB write errors.
        });
    },
    [],
  );

  const resetModeConfig = useCallback((mode: MentalMode) => {
    const nextModes: ModeConfigMap = { ...modeConfigsRef.current };
    delete nextModes[mode];
    touchedModesRef.current.add(mode);
    modeConfigsRef.current = nextModes;
    setModeConfigsState(nextModes);
    pendingModeConfigsRef.current = nextModes;

    void ensureDatabaseReady()
      .then(() => persistModeConfigs(nextModes))
      .catch(() => {
        // Ignore transient IndexedDB write errors.
      });
  }, []);

  const savePreset = useCallback(
    async (
      name: string,
      config: AudioMixConfig,
      favorite = false,
    ): Promise<SavedPreset> => {
      await ensureDatabaseReady();
      const now = Date.now();
      const trimmedName = name.trim() || 'Untitled Mix';
      const preset: SavedPreset = {
        id: createPresetId(),
        name: trimmedName.slice(0, 120),
        favorite,
        createdAt: now,
        updatedAt: now,
        config: cloneMixConfig(config),
      };

      await db.presets.put(preset);
      if (deletedPresetIdsRef.current[preset.id]) {
        const nextDel = { ...deletedPresetIdsRef.current };
        delete nextDel[preset.id];
        deletedPresetIdsRef.current = nextDel;
        await persistDeletedPresetIds(nextDel);
      }
      await refreshCollections();
      setSyncRevision((r) => r + 1);
      void silentlyRequestPersistenceOnce();
      void refreshStorageStatus();
      return preset;
    },
    [refreshCollections, refreshStorageStatus, silentlyRequestPersistenceOnce],
  );

  const toggleFavorite = useCallback(
    async (id: string): Promise<void> => {
      await ensureDatabaseReady();
      const existing = await db.presets.get(id);
      if (!existing) {
        return;
      }
      await db.presets.put({
        ...existing,
        favorite: !existing.favorite,
        updatedAt: Date.now(),
      });
      await refreshCollections();
      setSyncRevision((r) => r + 1);
    },
    [refreshCollections],
  );

  const deletePreset = useCallback(
    async (id: string): Promise<void> => {
      await ensureDatabaseReady();
      await db.presets.delete(id);
      const nextDel = {
        ...deletedPresetIdsRef.current,
        [id]: Date.now(),
      };
      deletedPresetIdsRef.current = nextDel;
      await persistDeletedPresetIds(nextDel);
      await refreshCollections();
      setSyncRevision((r) => r + 1);
      void refreshStorageStatus();
    },
    [refreshCollections, refreshStorageStatus],
  );

  const logSession = useCallback(
    async (session: Omit<FocusSessionRecord, 'id'>): Promise<number> => {
      await ensureDatabaseReady();
      const waveSignature = sanitizeWaveSignature(session.waveSignature);
      const id = await db.transaction('rw', db.sessions, async () => {
        let stampSeed =
          session.stampSeed !== undefined && Number.isFinite(session.stampSeed)
            ? Math.trunc(session.stampSeed) >>> 0
            : undefined;
        let cycleNumber =
          session.cycleNumber !== undefined &&
          Number.isFinite(session.cycleNumber) &&
          session.cycleNumber >= 1
            ? Math.round(session.cycleNumber)
            : undefined;

        if (session.completed) {
          if (stampSeed === undefined) {
            stampSeed = createStampSeed();
          }
          if (cycleNumber === undefined) {
            const existing = await db.sessions.toArray();
            const completedCount = existing.filter((s) => s.completed).length;
            cycleNumber = completedCount + 1;
          }
        }

        const record: Omit<FocusSessionRecord, 'id'> = {
          mode: session.mode,
          source: session.source,
          binauralHz: session.binauralHz,
          startedAt: session.startedAt,
          endedAt: session.endedAt,
          durationSec: Math.max(0, Math.round(session.durationSec)),
          completed: session.completed,
          ...(session.mixHash ? { mixHash: session.mixHash } : {}),
          ...(session.mixName ? { mixName: session.mixName } : {}),
          ...(stampSeed !== undefined ? { stampSeed } : {}),
          ...(waveSignature !== undefined ? { waveSignature } : {}),
          ...(session.timerMode !== undefined
            ? { timerMode: session.timerMode }
            : {}),
          ...(cycleNumber !== undefined ? { cycleNumber } : {}),
        };
        return db.sessions.add(record);
      });
      await refreshCollections();
      setSyncRevision((r) => r + 1);
      void silentlyRequestPersistenceOnce();
      void refreshStorageStatus();
      return typeof id === 'number' ? id : 0;
    },
    [refreshCollections, refreshStorageStatus, silentlyRequestPersistenceOnce],
  );

  const requestPersistence = useCallback(async (): Promise<boolean> => {
    autoPersistAttemptedRef.current = true;
    const granted = await requestPersistentStorage();
    await refreshStorageStatus();
    return granted;
  }, [refreshStorageStatus]);

  const exportJson = useCallback(async (): Promise<string> => {
    return exportBackupJson();
  }, []);

  const importJson = useCallback(
    async (raw: string): Promise<{ presets: number; sessions: number }> => {
      const result = await importBackupJson(raw);
      await refreshCollections();
      const storedConfigRaw = await getKv<unknown>(LAST_CONFIG_KEY);
      const validStored = sanitizeAudioMixConfig(storedConfigRaw);
      if (validStored) {
        setLastConfig(validStored);
      }
      await refreshStorageStatus();
      return result;
    },
    [refreshCollections, refreshStorageStatus],
  );

  const setViewMode = useCallback((mode: ViewMode) => {
    viewModeOverriddenRef.current = true;
    setViewModeState(mode);
    void ensureDatabaseReady()
      .then(() => persistViewMode(mode))
      .catch(() => {
        // Ignore transient IndexedDB write errors.
      });
  }, []);

  const setPinnedAtmospheres = useCallback((slots: PinnedAtmospheres) => {
    const sanitized = sanitizePinnedAtmospheres(slots);
    pinnedAtmospheresOverriddenRef.current = true;
    setPinnedAtmospheresState(sanitized);
    syncMetaRef.current = {
      ...syncMetaRef.current,
      pinnedUpdatedAt: Date.now(),
    };
    setSyncRevision((r) => r + 1);
    void ensureDatabaseReady()
      .then(async () => {
        await persistPinnedAtmospheres(sanitized);
        await persistSyncMeta(syncMetaRef.current);
      })
      .catch(() => {
        // Ignore transient IndexedDB write errors.
      });
  }, []);

  const scheduleArchivePersist = useCallback(() => {
    if (archiveSaveTimerRef.current !== null) return;
    archiveSaveTimerRef.current = setTimeout(() => {
      archiveSaveTimerRef.current = null;
      setPassiveSyncRevision((r) => r + 1);
      void ensureDatabaseReady()
        .then(async () => {
          await persistArchiveByDevice(archiveByDeviceRef.current);
          await persistListeningArchive(
            sumArchivesByDevice(archiveByDeviceRef.current),
          );
        })
        .catch(() => {
          // Ignore transient IndexedDB write errors.
        });
    }, 15_000);
  }, []);

  const recordListeningTick = useCallback(
    (
      deltaSec: number,
      mode: MentalMode,
      skyPhase: string,
      stretchSec: number,
    ) => {
      if (!Number.isFinite(deltaSec) || deltaSec <= 0) return;
      const myId = deviceIdRef.current;
      const cur =
        archiveByDeviceRef.current[myId] ?? createEmptyListeningArchive();
      const dayKey = toLocalDayKey(Date.now());
      const sky = normalizeSkyBucket(skyPhase);
      const nextLocal: ListeningArchive = {
        totalSec: cur.totalSec + deltaSec,
        byModeSec: {
          ...cur.byModeSec,
          [mode]: (cur.byModeSec[mode] ?? 0) + deltaSec,
        },
        bySkySec: {
          ...cur.bySkySec,
          [sky]: (cur.bySkySec[sky] ?? 0) + deltaSec,
        },
        byDaySec: {
          ...cur.byDaySec,
          [dayKey]: (cur.byDaySec[dayKey] ?? 0) + deltaSec,
        },
        longestStretchSec: Math.max(cur.longestStretchSec, Math.round(stretchSec)),
        stretchesCount: cur.stretchesCount,
      };
      const nextMap = {
        ...archiveByDeviceRef.current,
        [myId]: nextLocal,
      };
      archiveByDeviceRef.current = nextMap;
      setArchiveByDeviceState(nextMap);
      scheduleArchivePersist();
    },
    [scheduleArchivePersist],
  );

  const recordStretchStarted = useCallback(() => {
    const myId = deviceIdRef.current;
    const cur =
      archiveByDeviceRef.current[myId] ?? createEmptyListeningArchive();
    const nextLocal: ListeningArchive = {
      ...cur,
      stretchesCount: cur.stretchesCount + 1,
    };
    const nextMap = {
      ...archiveByDeviceRef.current,
      [myId]: nextLocal,
    };
    archiveByDeviceRef.current = nextMap;
    setArchiveByDeviceState(nextMap);
    scheduleArchivePersist();
  }, [scheduleArchivePersist]);

  const buildSyncSnapshot = useCallback(
    (extras: {
      preferences: SyncPreferences;
      standardBuildSec: number;
      standardBuildUpdatedAt: number;
    }): SoneSyncSnapshot => {
      return {
        schemaVersion: 1,
        updatedAt: Date.now(),
        deviceId: deviceIdRef.current,
        preferences: extras.preferences,
        pinnedAtmospheres: [...pinnedAtmospheresRef.current],
        pinnedUpdatedAt: syncMetaRef.current.pinnedUpdatedAt,
        modeConfigs: { ...modeConfigsRef.current },
        modeConfigsUpdatedAt: syncMetaRef.current.modeConfigsUpdatedAt,
        presets: presetsRef.current,
        deletedPresetIds: { ...deletedPresetIdsRef.current },
        // Same order and cap as mergeSyncSnapshots, without local Dexie ids,
        // so an unchanged device never looks different from the remote copy.
        sessions: [...sessionsRef.current]
          .sort((a, b) => a.startedAt - b.startedAt)
          .slice(-SYNC_MAX_SESSIONS)
          .map(stripSessionId),
        archiveByDevice: capArchiveByDevice(archiveByDeviceRef.current),
        standardBuildSec: extras.standardBuildSec,
        standardBuildUpdatedAt: extras.standardBuildUpdatedAt,
      };
    },
    [],
  );

  const applySyncedSnapshot = useCallback(
    async (merged: SoneSyncSnapshot): Promise<void> => {
      await ensureDatabaseReady();

      const sanitizedPins = sanitizePinnedAtmospheres(merged.pinnedAtmospheres);
      const sanitizedModes: ModeConfigMap = {};
      for (const mode of ALL_MODES) {
        const entry = merged.modeConfigs[mode];
        const valid = sanitizeAudioMixConfig(entry);
        if (valid && valid.mode === mode) {
          sanitizedModes[mode] = valid;
        }
      }

      const validPresets: SavedPreset[] = [];
      for (const p of merged.presets) {
        if (!p || typeof p.id !== 'string' || typeof p.name !== 'string') {
          continue;
        }
        const cfg = sanitizeAudioMixConfig(p.config);
        if (!cfg) continue;
        validPresets.push({
          id: p.id,
          name: p.name.slice(0, 120),
          favorite: Boolean(p.favorite),
          createdAt: p.createdAt || Date.now(),
          updatedAt: p.updatedAt || Date.now(),
          config: cfg,
        });
      }

      const validSessions: Omit<FocusSessionRecord, 'id'>[] = [];
      for (const raw of merged.sessions) {
        const session = sanitizeSession(raw);
        if (session) validSessions.push(session);
      }

      await db.transaction('rw', db.presets, db.sessions, db.kv, async () => {
        await db.presets.clear();
        if (validPresets.length > 0) {
          await db.presets.bulkPut(validPresets);
        }
        await mergeStoredSessions(validSessions);
      });

      const mergedLocalArchiveByDevice: Record<string, ListeningArchive> = {
        ...archiveByDeviceRef.current,
      };
      for (const [devId, incoming] of Object.entries(merged.archiveByDevice)) {
        const existing = mergedLocalArchiveByDevice[devId];
        if (!existing) {
          mergedLocalArchiveByDevice[devId] = {
            ...incoming,
            byDaySec: { ...incoming.byDaySec },
          };
          continue;
        }
        const byDaySec: Record<string, number> = { ...existing.byDaySec };
        let daySum = 0;
        for (const [day, sec] of Object.entries(incoming.byDaySec)) {
          byDaySec[day] = Math.max(byDaySec[day] ?? 0, sec);
        }
        for (const sec of Object.values(byDaySec)) {
          daySum += sec;
        }
        mergedLocalArchiveByDevice[devId] = {
          ...incoming,
          totalSec: Math.max(existing.totalSec, incoming.totalSec, daySum),
          byDaySec,
          longestStretchSec: Math.max(
            existing.longestStretchSec,
            incoming.longestStretchSec,
          ),
          stretchesCount: Math.max(
            existing.stretchesCount,
            incoming.stretchesCount,
          ),
        };
      }

      const nextMeta: SyncMeta = {
        pinnedUpdatedAt: merged.pinnedUpdatedAt,
        modeConfigsUpdatedAt: merged.modeConfigsUpdatedAt,
      };
      syncMetaRef.current = nextMeta;
      deletedPresetIdsRef.current = { ...merged.deletedPresetIds };
      archiveByDeviceRef.current = mergedLocalArchiveByDevice;
      modeConfigsRef.current = sanitizedModes;

      await Promise.all([
        persistPinnedAtmospheres(sanitizedPins),
        persistModeConfigs(sanitizedModes),
        persistArchiveByDevice(mergedLocalArchiveByDevice),
        persistListeningArchive(sumArchivesByDevice(mergedLocalArchiveByDevice)),
        persistDeletedPresetIds(merged.deletedPresetIds),
        persistSyncMeta(nextMeta),
      ]);

      setPinnedAtmospheresState(sanitizedPins);
      setModeConfigsState(sanitizedModes);
      setArchiveByDeviceState({ ...mergedLocalArchiveByDevice });
      await refreshCollections();
    },
    [refreshCollections],
  );

  const combinedArchive = useMemo(
    () => sumArchivesByDevice(archiveByDevice),
    [archiveByDevice],
  );

  const stats = useMemo(
    () => computeWeeklyStats(sessions, combinedArchive),
    [sessions, combinedArchive],
  );

  return {
    ready,
    hasSavedSession,
    lastConfig,
    saveLastConfig,
    saveModePack,
    modeConfigs,
    resetModeConfig,
    viewMode,
    setViewMode,
    pinnedAtmospheres,
    setPinnedAtmospheres,
    presets,
    savePreset,
    toggleFavorite,
    deletePreset,
    logSession,
    recordListeningTick,
    recordStretchStarted,
    stats,
    storageStatus,
    requestPersistence,
    exportJson,
    importJson,
    syncRevision,
    passiveSyncRevision,
    buildSyncSnapshot,
    applySyncedSnapshot,
  };
}
