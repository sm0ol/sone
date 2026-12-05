import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  db,
  ensureDatabaseReady,
  getKv,
  getModeConfigs,
  getPinnedAtmospheres,
  getViewMode,
  sanitizePinnedAtmospheres,
  setKv,
  setModeConfigs as persistModeConfigs,
  setPinnedAtmospheres as persistPinnedAtmospheres,
  setViewMode as persistViewMode,
  type ModeConfigMap,
  type PinnedAtmospheres,
  type ViewMode,
} from '../storage/db';
import {
  decodeMixFromHash,
  exportBackupJson,
  getStorageStatus,
  importBackupJson,
  requestPersistentStorage,
  sanitizeAudioMixConfig,
  sanitizeWaveSignature,
  type StorageStatus,
} from '../storage/durability';

export type { ModeConfigMap, PinnedAtmospheres, StorageStatus, ViewMode };

export interface WeeklyStats {
  todayMinutes: number;
  weekMinutes: number;
  totalSessions: number;
  streakDays: number;
  byMode: Record<MentalMode, number>;
  recentSessions: FocusSessionRecord[];
  completedSessions: FocusSessionRecord[];
  completedToday: number;
  completedPomodoros: number;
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

function computeWeeklyStats(sessions: FocusSessionRecord[]): WeeklyStats {
  const now = new Date();
  const todayStart = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const weekStart = todayStart - 6 * DAY_MS;

  let todaySec = 0;
  let weekSec = 0;
  const byModeSec: Record<MentalMode, number> = {
    pure: 0,
    focus: 0,
    'adhd-beta': 0,
    'adhd-gamma': 0,
    relax: 0,
  };

  const activeDays = new Set<string>();

  for (const session of sessions) {
    const duration = Math.max(0, session.durationSec);
    if (duration > 0) {
      activeDays.add(toLocalDayKey(session.startedAt));
    }
    if (session.startedAt >= todayStart) {
      todaySec += duration;
    }
    if (session.startedAt >= weekStart) {
      weekSec += duration;
      byModeSec[session.mode] += duration;
    }
  }

  let streakDays = 0;
  const cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (!activeDays.has(toLocalDayKey(cursor.getTime()))) {
    cursor.setDate(cursor.getDate() - 1);
  }
  while (activeDays.has(toLocalDayKey(cursor.getTime()))) {
    streakDays += 1;
    cursor.setDate(cursor.getDate() - 1);
  }

  const recentSessions = [...sessions]
    .sort((a, b) => b.startedAt - a.startedAt)
    .slice(0, 12);

  const allCompleted = sessions.filter((s) => s.completed);
  const completedSessions = [...allCompleted]
    .sort((a, b) => b.startedAt - a.startedAt)
    .slice(0, 30);
  const completedToday = allCompleted.filter(
    (s) => s.startedAt >= todayStart,
  ).length;
  const completedPomodoros = allCompleted.filter(
    (s) => s.timerMode === 'pomodoro',
  ).length;

  return {
    todayMinutes: Math.round(todaySec / 60),
    weekMinutes: Math.round(weekSec / 60),
    totalSessions: sessions.length,
    streakDays,
    byMode: {
      pure: Math.round(byModeSec.pure / 60),
      focus: Math.round(byModeSec.focus / 60),
      'adhd-beta': Math.round(byModeSec['adhd-beta'] / 60),
      'adhd-gamma': Math.round(byModeSec['adhd-gamma'] / 60),
      relax: Math.round(byModeSec.relax / 60),
    },
    recentSessions,
    completedSessions,
    completedToday,
    completedPomodoros,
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
  lastConfig: AudioMixConfig;
  saveLastConfig: (config: AudioMixConfig) => void;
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
  stats: WeeklyStats;
  storageStatus: StorageStatus;
  requestPersistence: () => Promise<boolean>;
  exportJson: () => Promise<string>;
  importJson: (raw: string) => Promise<{ presets: number; sessions: number }>;
}

export function usePersistence(): UsePersistenceResult {
  const startupHashRef = useRef<AudioMixConfig | null | undefined>(undefined);
  if (startupHashRef.current === undefined) {
    startupHashRef.current = readStartupHashConfig();
  }

  const [ready, setReady] = useState(false);
  const [lastConfig, setLastConfig] = useState<AudioMixConfig>(
    () => startupHashRef.current ?? cloneMixConfig(MODE_PRESETS.focus),
  );
  const [modeConfigs, setModeConfigsState] = useState<ModeConfigMap>({});
  const [viewMode, setViewModeState] = useState<ViewMode>('sanctuary');
  const [pinnedAtmospheres, setPinnedAtmospheresState] =
    useState<PinnedAtmospheres>(() => [...DEFAULT_PINNED_ATMOSPHERES]);
  const [presets, setPresets] = useState<SavedPreset[]>([]);
  const [sessions, setSessions] = useState<FocusSessionRecord[]>([]);
  const [storageStatus, setStorageStatus] = useState<StorageStatus>(
    DEFAULT_STORAGE_STATUS,
  );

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
          status,
        ] = await Promise.all([
          db.presets.toArray(),
          db.sessions.toArray(),
          getKv<unknown>(LAST_CONFIG_KEY),
          getModeConfigs(),
          getViewMode(),
          getPinnedAtmospheres(),
          getStorageStatus(),
        ]);

        if (cancelled) {
          return;
        }

        setPresets(sortPresets(allPresets));
        setSessions(allSessions);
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
        if (!startupHashRef.current && validStored) {
          setLastConfig(validStored);
        }
      } finally {
        if (!cancelled) {
          setReady(true);
        }
      }
    })();

    return () => {
      cancelled = true;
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
        void ensureDatabaseReady()
          .then(async () => {
            if (toPersist) {
              await setKv(LAST_CONFIG_KEY, toPersist);
            }
            if (modesToPersist) {
              await persistModeConfigs(modesToPersist);
            }
          })
          .catch(() => {
            // Ignore transient IndexedDB write errors.
          });
      }
    }, 250);
  }, []);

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
      await refreshCollections();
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
    },
    [refreshCollections],
  );

  const deletePreset = useCallback(
    async (id: string): Promise<void> => {
      await ensureDatabaseReady();
      await db.presets.delete(id);
      await refreshCollections();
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
    void ensureDatabaseReady()
      .then(() => persistPinnedAtmospheres(sanitized))
      .catch(() => {
        // Ignore transient IndexedDB write errors.
      });
  }, []);

  const stats = useMemo(() => computeWeeklyStats(sessions), [sessions]);

  return {
    ready,
    lastConfig,
    saveLastConfig,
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
    stats,
    storageStatus,
    requestPersistence,
    exportJson,
    importJson,
  };
}
