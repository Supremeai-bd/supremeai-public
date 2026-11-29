import { Hono } from 'hono';
import { readEnv, type ApiContext, type ApiDeps, type ApiEnv } from '../app';
import { relayToEdgeGateway } from '../edgeGatewayRelay';

/**
 * GET /api/auth/captcha-config — W1a thin-proxy phase (mirror-decommission, Issue #996 P1.1)।
 *
 * লজিকের SSOT এখন প্রাইভেট এজ গেটওয়ে (`supremeai-core-edge` worker)।
 * Progressive cutover চুক্তি:
 *   - `SUPREMEAI_EDGE_GATEWAY_URL` **সেট** থাকলে → সব মেথড গেটওয়েতে relay (SSOT পথ;
 *     405-সহ রায় গেটওয়েরই);
 *   - **না থাকলে** → কাটের আগে যা ছিল ঠিক তা-ই (GET/HEAD → লোকাল হ্যান্ডলার,
 *     বাকি মেথড → লোকাল 405)। core-origin fallback ইচ্ছাকৃত নয় — সেখানে এই
 *     রুটের উত্তর স্টাব, আর Node runtime নিজেই এই ফাইল চালায় (self-loop হতো)।
 * Hard cut (fallback ডিলিট) হবে owner-এর env-কনফার্মেশনের পরে আলাদা patch-এ।
 */
export function createCaptchaConfigRoutes(deps: ApiDeps = {}): Hono<ApiEnv> {
  const routes = new Hono<ApiEnv>();
  const gatewayConfigured = (c: ApiContext) => Boolean((c.env?.SUPREMEAI_EDGE_GATEWAY_URL || '').trim());

  routes.get('/api/auth/captcha-config', (c) => {
    if (gatewayConfigured(c)) return relayToEdgeGateway(c, deps);
    return legacyCaptchaConfig(c);
  });

  routes.all('/api/auth/captcha-config', (c) => {
    if (gatewayConfigured(c)) return relayToEdgeGateway(c, deps);
    return c.json({ error: 'Method not allowed' }, 405, { Allow: 'GET, HEAD' });
  });

  return routes;
}

/** কাটের-আগের লোকাল আচরণ — hard cut না হওয়া পর্যন্ত fallback। */
function legacyCaptchaConfig(c: ApiContext) {
  const siteKey = readEnv(c, 'TURNSTILE_SITE_KEY') ?? '';
  const secretConfigured = Boolean(readEnv(c, 'TURNSTILE_SECRET_KEY'));
  const enabled = Boolean(siteKey) && secretConfigured;
  return c.json(
    {
      provider: 'turnstile',
      enabled,
      siteKey: enabled ? siteKey : '',
    },
    200,
    { 'Cache-Control': 'public, max-age=300' }
  );
}
