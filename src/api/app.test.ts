// @vitest-environment node
// বাংলা মন্তব্য: unified Hono API — রানটাইম-নিরপেক্ষ হ্যান্ডলার টেস্ট (app.request দিয়ে, নেটওয়ার্ক ছাড়া)
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiApp, listApiPaths } from './app';
import { DEFAULT_RELEASE_MANIFEST } from '../config/releaseDownloads';

type FetchArgs = [input: RequestInfo | URL, init?: RequestInit];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** URL-substring → response ম্যাপ; মেলে না এমন সব URL-এ 404। */
function routedFetch(routes: Record<string, unknown>) {
  return vi.fn(async (...[input]: FetchArgs) => {
    const url = String(input instanceof Request ? input.url : input);
    for (const [needle, body] of Object.entries(routes)) {
      if (url.includes(needle)) return jsonResponse(body);
    }
    return new Response('not found', { status: 404 });
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('createApiApp — route registry', () => {
  it('lists every concrete migrated path (used by the Express mount)', () => {
    expect(listApiPaths(createApiApp())).toEqual([
      '/api/admin/mcp-models',
      '/api/auth/captcha-config',
      '/api/avatar/analyze-face',
      '/api/chat',
      '/api/chat/title',
      '/api/feedback',
      '/api/git/oauth/:provider/callback',
      '/api/git/oauth/:provider/callback/',
      '/api/git/oauth/:provider/url',
      '/api/git/oauth/status',
      '/api/health',
      '/api/i18n/:lang',
      '/api/i18n/languages',
      '/api/intent/analyze',
      '/api/internal/alerts',
      '/api/llm-gateway/latency',
      '/api/mcp/memory',
      '/api/media/code-to-image',
      '/api/media/generate-image',
      '/api/media/screenshots',
      '/api/models',
      '/api/packages',
      '/api/platform/config',
      '/api/releases/latest',
      '/api/research/deep',
      '/api/research/history',
      '/api/share/:id',
      '/api/share/artifact',
      '/api/share/generate',
      '/api/sync/state',
      '/api/sync/stream',
      '/api/telemetry/client-error',
      '/api/transcribe',
      '/api/tts',
      '/api/tts/edge',
      '/api/user/mcp-sync',
      '/api/user/mcp-sync/clients',
      '/api/user/mcp-sync/clients/:id',
      '/api/user/mcp-sync/policy',
      '/api/user/mcp-sync/slug',
      '/api/v1/auth/device/approve',
      '/api/v1/auth/device/info',
      '/api/v1/auth/device/poll',
      '/api/v1/auth/device/start',
      '/api/v1/llm-gateway/latency',
      '/api/v1/sync/state',
      '/api/v1/sync/stream',
      '/api/workspace/browser-live/control',
      '/api/workspace/browser-live/profiles',
      '/api/workspace/browser-live/profiles/:service',
      '/api/workspace/browser-live/saved-sessions',
      '/api/workspace/browser-live/saved-sessions/:savedSessionId',
      '/api/workspace/browser-live/sessions',
      '/api/workspace/browser-live/sessions/:sessionId',
      '/api/workspace/browser-proxy',
      '/api/workspace/browser-schedules',
      '/api/workspace/browser-schedules/:id',
      '/api/workspace/browser-schedules/run',
      '/api/workspace/browser-token',
      '/api/workspace/browser-vault',
      '/api/workspace/browser-vault/:id',
      '/api/workspace/file',
      '/api/workspace/files',
      '/api/workspace/gmail-session',
      '/api/workspace/home-relay',
      '/api/workspace/project-run',
      '/api/workspace/terminal',
    ]);
  });

  it('returns 404 for paths that are not migrated yet', async () => {
    const res = await createApiApp().request('/api/not-migrated');
    expect(res.status).toBe(404);
  });
});

describe('GET /api/releases/latest', () => {
  it('serves the direct rolling manifest and caches it for 3 minutes', async () => {
    const fetchMock = routedFetch({
      'releases/download/latest/latest-release.json': { version: '9.1.0', tag: 'v9.1.0' },
    });
    let clock = 1_000_000;
    const app = createApiApp({ fetch: fetchMock as unknown as typeof fetch, now: () => clock });

    const first = await app.request('/api/releases/latest');
    expect(first.status).toBe(200);
    expect(first.headers.get('Cache-Control')).toBe('public, max-age=180');
    const body = (await first.json()) as { version: string };
    expect(body.version).toBe('9.1.0');
    const callsAfterFirst = fetchMock.mock.calls.length;

    clock += 60_000;
    await app.request('/api/releases/latest');
    expect(fetchMock.mock.calls.length).toBe(callsAfterFirst);

    clock += 3 * 60_000;
    await app.request('/api/releases/latest');
    expect(fetchMock.mock.calls.length).toBeGreaterThan(callsAfterFirst);
  });

  it('falls back to the GitHub REST release and maps platform assets', async () => {
    const fetchMock = routedFetch({
      'api.github.com/repos/': {
        tag_name: 'v3.4.5',
        published_at: '2026-11-20T00:00:00Z',
        html_url: 'https://github.com/x/y/releases/tag/v3.4.5',
        assets: [
          {
            name: 'SupremeAI_3.4.5_x64-setup.exe',
            browser_download_url: 'https://dl/exe',
            size: 10,
          },
          { name: 'SupremeAI-universal.apk', browser_download_url: 'https://dl/apk', size: 20 },
          { name: 'SupremeAI-armv7.apk', browser_download_url: 'https://dl/armv7' },
          { name: 'notes.txt', browser_download_url: 'https://dl/notes' },
        ],
      },
    });
    const app = createApiApp({ fetch: fetchMock as unknown as typeof fetch });

    const res = await app.request('/api/releases/latest', {}, { GITHUB_READONLY_TOKEN: ' tok ' });
    const body = (await res.json()) as {
      version: string;
      provenance: string;
      windowsExeUrl: string;
      androidApkUrl: string;
      androidArmv7ApkUrl: string;
      assets: Array<{ platform: string }>;
    };
    expect(body.version).toBe('3.4.5');
    expect(body.provenance).toBe('live-github');
    expect(body.windowsExeUrl).toBe('https://dl/exe');
    expect(body.androidApkUrl).toBe('https://dl/apk');
    expect(body.androidArmv7ApkUrl).toBe('https://dl/armv7');
    expect(body.assets.map((a) => a.platform)).toEqual([
      'windows-exe',
      'android-apk-arm64',
      'android-apk-armv7',
    ]);

    // বাংলা মন্তব্য: env-এর টোকেন (trim করা) শুধু GitHub REST কলে যায়
    const restCall = fetchMock.mock.calls.find(([u]) => {
      try {
        return new URL(String(u)).hostname === 'api.github.com';
      } catch {
        return false;
      }
    });
    const headers = (restCall?.[1]?.headers ?? {}) as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer tok');
  });

  it('serves the bundled manifest with a shorter cache when GitHub is unreachable', async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error('offline');
    });
    const app = createApiApp({ fetch: fetchMock as unknown as typeof fetch });
    const res = await app.request('/api/releases/latest');
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=120');
    expect(await res.json()).toEqual(DEFAULT_RELEASE_MANIFEST);
  });
});

