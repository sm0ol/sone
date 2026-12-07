import {
  createEmptyListeningArchive,
  type ListeningArchive,
  type ModeConfigMap,
  type PinnedAtmospheres,
  type SkyBucket,
} from './db';
import type {
  FocusSessionRecord,
  MentalMode,
  SavedPreset,
} from '../types/audio';

export interface SyncPreferences {
  use24HourClock: boolean;
  autoRelaxOnBreak: boolean;
  masterWarmth?: number;
  updatedAt: number;
}

export interface SoneSyncSnapshot {
  schemaVersion: 1;
  updatedAt: number;
  deviceId: string;
  preferences: SyncPreferences;
  pinnedAtmospheres: PinnedAtmospheres;
  pinnedUpdatedAt: number;
  modeConfigs: ModeConfigMap;
  modeConfigsUpdatedAt: number;
  presets: SavedPreset[];
  deletedPresetIds: Record<string, number>;
  sessions: FocusSessionRecord[];
  archiveByDevice: Record<string, ListeningArchive>;
  standardBuildSec: number;
  standardBuildUpdatedAt: number;
}

export interface EncryptedSyncEnvelope {
  iv: string;
  ct: string;
  updatedAt: number;
}

const SYNC_PHRASE_KEY = 'sone:sync-phrase';
const DEVICE_ID_KEY = 'sone:device-id';
const PROD_SYNC_ORIGIN = 'https://sone.audio';

const ALL_MODES: readonly MentalMode[] = [
  'pure',
  'relax',
  'focus',
  'adhd-beta',
  'adhd-gamma',
];

const ALL_SKIES: readonly SkyBucket[] = [
  'Dawn',
  'Daylight',
  'Golden',
  'Moonlit',
];

const PHRASE_WORDS: readonly string[] = [
  'amber', 'ash', 'bark', 'birch', 'bloom', 'breeze', 'brook', 'cedar',
  'chalk', 'cloud', 'clover', 'cove', 'creek', 'crest', 'dawn', 'dew',
  'drift', 'dune', 'dusk', 'echo', 'elm', 'ember', 'fern', 'field',
  'fjord', 'flint', 'fog', 'frost', 'glade', 'glen', 'grain', 'grove',
  'harbor', 'haze', 'heath', 'hollow', 'ink', 'isle', 'jade', 'kelp',
  'larch', 'leaf', 'lichen', 'linen', 'loom', 'lucid', 'marsh', 'meadow',
  'mist', 'moon', 'moss', 'oak', 'paper', 'pebble', 'pine', 'pond',
  'pulse', 'rain', 'reed', 'ridge', 'river', 'sage', 'sand', 'shore',
];

