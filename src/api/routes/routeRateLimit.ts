/**
 * Hono-mounted রাউটগুলোর জন্য per-IP area rate limiter (একটাই কপি, W5)।
 *
 * কেন: `server.ts` L358-এর `routeRateLimit(60/120, {scope:'area'})` Express prefix
 * guard — Hono-তে সরানো path সেটা দেখে না (mount আগেই হয়), তাই প্রতিটি Hono admin
 * route-এর নিজের limiter থাকতে হয়। express-rate-limit নয় — CodeQL কে চেনানো
 * well-known library নয় বলে W4 home-relay-এর মতোই fixed-window hand-rolled;
 * `detect_new_duplicates` যেন clone না ধরায় তাই একটিমাত্র মডিউলে।
 */
import type { ApiContext } from '../app';

const rateHits = new Map<string, { count: number; resetAt: number }>();

export function resetRouteRateLimitForTests(): void {
  rateHits.clear();
}

function clientKey(c: ApiContext): string {
  const fwd = c.req.header('x-forwarded-for') || c.req.header('x-real-ip') || '';
  return fwd.split(',')[0].trim() || 'unknown';
}

/** সীমা ছাড়ালে 429; নাহলে `null`। key = area scope (IP-only); `scope` দিলে
 * সেই group-এর জন্য আলাদা bucket (W6: tool-access-এর নিজস্ব ১২০/মিনিট,
 * না দিলে incidents/control-plane-সহ সব Hono admin route একটাই counter-এ)। */
export function checkRouteRateLimit(
  c: ApiContext,
  { windowMs, max, scope }: { windowMs: number; max: number; scope?: string },
  now: () => number = Date.now
): globalThis.Response | null {
  const ip = clientKey(c);
  const key = scope ? `${scope}:${ip}` : ip;
  const ts = now();
  const hit = rateHits.get(key);
  if (!hit || hit.resetAt <= ts) {
    rateHits.set(key, { count: 1, resetAt: ts + windowMs });
    if (rateHits.size > 5_000) {
      for (const [k, v] of rateHits) if (v.resetAt <= ts) rateHits.delete(k);
    }
    return null;
  }
  hit.count += 1;
  if (hit.count > max) {
    return globalThis.Response.json(
      { success: false, error: 'Too many requests. Please wait a moment and retry.' },
      { status: 429 }
    );
  }
  return null;
}
