interface KVNamespaceLike {
  get(key: string): Promise<string | null>;
  put(
    key: string,
    value: string,
    options?: { expirationTtl?: number },
  ): Promise<void>;
}

interface SyncPagesContext {
  request: Request;
  env: {
    SONE_SYNC?: KVNamespaceLike;
  };
  params: {
    slot?: string;
  };
}

const SLOT_REGEX = /^[a-f0-9]{64}$/;
const MAX_BODY_BYTES = 512 * 1024; // 512 KB ciphertext ceiling
const ONE_YEAR_SEC = 60 * 60 * 24 * 365;

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
  'Access-Control-Expose-Headers': 'ETag',
  'Cache-Control': 'no-store',
  'Content-Type': 'application/json; charset=utf-8',
};

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, ...extraHeaders },
  });
}

interface StoredEnvelope {
  iv: string;
  ct: string;
  updatedAt?: number;
  z?: 'gzip';
}

function parseStoredEnvelope(raw: string | null): StoredEnvelope | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as {
      iv?: unknown;
      ct?: unknown;
      updatedAt?: unknown;
      z?: unknown;
    };
    if (typeof parsed.iv !== 'string' || typeof parsed.ct !== 'string') {
      return null;
    }
    return {
      iv: parsed.iv,
      ct: parsed.ct,
      ...(typeof parsed.updatedAt === 'number'
        ? { updatedAt: parsed.updatedAt }
        : {}),
      ...(parsed.z === 'gzip' ? { z: 'gzip' as const } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * Reads an IV from a query parameter. The IV is base64, so a client that
 * does not percent-encode `+` sends it as a space; restore it here.
 */
function readIvParam(url: URL, name: string): string | null {
  const value = url.searchParams.get(name);
  if (value === null) return null;
  const restored = value.replace(/ /g, '+').trim();
  return restored.length > 0 ? restored : null;
}

const SAFE_IV_REGEX = /^[A-Za-z0-9+/=_-]+$/;

/** ETag headers for an IV; empty if the IV has characters a header cannot hold. */
function etagHeadersFor(iv: string): Record<string, string> {
  return SAFE_IV_REGEX.test(iv) ? { ETag: `"${iv}"` } : {};
}

export async function onRequestOptions(): Promise<Response> {
  return new Response(null, {
    status: 204,
    headers: CORS_HEADERS,
  });
}

export async function onRequestGet(context: SyncPagesContext): Promise<Response> {
  const slot = (context.params.slot ?? '').trim().toLowerCase();
  if (!SLOT_REGEX.test(slot)) {
    return jsonResponse({ error: 'Invalid sync slot' }, 400);
  }
  const kv = context.env.SONE_SYNC;
  if (!kv) {
    return jsonResponse({ error: 'Sync storage not configured' }, 503);
  }

  const stored = parseStoredEnvelope(await kv.get(`sone:v1:${slot}`));
  if (!stored) {
    return jsonResponse({ exists: false }, 404);
  }

  const etagHeaders = etagHeadersFor(stored.iv);
  const have = readIvParam(new URL(context.request.url), 'have');
  if (have !== null && have === stored.iv) {
    return new Response(null, {
      status: 304,
      headers: { ...CORS_HEADERS, ...etagHeaders },
    });
  }

  return jsonResponse(
    {
      exists: true,
      iv: stored.iv,
      ct: stored.ct,
      updatedAt:
        typeof stored.updatedAt === 'number' ? stored.updatedAt : Date.now(),
      ...(stored.z ? { z: stored.z } : {}),
    },
    200,
    etagHeaders,
  );
}

export async function onRequestPut(context: SyncPagesContext): Promise<Response> {
  const slot = (context.params.slot ?? '').trim().toLowerCase();
  if (!SLOT_REGEX.test(slot)) {
    return jsonResponse({ error: 'Invalid sync slot' }, 400);
  }
  const kv = context.env.SONE_SYNC;
  if (!kv) {
    return jsonResponse({ error: 'Sync storage not configured' }, 503);
  }

  const rawText = await context.request.text();
  if (rawText.length === 0 || rawText.length > MAX_BODY_BYTES) {
    return jsonResponse({ error: 'Payload out of bounds' }, 413);
  }

  let parsed: { iv?: unknown; ct?: unknown; updatedAt?: unknown; z?: unknown };
  try {
    parsed = JSON.parse(rawText) as {
      iv?: unknown;
      ct?: unknown;
      updatedAt?: unknown;
      z?: unknown;
    };
  } catch {
    return jsonResponse({ error: 'Malformed JSON' }, 400);
  }

  if (
    typeof parsed.iv !== 'string' ||
    typeof parsed.ct !== 'string' ||
    parsed.iv.length < 8 ||
    parsed.iv.length > 64 ||
    parsed.ct.length < 16
  ) {
    return jsonResponse({ error: 'Invalid encrypted envelope' }, 400);
  }

  const updatedAt =
    typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt)
      ? Math.trunc(parsed.updatedAt)
      : Date.now();

  // Optional optimistic-concurrency guard. Only clients that send `?base=`
  // pay for the extra KV read; legacy clients keep the single-write path.
  // KV is eventually consistent, so this check is best-effort, not atomic.
  const base = readIvParam(new URL(context.request.url), 'base');
  if (base !== null) {
    const existing = parseStoredEnvelope(await kv.get(`sone:v1:${slot}`));
    if (existing && existing.iv !== base) {
      return jsonResponse(
        { error: 'conflict', currentIv: existing.iv },
        409,
        etagHeadersFor(existing.iv),
      );
    }
  }

  const stored = JSON.stringify({
    v: 1,
    iv: parsed.iv,
    ct: parsed.ct,
    updatedAt,
    ...(parsed.z === 'gzip' ? { z: 'gzip' } : {}),
  });

  await kv.put(`sone:v1:${slot}`, stored, { expirationTtl: ONE_YEAR_SEC });
  return jsonResponse(
    { ok: true, updatedAt, iv: parsed.iv },
    200,
    etagHeadersFor(parsed.iv),
  );
}
