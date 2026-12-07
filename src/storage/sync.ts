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
  /**
   * Optional plaintext compression applied before encryption. Writers keep
   * this unset (v1, uncompressed) so older iOS/macOS builds can still decrypt;
   * readers accept 'gzip' for forward compatibility.
   */
  z?: 'gzip';
}

/** Result of a raw envelope GET against /api/sync/:slot. */
export type SyncPullResult =
  | { status: 'ok'; envelope: EncryptedSyncEnvelope; iv: string }
  | { status: 'not_modified'; iv: string }
  | { status: 'not_found' }
  | { status: 'error'; error: string; httpStatus?: number };

/** Result of a raw envelope PUT against /api/sync/:slot. */
export type SyncPushResult =
  | { status: 'ok'; iv: string; updatedAt: number }
  | { status: 'conflict'; currentIv: string | null }
  | { status: 'error'; error: string; httpStatus?: number };

/** Maximum sessions (seals) carried in a sync snapshot. */
export const SYNC_MAX_SESSIONS = 250;
/** Maximum calendar days of byDaySec history kept per device archive. */
export const SYNC_MAX_ARCHIVE_DAYS = 400;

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
  if (!phrase) {
    clearSyncCredentialCache();
  }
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

interface SyncCredentials {
  slotId: string;
  key: CryptoKey;
}

/**
 * Derived credentials per normalized phrase. PBKDF2 (100k iterations) then
 * runs once per phrase per page session instead of on every pull/push.
 */
const credentialCache = new Map<string, Promise<SyncCredentials>>();

/** Drops every cached PBKDF2-derived key (called on sign-out of sync). */
export function clearSyncCredentialCache(): void {
  credentialCache.clear();
}

function deriveSyncCredentials(phrase: string): Promise<SyncCredentials> {
  const normalized = normalizeSyncPhrase(phrase);
  const cached = credentialCache.get(normalized);
  if (cached) return cached;
  const pending = deriveSyncCredentialsUncached(normalized);
  credentialCache.set(normalized, pending);
  // Do not keep a failed derivation for the rest of the session.
  pending.catch(() => {
    if (credentialCache.get(normalized) === pending) {
      credentialCache.delete(normalized);
    }
  });
  return pending;
}

/** The KV slot id (SHA-256 hex) for a phrase. Useful as a lock / channel name. */
export async function getSyncSlotId(phrase: string): Promise<string> {
  const { slotId } = await deriveSyncCredentials(phrase);
  return slotId;
}