describe('POST /api/telemetry/client-error — W1a gateway relay', () => {
  const post = (body: string, env: Record<string, string> = {}, fetchImpl?: typeof fetch) =>
    createApiApp({ fetch: fetchImpl }).request(
      '/api/telemetry/client-error',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body },
      env
    );

  it('relays the report verbatim to the edge gateway when SUPREMEAI_EDGE_GATEWAY_URL is set', async () => {
    const send = vi.fn(
      async () => new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
    );
    const res = await post(
      JSON.stringify({ message: 'boom', source: 'chat' }),
      { SUPREMEAI_EDGE_GATEWAY_URL: 'https://gw.example.workers.dev/' },
      send as unknown as typeof fetch
    );
    expect(res.status).toBe(204);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(send).toHaveBeenCalledTimes(1);
    const [url, init] = send.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://gw.example.workers.dev/api/telemetry/client-error');
    expect(init.method).toBe('POST');
    expect(String(init.headers && (init.headers as Headers).get?.('content-type'))).toContain(
      'application/json'
    );
    expect(init.body).toBeTruthy();
  });

  it('env set → gateway verdict passes through untouched — 413 oversized, 405 other methods', async () => {
    const send = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === 'POST'
        ? new Response(null, { status: 413, headers: { 'Cache-Control': 'no-store' } })
        : new Response(null, { status: 405, headers: { Allow: 'POST' } })
    );
    const app = createApiApp({ fetch: send as unknown as typeof fetch });
    const env = { SUPREMEAI_EDGE_GATEWAY_URL: 'https://gw.example.workers.dev' };
    const tooBig = await app.request(
      '/api/telemetry/client-error',
      { method: 'POST', body: 'x'.repeat(9 * 1024) },
      env
    );
    expect(tooBig.status).toBe(413);
    const wrongMethod = await app.request('/api/telemetry/client-error', {}, env);
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.headers.get('Allow')).toBe('POST');
  });
});

