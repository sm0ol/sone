import {
  ATMOSPHERE_KEYS,
  DEFAULT_NOISE_TONE,
  MAX_MIX_SOUNDS,
  MODE_PRESETS,
  type AmbientChapterSetting,
  type AtmosphereKey,
  type AtmosphereVoiceSculpt,
  type AudioMixConfig,
  type BinauralToneStyle,
  type BinauralDeliveryMode,
  type EnsemblePalette,
  type FocusSessionRecord,
  type LofiGrooveSetting,
  type LofiTimbreSetting,
  type MentalMode,
  type NoiseMixerConfig,
  type NoiseToneConfig,
  type SavedPreset,
  type SoundSourceMode,
  type TimerMode,
} from '../types/audio';
import { cloneNoiseTone, db, ensureDatabaseReady, getKv, setKv } from './db';

export interface StorageStatus {
  persisted: boolean;
  isStandalonePwa: boolean;
  usageBytes: number;
  quotaBytes: number;
}

const VALID_MENTAL_MODES: readonly MentalMode[] = [
  'pure',
  'focus',
  'adhd-beta',
  'adhd-gamma',
  'relax',
];

const VALID_SOUND_SOURCES: readonly SoundSourceMode[] = [
  'ambient',
  'lofi',
  'hybrid',
];

const VALID_TONE_STYLES: readonly BinauralToneStyle[] = ['pure', 'velvet'];
const VALID_TIMER_MODES: readonly TimerMode[] = [
  'countdown',
  'pomodoro',
  'infinite',
];
const VALID_LOFI_GROOVES: readonly LofiGrooveSetting[] = [
  'auto',
  'boom-bap',
  'halftime-rim',
  'minimal-pulse',
  'broken-neosoul',
];
const VALID_LOFI_TIMBRES: readonly LofiTimbreSetting[] = [
  'auto',
  'felt-piano',
  'layered-keys',
  'dusty-rhodes',
];
const VALID_AMBIENT_CHAPTERS: readonly AmbientChapterSetting[] = [
  'auto',
  'warm-analog-cloud',
  'fifths-shimmer',
  'deep-sub-ocean',
  'crystalline-pulse',
  'felt-piano',
];

const PALETTES: readonly EnsemblePalette[] = [
  'auto', 'tide', 'felt', 'hearth', 'lattice', 'ember', 'halo', 'nocturne',
];
const DELIVERIES: readonly BinauralDeliveryMode[] = ['auto', 'binaural', 'isochronic'];

const HASH_PREFIX = '#mix=';
const BACKUP_SCHEMA = 'openbrain-backup';
const BACKUP_VERSION = 1;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isMentalMode(value: unknown): value is MentalMode {
  return (
    typeof value === 'string' &&
    (VALID_MENTAL_MODES as readonly string[]).includes(value)
  );
}

function isSoundSource(value: unknown): value is SoundSourceMode {
  return (
    typeof value === 'string' &&
    (VALID_SOUND_SOURCES as readonly string[]).includes(value)
  );
}

function isBinauralToneStyle(value: unknown): value is BinauralToneStyle {
  return (
    typeof value === 'string' &&
    (VALID_TONE_STYLES as readonly string[]).includes(value)
  );
}

function isTimerMode(value: unknown): value is TimerMode {
  return (
    typeof value === 'string' &&
    (VALID_TIMER_MODES as readonly string[]).includes(value)
  );
}

function isLofiGroove(value: unknown): value is LofiGrooveSetting {
  return (
    typeof value === 'string' &&
    (VALID_LOFI_GROOVES as readonly string[]).includes(value)
  );
}

function isLofiTimbre(value: unknown): value is LofiTimbreSetting {
  return (
    typeof value === 'string' &&
    (VALID_LOFI_TIMBRES as readonly string[]).includes(value)
  );
}

function isAmbientChapter(value: unknown): value is AmbientChapterSetting {
  return (
    typeof value === 'string' &&
    (VALID_AMBIENT_CHAPTERS as readonly string[]).includes(value)
  );
}

