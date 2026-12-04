import Dexie, { type EntityTable } from 'dexie';
import {
  MODE_PRESETS,
  type AudioMixConfig,
  type FocusSessionRecord,
  type SavedPreset,
} from '../types/audio';

export interface KvEntry {
  key: string;
  value: unknown;
}

export type ViewMode = 'sanctuary' | 'lab';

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

export function cloneMixConfig(config: AudioMixConfig): AudioMixConfig {
  return {
    mode: config.mode,
    masterVolume: config.masterVolume,
    music: { ...config.music },
    binaural: {
      ...config.binaural,
      toneStyle: config.binaural.toneStyle ?? 'velvet',
    },
    neural: { ...config.neural },
    noise: { ...config.noise },
  };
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
