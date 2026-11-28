/**
 * বাংলা মন্তব্য: একীভূত Hono W3C WebAuthn Passkey রুট (`/api/auth/passkey/*`)।
 *
 * মূল সমস্যাগুলোর স্থায়ী সমাধান:
 * ১) আগে ব্রাউজার → Cloudflare → Render কোল্ড-স্টার্ট (৫–২৫ সেকেন্ড) ঘুরে `/register/options` আনত,
 *    ফলে Chrome-এর user-activation ও ফোকাস হারিয়ে `"The operation is not allowed at this time because
 *    the page does not have focus."` দেখাত, অথবা ইন-মেমরি চ্যালেঞ্জ মুছে গিয়ে ভেরিফাই ফেইল করত।
 * ২) এখন Cloudflare Edge ও Node উভয় রানটাইমেই স্ট্যাটলেস HMAC-SHA256 স্বাক্ষরিত চ্যালেঞ্জ, WebCrypto
 *    P-256 / RS256 অ্যাটাস্টেশন ও সিগনেচার যাচাই এবং সরাসরি Supabase `public.user_passkeys` টেবিল ব্যবহৃত হচ্ছে।
 */

import { Hono } from 'hono';
import {
  resolveUpstreamOrigin,
  timingSafeEqualStrings,
  verifyUpstreamSession,
} from '../../../functions/_lib/edgeHelpers';
import { resolveSupabaseAdmin } from '../../../functions/_lib/adminRealData';
import { readEnv, type ApiContext, type ApiDeps, type ApiEnv } from '../app';

export interface StoredPasskeyRow {
  credential_id: string;
  user_id: string;
  role: string;
  public_key_spki: string;
  counter: number;
  device_name: string;
  created_at: number;
  last_used_at: number;
  revoked: boolean;
}

const CHALLENGE_TTL_SEC = 300;
const P256_SPKI_PREFIX = new Uint8Array([
  0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01, 0x06, 0x08, 0x2a,
  0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00, 0x04,
]);

// টেস্ট বা আনলিঙ্কড লোকাল ডেভের জন্য বাউন্ডেড ফলব্যাক স্টোর (প্রোডাকশনে সবসময় Supabase `public.user_passkeys`)
const memoryPasskeys = new Map<string, StoredPasskeyRow>();
const MAX_MEMORY_PASSKEYS = 200;

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

