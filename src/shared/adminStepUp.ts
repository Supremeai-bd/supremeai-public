// বাংলা মন্তব্য: Web Crypto (HMAC-SHA256) ভিত্তিক সার্ভার-যাচাইকৃত অ্যাডমিন স্টেপ-আপ টোকেন।
// এটি Cloudflare Pages Edge এবং Node.js Express উভয় রানটাইমে অভিন্নভাবে কাজ করে।

export const ADMIN_STEP_UP_HEADER = 'X-Admin-StepUp-Token';
export const ADMIN_STEP_UP_TTL_MS = 10 * 60 * 1000; // 10 minutes
const TOKEN_PREFIX = 'st1';
const DOMAIN_SEPARATOR = 'supremeai-admin-stepup-v1:';

export type AdminStepUpMethod = 'totp' | 'passkey';

export interface AdminStepUpPayload {
  actor: string;
  method: AdminStepUpMethod;
  iat: number;
  exp: number;
  nonce: string;
}

export interface MintedStepUpToken {
  token: string;
  actor: string;
  method: AdminStepUpMethod;
  issuedAt: string;
  expiresAt: string;
  ttlSeconds: number;
}

export interface VerifyStepUpResult {
  valid: boolean;
  payload?: AdminStepUpPayload;
  reason?:
    | 'missing'
    | 'unconfigured'
    | 'malformed'
    | 'invalid_signature'
    | 'expired'
    | 'actor_mismatch';
}

// বাংলা মন্তব্য: লোকাল ডেভেলপমেন্ট/টেস্টে সিক্রেট না থাকলে রানটাইম এফিমেরাল কী ব্যবহৃত হয়,
// কিন্তু NODE_ENV=production-এ সিক্রেট না থাকলে fail-closed (খালি স্ট্রিং) রিটার্ন করে।
let ephemeralRuntimeSecret: string | null = null;

function bytesToBase64Url(bytes: Uint8Array): string {
  const binary = Array.from(bytes, (b) => String.fromCharCode(b)).join('');
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> | null {
  if (typeof input !== 'string' || input.length === 0 || input.length > 1024) {
    return null;
  }
  try {
    const padded = input.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (padded.length % 4)) % 4;
    const raw = atob(padded + '='.repeat(padLen));
    if (raw.length === 0 || raw.length > 768) {
      return null;
    }
    const out = new Uint8Array(new ArrayBuffer(raw.length));
    out.set(Array.from(raw, (ch) => ch.charCodeAt(0)));
    return out;
  } catch {
    return null;
  }
}

function randomNonceHex(byteLen = 12): string {
  const buf = new Uint8Array(byteLen);
  crypto.getRandomValues(buf);
  return Array.from(buf)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function resolveStepUpSecret(env?: Record<string, string | undefined>): string {
  const isProd = String(env?.NODE_ENV || '').trim().toLowerCase() === 'production';
  const minLength = isProd ? 16 : 8;
  const candidates = [
    env?.ADMIN_STEP_UP_SECRET,
    env?.ADMIN_JWT_SECRET,
    env?.AUTH_TOKEN_SECRET,
    env?.SESSION_SECRET,
    env?.ADMIN_ACCESS_TOKEN,
    env?.SUPREMEAI_ADMIN_TOKEN,
    env?.ADMIN_PASSKEY,
    env?.ADMIN_KEY,
  ];
  for (const candidate of candidates) {
    const clean = typeof candidate === 'string' ? candidate.trim() : '';
    if (clean.length >= minLength) {
      return `${DOMAIN_SEPARATOR}${clean}`;
    }
  }
  // বাংলা মন্তব্য: প্রোডাকশনে কোনো অ্যাডমিন সাইনিং সিক্রেট না থাকলে fail-closed — এফিমেরাল ফলব্যাক নিষিদ্ধ।
  if (isProd) {
    return '';
  }
  if (!ephemeralRuntimeSecret) {
    ephemeralRuntimeSecret = `${DOMAIN_SEPARATOR}ephemeral:${randomNonceHex(32)}`;
  }
  return ephemeralRuntimeSecret;
}

async function importHmacKey(secret: string, usage: 'sign' | 'verify'): Promise<CryptoKey> {
  const enc = new TextEncoder();
  return crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    [usage]
  );
}

