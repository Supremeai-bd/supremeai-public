// বাংলা মন্তব্য (#2114): credential ও authorization helpers — non-guest
// bearer extraction, guest-token minting, admin authorize (timing-safe),
// TOTP (RFC 6238) এবং Supabase header নীতি।
import { fetchWithTimeout, resolveUnifiedApiKey, resolveUpstreamOrigin } from './http';
import type { UpstreamSessionVerification } from './session';
import { verifyUpstreamSession } from './session';

export function extractNonGuestBearer(request: Request): string | null {
  const raw = (request.headers.get('Authorization') || '').trim();
  const bearer = raw.startsWith('Bearer ') ? raw.slice(7).trim() : '';
  if (!bearer || bearer.startsWith('tok_guest_') || bearer.startsWith('sk-supreme-guest')) {
    return null;
  }
  return bearer;
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const aBytes = enc.encode(a);
  const bBytes = enc.encode(b);
  if (aBytes.length !== bBytes.length || aBytes.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < aBytes.length; i++) {
    diff |= aBytes[i] ^ bBytes[i];
  }
  return diff === 0;
}

export async function mintOrExtractAuthHeaders(
  request: Request,
  upstreamOrigin: string,
  env?: Record<string, string | undefined>
): Promise<Record<string, string>> {
  const out: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  const auth = request.headers.get('Authorization');
  const key = request.headers.get('X-SupremeAI-Key');
  const cookie = request.headers.get('Cookie');

  if (auth) out['Authorization'] = auth;
  if (key) out['X-SupremeAI-Key'] = key;
  if (cookie) out['Cookie'] = cookie;

  if (!auth && !key) {
    const unifiedKey = resolveUnifiedApiKey(env);
    if (unifiedKey) {
      out['Authorization'] = `Bearer ${unifiedKey}`;
      out['X-SupremeAI-Key'] = unifiedKey;
      return out;
    }
    try {
      const guestRes = await fetchWithTimeout(
        `${upstreamOrigin}/api/v1/auth/guest`,
        {
          method: 'POST',
          headers: { Accept: 'application/json' },
        },
        4500
      );
      if (guestRes.ok) {
        const guestJson = (await guestRes.json().catch(() => null)) as {
          access_token?: string;
          token?: string;
        } | null;
        const token = guestJson?.access_token || guestJson?.token;
        if (token) {
          out['Authorization'] = `Bearer ${token}`;
          out['X-SupremeAI-Key'] = token;
        }
      }
    } catch (err: unknown) {
      console.warn(
        '[edge:auth] Guest token minting failed; proceeding unauthenticated:',
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  return out;
}

// --- WebCrypto RFC 6238 TOTP Helpers ---
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function generateEdgeBase32Secret(byteLength: number = 20): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function decodeBase32ToBytes(input: string): Uint8Array {
  const normalized = String(input || '')
    .toUpperCase()
    .replace(/[\s-]+/g, '')
    .replace(/=+$/, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (let i = 0; i < normalized.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(normalized[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(bytes);
}

export async function generateEdgeHotp(
  secretBytes: Uint8Array,
  counter: number,
  digits: number = 6
): Promise<string> {
  const msg = new Uint8Array(8);
  let rem = BigInt(counter);
  for (let i = 7; i >= 0; i--) {
    msg[i] = Number(rem & 0xffn);
    rem >>= 8n;
  }

  const keyMaterial = new Uint8Array(secretBytes);
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyMaterial,
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign']
  );
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, msg));
  const offset = sig[sig.length - 1] & 0x0f;
  const binary =
    ((sig[offset] & 0x7f) << 24) |
    ((sig[offset + 1] & 0xff) << 16) |
    ((sig[offset + 2] & 0xff) << 8) |
    (sig[offset + 3] & 0xff);
  return String(binary % 10 ** digits).padStart(digits, '0');
}

// বাংলা মন্তব্য: Edge রানটাইমে TOTP কোড রিপ্লে প্রতিরোধের জন্য ইন-মেমরি স্টেপ ট্র্যাকার
const edgeTotpReplayStepMap = new Map<string, number>();

export interface EdgeTotpVerificationResult {
  valid: boolean;
  matchedStep: number | null;
  reason?: 'invalid_format' | 'invalid_secret' | 'replayed_step' | 'invalid_code';
}

export function getEdgeTotpLastAcceptedStep(replayKey: string): number | null {
  const val = edgeTotpReplayStepMap.get(replayKey);
  return typeof val === 'number' ? val : null;
}

export function recordEdgeTotpAcceptedStep(replayKey: string, step: number): void {
  const prev = edgeTotpReplayStepMap.get(replayKey);
  if (typeof prev !== 'number' || step > prev) {
    edgeTotpReplayStepMap.set(replayKey, step);
  }
}

export function resetEdgeTotpReplayCache(): void {
  edgeTotpReplayStepMap.clear();
}

export async function verifyEdgeTotpTokenDetailed(
  base32Secret: string,
  code: string,
  windowSteps: number = 1,
  options?: { lastAcceptedStep?: number | null; replayKey?: string }
): Promise<EdgeTotpVerificationResult> {
  const cleanCode = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleanCode)) {
    return { valid: false, matchedStep: null, reason: 'invalid_format' };
  }
  const keyBytes = decodeBase32ToBytes(base32Secret);
  if (keyBytes.length === 0) {
    return { valid: false, matchedStep: null, reason: 'invalid_secret' };
  }
  const replayKey = options?.replayKey || base32Secret.trim().toUpperCase();
  const cachedStep = getEdgeTotpLastAcceptedStep(replayKey);
  const effectiveLastStep =
    typeof options?.lastAcceptedStep === 'number' && typeof cachedStep === 'number'
      ? Math.max(options.lastAcceptedStep, cachedStep)
      : typeof options?.lastAcceptedStep === 'number'
        ? options.lastAcceptedStep
        : cachedStep;

  const currentStep = Math.floor(Date.now() / 1000 / 30);
  for (let offset = -windowSteps; offset <= windowSteps; offset++) {
    const candidateStep = currentStep + offset;
    const candidate = await generateEdgeHotp(keyBytes, candidateStep, 6);
    if (candidate === cleanCode) {
      if (typeof effectiveLastStep === 'number' && candidateStep <= effectiveLastStep) {
        return { valid: false, matchedStep: candidateStep, reason: 'replayed_step' };
      }
      recordEdgeTotpAcceptedStep(replayKey, candidateStep);
      return { valid: true, matchedStep: candidateStep };
    }
  }
  return { valid: false, matchedStep: null, reason: 'invalid_code' };
}

export async function verifyEdgeTotpToken(
  base32Secret: string,
  code: string,
  windowSteps: number = 1,
  options?: { lastAcceptedStep?: number | null; replayKey?: string }
): Promise<boolean> {
  const result = await verifyEdgeTotpTokenDetailed(base32Secret, code, windowSteps, options);
  return result.valid;
}

export interface AdminAuthorization {
  /** কোনো টোকেন (X-Admin-Token বা Bearer) পাঠানো হয়েছে কিনা */
  hasToken: boolean;
  /** অ্যাডমিন হিসেবে যাচাই হয়েছে কিনা */
  isAdmin: boolean;
  /** Audit actor: verified session email, `admin-key`, or undefined when unknown. */
  actor?: string;
}

/**
 * বাংলা মন্তব্য: সব edge অ্যাডমিন রাউটের (admin, control-plane, mcp-tower) একটাই অ্যাডমিন-যাচাই।
 * আগে তিন জায়গায় আলাদা কপি ছিল — control-plane-এ ADMIN_PASSKEY বাদ পড়েছিল, আর mcp-tower-এ
 * কোনো যাচাইই ছিল না। এখন অ্যাডমিন হওয়ার দুটো পথ: (১) কনফিগার করা অ্যাডমিন কী/পাসকি
 * (timing-safe তুলনা), (২) আপস্ট্রিম গেটওয়েতে যাচাই হওয়া সেশন যার ইমেইল ADMIN_EMAIL(S)-এ আছে
 * বা role/permission 'admin'। ক্লায়েন্টের পাঠানো ইমেইল হেডার বা অস্বাক্ষরিত JWT কখনো বিশ্বাস করা হয় না।
 */
export async function authorizeAdminRequest(
  request: Request,
  env: Record<string, string | undefined> | undefined,
  upstreamOrigin: string = resolveUpstreamOrigin(env)
): Promise<AdminAuthorization> {
  const authHeader = (request.headers.get('Authorization') || '').trim();
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const adminToken = (request.headers.get('X-Admin-Token') || '').trim();
  const effectiveToken = adminToken || bearerToken;
  if (!effectiveToken) return { hasToken: false, isAdmin: false };

  const configuredKeys = [
    env?.ADMIN_KEY,
    env?.ADMIN_PASSKEY,
    env?.SUPREMEAI_ADMIN_KEY,
    env?.MCP_ADMIN_KEY,
    env?.SUPERADMIN_KEY,
  ]
    .filter(Boolean)
    .map((k) => String(k).trim())
    .filter(Boolean);
  if (configuredKeys.some((configured) => timingSafeEqualStrings(effectiveToken, configured))) {
    return { hasToken: true, isAdmin: true, actor: 'admin-key' };
  }

  const authorizedAdmins = [
    ...(env?.ADMIN_EMAIL ? [String(env.ADMIN_EMAIL)] : []),
    ...(env?.ADMIN_EMAILS ? String(env.ADMIN_EMAILS).split(',') : []),
  ]
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

  const session = await verifyUpstreamSession(request, upstreamOrigin).catch((err: unknown) => {
    console.warn(
      '[edge:admin-auth] Upstream session check failed:',
      err instanceof Error ? err.message : String(err)
    );
    return { valid: false, isGuest: false, unavailable: true } as UpstreamSessionVerification;
  });
  const isAdmin = Boolean(
    session.valid &&
    ((session.email && authorizedAdmins.includes(session.email.toLowerCase())) ||
      session.role === 'admin' ||
      (Array.isArray(session.permissions) && session.permissions.includes('admin')))
  );
  const actor = session.valid ? session.email || session.user_id || undefined : undefined;
  return { hasToken: true, isAdmin, actor };
}

/**
 * বাংলা মন্তব্য: নতুন Supabase অপ্রতিসম কী (`sb_secret_*` / `sb_publishable_*`) ব্যবহারের সময়
 * `Authorization: Bearer sb_*` পাঠালে PostgREST JWS ডিকোড এররে 401 দেয়; তাই কেবল লিগ্যাসি JWT কী-তেই
 * `Authorization: Bearer` যোগ করা হয়, এবং `sb_*` কী-তে শুধু `apikey` পাঠানো হয় (#333 / #1030)।
 */
export function isSupabaseOpaqueApiKey(key: string): boolean {
  const trimmed = key.trim();
  return trimmed.startsWith('sb_secret_') || trimmed.startsWith('sb_publishable_');
}

export function buildSupabaseEdgeHeaders(
  apiKey: string,
  extra?: Record<string, string>,
  explicitBearer?: string
): Record<string, string> {
  const cleanKey = apiKey.trim();
  const headers: Record<string, string> = {
    apikey: cleanKey,
    'Content-Type': 'application/json',
  };
  const bearerCandidate = (explicitBearer ?? cleanKey).trim();
  if (bearerCandidate && !isSupabaseOpaqueApiKey(bearerCandidate)) {
    headers.Authorization = `Bearer ${bearerCandidate}`;
  }
  if (extra) {
    Object.assign(headers, extra);
  }
  return headers;
}
