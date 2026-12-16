/**
 * Shared constants, HMAC signed asset-token crypto, and bounded response reader
 * extracted from `src/api/routes/browserProxy.ts` to keep the route handler concise.
 */

export const NO_STORE = { 'Cache-Control': 'no-store' } as const;
export const MAX_PROXY_BODY_BYTES = 5 * 1024 * 1024;
export const MAX_CSS_BODY_BYTES = 2 * 1024 * 1024;
export const ASSET_TOKEN_PREFIX = 'pat1.';
export const ASSET_TOKEN_TTL_SEC = 15 * 60;

export const ALLOWED_PROXY_METHODS = new Set([
  'GET',
  'HEAD',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'OPTIONS',
]);

export const BLOCKED_ASSET_MIMES = new Set([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'text/xml',
  'application/xml',
  'text/xml-external-parsed-entity',
  'application/xml-external-parsed-entity',
]);

export const BLOCKED_UPSTREAM_HEADERS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'host',
  'cookie',
  'content-length',
  'origin',
  'referer',
  'authorization',
  'proxy-authorization',
  'x-forwarded-for',
  'x-real-ip',
  'cf-connecting-ip',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'te',
  'upgrade',
]);

export class ProxyBodyTooLargeError extends Error {
  constructor(maxBytes: number) {
    super(`Upstream response exceeded the ${Math.round(maxBytes / (1024 * 1024))}MB limit.`);
    this.name = 'ProxyBodyTooLargeError';
  }
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(input: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) return null;
  try {
    const padded = input.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

/** Mints a short-lived opaque asset-proxy token so raw bearer tokens are never put in HTML. */
export async function mintSignedAssetToken(secret: string, nowMs = Date.now()): Promise<string> {
  const expSec = Math.floor(nowMs / 1000) + ASSET_TOKEN_TTL_SEC;
  const payload = `${ASSET_TOKEN_PREFIX}${expSec}`;
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  return `${payload}.${toBase64Url(new Uint8Array(sig))}`;
}

/** Verifies a signed asset token (constant-time HMAC + expiry check). */
export async function verifySignedAssetToken(
  secret: string,
  token: string,
  nowMs = Date.now()
): Promise<boolean> {
  if (!secret || !token.startsWith(ASSET_TOKEN_PREFIX)) return false;
  const rest = token.slice(ASSET_TOKEN_PREFIX.length);
  const dot = rest.indexOf('.');
  if (dot <= 0) return false;
  const expRaw = rest.slice(0, dot);
  const sigRaw = rest.slice(dot + 1);
  if (!/^\d+$/.test(expRaw)) return false;
  const expSec = Number(expRaw);
  if (!Number.isSafeInteger(expSec) || expSec <= Math.floor(nowMs / 1000)) return false;
  const sigBytes = fromBase64Url(sigRaw);
  if (!sigBytes) return false;
  try {
    const key = await importHmacKey(secret);
    const payload = `${ASSET_TOKEN_PREFIX}${expRaw}`;
    return await crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes as Uint8Array<ArrayBuffer>,
      new TextEncoder().encode(payload)
    );
  } catch {
    return false;
  }
}

export function resolveEdgeAssetSecret(env: Record<string, string | undefined>): string {
  return (
    env.API_KEY_SIGNING_SECRET?.trim() ||
    env.SUPREMEAI_MASTER_KEY?.trim() ||
    env.SESSION_SECRET?.trim() ||
    ''
  );
}

/** Reads at most maxBytes of text from a Response stream without unbounded buffering. */
export async function readBoundedResponseText(
  response: Response,
  maxBytes: number
): Promise<string> {
  const declaredLen = Number(response.headers.get('content-length') || '');
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    throw new ProxyBodyTooLargeError(maxBytes);
  }
  if (!response.body) {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) {
      throw new ProxyBodyTooLargeError(maxBytes);
    }
    return text;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new ProxyBodyTooLargeError(maxBytes);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(merged);
}