export function getOrCreateDeviceId(): string {
  try {
    if (typeof localStorage !== 'undefined') {
      const existing = localStorage.getItem(DEVICE_ID_KEY);
      if (existing && existing.length >= 6) return existing;
      const fresh =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID().slice(0, 12)
          : `dev-${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(DEVICE_ID_KEY, fresh);
      return fresh;
    }
  } catch {
    // Ignore storage errors
  }
  return 'local-device';
}

export function normalizeSyncPhrase(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

export function generateSyncPhrase(): string {
  const randBytes = new Uint32Array(4);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(randBytes);
  } else {
    for (let i = 0; i < 4; i++) {
      randBytes[i] = Math.floor(Math.random() * 0xffffffff);
    }
  }
  const w1 = PHRASE_WORDS[randBytes[0] % PHRASE_WORDS.length];
  const w2 = PHRASE_WORDS[randBytes[1] % PHRASE_WORDS.length];
  const w3 = PHRASE_WORDS[randBytes[2] % PHRASE_WORDS.length];
  const num = String(1000 + (randBytes[3] % 9000));
  return `${w1}-${w2}-${w3}-${num}`;
}

export function readSyncPhrase(): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(SYNC_PHRASE_KEY);
    if (!raw) return null;
    const norm = normalizeSyncPhrase(raw);
    return norm.length >= 8 ? norm : null;
  } catch {
    return null;
  }
}

export function writeSyncPhrase(phrase: string | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (!phrase) {
      localStorage.removeItem(SYNC_PHRASE_KEY);
      return;
    }
    const norm = normalizeSyncPhrase(phrase);
    if (norm.length >= 8) {
      localStorage.setItem(SYNC_PHRASE_KEY, norm);
    }
  } catch {
    // Ignore storage errors
  }
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function deriveSyncCredentials(phrase: string): Promise<{
  slotId: string;
  key: CryptoKey;
}> {
  const normalized = normalizeSyncPhrase(phrase);
  const enc = new TextEncoder();
  const slotHash = await crypto.subtle.digest(
    'SHA-256',
    enc.encode(`sone-sync-slot-v1:${normalized}`),
  );
  const slotId = bytesToHex(new Uint8Array(slotHash));

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(normalized),
    'PBKDF2',
    false,
    ['deriveKey'],
  );

  const key = await crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: enc.encode(`sone-aes-v1:${slotId}`),
      iterations: 100_000,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );

  return { slotId, key };
}

export async function encryptSyncSnapshot(
  snapshot: SoneSyncSnapshot,
  phrase: string,
): Promise<{ slotId: string; envelope: EncryptedSyncEnvelope }> {
  const { slotId, key } = await deriveSyncCredentials(phrase);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify(snapshot));
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    plaintext,
  );
  return {
    slotId,
    envelope: {
      iv: bytesToBase64(iv),
      ct: bytesToBase64(new Uint8Array(cipherBuf)),
      updatedAt: snapshot.updatedAt,
    },
  };
}

export async function decryptSyncEnvelope(
  envelope: EncryptedSyncEnvelope,
  phrase: string,
): Promise<SoneSyncSnapshot | null> {
  try {
    const { key } = await deriveSyncCredentials(phrase);
    const iv = base64ToBytes(envelope.iv);
    const ct = base64ToBytes(envelope.ct);
    const plainBuf = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: iv.buffer.slice(iv.byteOffset, iv.byteOffset + iv.byteLength) as ArrayBuffer,
      },
      key,
      ct.buffer.slice(ct.byteOffset, ct.byteOffset + ct.byteLength) as ArrayBuffer,
    );
    const text = new TextDecoder().decode(plainBuf);
    return parseSyncSnapshotJson(text);
  } catch {
    return null;
  }
}

export function parseSyncSnapshotJson(raw: string): SoneSyncSnapshot | null {
  try {
    const obj = JSON.parse(raw) as Partial<SoneSyncSnapshot>;
    if (!obj || typeof obj !== 'object' || obj.schemaVersion !== 1) {
      return null;
    }
    return {
      schemaVersion: 1,
      updatedAt:
        typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt)
          ? obj.updatedAt
          : 0,
      deviceId: typeof obj.deviceId === 'string' ? obj.deviceId : 'remote',
      preferences: {
        use24HourClock: Boolean(obj.preferences?.use24HourClock),
        autoRelaxOnBreak:
          obj.preferences?.autoRelaxOnBreak === undefined
            ? true
            : Boolean(obj.preferences.autoRelaxOnBreak),
        masterWarmth:
          typeof obj.preferences?.masterWarmth === 'number' &&
          Number.isFinite(obj.preferences.masterWarmth)
            ? Math.max(-1, Math.min(1, obj.preferences.masterWarmth))
            : 0,
        updatedAt:
          typeof obj.preferences?.updatedAt === 'number'
            ? obj.preferences.updatedAt
            : 0,
      },
      pinnedAtmospheres: Array.isArray(obj.pinnedAtmospheres)
        ? obj.pinnedAtmospheres
        : [],
      pinnedUpdatedAt:
        typeof obj.pinnedUpdatedAt === 'number' ? obj.pinnedUpdatedAt : 0,
      modeConfigs:
        obj.modeConfigs && typeof obj.modeConfigs === 'object'
          ? obj.modeConfigs
          : {},
      modeConfigsUpdatedAt:
        typeof obj.modeConfigsUpdatedAt === 'number'
          ? obj.modeConfigsUpdatedAt
          : 0,
      presets: Array.isArray(obj.presets) ? obj.presets : [],
      deletedPresetIds:
        obj.deletedPresetIds && typeof obj.deletedPresetIds === 'object'
          ? obj.deletedPresetIds
          : {},
      sessions: Array.isArray(obj.sessions) ? obj.sessions : [],
      archiveByDevice:
        obj.archiveByDevice && typeof obj.archiveByDevice === 'object'
          ? obj.archiveByDevice
          : {},
      standardBuildSec:
        typeof obj.standardBuildSec === 'number' &&
        Number.isFinite(obj.standardBuildSec)
          ? Math.max(0, Math.min(1499, Math.floor(obj.standardBuildSec)))
          : 0,
      standardBuildUpdatedAt:
        typeof obj.standardBuildUpdatedAt === 'number'
          ? obj.standardBuildUpdatedAt
          : 0,
    };
  } catch {
    return null;
  }
}

function mergeDeviceArchive(
  a: ListeningArchive,
  b: ListeningArchive,
): ListeningArchive {
  const merged = createEmptyListeningArchive();
  merged.totalSec = Math.max(a.totalSec, b.totalSec);
  merged.longestStretchSec = Math.max(a.longestStretchSec, b.longestStretchSec);
  merged.stretchesCount = Math.max(a.stretchesCount, b.stretchesCount);
  for (const m of ALL_MODES) {
    merged.byModeSec[m] = Math.max(a.byModeSec[m] ?? 0, b.byModeSec[m] ?? 0);
  }
  for (const s of ALL_SKIES) {
    merged.bySkySec[s] = Math.max(a.bySkySec[s] ?? 0, b.bySkySec[s] ?? 0);
  }
  const dayKeys = new Set([
    ...Object.keys(a.byDaySec ?? {}),
    ...Object.keys(b.byDaySec ?? {}),
  ]);
  for (const day of dayKeys) {
    const val = Math.max(a.byDaySec?.[day] ?? 0, b.byDaySec?.[day] ?? 0);
    if (val > 0) merged.byDaySec[day] = val;
  }
  return merged;
}

/**
 * Computes the exact combined ListeningArchive across all synced devices
 * (G-Counter CRDT sum across devices, zero double-counting!).
 */
export function sumArchivesByDevice(
  byDevice: Record<string, ListeningArchive>,
): ListeningArchive {
  const total = createEmptyListeningArchive();
  for (const entry of Object.values(byDevice)) {
    if (!entry) continue;
    total.totalSec += Math.max(0, entry.totalSec ?? 0);
    total.stretchesCount += Math.max(0, entry.stretchesCount ?? 0);
    total.longestStretchSec = Math.max(
      total.longestStretchSec,
      Math.max(0, entry.longestStretchSec ?? 0),
    );
    for (const m of ALL_MODES) {
      total.byModeSec[m] += Math.max(0, entry.byModeSec?.[m] ?? 0);
    }
    for (const s of ALL_SKIES) {
      total.bySkySec[s] += Math.max(0, entry.bySkySec?.[s] ?? 0);
    }
    for (const [day, sec] of Object.entries(entry.byDaySec ?? {})) {
      if (sec > 0) {
        total.byDaySec[day] = (total.byDaySec[day] ?? 0) + sec;
      }
    }
  }
  return total;
}

function sessionFingerprint(s: FocusSessionRecord): string {
  const seedPart =
    typeof s.stampSeed === 'number' && Number.isFinite(s.stampSeed)
      ? String(s.stampSeed)
      : '0';
  return `${Math.round(s.startedAt / 1000)}|${s.mode}|${Math.round(s.durationSec)}|${s.timerMode ?? 'countdown'}|${seedPart}`;
}

/**
 * Conflict-free merge between local and remote SoneSyncSnapshots:
 * - Seals/Sessions: union + dedupe (never drops a seal from either device)
 * - Listening Archive: per-device G-Counter CRDT (exact sum across Mac + iPhone + Web)
 * - Presets: latest updatedAt wins, respecting delete tombstones
 * - Preferences / Pins / Mode Tuning: latest timestamp wins
 */
export function mergeSyncSnapshots(
  local: SoneSyncSnapshot,
  remote: SoneSyncSnapshot,
): SoneSyncSnapshot {
  // 1. Deleted preset tombstones (keep latest timestamp)
  const deletedPresetIds: Record<string, number> = {
    ...local.deletedPresetIds,
  };
  for (const [id, ts] of Object.entries(remote.deletedPresetIds)) {
    deletedPresetIds[id] = Math.max(deletedPresetIds[id] ?? 0, ts);
  }

  // 2. Presets (latest updatedAt wins, unless tombstoned later)
  const presetMap = new Map<string, SavedPreset>();
  for (const p of [...local.presets, ...remote.presets]) {
    if (!p || typeof p.id !== 'string') continue;
    const deletedAt = deletedPresetIds[p.id] ?? 0;
    if (deletedAt > p.updatedAt) continue;
    const existing = presetMap.get(p.id);
    if (!existing || p.updatedAt > existing.updatedAt) {
      presetMap.set(p.id, p);
    }
  }

  // 3. Sessions / Seals (union + deduplicate, keep newest 250)
  const sessionMap = new Map<string, FocusSessionRecord>();
  for (const s of [...local.sessions, ...remote.sessions]) {
    if (!s || typeof s.startedAt !== 'number') continue;
    const key = sessionFingerprint(s);
    const existing = sessionMap.get(key);
    if (!existing || (s.waveSignature && !existing.waveSignature)) {
      sessionMap.set(key, s);
    }
  }
  const mergedSessions = Array.from(sessionMap.values())
    .sort((a, b) => a.startedAt - b.startedAt)
    .slice(-250);

  // 4. Per-device Listening Archive CRDT
  const archiveByDevice: Record<string, ListeningArchive> = {};
  const deviceIds = new Set([
    ...Object.keys(local.archiveByDevice),
    ...Object.keys(remote.archiveByDevice),
  ]);
  for (const devId of deviceIds) {
    const a = local.archiveByDevice[devId];
    const b = remote.archiveByDevice[devId];
    if (a && b) {
      archiveByDevice[devId] = mergeDeviceArchive(a, b);
    } else if (a) {
      archiveByDevice[devId] = a;
    } else if (b) {
      archiveByDevice[devId] = b;
    }
  }

  const useRemotePrefs =
    remote.preferences.updatedAt > local.preferences.updatedAt;
  const useRemotePins = remote.pinnedUpdatedAt > local.pinnedUpdatedAt;
  const useRemoteModes =
    remote.modeConfigsUpdatedAt > local.modeConfigsUpdatedAt;
  const useRemoteBuild =
    remote.standardBuildUpdatedAt > local.standardBuildUpdatedAt;

  return {
    schemaVersion: 1,
    updatedAt: Math.max(local.updatedAt, remote.updatedAt),
    deviceId: local.deviceId,
    preferences: useRemotePrefs ? remote.preferences : local.preferences,
    pinnedAtmospheres: useRemotePins
      ? remote.pinnedAtmospheres
      : local.pinnedAtmospheres,
    pinnedUpdatedAt: Math.max(local.pinnedUpdatedAt, remote.pinnedUpdatedAt),
    modeConfigs: useRemoteModes ? remote.modeConfigs : local.modeConfigs,
    modeConfigsUpdatedAt: Math.max(
      local.modeConfigsUpdatedAt,
      remote.modeConfigsUpdatedAt,
    ),
    presets: Array.from(presetMap.values()),
    deletedPresetIds,
    sessions: mergedSessions,
    archiveByDevice,
    standardBuildSec: useRemoteBuild
      ? remote.standardBuildSec
      : local.standardBuildSec,
    standardBuildUpdatedAt: Math.max(
      local.standardBuildUpdatedAt,
      remote.standardBuildUpdatedAt,
    ),
  };
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
    .join(',')}}`;
}

function canonicalSnapshotSignature(s: SoneSyncSnapshot): string {
  return stableStringify({
    schemaVersion: s.schemaVersion,
    preferences: s.preferences,
    pinnedAtmospheres: s.pinnedAtmospheres,
    pinnedUpdatedAt: s.pinnedUpdatedAt,
    modeConfigs: s.modeConfigs,
    modeConfigsUpdatedAt: s.modeConfigsUpdatedAt,
    presets: s.presets,
    deletedPresetIds: s.deletedPresetIds,
    sessions: s.sessions,
    archiveByDevice: s.archiveByDevice,
    standardBuildSec: s.standardBuildSec,
    standardBuildUpdatedAt: s.standardBuildUpdatedAt,
  });
}

/**
 * True when two snapshots represent identical merged data (ignoring volatile updatedAt/deviceId).
 * Lets passive pulls skip unnecessary IndexedDB rewrites and KV PUT uploads.
 */
export function areSyncSnapshotsEquivalent(
  a: SoneSyncSnapshot,
  b: SoneSyncSnapshot,
): boolean {
  return canonicalSnapshotSignature(a) === canonicalSnapshotSignature(b);
}

function getSyncApiBaseUrl(): string {
  if (typeof window === 'undefined') return PROD_SYNC_ORIGIN;
  const { protocol, hostname, origin } = window.location;
  if (
    (protocol === 'https:' || protocol === 'http:') &&
    hostname !== 'localhost' &&
    hostname !== '127.0.0.1'
  ) {
    return origin;
  }
  return PROD_SYNC_ORIGIN;
}

export async function pullEncryptedSyncSnapshot(
  phrase: string,
): Promise<{ found: boolean; snapshot: SoneSyncSnapshot | null; error?: string }> {
  try {
    const { slotId } = await deriveSyncCredentials(phrase);
    const res = await fetch(`${getSyncApiBaseUrl()}/api/sync/${slotId}`, {
      method: 'GET',
      cache: 'no-store',
    });
    if (res.status === 404) {
      return { found: false, snapshot: null };
    }
    if (!res.ok) {
      return { found: false, snapshot: null, error: `Sync server returned ${res.status}` };
    }
    const data = (await res.json()) as {
      exists?: boolean;
      iv?: string;
      ct?: string;
      updatedAt?: number;
    };
    if (!data.exists || !data.iv || !data.ct) {
      return { found: false, snapshot: null };
    }
    const decrypted = await decryptSyncEnvelope(
      { iv: data.iv, ct: data.ct, updatedAt: data.updatedAt ?? Date.now() },
      phrase,
    );
    if (!decrypted) {
      return { found: true, snapshot: null, error: 'Could not decrypt sync payload' };
    }
    return { found: true, snapshot: decrypted };
  } catch {
    return { found: false, snapshot: null, error: 'Offline or sync endpoint unreachable' };
  }
}

export async function pushEncryptedSyncSnapshot(
  snapshot: SoneSyncSnapshot,
  phrase: string,
  options: { keepalive?: boolean } = {},
): Promise<{ ok: boolean; error?: string }> {
  try {
    const { slotId, envelope } = await encryptSyncSnapshot(snapshot, phrase);
    const body = JSON.stringify(envelope);
    const res = await fetch(`${getSyncApiBaseUrl()}/api/sync/${slotId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: Boolean(options.keepalive) && body.length <= 60_000,
    });
    if (!res.ok) {
      return { ok: false, error: `Sync upload failed (${res.status})` };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Offline or sync endpoint unreachable' };
  }
}