async function signHmacSha256(message: string, secret: string): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const key = await importHmacKey(secret, 'sign');
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return new Uint8Array(sig);
}

async function verifyHmacSha256(
  message: string,
  signature: Uint8Array<ArrayBuffer>,
  secret: string
): Promise<boolean> {
  if (signature.byteLength !== 32) return false;
  const enc = new TextEncoder();
  const key = await importHmacKey(secret, 'verify');
  return crypto.subtle.verify('HMAC', key, signature, enc.encode(message));
}

export async function mintStepUpToken(params: {
  actor: string;
  method: AdminStepUpMethod;
  secret: string;
  ttlMs?: number;
  nowMs?: number;
}): Promise<MintedStepUpToken> {
  if (!params.secret || params.secret.trim().length < 16) {
    throw new Error('Step-up signing secret is not configured.');
  }
  const nowMs = params.nowMs ?? Date.now();
  const ttlMs = Math.max(30_000, Math.min(params.ttlMs ?? ADMIN_STEP_UP_TTL_MS, 30 * 60 * 1000));
  const actor = String(params.actor || 'admin').trim().toLowerCase() || 'admin';
  const payload: AdminStepUpPayload = {
    actor,
    method: params.method,
    iat: Math.floor(nowMs / 1000),
    exp: Math.floor((nowMs + ttlMs) / 1000),
    nonce: randomNonceHex(10),
  };

  const payloadBytes = new TextEncoder().encode(JSON.stringify(payload));
  const payloadPart = bytesToBase64Url(payloadBytes);
  const signingInput = `${TOKEN_PREFIX}.${payloadPart}`;
  const sigBytes = await signHmacSha256(signingInput, params.secret);
  const token = `${signingInput}.${bytesToBase64Url(sigBytes)}`;

  return {
    token,
    actor,
    method: params.method,
    issuedAt: new Date(nowMs).toISOString(),
    expiresAt: new Date(nowMs + ttlMs).toISOString(),
    ttlSeconds: Math.floor(ttlMs / 1000),
  };
}

export async function verifyStepUpToken(
  token: unknown,
  options: {
    secret: string;
    expectedActor?: string;
    nowMs?: number;
  }
): Promise<VerifyStepUpResult> {
  if (!options.secret || options.secret.trim().length < 16) {
    return { valid: false, reason: 'unconfigured' };
  }
  if (typeof token !== 'string') {
    return { valid: false, reason: 'missing' };
  }
  const clean = token.trim();
  if (!clean) return { valid: false, reason: 'missing' };
  if (clean.length > 2048) return { valid: false, reason: 'malformed' };

  const parts = clean.split('.');
  if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX) {
    return { valid: false, reason: 'malformed' };
  }

  const [, payloadPart, sigPart] = parts;
  const sigBytes = base64UrlToBytes(sigPart);
  const payloadBytes = base64UrlToBytes(payloadPart);
  if (!sigBytes || !payloadBytes) {
    return { valid: false, reason: 'malformed' };
  }

  const sigValid = await verifyHmacSha256(
    `${TOKEN_PREFIX}.${payloadPart}`,
    sigBytes,
    options.secret
  );
  if (!sigValid) {
    return { valid: false, reason: 'invalid_signature' };
  }

  let payload: AdminStepUpPayload;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(payloadBytes)) as Partial<AdminStepUpPayload>;
    if (
      typeof parsed.actor !== 'string' ||
      (parsed.method !== 'totp' && parsed.method !== 'passkey') ||
      typeof parsed.iat !== 'number' ||
      typeof parsed.exp !== 'number' ||
      typeof parsed.nonce !== 'string'
    ) {
      return { valid: false, reason: 'malformed' };
    }
    payload = parsed as AdminStepUpPayload;
  } catch {
    return { valid: false, reason: 'malformed' };
  }

  const nowSec = Math.floor((options.nowMs ?? Date.now()) / 1000);
  if (payload.exp <= nowSec) {
    return { valid: false, payload, reason: 'expired' };
  }

  const expectedActor = options.expectedActor?.trim().toLowerCase();
  if (
    expectedActor &&
    expectedActor !== 'admin-key' &&
    payload.actor !== 'admin-key' &&
    payload.actor !== expectedActor
  ) {
    return { valid: false, payload, reason: 'actor_mismatch' };
  }

  return { valid: true, payload };
}