export function sanitizeWaveSignature(raw: unknown): number[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) {
    return undefined;
  }
  const result: number[] = [];
  const limit = Math.min(32, raw.length);
  for (let i = 0; i < limit; i += 1) {
    const item = raw[i];
    if (typeof item === 'number' && Number.isFinite(item)) {
      result.push(roundTo(clamp(item, -1, 1), 4));
    }
  }
  return result.length > 0 ? result : undefined;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function readClampedNumber(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return clamp(value, min, max);
}

function readBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function sanitizeNoiseTone(
  raw: unknown,
  fallback?: NoiseToneConfig,
): NoiseToneConfig {
  const base = cloneNoiseTone(fallback ?? DEFAULT_NOISE_TONE);
  if (!isRecord(raw)) {
    return base;
  }

  const perSound: Partial<Record<AtmosphereKey, Partial<AtmosphereVoiceSculpt>>> =
    {};
  if (isRecord(raw.perSound)) {
    for (const key of ATMOSPHERE_KEYS) {
      const entry = raw.perSound[key];
      if (!isRecord(entry)) continue;
      const sanitizedEntry: Partial<AtmosphereVoiceSculpt> = {};
      if (typeof entry.tone === 'number' && Number.isFinite(entry.tone)) {
        sanitizedEntry.tone = roundTo(clamp(entry.tone, 0, 1), 3);
      }
      if (typeof entry.motion === 'number' && Number.isFinite(entry.motion)) {
        sanitizedEntry.motion = roundTo(clamp(entry.motion, 0, 1), 3);
      }
      if (
        sanitizedEntry.tone !== undefined ||
        sanitizedEntry.motion !== undefined
      ) {
        perSound[key] = sanitizedEntry;
      }
    }
  }

  return {
    meander: readBoolean(raw.meander, base.meander ?? false),
    warmth: roundTo(readClampedNumber(raw.warmth, 0, 1, base.warmth), 3),
    motion: roundTo(readClampedNumber(raw.motion, 0, 1, base.motion), 3),
    perSound,
  };
}

/**
 * Validates and clamps an unknown object into a safe AudioMixConfig.
 * Returns null if the top-level structure or required mode is invalid.
 */
