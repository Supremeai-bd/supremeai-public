/**
 * বাংলা মন্তব্য: VSIX → গেটওয়ে অথেনটিকেশন (P0: VSIX 401 ফিক্স)।
 *
 * আগে API key না থাকলে এক্সটেনশন `X-SupremeAI-Key: guest` আক্ষরিক স্ট্রিং পাঠাত।
 * গেটওয়ে (auth_verification.py) এখন আর কোনো ক্লায়েন্ট-দেওয়া "guest" টোকেনে
 * অ্যাক্সেস দেয় না — শুধু সার্ভারের সাইন করা, স্বল্পমেয়াদি guest টোকেন
 * (POST /api/v1/auth/guest) গ্রহণযোগ্য। তাই প্রতিটা VSIX চ্যাট 401 পেত।
 *
 * এখন:
 *  - নিজের key থাকলে সেটাই Bearer হিসেবে যায়।
 *  - না থাকলে গেটওয়ে থেকে সাইন করা guest টোকেন এনে ক্যাশ করা হয় (মেয়াদের আগে নবায়ন)।
 *  - 401 এলে guest টোকেন একবার নতুন করে আবার চেষ্টা; নিজের key বাতিল হলে guest দিয়ে
 *    চালিয়ে যায় আর `onUserKeyRejected` দিয়ে একবার জানায় — ব্যবহারকারীর কাজ থামে না।
 *
 * vscode মডিউল ইমপোর্ট নেই, তাই tsx দিয়ে সরাসরি টেস্ট করা যায়।
 */

import { warnVsix } from './diagLog';

export interface GatewayAuthOptions {
  gatewayUrl: string;
  apiKey?: string | null;
  /** Called (at most once per process) when a configured key is rejected with 401. */
  onUserKeyRejected?: (status: number) => void;
  fetchImpl?: typeof fetch;
}

interface CachedGuestToken {
  base: string;
  token: string;
  expiresAt: number;
}

const GUEST_ENDPOINT = '/api/v1/auth/guest';
const REFRESH_MARGIN_MS = 60_000;
let cachedGuest: CachedGuestToken | null = null;
let inFlight: Promise<string | null> | null = null;
let userKeyWarned = false;

const cleanBase = (url: string) => (url || '').trim().replace(/\/+$/, '');

/** A configured key that is really just a guest placeholder is treated as "no key". */
export function normalizeUserKey(apiKey?: string | null): string | null {
  const tok = (apiKey || '').trim();
  if (!tok) return null;
  const lower = tok.toLowerCase();
  if (lower === 'guest' || lower === 'demo' || lower === 'public-guest') return null;
  if (tok.startsWith('tok_guest_') || tok.startsWith('sk-supreme-guest')) return null;
  return tok;
}

export function resetGatewayAuthCache(): void {
  cachedGuest = null;
  inFlight = null;
  userKeyWarned = false;
}

export async function getGuestToken(
  gatewayUrl: string,
  opts: { forceRefresh?: boolean; fetchImpl?: typeof fetch } = {}
): Promise<string | null> {
  const base = cleanBase(gatewayUrl);
  const doFetch = opts.fetchImpl || fetch;
  if (
    !opts.forceRefresh &&
    cachedGuest &&
    cachedGuest.base === base &&
    cachedGuest.expiresAt - REFRESH_MARGIN_MS > Date.now()
  ) {
    return cachedGuest.token;
  }
  if (!opts.forceRefresh && inFlight) return inFlight;

  const request = (async (): Promise<string | null> => {
    try {
      const res = await doFetch(base + GUEST_ENDPOINT, {
        method: 'POST',
        headers: { Accept: 'application/json', 'X-SupremeAI-Platform': 'vsix' },
      });
      if (!res.ok) return null;
      const data = (await res.json().catch(() => null)) as {
        access_token?: unknown;
        token?: unknown;
        expires_in?: unknown;
      } | null;
      const raw =
        typeof data?.access_token === 'string'
          ? data.access_token
          : typeof data?.token === 'string'
            ? data.token
            : '';
      const token = raw.trim();
      if (!token) return null;
      const ttlSeconds = Math.max(60, Number(data?.expires_in) || 3600);
      cachedGuest = { base, token, expiresAt: Date.now() + ttlSeconds * 1000 };
      return token;
    } catch (err: unknown) {
      warnVsix('gateway-auth', `Guest token minting failed against ${base}`, err);
      return null;
    } finally {
      inFlight = null;
    }
  })();
  inFlight = request;
  return request;
}

