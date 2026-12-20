import { Hono } from 'hono';
import type { ApiContext, ApiEnv } from '../app';
import { extractNonGuestBearer, resolveUpstreamOrigin } from '../../../functions/_lib/edgeHelpers';
import { createSlidingWindowRateLimiter, extractClientIp } from '../../shared/requestGuard';
import { allowMethods } from '../../shared/honoWorkspaceCommon';

const ROOT = '/api/v1/auth/device';
const GRANTS = 'vscode_device_grants';
const DEVICE_TTL_SECONDS = 600;
const POLL_INTERVAL_SECONDS = 5;
const USER_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const ALLOWED_SCOPES = new Set(['chat:write', 'models:read', 'agents:invoke']);
const limiter = createSlidingWindowRateLimiter({
  maxEvents: 20,
  windowMs: 60_000,
  maxTrackedKeys: 4000,
});

interface Grant {
  id: string;
  user_code: string;
  device_code_hash: string;
  device_name: string;
  scopes: string[];
  status: 'pending' | 'approved' | 'denied' | 'issuing' | 'consumed' | 'expired' | 'failed';
  expires_at: string;
  credential_ciphertext?: string | null;
  approved_email?: string | null;
}

function envOf(c: ApiContext): Record<string, string | undefined> {
  return (c.env ?? {}) as Record<string, string | undefined>;
}

function noStoreJson(c: ApiContext, body: unknown, status = 200): Response {
  return c.json(body, status as 200, { 'Cache-Control': 'no-store', Pragma: 'no-cache' });
}

function randomBase64Url(bytes: number): string {
  const raw = crypto.getRandomValues(new Uint8Array(bytes));
  let binary = '';
  for (const byte of raw) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function randomUserCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (byte) => USER_CODE_ALPHABET[byte % USER_CODE_ALPHABET.length]).join('');
}

function normalizeUserCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[\s-]/g, '');
}

function validUserCode(raw: string): boolean {
  return /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/.test(raw);
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function encryptionKey(env: Record<string, string | undefined>): Promise<CryptoKey | null> {
  const secret = String(env.VSCODE_DEVICE_GRANT_ENCRYPTION_KEY || '').trim();
  if (secret.length < 32) return null;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function encryptCredential(secret: string, key: CryptoKey): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(secret)
  );
  return `v1.${toBase64(iv)}.${toBase64(new Uint8Array(encrypted))}`;
}

async function decryptCredential(value: string, key: CryptoKey): Promise<string> {
  const [version, ivText, encryptedText] = value.split('.');
  if (version !== 'v1' || !ivText || !encryptedText)
    throw new Error('Invalid encrypted device grant.');
  const clear = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(ivText) },
    key,
    fromBase64(encryptedText)
  );
  return new TextDecoder().decode(clear);
}