async function deriveSyncCredentialsUncached(
  normalized: string,
): Promise<SyncCredentials> {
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

async function gunzipToText(bytes: ArrayBuffer): Promise<string | null> {
  if (typeof DecompressionStream === 'undefined') return null;
  const stream = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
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
    const text =
      envelope.z === 'gzip'
        ? await gunzipToText(plainBuf)
        : new TextDecoder().decode(plainBuf);
    if (text === null) return null;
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

/**
 * Keeps only the newest `maxDays` calendar days of byDaySec. Day keys are
 * YYYY-MM-DD, so a string sort is a date sort. Returns the same object when
 * no trim is needed.
 */
export function capArchiveDays(
  archive: ListeningArchive,
  maxDays: number = SYNC_MAX_ARCHIVE_DAYS,
): ListeningArchive {
  const days = Object.keys(archive.byDaySec ?? {});
  if (days.length <= maxDays) return archive;
  days.sort();
  const byDaySec: Record<string, number> = {};
  for (const day of days.slice(-maxDays)) {
    byDaySec[day] = archive.byDaySec[day];
  }
  return { ...archive, byDaySec };
}

/** Applies capArchiveDays to every device entry (returns a new map). */
export function capArchiveByDevice(
  byDevice: Record<string, ListeningArchive>,
  maxDays: number = SYNC_MAX_ARCHIVE_DAYS,
): Record<string, ListeningArchive> {
  const out: Record<string, ListeningArchive> = {};
  for (const [devId, archive] of Object.entries(byDevice)) {
    if (archive) out[devId] = capArchiveDays(archive, maxDays);
  }
  return out;
}

/** Removes the local Dexie auto-increment `id`, which differs per device. */
export function stripSessionId(
  s: FocusSessionRecord,
): Omit<FocusSessionRecord, 'id'> {
  if (!('id' in s)) return s;
  const copy: FocusSessionRecord = { ...s };
  delete copy.id;
  return copy;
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
    .slice(-SYNC_MAX_SESSIONS);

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
      archiveByDevice[devId] = capArchiveDays(mergeDeviceArchive(a, b));
    } else if (a) {
      archiveByDevice[devId] = capArchiveDays(a);
    } else if (b) {
      archiveByDevice[devId] = capArchiveDays(b);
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
    // Dexie ids are local to each device, so they must not count as a change.
    sessions: [...s.sessions]
      .sort((x, y) => x.startedAt - y.startedAt)
      .map(stripSessionId),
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

function syncSlotUrl(slotId: string, param?: { name: string; value: string }): string {
  const base = `${getSyncApiBaseUrl()}/api/sync/${slotId}`;
  if (!param) return base;
  return `${base}?${param.name}=${encodeURIComponent(param.value)}`;
}

function readEtagIv(res: Response): string | null {
  const etag = res.headers.get('ETag');
  if (!etag) return null;
  const m = /^(?:W\/)?"(.*)"$/.exec(etag.trim());
  return m ? m[1] : etag.trim();
}

/**
 * GETs the raw encrypted envelope. When `haveIv` is the IV of the envelope
 * this device last saw, the server answers 304 with no body, so the client
 * skips the download, the key derivation, and the decrypt.
 *
 * A GET with only a query string is a CORS "simple request", so native
 * clients on another origin pay no preflight.
 */
export async function pullSyncEnvelope(
  phrase: string,
  options: { haveIv?: string } = {},
): Promise<SyncPullResult> {
  try {
    const { slotId } = await deriveSyncCredentials(phrase);
    const url = options.haveIv
      ? syncSlotUrl(slotId, { name: 'have', value: options.haveIv })
      : syncSlotUrl(slotId);
    const res = await fetch(url, { method: 'GET', cache: 'no-store' });
    if (res.status === 304) {
      return { status: 'not_modified', iv: readEtagIv(res) ?? options.haveIv ?? '' };
    }
    if (res.status === 404) {
      return { status: 'not_found' };
    }
    if (!res.ok) {
      return {
        status: 'error',
        error: `Sync server returned ${res.status}`,
        httpStatus: res.status,
      };
    }
    const data = (await res.json()) as {
      exists?: boolean;
      iv?: string;
      ct?: string;
      updatedAt?: number;
      z?: unknown;
    };
    if (!data.exists || !data.iv || !data.ct) {
      return { status: 'not_found' };
    }
    return {
      status: 'ok',
      iv: data.iv,
      envelope: {
        iv: data.iv,
        ct: data.ct,
        updatedAt: data.updatedAt ?? Date.now(),
        ...(data.z === 'gzip' ? { z: 'gzip' as const } : {}),
      },
    };
  } catch {
    return { status: 'error', error: 'Offline or sync endpoint unreachable' };
  }
}

/**
 * PUTs an already-encrypted envelope. With `baseIv`, the server rejects the
 * write with 409 if the stored envelope is no longer that IV (another device
 * pushed first). KV is eventually consistent, so the guard is best-effort.
 */
export async function pushSyncEnvelope(
  phrase: string,
  envelope: EncryptedSyncEnvelope,
  options: { keepalive?: boolean; baseIv?: string } = {},
): Promise<SyncPushResult> {
  try {
    const { slotId } = await deriveSyncCredentials(phrase);
    const url = options.baseIv
      ? syncSlotUrl(slotId, { name: 'base', value: options.baseIv })
      : syncSlotUrl(slotId);
    const body = JSON.stringify(envelope);
    const res = await fetch(url, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: Boolean(options.keepalive) && body.length <= 60_000,
    });
    if (res.status === 409) {
      let currentIv: string | null = readEtagIv(res);
      try {
        const data = (await res.json()) as { currentIv?: unknown };
        if (typeof data.currentIv === 'string') currentIv = data.currentIv;
      } catch {
        // Keep the ETag value
      }
      return { status: 'conflict', currentIv };
    }
    if (!res.ok) {
      return {
        status: 'error',
        error: `Sync upload failed (${res.status})`,
        httpStatus: res.status,
      };
    }
    return { status: 'ok', iv: envelope.iv, updatedAt: envelope.updatedAt };
  } catch {
    return { status: 'error', error: 'Offline or sync endpoint unreachable' };
  }
}

export interface PullEncryptedSyncResult {
  found: boolean;
  snapshot: SoneSyncSnapshot | null;
  error?: string;
  /** IV of the remote envelope. Pass it back as `haveIv` / `baseIv`. */
  iv?: string;
  /**
   * True when `haveIv` matched the remote envelope (HTTP 304). Then
   * `found` is true and `snapshot` is null: the remote is unchanged since
   * the caller's last pull, so the caller must not treat it as missing.
   */
  notModified?: boolean;
}

export async function pullEncryptedSyncSnapshot(
  phrase: string,
  options: { haveIv?: string } = {},
): Promise<PullEncryptedSyncResult> {
  const pulled = await pullSyncEnvelope(phrase, options);
  switch (pulled.status) {
    case 'not_found':
      return { found: false, snapshot: null };
    case 'not_modified':
      return { found: true, snapshot: null, iv: pulled.iv, notModified: true };
    case 'error':
      return { found: false, snapshot: null, error: pulled.error };
    case 'ok': {
      const decrypted = await decryptSyncEnvelope(pulled.envelope, phrase);
      if (!decrypted) {
        return {
          found: true,
          snapshot: null,
          iv: pulled.iv,
          error: 'Could not decrypt sync payload',
        };
      }
      return { found: true, snapshot: decrypted, iv: pulled.iv };
    }
  }
}

export interface PushEncryptedSyncResult {
  ok: boolean;
  error?: string;
  /** IV of the envelope now stored remotely (on success). */
  iv?: string;
  /** True when `baseIv` was stale (HTTP 409). Pull, merge, and retry. */
  conflict?: boolean;
  /** Remote IV reported with a conflict. */
  currentIv?: string | null;
}

export async function pushEncryptedSyncSnapshot(
  snapshot: SoneSyncSnapshot,
  phrase: string,
  options: { keepalive?: boolean; baseIv?: string } = {},
): Promise<PushEncryptedSyncResult> {
  try {
    const { envelope } = await encryptSyncSnapshot(snapshot, phrase);
    const pushed = await pushSyncEnvelope(phrase, envelope, options);
    switch (pushed.status) {
      case 'ok':
        return { ok: true, iv: pushed.iv };
      case 'conflict':
        return {
          ok: false,
          conflict: true,
          currentIv: pushed.currentIv,
          error: 'Sync data changed on another device',
        };
      case 'error':
        return { ok: false, error: pushed.error };
    }
  } catch {
    return { ok: false, error: 'Offline or sync endpoint unreachable' };
  }
}
