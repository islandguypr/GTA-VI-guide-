// GTA VI Missables Guide & Tracker — Cloudflare Worker API + Static Assets Handler
// Follows Cloudflare Workers best practices: stateless handlers, Web Crypto PBKDF2,
// timing-safe comparisons, bounded request parsing, structured JSON logging.

const SESSION_TTL_SECONDS = 60 * 60 * 24 * 90; // 90 days
const MAX_BODY_BYTES = 200_000; // 200 KB cap for tracker state
const USERNAME_REGEX = /^[a-z0-9_-]{3,24}$/;

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  });
}

function logEvent(level, event, details = {}) {
  const entry = {
    ts: new Date().toISOString(),
    level,
    event,
    ...details,
  };
  if (level === 'error') {
    console.error(JSON.stringify(entry));
  } else {
    console.log(JSON.stringify(entry));
  }
}

async function readJsonBody(request) {
  const contentLength = request.headers.get('content-length');
  if (contentLength && Number(contentLength) > MAX_BODY_BYTES) {
    return { error: 'Payload too large', status: 413 };
  }
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) {
    return { error: 'Payload too large', status: 413 };
  }
  try {
    return { data: JSON.parse(text) };
  } catch {
    return { error: 'Invalid JSON body', status: 400 };
  }
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex) {
  const len = hex.length / 2;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function randomHex(byteCount = 32) {
  const buf = new Uint8Array(byteCount);
  crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

async function hashPin(pin, saltHex) {
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(pin),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: hexToBytes(saltHex),
      iterations: 100_000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return new Uint8Array(derived);
}

function timingSafeEqualBytes(a, b) {
  if (a.byteLength !== b.byteLength) return false;
  if (typeof crypto.subtle.timingSafeEqual === 'function') {
    return crypto.subtle.timingSafeEqual(a, b);
  }
  let diff = 0;
  for (let i = 0; i < a.byteLength; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function getBearerToken(request) {
  const auth = request.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return null;
  const token = auth.slice(7).trim();
  return /^[a-f0-9]{64}$/.test(token) ? token : null;
}

function normalizeUsername(raw) {
  return String(raw || '').trim().toLowerCase();
}

function validateCredentials(rawUsername, rawPin) {
  const username = normalizeUsername(rawUsername);
  const pin = String(rawPin || '').trim();
  if (!USERNAME_REGEX.test(username)) {
    return { error: 'Username must be 3-24 characters (letters, numbers, _ or -).' };
  }
  if (pin.length < 4 || pin.length > 32) {
    return { error: 'PIN / passcode must be between 4 and 32 characters.' };
  }
  return { username, pin };
}

async function createSession(kv, username) {
  const token = randomHex(32);
  await kv.put(`session:${token}`, JSON.stringify({ username, createdAt: Date.now() }), {
    expirationTtl: SESSION_TTL_SECONDS,
  });
  return token;
}

async function resolveSession(kv, request) {
  const token = getBearerToken(request);
  if (!token) return null;
  const raw = await kv.get(`session:${token}`);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed?.username ? { username: parsed.username, token } : null;
  } catch {
    return null;
  }
}

async function handleApi(request, env, url) {
  const kv = env.GTA6_TRACKER_KV;
  const path = url.pathname;
  const method = request.method;

  if (path === '/api/health' && method === 'GET') {
    return jsonResponse({
      ok: true,
      service: 'gta6-missables',
      version: '1.0.0',
      kvReady: Boolean(kv),
    });
  }

  if (!kv) {
    logEvent('error', 'kv_binding_missing', { path });
    return jsonResponse({ error: 'Cloud sync storage is not configured.' }, 503);
  }

  if (path === '/api/auth/register' && method === 'POST') {
    const parsed = await readJsonBody(request);
    if (parsed.error) return jsonResponse({ error: parsed.error }, parsed.status);

    const creds = validateCredentials(parsed.data?.username, parsed.data?.pin);
    if (creds.error) return jsonResponse({ error: creds.error }, 400);

    const userKey = `user:${creds.username}`;
    const existing = await kv.get(userKey);
    if (existing) {
      return jsonResponse({ error: 'Username already exists. Sign in instead.' }, 409);
    }

    const salt = randomHex(16);
    const hashBytes = await hashPin(creds.pin, salt);
    const initialState = parsed.data?.state && typeof parsed.data.state === 'object' ? parsed.data.state : null;
    const now = Date.now();

    const userRecord = {
      username: creds.username,
      salt,
      pinHash: bytesToHex(hashBytes),
      createdAt: now,
      updatedAt: now,
      state: initialState,
    };

    await kv.put(userKey, JSON.stringify(userRecord));
    const token = await createSession(kv, creds.username);
    logEvent('info', 'user_registered', { username: creds.username });

    return jsonResponse({
      ok: true,
      token,
      username: creds.username,
      state: userRecord.state,
      updatedAt: userRecord.updatedAt,
    }, 201);
  }

  if (path === '/api/auth/login' && method === 'POST') {
    const parsed = await readJsonBody(request);
    if (parsed.error) return jsonResponse({ error: parsed.error }, parsed.status);

    const creds = validateCredentials(parsed.data?.username, parsed.data?.pin);
    if (creds.error) return jsonResponse({ error: creds.error }, 400);

    const rawUser = await kv.get(`user:${creds.username}`);
    if (!rawUser) {
      return jsonResponse({ error: 'Invalid username or PIN.' }, 401);
    }

    const userRecord = JSON.parse(rawUser);
    const candidateHash = await hashPin(creds.pin, userRecord.salt);
    const storedHash = hexToBytes(userRecord.pinHash);

    if (!timingSafeEqualBytes(candidateHash, storedHash)) {
      return jsonResponse({ error: 'Invalid username or PIN.' }, 401);
    }

    const token = await createSession(kv, creds.username);
    logEvent('info', 'user_logged_in', { username: creds.username });

    return jsonResponse({
      ok: true,
      token,
      username: creds.username,
      state: userRecord.state || null,
      updatedAt: userRecord.updatedAt || null,
    });
  }

  if (path === '/api/auth/logout' && method === 'POST') {
    const session = await resolveSession(kv, request);
    if (session) {
      await kv.delete(`session:${session.token}`);
    }
    return jsonResponse({ ok: true });
  }

  if (path === '/api/state' && method === 'GET') {
    const session = await resolveSession(kv, request);
    if (!session) return jsonResponse({ error: 'Unauthorized' }, 401);

    const rawUser = await kv.get(`user:${session.username}`);
    if (!rawUser) return jsonResponse({ error: 'Account not found' }, 404);

    const userRecord = JSON.parse(rawUser);
    return jsonResponse({
      ok: true,
      username: session.username,
      state: userRecord.state || null,
      updatedAt: userRecord.updatedAt || null,
    });
  }

  if (path === '/api/state' && method === 'PUT') {
    const session = await resolveSession(kv, request);
    if (!session) return jsonResponse({ error: 'Unauthorized' }, 401);

    const parsed = await readJsonBody(request);
    if (parsed.error) return jsonResponse({ error: parsed.error }, parsed.status);

    const incomingState = parsed.data?.state;
    if (!incomingState || typeof incomingState !== 'object') {
      return jsonResponse({ error: 'Missing state object' }, 400);
    }

    const userKey = `user:${session.username}`;
    const rawUser = await kv.get(userKey);
    if (!rawUser) return jsonResponse({ error: 'Account not found' }, 404);

    const userRecord = JSON.parse(rawUser);
    userRecord.state = incomingState;
    userRecord.updatedAt = Date.now();

    await kv.put(userKey, JSON.stringify(userRecord));
    return jsonResponse({
      ok: true,
      updatedAt: userRecord.updatedAt,
    });
  }

  return jsonResponse({ error: 'API route not found' }, 404);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    try {
      if (url.pathname.startsWith('/api/')) {
        return await handleApi(request, env, url);
      }

      if (env.ASSETS) {
        const assetResponse = await env.ASSETS.fetch(request);
        const headers = new Headers(assetResponse.headers);
        headers.set('X-Content-Type-Options', 'nosniff');
        headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
        return new Response(assetResponse.body, {
          status: assetResponse.status,
          statusText: assetResponse.statusText,
          headers,
        });
      }

      return new Response('GTA VI Missables Tracker Worker is active. Static assets binding missing.', {
        status: 500,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    } catch (err) {
      logEvent('error', 'worker_unhandled_error', {
        path: url.pathname,
        method: request.method,
        message: err instanceof Error ? err.message : String(err),
      });
      return jsonResponse({ error: 'Internal server error' }, 500);
    }
  },
};