function fromBase64Url(input: string): Uint8Array {
  let b64 = String(input || '')
    .trim()
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  while (b64.length % 4 !== 0) b64 += '=';
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function toBase64Standard(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function fromBase64Any(input: string): Uint8Array {
  return fromBase64Url(input);
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function resolveChallengeSecret(c: ApiContext): string {
  return (
    readEnv(c, 'SUPREMEAI_SESSION_SECRET') ||
    readEnv(c, 'JWT_SECRET') ||
    readEnv(c, 'SUPABASE_SERVICE_ROLE_KEY') ||
    readEnv(c, 'ADMIN_PASSKEY') ||
    'supremeai-passkey-dev-hmac-key-v1'
  );
}

async function hmacSha256(secret: string, message: string): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return new Uint8Array(sig);
}

async function sha256Bytes(data: Uint8Array | string): Promise<Uint8Array> {
  const raw = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const digest = await crypto.subtle.digest('SHA-256', toArrayBuffer(raw));
  return new Uint8Array(digest);
}

export async function mintStatelessChallenge(
  secret: string,
  purpose: 'reg' | 'auth',
  rpId: string,
  subjectKey: string,
  nowMs = Date.now()
): Promise<string> {
  const nonce = crypto.getRandomValues(new Uint8Array(16));
  const expSec = Math.floor(nowMs / 1000) + CHALLENGE_TTL_SEC;
  const header = new Uint8Array(20);
  header.set(nonce, 0);
  new DataView(header.buffer).setUint32(16, expSec, false);
  const headerB64 = toBase64Url(header);
  const mac = await hmacSha256(secret, `${purpose}|${rpId}|${subjectKey}|${headerB64}`);
  const full = new Uint8Array(52);
  full.set(header, 0);
  full.set(mac, 20);
  return toBase64Url(full);
}

export async function verifyStatelessChallenge(
  secret: string,
  challengeB64: string,
  purpose: 'reg' | 'auth',
  rpId: string,
  subjectKey: string,
  nowMs = Date.now()
): Promise<boolean> {
  try {
    const full = fromBase64Url(challengeB64);
    if (full.length !== 52) return false;
    const header = full.slice(0, 20);
    const mac = full.slice(20, 52);
    const expSec = new DataView(header.buffer, header.byteOffset, 20).getUint32(16, false);
    if (expSec < Math.floor(nowMs / 1000)) return false;
    const headerB64 = toBase64Url(header);
    const expected = await hmacSha256(secret, `${purpose}|${rpId}|${subjectKey}|${headerB64}`);
    return timingSafeEqualStrings(toBase64Url(mac), toBase64Url(expected));
  } catch {
    return false;
  }
}

/** Minimal CBOR reader sufficient to extract `authData` and COSE EC2 P-256 `(x, y)` coordinates. */
function decodeCborItem(buf: Uint8Array, offset = 0): { value: unknown; next: number } {
  if (offset >= buf.length) throw new Error('Unexpected end of CBOR payload.');
  const initial = buf[offset++];
  const major = initial >> 5;
  const info = initial & 0x1f;

  let length: number;
  if (info < 24) {
    length = info;
  } else if (info === 24) {
    length = buf[offset++];
  } else if (info === 25) {
    length = (buf[offset] << 8) | buf[offset + 1];
    offset += 2;
  } else if (info === 26) {
    length =
      buf[offset] * 0x1000000 +
      ((buf[offset + 1] << 16) | (buf[offset + 2] << 8) | buf[offset + 3]);
    offset += 4;
  } else {
    throw new Error('Unsupported CBOR integer width.');
  }

  switch (major) {
    case 0:
      return { value: length, next: offset };
    case 1:
      return { value: -1 - length, next: offset };
    case 2: {
      const slice = buf.slice(offset, offset + length);
      return { value: slice, next: offset + length };
    }
    case 3: {
      const text = new TextDecoder().decode(buf.slice(offset, offset + length));
      return { value: text, next: offset + length };
    }
    case 4: {
      const arr: unknown[] = [];
      let cur = offset;
      for (let i = 0; i < length; i++) {
        const decoded = decodeCborItem(buf, cur);
        arr.push(decoded.value);
        cur = decoded.next;
      }
      return { value: arr, next: cur };
    }
    case 5: {
      const map = new Map<unknown, unknown>();
      let cur = offset;
      for (let i = 0; i < length; i++) {
        const k = decodeCborItem(buf, cur);
        const v = decodeCborItem(buf, k.next);
        map.set(k.value, v.value);
        cur = v.next;
      }
      return { value: map, next: cur };
    }
    case 7:
      if (info === 20) return { value: false, next: offset };
      if (info === 21) return { value: true, next: offset };
      if (info === 22) return { value: null, next: offset };
      return { value: length, next: offset };
    default:
      throw new Error('Unsupported CBOR major type.');
  }
}

function parseAttestationAuthData(attestationBytes: Uint8Array): {
  rpIdHash: Uint8Array;
  flags: number;
  counter: number;
  credentialId: string;
  spkiFromCose: Uint8Array | null;
} {
  const root = decodeCborItem(attestationBytes, 0).value;
  if (!(root instanceof Map)) throw new Error('Invalid attestationObject CBOR map.');
  const authData = root.get('authData');
  if (!(authData instanceof Uint8Array) || authData.length < 55) {
    throw new Error('Invalid authenticatorData in attestation.');
  }

  const rpIdHash = authData.slice(0, 32);
  const flags = authData[32];
  const counter = new DataView(authData.buffer, authData.byteOffset + 33, 4).getUint32(0, false);
  if ((flags & 0x40) === 0) {
    throw new Error('Attested credential data flag missing.');
  }

  const credIdLen = (authData[53] << 8) | authData[54];
  const credEnd = 55 + credIdLen;
  if (authData.length < credEnd) throw new Error('Truncated credentialId in authData.');
  const credentialId = toBase64Url(authData.slice(55, credEnd));

  let spkiFromCose: Uint8Array | null = null;
  try {
    const cose = decodeCborItem(authData, credEnd).value;
    if (cose instanceof Map) {
      const kty = cose.get(1);
      const x = cose.get(-2);
      const y = cose.get(-3);
      if (kty === 2 && x instanceof Uint8Array && y instanceof Uint8Array && x.length === 32 && y.length === 32) {
        spkiFromCose = new Uint8Array(P256_SPKI_PREFIX.length + 64);
        spkiFromCose.set(P256_SPKI_PREFIX, 0);
        spkiFromCose.set(x, P256_SPKI_PREFIX.length);
        spkiFromCose.set(y, P256_SPKI_PREFIX.length + 32);
      }
    }
  } catch {
    spkiFromCose = null;
  }

  return { rpIdHash, flags, counter, credentialId, spkiFromCose };
}

/** Converts ASN.1 DER ECDSA signature to 64-byte IEEE P1363 `(r || s)` for WebCrypto `ECDSA`. */
export function derEcdsaToP1363(sig: Uint8Array): Uint8Array {
  if (sig.length === 64) return sig;
  if (sig[0] !== 0x30 || sig.length < 8) throw new Error('Invalid DER ECDSA signature.');
  let offset = 2;
  if (sig[1] & 0x80) offset += sig[1] & 0x7f;
  if (sig[offset++] !== 0x02) throw new Error('Expected DER INTEGER r.');
  const rLen = sig[offset++];
  let r = sig.slice(offset, offset + rLen);
  offset += rLen;
  if (sig[offset++] !== 0x02) throw new Error('Expected DER INTEGER s.');
  const sLen = sig[offset++];
  let s = sig.slice(offset, offset + sLen);

  while (r.length > 32 && r[0] === 0x00) r = r.slice(1);
  while (s.length > 32 && s[0] === 0x00) s = s.slice(1);
  if (r.length > 32 || s.length > 32) throw new Error('ECDSA P-256 coordinate overflow.');

  const out = new Uint8Array(64);
  out.set(r, 32 - r.length);
  out.set(s, 64 - s.length);
  return out;
}

async function verifyAssertionSignature(
  spkiBase64: string,
  signedBytes: Uint8Array,
  signatureBytes: Uint8Array
): Promise<boolean> {
  const spki = fromBase64Any(spkiBase64);
  try {
    const ecKey = await crypto.subtle.importKey(
      'spki',
      toArrayBuffer(spki),
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    );
    const p1363 = derEcdsaToP1363(signatureBytes);
    return await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      ecKey,
      toArrayBuffer(p1363),
      toArrayBuffer(signedBytes)
    );
  } catch {
    try {
      const rsaKey = await crypto.subtle.importKey(
        'spki',
        toArrayBuffer(spki),
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify']
      );
      return await crypto.subtle.verify(
        'RSASSA-PKCS1-v1_5',
        rsaKey,
        toArrayBuffer(signatureBytes),
        toArrayBuffer(signedBytes)
      );
    } catch {
      return false;
    }
  }
}

async function resolveCallerIdentity(
  c: ApiContext,
  deps: ApiDeps
): Promise<{ ok: true; userId: string; email: string; role: string } | { ok: false; status: number; error: string }> {
  if (deps.resolveWebCallerEmail) {
    const localEmail = await deps.resolveWebCallerEmail(c.req.raw).catch(() => null);
    if (localEmail) {
      return { ok: true, userId: localEmail.toLowerCase(), email: localEmail.toLowerCase(), role: 'user' };
    }
  }
  const upstream = resolveUpstreamOrigin(c.env);
  const session = await verifyUpstreamSession(c.req.raw, upstream);
  if (session.unavailable) {
    return { ok: false, status: 503, error: 'Authentication service is temporarily unavailable. Please retry.' };
  }
  if (!session.valid || session.isGuest) {
    return { ok: false, status: 401, error: 'Your session expired. Sign in again to manage passkeys.' };
  }
  const email = String(session.email || '').trim().toLowerCase();
  const userId = String(session.user_id || email || '').trim();
  if (!userId) {
    return { ok: false, status: 401, error: 'Unable to determine account identity for passkey.' };
  }
  return {
    ok: true,
    userId,
    email: email || userId,
    role: session.role || 'user',
  };
}

async function listStoredPasskeysForOwner(
  env: Record<string, string | undefined> | undefined,
  ownerKeys: string[],
  fetchImpl: typeof fetch
): Promise<StoredPasskeyRow[]> {
  const uniqueKeys = [...new Set(ownerKeys.map((k) => k.trim()).filter(Boolean))];
  const cfg = resolveSupabaseAdmin(env);
  if (!cfg) {
    return [...memoryPasskeys.values()].filter(
      (row) => !row.revoked && (uniqueKeys.length === 0 || uniqueKeys.includes(row.user_id))
    );
  }
  if (uniqueKeys.length === 0) return [];
  const inFilter = uniqueKeys.map((k) => `"${k.replace(/"/g, '')}"`).join(',');
  const res = await fetchImpl(
    `${cfg.url}/rest/v1/user_passkeys?select=credential_id,user_id,role,public_key_spki,counter,device_name,created_at,last_used_at,revoked&revoked=eq.false&user_id=in.(${encodeURIComponent(inFilter)})&order=created_at.desc`,
    {
      headers: {
        apikey: cfg.key,
        Authorization: `Bearer ${cfg.key}`,
        Accept: 'application/json',
      },
    }
  );
  if (!res.ok) return [];
  const data = await res.json().catch(() => []);
  return Array.isArray(data) ? (data as StoredPasskeyRow[]) : [];
}

async function getStoredPasskeyByCredentialId(
  env: Record<string, string | undefined> | undefined,
  credentialId: string,
  fetchImpl: typeof fetch
): Promise<StoredPasskeyRow | null> {
  const cfg = resolveSupabaseAdmin(env);
  if (!cfg) {
    const row = memoryPasskeys.get(credentialId);
    return row && !row.revoked ? row : null;
  }
  const res = await fetchImpl(
    `${cfg.url}/rest/v1/user_passkeys?select=credential_id,user_id,role,public_key_spki,counter,device_name,created_at,last_used_at,revoked&credential_id=eq.${encodeURIComponent(credentialId)}&revoked=eq.false&limit=1`,
    {
      headers: {
        apikey: cfg.key,
        Authorization: `Bearer ${cfg.key}`,
        Accept: 'application/json',
      },
    }
  );
  if (!res.ok) return null;
  const rows = await res.json().catch(() => []);
  return Array.isArray(rows) && rows[0] ? (rows[0] as StoredPasskeyRow) : null;
}

async function savePasskeyRow(
  env: Record<string, string | undefined> | undefined,
  row: StoredPasskeyRow,
  fetchImpl: typeof fetch
): Promise<boolean> {
  const cfg = resolveSupabaseAdmin(env);
  if (!cfg) {
    memoryPasskeys.set(row.credential_id, row);
    while (memoryPasskeys.size > MAX_MEMORY_PASSKEYS) {
      const oldest = memoryPasskeys.keys().next().value;
      if (oldest === undefined) break;
      memoryPasskeys.delete(oldest);
    }
    return true;
  }
  const res = await fetchImpl(`${cfg.url}/rest/v1/user_passkeys?on_conflict=credential_id`, {
    method: 'POST',
    headers: {
      apikey: cfg.key,
      Authorization: `Bearer ${cfg.key}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=representation',
    },
    body: JSON.stringify(row),
  });
  return res.ok;
}

function toDeviceDto(row: StoredPasskeyRow) {
  return {
    credential_id: row.credential_id,
    user_id: row.user_id,
    role: row.role || 'user',
    device_name: row.device_name || 'Biometric Passkey',
    created_at: row.created_at ? new Date(row.created_at * 1000).toISOString() : undefined,
    last_used_at: row.last_used_at ? new Date(row.last_used_at * 1000).toISOString() : undefined,
  };
}

export function createPasskeyRoutes(deps: ApiDeps = {}): Hono<ApiEnv> {
  const routes = new Hono<ApiEnv>();
  const fetchImpl = deps.fetch ?? fetch;
  const nowFn = deps.now ?? Date.now;

  routes.post('/api/auth/passkey/register/options', async (c) => {
    const caller = await resolveCallerIdentity(c, deps);
    if (!caller.ok) {
      return c.json({ detail: caller.error, error: caller.error }, caller.status as 401 | 503);
    }

    const body = (await c.req.json().catch(() => ({}))) as {
      email?: string;
      display_name?: string;
    };
    const reqUrl = new URL(c.req.url);
    const rpId = reqUrl.hostname;
    const secret = resolveChallengeSecret(c);
    const challenge = await mintStatelessChallenge(secret, 'reg', rpId, caller.userId, nowFn());

    const existing = await listStoredPasskeysForOwner(
      c.env,
      [caller.userId, caller.email],
      fetchImpl
    );
    const userHandleBytes = new TextEncoder().encode(caller.userId.slice(0, 64));

    return c.json(
      {
        challenge,
        rp: {
          name: 'SupremeAI Studio',
          id: rpId,
        },
        user: {
          id: toBase64Url(userHandleBytes),
          name: caller.email || body.email || caller.userId,
          displayName: String(body.display_name || caller.email.split('@')[0] || 'SupremeAI User').slice(
            0,
            64
          ),
        },
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 }, // ES256 (Windows Hello / Touch ID / Face ID / Android)
          { type: 'public-key', alg: -257 }, // RS256 (Windows TPM fallback)
        ],
        timeout: 60000,
        attestation: 'none',
        authenticatorSelection: {
          residentKey: 'preferred',
          userVerification: 'preferred',
        },
        excludeCredentials: existing.map((d) => ({
          id: d.credential_id,
          type: 'public-key',
        })),
      },
      200,
      { 'Cache-Control': 'no-store' }
    );
  });

  routes.post('/api/auth/passkey/register/verify', async (c) => {
    const caller = await resolveCallerIdentity(c, deps);
    if (!caller.ok) {
      return c.json({ detail: caller.error, error: caller.error }, caller.status as 401 | 503);
    }

    const body = (await c.req.json().catch(() => null)) as {
      id?: string;
      clientDataJSON?: string;
      attestationObject?: string;
      publicKey?: string;
      device_name?: string;
    } | null;

    if (!body?.clientDataJSON || !body?.attestationObject) {
      return c.json({ detail: 'Missing WebAuthn attestation payload.' }, 400);
    }

    const reqUrl = new URL(c.req.url);
    const rpId = reqUrl.hostname;
    const secret = resolveChallengeSecret(c);

    let clientData: { type?: string; challenge?: string; origin?: string };
    try {
      clientData = JSON.parse(new TextDecoder().decode(fromBase64Url(body.clientDataJSON)));
    } catch {
      return c.json({ detail: 'Malformed clientDataJSON.' }, 400);
    }

    if (clientData.type !== 'webauthn.create' || !clientData.challenge || !clientData.origin) {
      return c.json({ detail: 'Invalid WebAuthn ceremony type.' }, 400);
    }

    let originHost: string;
    try {
      originHost = new URL(clientData.origin).hostname;
    } catch {
      return c.json({ detail: 'Invalid WebAuthn origin.' }, 400);
    }
    if (originHost !== rpId && !(originHost.endsWith(`.${rpId}`))) {
      return c.json({ detail: `Origin mismatch (${originHost} vs ${rpId}).` }, 400);
    }

    const validChallenge = await verifyStatelessChallenge(
      secret,
      clientData.challenge,
      'reg',
      rpId,
      caller.userId,
      nowFn()
    );
    if (!validChallenge) {
      return c.json({ detail: 'Invalid or expired passkey challenge.' }, 400);
    }

    let parsedAtt: ReturnType<typeof parseAttestationAuthData>;
    try {
      parsedAtt = parseAttestationAuthData(fromBase64Url(body.attestationObject));
    } catch (err) {
      return c.json(
        { detail: err instanceof Error ? err.message : 'Invalid attestationObject.' },
        400
      );
    }

    const expectedRpHash = await sha256Bytes(rpId);
    if (!timingSafeEqualStrings(toBase64Url(parsedAtt.rpIdHash), toBase64Url(expectedRpHash))) {
      return c.json({ detail: 'RP ID hash mismatch in authenticatorData.' }, 400);
    }
    if ((parsedAtt.flags & 0x01) === 0) {
      return c.json({ detail: 'User presence check failed.' }, 400);
    }

    let spkiBase64 = '';
    if (body.publicKey) {
      const candidateSpki = fromBase64Any(body.publicKey);
      spkiBase64 = toBase64Standard(candidateSpki);
    } else if (parsedAtt.spkiFromCose) {
      spkiBase64 = toBase64Standard(parsedAtt.spkiFromCose);
    }
    if (!spkiBase64) {
      return c.json({ detail: 'Unsupported public key algorithm (expected ES256 or RS256).' }, 400);
    }

    const nowSec = nowFn() / 1000;
    const row: StoredPasskeyRow = {
      credential_id: parsedAtt.credentialId,
      user_id: caller.userId,
      role: caller.role,
      public_key_spki: spkiBase64,
      counter: parsedAtt.counter,
      device_name: String(body.device_name || 'Biometric Passkey').trim().slice(0, 80),
      created_at: nowSec,
      last_used_at: nowSec,
      revoked: false,
    };

    const saved = await savePasskeyRow(c.env, row, fetchImpl);
    if (!saved) {
      return c.json({ detail: 'Could not persist passkey in database.' }, 502);
    }

    return c.json(
      {
        status: 'success',
        passkey: toDeviceDto(row),
      },
      200,
      { 'Cache-Control': 'no-store' }
    );
  });

  routes.get('/api/auth/passkey/devices', async (c) => {
    const caller = await resolveCallerIdentity(c, deps);
    if (!caller.ok) {
      return c.json({ detail: caller.error, error: caller.error }, caller.status as 401 | 503);
    }
    const rows = await listStoredPasskeysForOwner(
      c.env,
      [caller.userId, caller.email],
      fetchImpl
    );
    return c.json({ devices: rows.map(toDeviceDto) }, 200, { 'Cache-Control': 'no-store' });
  });

  routes.delete('/api/auth/passkey/devices/:credentialId', async (c) => {
    const caller = await resolveCallerIdentity(c, deps);
    if (!caller.ok) {
      return c.json({ detail: caller.error, error: caller.error }, caller.status as 401 | 503);
    }
    const credentialId = c.req.param('credentialId');
    if (!/^[A-Za-z0-9_-]{1,256}$/.test(credentialId)) {
      return c.json({ detail: 'Invalid credential identifier.' }, 400);
    }

    const cfg = resolveSupabaseAdmin(c.env);
    if (!cfg) {
      const existing = memoryPasskeys.get(credentialId);
      if (!existing || (existing.user_id !== caller.userId && existing.user_id !== caller.email)) {
        return c.json({ detail: 'Passkey not found.' }, 404);
      }
      existing.revoked = true;
      return c.json({ status: 'revoked', credential_id: credentialId }, 200);
    }

    const inOwners = [caller.userId, caller.email]
      .filter(Boolean)
      .map((k) => `"${k.replace(/"/g, '')}"`)
      .join(',');
    const res = await fetchImpl(
      `${cfg.url}/rest/v1/user_passkeys?credential_id=eq.${encodeURIComponent(credentialId)}&user_id=in.(${encodeURIComponent(inOwners)})`,
      {
        method: 'PATCH',
        headers: {
          apikey: cfg.key,
          Authorization: `Bearer ${cfg.key}`,
          'Content-Type': 'application/json',
          Prefer: 'return=representation',
        },
        body: JSON.stringify({ revoked: true }),
      }
    );
    if (!res.ok) {
      return c.json({ detail: 'Failed to revoke passkey.' }, 502);
    }
    return c.json({ status: 'revoked', credential_id: credentialId }, 200);
  });

  routes.post('/api/auth/passkey/login/options', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { email?: string | null };
    const reqUrl = new URL(c.req.url);
    const rpId = reqUrl.hostname;
    const secret = resolveChallengeSecret(c);
    const challenge = await mintStatelessChallenge(secret, 'auth', rpId, '*', nowFn());

    let allowCredentials: Array<{ id: string; type: 'public-key' }> | undefined;
    const cleanEmail = String(body?.email || '').trim().toLowerCase();
    if (cleanEmail) {
      const cfg = resolveSupabaseAdmin(c.env);
      let ownerIds = [cleanEmail];
      if (cfg) {
        try {
          const userRes = await fetchImpl(
            `${cfg.url}/rest/v1/users?select=id&email=eq.${encodeURIComponent(cleanEmail)}&limit=1`,
            {
              headers: {
                apikey: cfg.key,
                Authorization: `Bearer ${cfg.key}`,
                Accept: 'application/json',
              },
            }
          );
          if (userRes.ok) {
            const uRows = (await userRes.json().catch(() => [])) as Array<{ id?: string }>;
            if (uRows[0]?.id) ownerIds = [uRows[0].id, cleanEmail];
          }
        } catch {
          // Proceed with email lookup
        }
      }
      const matched = await listStoredPasskeysForOwner(c.env, ownerIds, fetchImpl);
      if (matched.length > 0) {
        allowCredentials = matched.map((d) => ({ id: d.credential_id, type: 'public-key' }));
      }
    }

    return c.json(
      {
        challenge,
        rpId,
        timeout: 60000,
        userVerification: 'preferred',
        ...(allowCredentials ? { allowCredentials } : {}),
      },
      200,
      { 'Cache-Control': 'no-store' }
    );
  });

  routes.post('/api/auth/passkey/login/verify', async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      id?: string;
      rawId?: string;
      response?: {
        clientDataJSON?: string;
        authenticatorData?: string;
        signature?: string;
      };
    } | null;

    const credentialId = String(body?.rawId || body?.id || '').trim();
    if (
      !credentialId ||
      !body?.response?.clientDataJSON ||
      !body?.response?.authenticatorData ||
      !body?.response?.signature
    ) {
      return c.json({ detail: 'Missing WebAuthn assertion fields.' }, 400);
    }

    const reqUrl = new URL(c.req.url);
    const rpId = reqUrl.hostname;
    const secret = resolveChallengeSecret(c);

    const stored = await getStoredPasskeyByCredentialId(c.env, credentialId, fetchImpl);
    if (!stored) {
      return c.json({ detail: 'Passkey is not registered or has been revoked.' }, 401);
    }

    const clientDataRaw = fromBase64Url(body.response.clientDataJSON);
    let clientData: { type?: string; challenge?: string; origin?: string };
    try {
      clientData = JSON.parse(new TextDecoder().decode(clientDataRaw));
    } catch {
      return c.json({ detail: 'Malformed clientDataJSON.' }, 400);
    }
    if (clientData.type !== 'webauthn.get' || !clientData.challenge || !clientData.origin) {
      return c.json({ detail: 'Invalid WebAuthn assertion type.' }, 400);
    }

    let originHost: string;
    try {
      originHost = new URL(clientData.origin).hostname;
    } catch {
      return c.json({ detail: 'Invalid WebAuthn origin.' }, 400);
    }
    if (originHost !== rpId && !originHost.endsWith(`.${rpId}`)) {
      return c.json({ detail: 'Origin mismatch.' }, 400);
    }

    const validChallenge = await verifyStatelessChallenge(
      secret,
      clientData.challenge,
      'auth',
      rpId,
      '*',
      nowFn()
    );
    if (!validChallenge) {
      return c.json({ detail: 'Invalid or expired passkey login challenge.' }, 401);
    }

    const authData = fromBase64Url(body.response.authenticatorData);
    if (authData.length < 37) {
      return c.json({ detail: 'Truncated authenticatorData.' }, 400);
    }
    const expectedRpHash = await sha256Bytes(rpId);
    if (!timingSafeEqualStrings(toBase64Url(authData.slice(0, 32)), toBase64Url(expectedRpHash))) {
      return c.json({ detail: 'RP ID hash mismatch.' }, 401);
    }
    if ((authData[32] & 0x01) === 0) {
      return c.json({ detail: 'User presence flag missing.' }, 401);
    }
    const newCounter = new DataView(authData.buffer, authData.byteOffset + 33, 4).getUint32(
      0,
      false
    );
    if (stored.counter > 0 && newCounter > 0 && newCounter <= stored.counter) {
      return c.json({ detail: 'Passkey clone/replay counter violation.' }, 401);
    }

    const clientHash = await sha256Bytes(clientDataRaw);
    const signedData = new Uint8Array(authData.length + clientHash.length);
    signedData.set(authData, 0);
    signedData.set(clientHash, authData.length);

    const sigOk = await verifyAssertionSignature(
      stored.public_key_spki,
      signedData,
      fromBase64Url(body.response.signature)
    );
    if (!sigOk) {
      return c.json({ detail: 'Passkey cryptographic signature verification failed.' }, 401);
    }

    const updatedRow: StoredPasskeyRow = {
      ...stored,
      counter: Math.max(stored.counter, newCounter),
      last_used_at: nowFn() / 1000,
    };
    await savePasskeyRow(c.env, updatedRow, fetchImpl);

    // HMAC-signed WebAuthn session JWT (HS256)
    const nowSec = Math.floor(nowFn() / 1000);
    const jwtHeader = toBase64Url(new TextEncoder().encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
    const jwtPayload = toBase64Url(
      new TextEncoder().encode(
        JSON.stringify({
          sub: stored.user_id,
          user_id: stored.user_id,
          role: stored.role || 'user',
          amr: ['webauthn'],
          iat: nowSec,
          exp: nowSec + 86400 * 7,
        })
      )
    );
    const jwtSig = toBase64Url(await hmacSha256(secret, `${jwtHeader}.${jwtPayload}`));

    return c.json(
      {
        status: 'success',
        access_token: `${jwtHeader}.${jwtPayload}.${jwtSig}`,
        user_id: stored.user_id,
        role: stored.role || 'user',
        device_name: stored.device_name,
      },
      200,
      { 'Cache-Control': 'no-store' }
    );
  });

  routes.all('/api/auth/passkey/*', (c) =>
    c.json({ detail: 'Method not allowed.' }, 405, {
      Allow: 'GET, POST, DELETE, OPTIONS',
    })
  );

  return routes;
}