export function sanitizeAudioMixConfig(raw: unknown): AudioMixConfig | null {
  if (!isRecord(raw)) {
    return null;
  }

  const mode = raw.mode;
  if (!isMentalMode(mode)) {
    return null;
  }

  const base = MODE_PRESETS[mode];
  const musicRaw = isRecord(raw.music) ? raw.music : null;
  const binauralRaw = isRecord(raw.binaural) ? raw.binaural : null;
  const neuralRaw = isRecord(raw.neural) ? raw.neural : null;
  const noiseRaw = isRecord(raw.noise) ? raw.noise : null;

  if (!musicRaw || !binauralRaw || !neuralRaw || !noiseRaw) {
    return null;
  }

  const soundOrder = Array.isArray(raw.soundOrder)
    ? [...new Set(raw.soundOrder.filter((k): k is AtmosphereKey => ATMOSPHERE_KEYS.includes(k)))].slice(0, MAX_MIX_SOUNDS)
    : undefined;
  const mutedSounds: Partial<NoiseMixerConfig> = {};
  if (isRecord(raw.mutedSounds)) {
    for (const key of ATMOSPHERE_KEYS) {
      const level = roundTo(readClampedNumber(raw.mutedSounds[key], 0, 1, 0), 3);
      if (level > 0 && noiseRaw[key] === 0) mutedSounds[key] = level;
    }
  }

  const source = isSoundSource(musicRaw.source)
    ? musicRaw.source
    : base.music.source;

  return {
    mode,
    masterVolume: roundTo(
      readClampedNumber(raw.masterVolume, 0, 1, base.masterVolume),
      3,
    ),
    music: {
      source,
      palette:
        PALETTES.find((value) => value === musicRaw.palette) ??
        base.music.palette ?? 'auto',
      hybridBalance: roundTo(
        readClampedNumber(
          musicRaw.hybridBalance,
          0,
          1,
          base.music.hybridBalance,
        ),
        3,
      ),
      volume: roundTo(
        readClampedNumber(musicRaw.volume, 0, 1, base.music.volume),
        3,
      ),
      bpm: Math.round(readClampedNumber(musicRaw.bpm, 60, 96, base.music.bpm)),
      brightness: roundTo(
        readClampedNumber(musicRaw.brightness, 0, 1, base.music.brightness),
        3,
      ),
      keyIndex: Math.round(
        readClampedNumber(musicRaw.keyIndex, 0, 3, base.music.keyIndex),
      ),
      drumsEnabled: readBoolean(
        musicRaw.drumsEnabled,
        base.music.drumsEnabled ?? true,
      ),
      lofiGroove: isLofiGroove(musicRaw.lofiGroove)
        ? musicRaw.lofiGroove
        : (base.music.lofiGroove ?? 'auto'),
      lofiTimbre: isLofiTimbre(musicRaw.lofiTimbre)
        ? musicRaw.lofiTimbre
        : (base.music.lofiTimbre ?? 'auto'),
      melodyEnabled: readBoolean(
        musicRaw.melodyEnabled,
        base.music.melodyEnabled ?? true,
      ),
      ambientChapter: isAmbientChapter(musicRaw.ambientChapter)
        ? musicRaw.ambientChapter
        : (base.music.ambientChapter ?? 'auto'),
    },
    binaural: {
      deliveryMode:
        DELIVERIES.find((value) => value === binauralRaw.deliveryMode) ??
        base.binaural.deliveryMode ?? 'auto',
      enabled: readBoolean(binauralRaw.enabled, base.binaural.enabled),
      beatHz: roundTo(
        readClampedNumber(binauralRaw.beatHz, 1, 45, base.binaural.beatHz),
        1,
      ),
      carrierHz: roundTo(
        readClampedNumber(
          binauralRaw.carrierHz,
          100,
          350,
          base.binaural.carrierHz,
        ),
        1,
      ),
      harmonicLock: readBoolean(
        binauralRaw.harmonicLock,
        base.binaural.harmonicLock,
      ),
      toneStyle: isBinauralToneStyle(binauralRaw.toneStyle)
        ? binauralRaw.toneStyle
        : 'velvet',
      volume: roundTo(
        readClampedNumber(binauralRaw.volume, 0, 1, base.binaural.volume),
        3,
      ),
    },
    neural: {
      rhythmLock: readBoolean(neuralRaw.rhythmLock, base.neural.rhythmLock ?? false),
      enabled: readBoolean(neuralRaw.enabled, base.neural.enabled),
      modRateHz: roundTo(
        readClampedNumber(neuralRaw.modRateHz, 1, 40, base.neural.modRateHz),
        1,
      ),
      depth: roundTo(
        readClampedNumber(neuralRaw.depth, 0, 1, base.neural.depth),
        3,
      ),
      spatialMotion: readBoolean(
        neuralRaw.spatialMotion,
        base.neural.spatialMotion,
      ),
    },
    noise: {
      brown: roundTo(
        readClampedNumber(noiseRaw.brown, 0, 1, base.noise.brown),
        3,
      ),
      pink: roundTo(readClampedNumber(noiseRaw.pink, 0, 1, base.noise.pink), 3),
      white: roundTo(
        readClampedNumber(noiseRaw.white, 0, 1, base.noise.white ?? 0),
        3,
      ),
      rain: roundTo(readClampedNumber(noiseRaw.rain, 0, 1, base.noise.rain), 3),
      vinyl: roundTo(
        readClampedNumber(noiseRaw.vinyl, 0, 1, base.noise.vinyl),
        3,
      ),
      fire: roundTo(
        readClampedNumber(noiseRaw.fire, 0, 1, base.noise.fire ?? 0),
        3,
      ),
      wind: roundTo(
        readClampedNumber(noiseRaw.wind, 0, 1, base.noise.wind ?? 0),
        3,
      ),
      waves: roundTo(
        readClampedNumber(noiseRaw.waves, 0, 1, base.noise.waves ?? 0),
        3,
      ),
      thunder: roundTo(
        readClampedNumber(noiseRaw.thunder, 0, 1, base.noise.thunder ?? 0),
        3,
      ),
      bowl: roundTo(
        readClampedNumber(noiseRaw.bowl, 0, 1, base.noise.bowl ?? 0),
        3,
      ),
    },
    ...(soundOrder && { soundOrder }),
    ...(Object.keys(mutedSounds).length > 0 && { mutedSounds }),
    noiseTone: sanitizeNoiseTone(
      raw.noiseTone,
      base.noiseTone ?? DEFAULT_NOISE_TONE,
    ),
  };
}

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.storage &&
      typeof navigator.storage.persist === 'function'
    ) {
      return await navigator.storage.persist();
    }
  } catch {
    // Ignore storage permission / unsupported errors gracefully.
  }
  return false;
}

