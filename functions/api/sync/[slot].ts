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
  'Cache-Control': 'no-store',
  'Content-Type': 'application/json; charset=utf-8',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: CORS_HEADERS,
  });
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

  const raw = await kv.get(`sone:v1:${slot}`);
  if (!raw) {
    return jsonResponse({ exists: false }, 404);
  }

  try {
    const parsed = JSON.parse(raw) as {
      iv?: string;
      ct?: string;
      updatedAt?: number;
    };
    if (typeof parsed.iv !== 'string' || typeof parsed.ct !== 'string') {
      return jsonResponse({ exists: false }, 404);
    }
    return jsonResponse({
      exists: true,
      iv: parsed.iv,
      ct: parsed.ct,
      updatedAt:
        typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    });
  } catch {
    return jsonResponse({ exists: false }, 404);
  }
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

  let parsed: { iv?: unknown; ct?: unknown; updatedAt?: unknown };
  try {
    parsed = JSON.parse(rawText) as {
      iv?: unknown;
      ct?: unknown;
      updatedAt?: unknown;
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

  const stored = JSON.stringify({
    v: 1,
    iv: parsed.iv,
    ct: parsed.ct,
    updatedAt,
  });

  await kv.put(`sone:v1:${slot}`, stored, { expirationTtl: ONE_YEAR_SEC });
  return jsonResponse({ ok: true, updatedAt }, 200);
}