function authHeaders(token: string | null): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}`, 'X-SupremeAI-Key': token } : {};
}

/**
 * fetch() against the gateway with working auth. Never sends the literal "guest".
 * Retries once on 401 (fresh guest token, or guest fallback when the user key is rejected).
 */
export async function gatewayFetch(
  path: string,
  init: RequestInit & { headers?: Record<string, string> },
  opts: GatewayAuthOptions
): Promise<Response> {
  const base = cleanBase(opts.gatewayUrl);
  const doFetch = opts.fetchImpl || fetch;
  const url = /^https?:\/\//i.test(path) ? path : base + (path.startsWith('/') ? path : `/${path}`);
  const userKey = normalizeUserKey(opts.apiKey);

  const send = (token: string | null) =>
    doFetch(url, {
      ...init,
      headers: {
        ...(init.headers || {}),
        'X-SupremeAI-Platform': 'vsix',
        ...authHeaders(token),
      },
    });

  const firstToken = userKey || (await getGuestToken(base, { fetchImpl: doFetch }));
  let res = await send(firstToken);

  if (res.status === 401) {
    if (userKey) {
      if (!userKeyWarned) {
        userKeyWarned = true;
        opts.onUserKeyRejected?.(res.status);
      }
      const guest = await getGuestToken(base, { fetchImpl: doFetch });
      res = guest ? await send(guest) : res;
    } else {
      const fresh = await getGuestToken(base, { forceRefresh: true, fetchImpl: doFetch });
      res = fresh && fresh !== firstToken ? await send(fresh) : res;
    }
  }

  // বাংলা মন্তব্য: স্ট্যাটিক ফ্রন্টএন্ড প্রক্সিতে `/v1/chat/completions` থেকে 405 বা 404 এলে স্বয়ংক্রিয়ভাবে `/api/chat` ফলব্যাক ব্যবহৃত হয়
  if (
    (res.status === 405 || res.status === 404) &&
    (path === '/v1/chat/completions' || path === 'v1/chat/completions') &&
    typeof init.body === 'string'
  ) {
    try {
      const parsedBody = JSON.parse(init.body) as Record<string, unknown>;
      const fallbackToken = userKey || firstToken;
      const apiChatRes = await doFetch(`${base}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-SupremeAI-Platform': 'vsix',
          ...authHeaders(fallbackToken),
        },
        body: JSON.stringify({
          model: parsedBody.model || 'supreme-spark',
          messages: parsedBody.messages || [],
          ...(typeof parsedBody.temperature === 'number'
            ? { temperature: parsedBody.temperature }
            : {}),
          ...(typeof parsedBody.max_tokens === 'number'
            ? { max_tokens: parsedBody.max_tokens }
            : {}),
        }),
      });
      if (apiChatRes.ok) {
        const chatJson = (await apiChatRes.json().catch(() => null)) as {
          text?: unknown;
          reply?: unknown;
          choices?: unknown;
        } | null;
        if (Array.isArray(chatJson?.choices)) {
          return new Response(JSON.stringify(chatJson), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        const replyText =
          typeof chatJson?.text === 'string'
            ? chatJson.text
            : typeof chatJson?.reply === 'string'
              ? chatJson.reply
              : null;
        if (replyText !== null) {
          return new Response(
            JSON.stringify({
              choices: [{ index: 0, message: { role: 'assistant', content: replyText } }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
      }
    } catch (err: unknown) {
      warnVsix('gateway-auth', 'Fallback to /api/chat failed', err);
    }
  }

  return res;
}