export async function getStorageStatus(): Promise<StorageStatus> {
  let persisted = false;
  let usageBytes = 0;
  let quotaBytes = 0;

  const isStandalonePwa =
    (typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(display-mode: standalone)').matches) ||
    (typeof navigator !== 'undefined' &&
      Boolean((navigator as Navigator & { standalone?: boolean }).standalone));

  if (typeof navigator !== 'undefined' && navigator.storage) {
    try {
      if (typeof navigator.storage.persisted === 'function') {
        persisted = await navigator.storage.persisted();
      }
    } catch {
      persisted = false;
    }

    try {
      if (typeof navigator.storage.estimate === 'function') {
        const estimate = await navigator.storage.estimate();
        usageBytes = typeof estimate.usage === 'number' ? estimate.usage : 0;
        quotaBytes = typeof estimate.quota === 'number' ? estimate.quota : 0;
      }
    } catch {
      usageBytes = 0;
      quotaBytes = 0;
    }
  }

  return {
    persisted,
    isStandalonePwa,
    usageBytes,
    quotaBytes,
  };
}

interface BackupPayload {
  schema: string;
  version: number;
  exportedAt: number;
  presets: SavedPreset[];
  sessions: FocusSessionRecord[];
  lastConfig?: AudioMixConfig;
}

export async function exportBackupJson(): Promise<string> {
  await ensureDatabaseReady();
  const [presets, sessions, rawLastConfig] = await Promise.all([
    db.presets.toArray(),
    db.sessions.toArray(),
    getKv<unknown>('lastConfig'),
  ]);

  const sanitizedLast = sanitizeAudioMixConfig(rawLastConfig);
  const payload: BackupPayload = {
    schema: BACKUP_SCHEMA,
    version: BACKUP_VERSION,
    exportedAt: Date.now(),
    presets,
    sessions,
    ...(sanitizedLast ? { lastConfig: sanitizedLast } : {}),
  };

  return JSON.stringify(payload, null, 2);
}

function sanitizePreset(raw: unknown): SavedPreset | null {
  if (!isRecord(raw)) {
    return null;
  }

  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!id || !name) {
    return null;
  }

  const config = sanitizeAudioMixConfig(raw.config);
  if (!config) {
    return null;
  }

  const now = Date.now();
  const createdAt =
    typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt)
      ? raw.createdAt
      : now;
  const updatedAt =
    typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt)
      ? raw.updatedAt
      : createdAt;

  return {
    id: id.slice(0, 120),
    name: name.slice(0, 120),
    favorite: readBoolean(raw.favorite, false),
    createdAt,
    updatedAt,
    config,
  };
}

