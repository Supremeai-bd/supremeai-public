import { Hono } from 'hono';
import type { ApiContext, ApiDeps, ApiEnv } from '../app';
import { relayToEdgeGateway } from '../edgeGatewayRelay';

/**
 * Client error sink — `POST /api/telemetry/client-error` — W1a thin-proxy phase
 * (mirror-decommission, Issue #996 P1.1)।
 *
 * ব্রাউজার রিপোর্টার fire-and-forget পাঠায়, কখনো retry করে না — হ্যান্ডলার
 * acknowledge করে (204)। শব্দদূষণ/PII ঠেকাতে: বডি ৮ KB-তে সীমিত (বেশি হলে
 * 413), শুধু নথিভুক্ত ফিল্ড ছোট করে লগে যায়, auth টোকেন কখনো পেলোডের অংশ না।
 *
 * Progressive cutover চুক্তি: `SUPREMEAI_EDGE_GATEWAY_URL` **সেট** থাকলে সব মেথড
 * গেটওয়েতে relay (SSOT; 413/405-সহ রায় গেটওয়েরই); **না থাকলে** কাটের আগে যা
 * ছিল তা-ই (POST → লোকাল হ্যান্ডলার, বাকি মেথড → লোকাল 405)। core-origin
 * fallback ইচ্ছাকৃত নয় — সেখানে এই রুট স্টাব, আর Node runtime নিজেই এই ফাইল
 * চালায় (self-loop হতো)। Hard cut owner-env-কনফার্মের পরে আলাদা patch-এ।
 */

const CLIENT_ERROR_MAX_BODY_BYTES = 8 * 1024;
const CLIENT_ERROR_PATH = '/api/telemetry/client-error';

interface ClientErrorPayload {
  message?: unknown;
  source?: unknown;
  release?: unknown;
  route?: unknown;
  at?: unknown;
  context?: unknown;
}

function summarizeClientError(payload: ClientErrorPayload) {
  return {
    message: String(payload.message ?? 'unknown').slice(0, 300),
    source: String(payload.source ?? 'app').slice(0, 40),
    release: payload.release ? String(payload.release).slice(0, 40) : undefined,
    route: payload.route ? String(payload.route).slice(0, 120) : undefined,
    at: payload.at ? String(payload.at).slice(0, 40) : new Date().toISOString(),
    contextKeys:
      payload.context && typeof payload.context === 'object'
        ? Object.keys(payload.context as Record<string, unknown>).slice(0, 10)
        : [],
  };
}

export { CLIENT_ERROR_MAX_BODY_BYTES, summarizeClientError };

export function createTelemetryRoutes(deps: ApiDeps = {}): Hono<ApiEnv> {
  const routes = new Hono<ApiEnv>();
  const gatewayConfigured = (c: ApiContext) => Boolean((c.env?.SUPREMEAI_EDGE_GATEWAY_URL || '').trim());

  routes.post(CLIENT_ERROR_PATH, (c) => {
    if (gatewayConfigured(c)) return relayToEdgeGateway(c, deps);
    return legacyClientError(c);
  });

  // বাংলা মন্তব্য: অন্য মেথডে 404 না দিয়ে স্পষ্ট 405 (OPTIONS adapter-এ আগেই ধরা হয়)
  routes.all(CLIENT_ERROR_PATH, (c) => {
    if (gatewayConfigured(c)) return relayToEdgeGateway(c, deps);
    return c.body(null, 405, { Allow: 'POST' });
  });

  return routes;
}

/** কাটের-আগের লোকাল আচরণ — hard cut না হওয়া পর্যন্ত fallback। */
async function legacyClientError(c: ApiContext) {
  const noStore = { 'Cache-Control': 'no-store' };
  const raw = await c.req.text().catch(() => '');
  if (new TextEncoder().encode(raw).byteLength > CLIENT_ERROR_MAX_BODY_BYTES) {
    return c.body(null, 413, noStore);
  }

  let parsed: unknown;
  try {
    parsed = raw ? JSON.parse(raw) : {};
  } catch {
    // বাংলা মন্তব্য: ভাঙা রিপোর্ট — তবু 204, ক্লায়েন্ট যেন কখনো retry না করে
    return c.body(null, 204, noStore);
  }
  const payload: ClientErrorPayload =
    parsed && typeof parsed === 'object' ? (parsed as ClientErrorPayload) : {};

  console.warn('[client-error]', JSON.stringify(summarizeClientError(payload)));
  return c.body(null, 204, noStore);
}
