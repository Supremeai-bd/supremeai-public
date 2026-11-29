/**
 * Edge-gateway relay — W1a (mirror-decommission, Issue #996 P1.1 ধাপ ২)।
 *
 * কী করে: কাট-ওভার হওয়া রুটের আগমনকে প্রাইভেট এজ গেটওয়েকে (`supremeai-core-edge`
 * worker) পৌঁছে দেয় — সেখানেই ওই রুটের লজিকের একমাত্র কপি (SSOT) বাস করে।
 * পাবলিক সাইডে আর কোনো রুট-লজিক রাখা হয় না; এই ফাইল শুধু বাহন।
 *
 * টার্গেট নির্বাচন (progressive cutover):
 *   1. `SUPREMEAI_EDGE_GATEWAY_URL` সেট থাকলে → প্রাইভেট এজ গেটওয়ে (`supremeai-core-edge`);
 *   2. না থাকলে → fail-closed 503 (বা রুটভেদে লোকাল ফলব্যাক) — পুরনো core API origin-এ
 *      কখনোই relay করা হয় না (স্টাব উত্তর ও Node self-loop ঠেকাতে)।
 *
 * নিয়ম: হ্যান্ডলার `process.env` সরাসরি পড়বে না — `readEnv(c, KEY)` কনভেনশন;
 * hop-by-hop হেডার দুই দিকেই ফেলে দেওয়া হয়; body বাফার করে পাঠানো হয় (এই
 * রুটগুলোতে SSE নেই — স্ট্রিমিং রিলে দরকার হলে আলাদা প্রমাণসহ যোগ হবে)।
 */

import { Hono } from 'hono';
import type { ApiContext, ApiDeps, ApiEnv } from './app';

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'transfer-encoding',
  'upgrade',
  'te',
  'trailer',
  'host',
  'content-length',
]);

export function isEdgeGatewayConfigured(c: ApiContext): boolean {
  return Boolean((c.env?.SUPREMEAI_EDGE_GATEWAY_URL || '').trim());
}

function relayTarget(c: ApiContext): string {
  return (c.env?.SUPREMEAI_EDGE_GATEWAY_URL || '').trim().replace(/\/+$/, '');
}

function copyHeaders(source: Headers): Headers {
  const out = new Headers();
  source.forEach((value, key) => {
    if (!HOP_BY_HOP.has(key.toLowerCase())) out.set(key, value);
  });
  return out;
}

export async function relayToEdgeGateway(
  c: ApiContext,
  deps: { fetch?: typeof fetch } = {}
): Promise<Response> {
  const origin = relayTarget(c);
  if (!origin) {
    return c.json({ error: 'SUPREMEAI_EDGE_GATEWAY_URL is not configured.' }, 503);
  }

  const incoming = new URL(c.req.url);
  const target = `${origin}${incoming.pathname}${incoming.search}`;
  const send = deps.fetch ?? fetch;

  let upstream: Response;
  try {
    upstream = await send(target, {
      method: c.req.method,
      headers: copyHeaders(c.req.raw.headers),
      body:
        c.req.method === 'GET' || c.req.method === 'HEAD' ? undefined : await c.req.arrayBuffer(),
    });
  } catch {
    return c.json({ error: 'Edge gateway unreachable.' }, 502);
  }

  const upstreamBody = await upstream.arrayBuffer();
  // 204/205/304-এ Response body থাকা বৈধ নয় — null বাধ্যতামূলক (204 সিঙ্ক রুটে এটাই মূল প্রতিদান)।
  const bodyless = upstream.status === 204 || upstream.status === 205 || upstream.status === 304;
  return new Response(bodyless ? null : upstreamBody, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: copyHeaders(upstream.headers),
  });
}

export function createRelayProxyRoutes(deps: ApiDeps, paths: string[]): Hono<ApiEnv> {
  const routes = new Hono<ApiEnv>();
  const handler = (c: ApiContext) => relayToEdgeGateway(c, deps);
  for (const p of paths) routes.all(p, handler);
  return routes;
}