export function sanitizeSession(raw: unknown): Omit<FocusSessionRecord, 'id'> | null {
  if (!isRecord(raw)) {
    return null;
  }

  if (!isMentalMode(raw.mode) || !isSoundSource(raw.source)) {
    return null;
  }

  if (
    typeof raw.startedAt !== 'number' ||
    !Number.isFinite(raw.startedAt) ||
    typeof raw.durationSec !== 'number' ||
    !Number.isFinite(raw.durationSec) ||
    raw.durationSec < 0
  ) {
    return null;
  }

  const startedAt = Math.round(raw.startedAt);
  // Continuous seals are cumulative, including stretches longer than a day.
  const durationSec = Math.round(clamp(raw.durationSec, 0, raw.timerMode === 'infinite' ? 31536000 : 86400));
  const endedAt =
    typeof raw.endedAt === 'number' && Number.isFinite(raw.endedAt)
      ? Math.round(raw.endedAt)
      : startedAt + durationSec * 1000;

  const stampSeed =
    typeof raw.stampSeed === 'number' && Number.isFinite(raw.stampSeed)
      ? Math.trunc(raw.stampSeed) >>> 0
      : undefined;
  const waveSignature = sanitizeWaveSignature(raw.waveSignature);
  const timerMode = isTimerMode(raw.timerMode) ? raw.timerMode : undefined;
  const cycleNumber =
    typeof raw.cycleNumber === 'number' &&
    Number.isFinite(raw.cycleNumber) &&
    raw.cycleNumber >= 1
      ? Math.round(raw.cycleNumber)
      : undefined;

  const mix = typeof raw.mixHash === 'string' ? decodeMixFromHash(raw.mixHash) : null;
  const mixHash = mix && mix.mode === raw.mode && mix.music.source === raw.source
    ? encodeMixToHash(mix) : undefined;
  const mixName = typeof raw.mixName === 'string' ? raw.mixName.trim().slice(0, 120) : '';

  return {
    mode: raw.mode,
    source: raw.source,
    binauralHz: roundTo(readClampedNumber(raw.binauralHz, 0, 45, 0), 1),
    startedAt,
    endedAt,
    durationSec,
    completed: readBoolean(raw.completed, true),
    ...(stampSeed !== undefined ? { stampSeed } : {}),
    ...(mixHash ? { mixHash } : {}),
    ...(mixHash && mixName ? { mixName } : {}),
    ...(waveSignature !== undefined ? { waveSignature } : {}),
    ...(timerMode !== undefined ? { timerMode } : {}),
    ...(cycleNumber !== undefined ? { cycleNumber } : {}),
  };
}

export function sessionFingerprint(s: FocusSessionRecord): string {
  const seedPart =
    typeof s.stampSeed === 'number' && Number.isFinite(s.stampSeed)
      ? String(s.stampSeed)
      : '0';
  return `${Math.round(s.startedAt / 1000)}|${s.mode}|${Math.round(s.durationSec)}|${s.timerMode ?? 'countdown'}|${seedPart}`;
}

// A second device or an older backup can have just the imprint or just the mix.
export function mergeSessionDetails(
  existing: FocusSessionRecord | undefined, incoming: FocusSessionRecord,
): FocusSessionRecord {
  if (!existing) return incoming;
  const addWave = !existing.waveSignature && incoming.waveSignature;
  const addMix = !existing.mixHash && incoming.mixHash;
  const addName = !existing.mixName && incoming.mixName &&
    (addMix || existing.mixHash === incoming.mixHash);
  if (!addWave && !addMix && !addName) return existing;
  return {
    ...existing,
    ...(addWave ? { waveSignature: incoming.waveSignature } : {}),
    ...(addMix ? { mixHash: incoming.mixHash } : {}),
    ...(addName ? { mixName: incoming.mixName } : {}),
  };
}

// Called inside the import/sync transaction. The shared snapshot is capped,
// so replacing the local table would discard older seals.
export async function mergeStoredSessions(sessions: Omit<FocusSessionRecord, 'id'>[]) {
  if (!sessions.length) return 0;
  const local = await db.sessions.toArray();
  const byKey = new Map(local.map(s => [sessionFingerprint(s), s]));
  const writes = new Map<string, FocusSessionRecord>();
  let added = 0;
  for (const session of sessions) {
    const key = sessionFingerprint(session);
    const existing = byKey.get(key);
    const merged = mergeSessionDetails(existing, session);
    if (merged === existing) continue;
    if (!existing) added++;
    writes.set(key, merged);
    byKey.set(key, merged);
  }
  if (writes.size) await db.sessions.bulkPut([...writes.values()]);
  return added;
}