async function tableRequest(
  c: ApiContext,
  path: string,
  method: string,
  body?: unknown,
  prefer?: string
): Promise<{ ok: boolean; status: number; data: unknown }> {
  const env = envOf(c);
  const base = String(env.SUPABASE_URL || env.VITE_SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const serviceKey = String(env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SECRET_KEY || '').trim();
  if (!base || !serviceKey) return { ok: false, status: 503, data: null };
  try {
    const response = await fetch(`${base}/rest/v1/${path}`, {
      method,
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(prefer ? { Prefer: prefer } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(7000),
    });
    return {
      ok: response.ok,
      status: response.status,
      data: await response.json().catch(() => null),
    };
  } catch {
    return { ok: false, status: 502, data: null };
  }
}

async function lookupUser(
  c: ApiContext,
  bearer: string
): Promise<{ id: string; email: string } | null> {
  const origin = resolveUpstreamOrigin(envOf(c));
  try {
    const response = await fetch(`${origin}/api/v1/auth/me`, {
      headers: {
        Authorization: `Bearer ${bearer}`,
        'X-SupremeAI-Key': bearer,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(7000),
      redirect: 'error',
    });
    if (!response.ok) return null;
    const data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    const user =
      data && typeof data.user === 'object' && data.user !== null
        ? (data.user as Record<string, unknown>)
        : data;
    const id = String(user?.id || user?.user_id || '').trim();
    const email = String(user?.email || '')
      .trim()
      .toLowerCase();
    return id && email ? { id, email } : null;
  } catch {
    return null;
  }
}

async function findGrantByUserCode(c: ApiContext, code: string): Promise<Grant | null> {
  const query = `${GRANTS}?select=id,user_code,device_code_hash,device_name,scopes,status,expires_at,credential_ciphertext,approved_email&user_code=eq.${encodeURIComponent(code)}&limit=1`;
  const result = await tableRequest(c, query, 'GET');
  if (!result.ok || !Array.isArray(result.data)) return null;
  return (result.data[0] as Grant | undefined) ?? null;
}

function isExpired(grant: Grant): boolean {
  const expiration = Date.parse(grant.expires_at);
  return !Number.isFinite(expiration) || expiration <= Date.now();
}

function allowedScopes(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 3) return null;
  const scopes = [...new Set(value.filter((scope): scope is string => typeof scope === 'string'))];
  return scopes.length === value.length && scopes.every((scope) => ALLOWED_SCOPES.has(scope))
    ? scopes.sort()
    : null;
}

function originAllowed(c: ApiContext): boolean {
  const rawOrigin = c.req.header('Origin');
  if (!rawOrigin) return true; // Native VS Code clients do not send Origin.
  let origin: string;
  try {
    origin = new URL(rawOrigin).origin;
  } catch {
    return false;
  }
  const env = envOf(c);
  const allowed = String(env.BROWSER_LIVE_ALLOWED_ORIGINS || env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  const studio = String(env.SUPREMEAI_STUDIO_URL || 'https://supremeai-studio.pages.dev')
    .trim()
    .replace(/\/+$/, '');
  return origin === studio || allowed.includes(origin);
}

export function createVscodeDeviceAuthRoutes(): Hono<ApiEnv> {
  const app = new Hono<ApiEnv>();

  app.post(`${ROOT}/start`, async (c) => {
    const rate = limiter(extractClientIp(c.req.raw.headers));
    if (!rate.allowed) return noStoreJson(c, { error: 'Too many device sign-in requests.' }, 429);
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const scopes = allowedScopes(body.scopes ?? ['chat:write', 'models:read']);
    if (!scopes)
      return noStoreJson(c, { error: 'Requested device scopes are not supported.' }, 400);
    const deviceName =
      String(body.device_name || 'VS Code')
        .trim()
        .slice(0, 100) || 'VS Code';
    const env = envOf(c);
    if (!(await encryptionKey(env))) {
      return noStoreJson(c, { error: 'VS Code device authorization is not configured.' }, 503);
    }
    const deviceCode = randomBase64Url(32);
    const userCode = randomUserCode();
    const now = Date.now();
    const expiresAt = new Date(now + DEVICE_TTL_SECONDS * 1000).toISOString();
    const inserted = await tableRequest(
      c,
      GRANTS,
      'POST',
      {
        device_code_hash: await sha256(deviceCode),
        user_code: userCode,
        device_name: deviceName,
        scopes,
        status: 'pending',
        created_at: new Date(now).toISOString(),
        expires_at: expiresAt,
      },
      'return=minimal'
    );
    if (!inserted.ok)
      return noStoreJson(c, { error: 'Could not start device authorization.' }, 503);
    const studio = String(env.SUPREMEAI_STUDIO_URL || 'https://supremeai-studio.pages.dev')
      .trim()
      .replace(/\/+$/, '');
    return noStoreJson(
      c,
      {
        device_code: deviceCode,
        user_code: userCode,
        verification_uri: `${studio}/?vscode_device=${encodeURIComponent(userCode)}`,
        expires_in: DEVICE_TTL_SECONDS,
        interval: POLL_INTERVAL_SECONDS,
        device_name: deviceName,
        scopes,
      },
      201
    );
  });

  app.get(`${ROOT}/info`, async (c) => {
    if (!originAllowed(c)) return noStoreJson(c, { error: 'Origin is not allowed.' }, 403);
    const code = normalizeUserCode(c.req.query('user_code') || '');
    if (!validUserCode(code)) return noStoreJson(c, { error: 'Enter a valid device code.' }, 400);
    const grant = await findGrantByUserCode(c, code);
    if (!grant) return noStoreJson(c, { error: 'Device request was not found.' }, 404);
    if (grant.status === 'pending' && isExpired(grant)) {
      return noStoreJson(c, { error: 'Device request expired. Start sign-in again.' }, 410);
    }
    return noStoreJson(c, {
      user_code: grant.user_code,
      device_name: grant.device_name,
      scopes: grant.scopes,
      status: grant.status,
      expires_at: grant.expires_at,
    });
  });

  app.post(`${ROOT}/approve`, async (c) => {
    const rate = limiter(extractClientIp(c.req.raw.headers));
    if (!rate.allowed) return noStoreJson(c, { error: 'Too many device approval attempts.' }, 429);
    if (!originAllowed(c)) return noStoreJson(c, { error: 'Origin is not allowed.' }, 403);
    const bearer = extractNonGuestBearer(c.req.raw);
    if (!bearer) return noStoreJson(c, { error: 'Sign in to approve this device.' }, 401);
    const user = await lookupUser(c, bearer);
    if (!user) return noStoreJson(c, { error: 'Your sign-in session could not be verified.' }, 401);
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const code = normalizeUserCode(String(body.user_code || ''));
    const approve = body.approve === true;
    if (!validUserCode(code)) return noStoreJson(c, { error: 'Enter a valid device code.' }, 400);
    const grant = await findGrantByUserCode(c, code);
    if (!grant || grant.status !== 'pending')
      return noStoreJson(c, { error: 'This device request is no longer pending.' }, 409);
    if (isExpired(grant)) {
      await tableRequest(
        c,
        `${GRANTS}?id=eq.${encodeURIComponent(grant.id)}&status=eq.pending`,
        'PATCH',
        { status: 'expired' },
        'return=minimal'
      );
      return noStoreJson(c, { error: 'This device request has expired.' }, 410);
    }
    if (!approve) {
      const denied = await tableRequest(
        c,
        `${GRANTS}?id=eq.${encodeURIComponent(grant.id)}&status=eq.pending`,
        'PATCH',
        { status: 'denied' },
        'return=representation'
      );
      if (!denied.ok) return noStoreJson(c, { error: 'Could not deny device request.' }, 503);
      return noStoreJson(c, { status: 'denied' });
    }
    const key = await encryptionKey(envOf(c));
    if (!key)
      return noStoreJson(c, { error: 'Device authorization encryption is not configured.' }, 503);
    let encrypted: string;
    try {
      encrypted = await encryptCredential(bearer, key);
    } catch {
      return noStoreJson(c, { error: 'Could not protect the approval credential.' }, 503);
    }
    const updated = await tableRequest(
      c,
      `${GRANTS}?id=eq.${encodeURIComponent(grant.id)}&status=eq.pending&expires_at=gt.${encodeURIComponent(new Date().toISOString())}`,
      'PATCH',
      {
        status: 'approved',
        credential_ciphertext: encrypted,
        approved_user_id: user.id,
        approved_email: user.email,
      },
      'return=representation'
    );
    if (!updated.ok || !Array.isArray(updated.data) || updated.data.length !== 1) {
      return noStoreJson(c, { error: 'This device request is no longer pending.' }, 409);
    }
    return noStoreJson(c, { status: 'approved' });
  });

  app.post(`${ROOT}/poll`, async (c) => {
    const rate = limiter(extractClientIp(c.req.raw.headers));
    if (!rate.allowed) return noStoreJson(c, { error: 'Too many device polls.' }, 429);
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const deviceCode = typeof body.device_code === 'string' ? body.device_code.trim() : '';
    if (!/^[A-Za-z0-9_-]{40,60}$/.test(deviceCode))
      return noStoreJson(c, { error: 'Invalid device authorization code.' }, 400);
    const codeHash = await sha256(deviceCode);
    const lookup = await tableRequest(
      c,
      `${GRANTS}?select=id,status,expires_at,credential_ciphertext,scopes,device_name&device_code_hash=eq.${codeHash}&limit=1`,
      'GET'
    );
    const grant = Array.isArray(lookup.data) ? (lookup.data[0] as Grant | undefined) : undefined;
    if (!lookup.ok || !grant)
      return noStoreJson(c, { error: 'Device authorization request not found.' }, 404);
    if (grant.status === 'pending') {
      if (isExpired(grant)) {
        await tableRequest(
          c,
          `${GRANTS}?device_code_hash=eq.${codeHash}&status=eq.pending`,
          'PATCH',
          { status: 'expired' },
          'return=minimal'
        );
        return noStoreJson(c, { error: 'Device authorization expired.' }, 410);
      }
      return noStoreJson(
        c,
        { error: 'Authorization is still pending.', interval: POLL_INTERVAL_SECONDS },
        428
      );
    }
    if (grant.status === 'denied')
      return noStoreJson(c, { error: 'Device authorization was denied.' }, 403);
    if (grant.status !== 'approved' || !grant.credential_ciphertext)
      return noStoreJson(c, { error: 'Device authorization is no longer available.' }, 410);
    if (isExpired(grant)) return noStoreJson(c, { error: 'Device authorization expired.' }, 410);

    // Atomic status claim ensures a device code can issue at most one key, even under concurrent polls.
    const claim = await tableRequest(
      c,
      `${GRANTS}?id=eq.${encodeURIComponent(grant.id)}&status=eq.approved&expires_at=gt.${encodeURIComponent(new Date().toISOString())}`,
      'PATCH',
      { status: 'issuing' },
      'return=representation'
    );
    if (!claim.ok || !Array.isArray(claim.data) || claim.data.length !== 1)
      return noStoreJson(c, { error: 'Device authorization is already being completed.' }, 409);

    const key = await encryptionKey(envOf(c));
    if (!key) return noStoreJson(c, { error: 'Device authorization is not configured.' }, 503);
    let approverToken: string;
    try {
      approverToken = await decryptCredential(grant.credential_ciphertext, key);
    } catch {
      await tableRequest(
        c,
        `${GRANTS}?id=eq.${encodeURIComponent(grant.id)}&status=eq.issuing`,
        'PATCH',
        { status: 'failed', credential_ciphertext: null },
        'return=minimal'
      );
      return noStoreJson(c, { error: 'Could not unlock the approved device grant.' }, 503);
    }
    const origin = resolveUpstreamOrigin(envOf(c));
    let keyResponse: Response;
    try {
      keyResponse = await fetch(`${origin}/api/api-keys/create`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${approverToken}`,
          'X-SupremeAI-Key': approverToken,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          name: `SupremeAI VS Code · ${grant.device_name}`,
          provider: 'supremeai',
          rateLimitRpm: 120,
          scopes: grant.scopes,
        }),
        signal: AbortSignal.timeout(12_000),
        redirect: 'error',
      });
    } catch {
      await tableRequest(
        c,
        `${GRANTS}?id=eq.${encodeURIComponent(grant.id)}&status=eq.issuing`,
        'PATCH',
        { status: 'failed', credential_ciphertext: null },
        'return=minimal'
      );
      return noStoreJson(c, { error: 'Could not issue an extension credential.' }, 502);
    }
    const keyData = (await keyResponse.json().catch(() => null)) as Record<string, unknown> | null;
    const issuedKey =
      keyData && typeof keyData.key === 'object' && keyData.key !== null
        ? (keyData.key as Record<string, unknown>)
        : null;
    const secret = typeof issuedKey?.secret === 'string' ? issuedKey.secret.trim() : '';
    if (!keyResponse.ok || !secret) {
      await tableRequest(
        c,
        `${GRANTS}?id=eq.${encodeURIComponent(grant.id)}&status=eq.issuing`,
        'PATCH',
        { status: 'failed', credential_ciphertext: null },
        'return=minimal'
      );
      return noStoreJson(
        c,
        { error: 'The gateway could not issue a scoped extension key.' },
        keyResponse.status >= 400 && keyResponse.status < 600 ? keyResponse.status : 502
      );
    }
    await tableRequest(
      c,
      `${GRANTS}?id=eq.${encodeURIComponent(grant.id)}&status=eq.issuing`,
      'PATCH',
      { status: 'consumed', credential_ciphertext: null, consumed_at: new Date().toISOString() },
      'return=minimal'
    );
    return noStoreJson(
      c,
      { access_token: secret, token_type: 'bearer', scopes: grant.scopes },
      200
    );
  });

  allowMethods(app, `${ROOT}/start`, 'POST', { error: 'Method not allowed' });
  allowMethods(app, `${ROOT}/info`, 'GET', { error: 'Method not allowed' });
  allowMethods(app, `${ROOT}/approve`, 'POST', { error: 'Method not allowed' });
  allowMethods(app, `${ROOT}/poll`, 'POST', { error: 'Method not allowed' });
  return app;
}
