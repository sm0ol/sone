import Dexie, { type EntityTable } from 'dexie';
import {
  ATMOSPHERE_KEYS,
  DEFAULT_NOISE_TONE,
  DEFAULT_PINNED_ATMOSPHERES,
  MODE_PRESETS,
  type AtmosphereKey,
  type AtmosphereVoiceSculpt,
  type AudioMixConfig,
  type FocusSessionRecord,
  type MentalMode,
  type NoiseToneConfig,
  type SavedPreset,
} from '../types/audio';

export interface KvEntry {
  key: string;
  value: unknown;
}

export type ViewMode = 'sanctuary' | 'lab';
export type PinnedAtmospheres = AtmosphereKey[];
export type ModeConfigMap = Partial<Record<MentalMode, AudioMixConfig>>;
export type SkyBucket = 'Dawn' | 'Daylight' | 'Golden' | 'Moonlit';

export interface ListeningArchive {
  totalSec: number;
  byModeSec: Record<MentalMode, number>;
  bySkySec: Record<SkyBucket, number>;
  byDaySec: Record<string, number>;
  longestStretchSec: number;
  stretchesCount: number;
}

export function createEmptyListeningArchive(): ListeningArchive {
  return {
    totalSec: 0,
    byModeSec: {
      pure: 0,
      relax: 0,
      focus: 0,
      'adhd-beta': 0,
      'adhd-gamma': 0,
    },
    bySkySec: {
      Dawn: 0,
      Daylight: 0,
      Golden: 0,
      Moonlit: 0,
    },
    byDaySec: {},
    longestStretchSec: 0,
    stretchesCount: 0,
  };
}

export class OpenBrainDB extends Dexie {
  presets!: EntityTable<SavedPreset, 'id'>;
  sessions!: EntityTable<FocusSessionRecord, 'id'>;
  kv!: EntityTable<KvEntry, 'key'>;

  constructor() {
    super('OpenBrainDB');
    this.version(1).stores({
      presets: '&id, name, favorite, updatedAt',
      sessions: '++id, mode, startedAt, completed',
      kv: '&key',
    });
  }
}

export const db = new OpenBrainDB();

const SEED_FLAG_KEY = 'starterPresetsSeeded_v1';
const VIEW_MODE_KEY = 'viewMode';
const PINNED_ATMOSPHERES_KEY = 'pinnedAtmospheres_v1';
const MODE_CONFIGS_KEY = 'modeConfigs_v1';
const LISTENING_ARCHIVE_KEY = 'listeningArchive_v1';
const ARCHIVE_BY_DEVICE_KEY = 'listeningArchiveByDevice_v1';
const DELETED_PRESETS_KEY = 'deletedPresetIds_v1';
const SYNC_META_KEY = 'syncMeta_v1';

export interface SyncMeta {
  pinnedUpdatedAt: number;
  modeConfigsUpdatedAt: number;
}

export function cloneNoiseTone(raw?: NoiseToneConfig): NoiseToneConfig {
  const source = raw ?? DEFAULT_NOISE_TONE;
  const perSound: Partial<Record<AtmosphereKey, Partial<AtmosphereVoiceSculpt>>> =
    {};
  if (source.perSound) {
    for (const key of ATMOSPHERE_KEYS) {
      const entry = source.perSound[key];
      if (!entry) continue;
      const clonedEntry: Partial<AtmosphereVoiceSculpt> = {};
      if (typeof entry.tone === 'number' && Number.isFinite(entry.tone)) {
        clonedEntry.tone = entry.tone;
      }
      if (typeof entry.motion === 'number' && Number.isFinite(entry.motion)) {
        clonedEntry.motion = entry.motion;
      }
      if (
        clonedEntry.tone !== undefined ||
        clonedEntry.motion !== undefined
      ) {
        perSound[key] = clonedEntry;
      }
    }
  }
  return {
    warmth:
      typeof source.warmth === 'number' && Number.isFinite(source.warmth)
        ? source.warmth
        : DEFAULT_NOISE_TONE.warmth,
    motion:
      typeof source.motion === 'number' && Number.isFinite(source.motion)
        ? source.motion
        : DEFAULT_NOISE_TONE.motion,
    meander: Boolean(source.meander),
    perSound,
  };
}