export async function importBackupJson(
  raw: string,
): Promise<{ presets: number; sessions: number }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('Invalid backup file: malformed JSON.');
  }

  if (!isRecord(parsed)) {
    throw new Error('Invalid backup file: expected a JSON object.');
  }

  if (
    parsed.schema !== undefined &&
    parsed.schema !== BACKUP_SCHEMA
  ) {
    throw new Error('Invalid backup file: unrecognized OpenBrain schema.');
  }

  const rawPresets = Array.isArray(parsed.presets) ? parsed.presets : [];
  const rawSessions = Array.isArray(parsed.sessions) ? parsed.sessions : [];

  if (!Array.isArray(parsed.presets) && !Array.isArray(parsed.sessions)) {
    throw new Error(
      'Invalid backup file: missing presets and sessions collections.',
    );
  }

  const validPresets: SavedPreset[] = [];
  for (const item of rawPresets) {
    const preset = sanitizePreset(item);
    if (preset) {
      validPresets.push(preset);
    }
  }

  const validSessions: Array<Omit<FocusSessionRecord, 'id'>> = [];
  for (const item of rawSessions) {
    const session = sanitizeSession(item);
    if (session) {
      validSessions.push(session);
    }
  }

  const restoredLastConfig = sanitizeAudioMixConfig(parsed.lastConfig);

  await ensureDatabaseReady();

  let addedSessions = 0;
  await db.transaction('rw', db.presets, db.sessions, db.kv, async () => {
    if (validPresets.length > 0) {
      await db.presets.bulkPut(validPresets);
    }

    addedSessions = await mergeStoredSessions(validSessions);

    if (restoredLastConfig) {
      await setKv('lastConfig', restoredLastConfig);
    }
  });

  return {
    presets: validPresets.length,
    sessions: addedSessions,
  };
}

function toBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function fromBase64Url(token: string): string | null {
  try {
    const normalized = token.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (normalized.length % 4)) % 4;
    const padded = normalized + '='.repeat(padLen);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

type CompactNoiseTone = [
  number,
  number,
  Partial<Record<AtmosphereKey, [number | null, number | null]>>?,
  (0 | 1)?,
];

interface CompactMixPayload {
  v: 1;
  m: MentalMode;
  mv: number;
  mu: [
    SoundSourceMode,
    number,
    number,
    number,
    number,
    number,
    (0 | 1)?,
    LofiGrooveSetting?,
    LofiTimbreSetting?,
    (0 | 1)?,
    AmbientChapterSetting?,
    EnsemblePalette?,
  ];
  bi: [0 | 1, number, number, 0 | 1, number, ('p' | 'v')?, BinauralDeliveryMode?];
  ne: [0 | 1, number, number, 0 | 1, (0 | 1)?];
  no: [
    number,
    number,
    number,
    number,
    number?,
    number?,
    number?,
    number?,
    number?,
    number?,
  ];
  nt?: CompactNoiseTone;
  muted?: Partial<NoiseMixerConfig>;
  order?: AtmosphereKey[];
}

function encodeCompactNoiseTone(
  raw?: NoiseToneConfig,
): CompactNoiseTone {
  const nt = cloneNoiseTone(raw);
  const warmth = roundTo(clamp(nt.warmth, 0, 1), 3);
  const motion = roundTo(clamp(nt.motion, 0, 1), 3);

  const perSoundCompact: Partial<
    Record<AtmosphereKey, [number | null, number | null]>
  > = {};

  for (const key of ATMOSPHERE_KEYS) {
    const entry = nt.perSound[key];
    if (!entry) continue;
    const t =
      entry.tone !== undefined ? roundTo(clamp(entry.tone, 0, 1), 3) : null;
    const mo =
      entry.motion !== undefined ? roundTo(clamp(entry.motion, 0, 1), 3) : null;
    if (t !== null || mo !== null) perSoundCompact[key] = [t, mo];
  }

  // Even neutral values can override non-neutral defaults for this mode.
  return [warmth, motion, perSoundCompact, nt.meander ? 1 : 0];
}

function decodeCompactNoiseTone(raw: unknown): NoiseToneConfig | undefined {
  if (!Array.isArray(raw) || raw.length < 2) {
    return undefined;
  }
  const perSound: Partial<Record<AtmosphereKey, Partial<AtmosphereVoiceSculpt>>> =
    {};
  const rawMap = raw[2];
  if (isRecord(rawMap)) {
    for (const key of ATMOSPHERE_KEYS) {
      const tuple = rawMap[key];
      if (!Array.isArray(tuple)) continue;
      const entry: Partial<AtmosphereVoiceSculpt> = {};
      if (typeof tuple[0] === 'number' && Number.isFinite(tuple[0])) {
        entry.tone = tuple[0];
      }
      if (typeof tuple[1] === 'number' && Number.isFinite(tuple[1])) {
        entry.motion = tuple[1];
      }
      if (entry.tone !== undefined || entry.motion !== undefined) {
        perSound[key] = entry;
      }
    }
  }
  return sanitizeNoiseTone({
    meander: raw[3] === 1,
    warmth: raw[0],
    motion: raw[1],
    perSound,
  });
}

function toCompactPayload(config: AudioMixConfig): CompactMixPayload {
  const nt = encodeCompactNoiseTone(config.noiseTone);
  return {
    v: 1,
    m: config.mode,
    mv: roundTo(clamp(config.masterVolume, 0, 1), 3),
    mu: [
      config.music.source,
      roundTo(clamp(config.music.hybridBalance, 0, 1), 3),
      roundTo(clamp(config.music.volume, 0, 1), 3),
      Math.round(clamp(config.music.bpm, 60, 96)),
      roundTo(clamp(config.music.brightness, 0, 1), 3),
      Math.round(clamp(config.music.keyIndex, 0, 3)),
      config.music.drumsEnabled ? 1 : 0,
      config.music.lofiGroove,
      config.music.lofiTimbre,
      config.music.melodyEnabled ? 1 : 0,
      config.music.ambientChapter,
      config.music.palette,
    ],
    bi: [
      config.binaural.enabled ? 1 : 0,
      roundTo(clamp(config.binaural.beatHz, 1, 45), 1),
      roundTo(clamp(config.binaural.carrierHz, 100, 350), 1),
      config.binaural.harmonicLock ? 1 : 0,
      roundTo(clamp(config.binaural.volume, 0, 1), 3),
      config.binaural.toneStyle === 'pure' ? 'p' : 'v',
      config.binaural.deliveryMode,
    ],
    ne: [
      config.neural.enabled ? 1 : 0,
      roundTo(clamp(config.neural.modRateHz, 1, 40), 1),
      roundTo(clamp(config.neural.depth, 0, 1), 3),
      config.neural.spatialMotion ? 1 : 0,
      config.neural.rhythmLock ? 1 : 0,
    ],
    no: [
      roundTo(clamp(config.noise.brown, 0, 1), 3),
      roundTo(clamp(config.noise.pink, 0, 1), 3),
      roundTo(clamp(config.noise.rain, 0, 1), 3),
      roundTo(clamp(config.noise.vinyl, 0, 1), 3),
      roundTo(clamp(config.noise.white, 0, 1), 3),
      roundTo(clamp(config.noise.fire, 0, 1), 3),
      roundTo(clamp(config.noise.wind, 0, 1), 3),
      roundTo(clamp(config.noise.waves, 0, 1), 3),
      roundTo(clamp(config.noise.thunder, 0, 1), 3),
      roundTo(clamp(config.noise.bowl, 0, 1), 3),
    ],
    nt,
    muted: config.mutedSounds,
    order: config.soundOrder,
  };
}

function decodeCompactToneStyle(raw: unknown): BinauralToneStyle {
  if (raw === 'p' || raw === 'pure') {
    return 'pure';
  }
  return 'velvet';
}

function fromCompactPayload(raw: unknown): AudioMixConfig | null {
  if (!isRecord(raw) || raw.v !== 1 || !isMentalMode(raw.m)) {
    return null;
  }

  const mu = raw.mu;
  const bi = raw.bi;
  const ne = raw.ne;
  const no = raw.no;
  if (
    !Array.isArray(mu) ||
    !Array.isArray(bi) ||
    !Array.isArray(ne) ||
    !Array.isArray(no) ||
    mu.length < 6 ||
    bi.length < 5 ||
    ne.length < 4 ||
    no.length < 4
  ) {
    return null;
  }

  const decodedNoiseTone = decodeCompactNoiseTone(raw.nt);

  return sanitizeAudioMixConfig({
    mode: raw.m,
    mutedSounds: raw.muted,
    soundOrder: raw.order,
    masterVolume: raw.mv,
    music: {
      source: mu[0],
      hybridBalance: mu[1],
      volume: mu[2],
      bpm: mu[3],
      brightness: mu[4],
      keyIndex: mu[5],
      drumsEnabled: mu[6] === undefined ? true : Boolean(mu[6]),
      lofiGroove: mu[7],
      lofiTimbre: mu[8],
      melodyEnabled: mu[9] === undefined ? true : Boolean(mu[9]),
      ambientChapter: mu[10],
      palette: mu[11],
    },
    binaural: {
      enabled: Boolean(bi[0]),
      beatHz: bi[1],
      carrierHz: bi[2],
      harmonicLock: Boolean(bi[3]),
      toneStyle: decodeCompactToneStyle(bi[5]),
      volume: bi[4],
      deliveryMode: bi[6],
    },
    neural: {
      enabled: Boolean(ne[0]),
      modRateHz: ne[1],
      depth: ne[2],
      spatialMotion: Boolean(ne[3]),
      rhythmLock: ne[4] === 1,
    },
    noise: {
      brown: no[0],
      pink: no[1],
      rain: no[2],
      vinyl: no[3],
      white: no[4] ?? 0,
      fire: no[5] ?? 0,
      wind: no[6] ?? 0,
      waves: no[7] ?? 0,
      thunder: no[8] ?? 0,
      bowl: no[9] ?? 0,
    },
    ...(decodedNoiseTone ? { noiseTone: decodedNoiseTone } : {}),
  });
}

/**
 * Encodes an AudioMixConfig into a compact URL-safe base64 hash prefixed with `#mix=`.
 */
export function encodeMixToHash(config: AudioMixConfig): string {
  const safe = sanitizeAudioMixConfig(config) ?? MODE_PRESETS.focus;
  const compact = toCompactPayload(safe);
  return `${HASH_PREFIX}${toBase64Url(JSON.stringify(compact))}`;
}

export function atCurrentVolume(config: AudioMixConfig, current: AudioMixConfig): AudioMixConfig {
  return { ...config, masterVolume: current.masterVolume };
}

// Listening volume belongs to the current device, not the saved sound.
export function mixKey(config: AudioMixConfig): string {
  return encodeMixToHash({ ...config, masterVolume: 1 });
}

/**
 * Decodes a `#mix=` URL hash (or full URL containing `#mix=`) into a validated,
 * clamped AudioMixConfig, or returns null if missing/invalid.
 */
export function decodeMixFromHash(hash: string): AudioMixConfig | null {
  if (!hash || typeof hash !== 'string') {
    return null;
  }

  const idx = hash.indexOf(HASH_PREFIX);
  let token = '';
  if (idx !== -1) {
    token = hash.slice(idx + HASH_PREFIX.length);
  } else if (hash.startsWith('mix=')) {
    token = hash.slice(4);
  } else {
    return null;
  }

  const ampIdx = token.indexOf('&');
  if (ampIdx !== -1) {
    token = token.slice(0, ampIdx);
  }
  token = token.trim();
  if (!token || token.length > 4096) {
    return null;
  }

  const json = fromBase64Url(token);
  if (!json) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(json);
    return fromCompactPayload(parsed) ?? sanitizeAudioMixConfig(parsed);
  } catch {
    return null;
  }
}