describe('GET /api/auth/captcha-config & GET /api/platform/config', () => {
  it('W1a: relays captcha-config to the edge gateway and passes its verdict through', async () => {
    const send = vi.fn(
      async () =>
        new Response(JSON.stringify({ provider: 'turnstile', enabled: true, siteKey: '0xGW' }), {
          status: 200,
          headers: { 'Cache-Control': 'public, max-age=300' },
        })
    );
    const app = createApiApp({ fetch: send as unknown as typeof fetch });
    const res = await app.request(
      '/api/auth/captcha-config',
      {},
      { SUPREMEAI_EDGE_GATEWAY_URL: 'https://gw.example.workers.dev' }
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=300');
    await expect(res.json()).resolves.toEqual({
      provider: 'turnstile',
      enabled: true,
      siteKey: '0xGW',
    });
    const [url, init] = send.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://gw.example.workers.dev/api/auth/captcha-config');
    expect(init.method).toBe('GET');
  });

  it('serves canonical Edge platform config by default and live Node platform state when injected', async () => {
    const edgeApp = createApiApp();
    const edgeRes = await edgeApp.request('/api/platform/config');
    expect(edgeRes.status).toBe(200);
    const edgeJson = (await edgeRes.json()) as {
      maintenanceMode: boolean;
      plans: Record<string, unknown>;
      topupPackages: unknown[];
      modelPolicies: Record<string, { enabled: boolean }>;
    };
    expect(edgeJson.maintenanceMode).toBe(false);
    expect(Boolean(edgeJson.plans && typeof edgeJson.plans === 'object')).toBe(true);
    expect(Array.isArray(edgeJson.topupPackages)).toBe(true);
    expect(edgeJson.modelPolicies['supreme-core']?.enabled).toBe(true);

    const nodeApp = createApiApp({
      getPlatformConfig: () => ({
        status: 'maintenance',
        maintenanceMode: true,
        featureFlags: { maintenance_mode: true },
      }),
    });
    const nodeRes = await nodeApp.request('/api/platform/config');
    const nodeJson = (await nodeRes.json()) as {
      maintenanceMode: boolean;
      featureFlags: Record<string, boolean>;
      plans: Record<string, unknown>;
    };
    expect(nodeJson.maintenanceMode).toBe(true);
    expect(nodeJson.featureFlags.maintenance_mode).toBe(true);
    expect(Boolean(nodeJson.plans && typeof nodeJson.plans === 'object')).toBe(true);
  });

  it('relays GET /api/packages via unified Hono (503 when gateway unset, 200 when gateway responds)', async () => {
    const unlinked = await createApiApp().request('/api/packages');
    expect(unlinked.status).toBe(503);

    const fetchMock = routedFetch({
      'gw.example.workers.dev/api/packages': {
        success: true,
        packages: [{ id: 'pkg_starter', name: 'Starter' }],
      },
    });
    const linked = createApiApp({ fetch: fetchMock as unknown as typeof fetch });
    const res = await linked.request(
      '/api/packages',
      {},
      { SUPREMEAI_EDGE_GATEWAY_URL: 'https://gw.example.workers.dev' }
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean; packages: Array<{ id: string }> };
    expect(body.success).toBe(true);
    expect(body.packages[0]?.id).toBe('pkg_starter');
  });

  it('enforces Bearer ALERT_INGEST_TOKEN on POST /api/internal/alerts with timing-safe verification', async () => {
    const app = createApiApp();
    const missingAuth = await app.request('/api/internal/alerts', { method: 'POST' });
    expect(missingAuth.status).toBe(401);

    const unconfigured = await app.request('/api/internal/alerts', {
      method: 'POST',
      headers: { Authorization: 'Bearer probe-token' },
    });
    expect(unconfigured.status).toBe(503);

    const forbidden = await app.request(
      '/api/internal/alerts',
      { method: 'POST', headers: { Authorization: 'Bearer wrong-token' } },
      { ALERT_INGEST_TOKEN: 'expected-secret' }
    );
    expect(forbidden.status).toBe(403);
  });
});