export function cloneMixConfig(config: AudioMixConfig): AudioMixConfig {
  return {
    mode: config.mode,
    masterVolume: config.masterVolume,
    music: {
      ...config.music,
      drumsEnabled: config.music.drumsEnabled ?? true,
      lofiGroove: config.music.lofiGroove ?? 'auto',
      lofiTimbre: config.music.lofiTimbre ?? 'auto',
      melodyEnabled: config.music.melodyEnabled ?? true,
      ambientChapter: config.music.ambientChapter ?? 'auto',
    },
    binaural: {
      ...config.binaural,
      toneStyle: config.binaural.toneStyle ?? 'velvet',
      deliveryMode: config.binaural.deliveryMode ?? 'auto',
    },
    neural: { ...config.neural },
    noise: {
      brown: config.noise.brown ?? 0,
      pink: config.noise.pink ?? 0,
      white: config.noise.white ?? 0,
      rain: config.noise.rain ?? 0,
      vinyl: config.noise.vinyl ?? 0,
      fire: config.noise.fire ?? 0,
      wind: config.noise.wind ?? 0,
      waves: config.noise.waves ?? 0,
      thunder: config.noise.thunder ?? 0,
      bowl: config.noise.bowl ?? 0,
    },
    ...(config.soundOrder && { soundOrder: [...config.soundOrder] }),
    ...(config.mutedSounds && { mutedSounds: { ...config.mutedSounds } }),
    noiseTone: cloneNoiseTone(config.noiseTone),
  };
}

function isAtmosphereKey(value: unknown): value is AtmosphereKey {
  return (
    typeof value === 'string' &&
    (ATMOSPHERE_KEYS as readonly string[]).includes(value)
  );
}

/**
 * Validates and normalizes 0–3 unique pinned Sanctuary atmosphere slots.
 * Falls back to DEFAULT_PINNED_ATMOSPHERES only when unset or non-array;
 * preserves intentionally empty or partial arrays (0, 1, or 2 slots).
 */
export function sanitizePinnedAtmospheres(raw: unknown): PinnedAtmospheres {
  if (raw === undefined || raw === null || !Array.isArray(raw)) {
    return [...DEFAULT_PINNED_ATMOSPHERES];
  }
  const unique: AtmosphereKey[] = [];
  for (const item of raw) {
    if (isAtmosphereKey(item) && !unique.includes(item)) {
      unique.push(item);
      if (unique.length === 3) break;
    }
  }
  return unique;
}

function createStarterPresets(now: number): SavedPreset[] {
  const deepWorkConfig = cloneMixConfig(MODE_PRESETS.focus);
  deepWorkConfig.music.source = 'lofi';
  deepWorkConfig.music.hybridBalance = 0.85;
  deepWorkConfig.binaural.beatHz = 14;
  deepWorkConfig.neural.modRateHz = 14;

  const adhdGammaConfig = cloneMixConfig(MODE_PRESETS['adhd-gamma']);
  adhdGammaConfig.music.source = 'hybrid';
  adhdGammaConfig.binaural.beatHz = 40;

  return [
    {
      id: 'starter-deep-work-14hz-lofi',
      name: 'Deep Work — 14 Hz Beta',
      favorite: true,
      createdAt: now - 1000,
      updatedAt: now - 1000,
      config: deepWorkConfig,
    },
    {
      id: 'starter-adhd-hyperfocus-40hz-gamma',
      name: 'ADHD Gamma — 40 Hz Hybrid',
      favorite: true,
      createdAt: now,
      updatedAt: now,
      config: adhdGammaConfig,
    },
  ];
}

let seedPromise: Promise<void> | null = null;

/**
 * Ensures the database is open and seeds starter favorite presets
 * on first open only when the presets table is empty.
 */
export function ensureDatabaseReady(): Promise<void> {
  if (!seedPromise) {
    seedPromise = (async () => {
      await db.open();
      await db.transaction('rw', db.presets, db.kv, async () => {
        const seeded = await db.kv.get(SEED_FLAG_KEY);
        if (seeded?.value === true) {
          return;
        }
        const count = await db.presets.count();
        if (count === 0) {
          await db.presets.bulkPut(createStarterPresets(Date.now()));
        }
        await db.kv.put({ key: SEED_FLAG_KEY, value: true });
      });
    })().catch((err: unknown) => {
      seedPromise = null;
      throw err;
    });
  }
  return seedPromise;
}

export async function getKv<T>(key: string): Promise<T | undefined> {
  const row = await db.kv.get(key);
  return row ? (row.value as T) : undefined;
}

export async function setKv<T>(key: string, value: T): Promise<void> {
  await db.kv.put({ key, value });
}

export async function getViewMode(): Promise<ViewMode> {
  const stored = await getKv<unknown>(VIEW_MODE_KEY);
  return stored === 'lab' ? 'lab' : 'sanctuary';
}

export async function setViewMode(mode: ViewMode): Promise<void> {
  await setKv<ViewMode>(VIEW_MODE_KEY, mode);
}

export async function getPinnedAtmospheres(): Promise<PinnedAtmospheres> {
  const stored = await getKv<unknown>(PINNED_ATMOSPHERES_KEY);
  return sanitizePinnedAtmospheres(stored);
}

export async function setPinnedAtmospheres(
  slots: PinnedAtmospheres,
): Promise<void> {
  await setKv<PinnedAtmospheres>(
    PINNED_ATMOSPHERES_KEY,
    sanitizePinnedAtmospheres(slots),
  );
}

export async function getModeConfigs(): Promise<ModeConfigMap> {
  const stored = await getKv<unknown>(MODE_CONFIGS_KEY);
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
    return {};
  }
  return stored as ModeConfigMap;
}

export async function setModeConfigs(configs: ModeConfigMap): Promise<void> {
  await setKv<ModeConfigMap>(MODE_CONFIGS_KEY, configs);
}

export async function getListeningArchive(): Promise<ListeningArchive> {
  const stored = await getKv<unknown>(LISTENING_ARCHIVE_KEY);
  const base = createEmptyListeningArchive();
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
    return base;
  }
  const obj = stored as Partial<ListeningArchive>;
  const safeNum = (v: unknown) =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0;

  base.totalSec = safeNum(obj.totalSec);
  base.longestStretchSec = safeNum(obj.longestStretchSec);
  base.stretchesCount = Math.floor(safeNum(obj.stretchesCount));

  if (obj.byModeSec && typeof obj.byModeSec === 'object') {
    for (const k of Object.keys(base.byModeSec) as MentalMode[]) {
      base.byModeSec[k] = safeNum(obj.byModeSec[k]);
    }
  }
  if (obj.bySkySec && typeof obj.bySkySec === 'object') {
    for (const k of Object.keys(base.bySkySec) as SkyBucket[]) {
      base.bySkySec[k] = safeNum(obj.bySkySec[k]);
    }
  }
  if (obj.byDaySec && typeof obj.byDaySec === 'object') {
    for (const [day, sec] of Object.entries(obj.byDaySec)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(day)) {
        const val = safeNum(sec);
        if (val > 0) base.byDaySec[day] = val;
      }
    }
  }
  return base;
}

export async function setListeningArchive(
  archive: ListeningArchive,
): Promise<void> {
  await setKv<ListeningArchive>(LISTENING_ARCHIVE_KEY, archive);
}

export async function getArchiveByDevice(): Promise<
  Record<string, ListeningArchive>
> {
  const stored = await getKv<unknown>(ARCHIVE_BY_DEVICE_KEY);
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
    return {};
  }
  return stored as Record<string, ListeningArchive>;
}

export async function setArchiveByDevice(
  map: Record<string, ListeningArchive>,
): Promise<void> {
  await setKv<Record<string, ListeningArchive>>(ARCHIVE_BY_DEVICE_KEY, map);
}

export async function getDeletedPresetIds(): Promise<Record<string, number>> {
  const stored = await getKv<unknown>(DELETED_PRESETS_KEY);
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
    return {};
  }
  return stored as Record<string, number>;
}

export async function setDeletedPresetIds(
  map: Record<string, number>,
): Promise<void> {
  await setKv<Record<string, number>>(DELETED_PRESETS_KEY, map);
}

export async function getSyncMeta(): Promise<SyncMeta> {
  const stored = await getKv<unknown>(SYNC_META_KEY);
  const obj =
    typeof stored === 'object' && stored !== null
      ? (stored as Partial<SyncMeta>)
      : {};
  return {
    pinnedUpdatedAt:
      typeof obj.pinnedUpdatedAt === 'number' ? obj.pinnedUpdatedAt : 0,
    modeConfigsUpdatedAt:
      typeof obj.modeConfigsUpdatedAt === 'number'
        ? obj.modeConfigsUpdatedAt
        : 0,
  };
}

export async function setSyncMeta(meta: SyncMeta): Promise<void> {
  await setKv<SyncMeta>(SYNC_META_KEY, meta);
}
