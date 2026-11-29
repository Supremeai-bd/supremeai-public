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
      '/api/admin/mcp-models/:id',
      '/api/auth/captcha-config',
      '/api/auth/passkey/devices',
      '/api/auth/passkey/devices/:credentialId',
      '/api/auth/passkey/login/options',
      '/api/auth/passkey/login/verify',
      '/api/auth/passkey/register/options',
      '/api/auth/passkey/register/verify',
      '/api/feedback',
      '/api/health',
      '/api/i18n/:lang',
      '/api/internal/alerts',
      '/api/mcp/memory',
      '/api/mcp/memory/:token',
      '/api/models',
      '/api/packages',
      '/api/platform/config',
      '/api/releases/latest',
      '/api/research/:id',
      '/api/research/deep',
      '/api/research/history',
      '/api/share/:id',
      '/api/share/artifact',
      '/api/share/generate',
      '/api/telemetry/client-error',
      '/api/user/mcp-sync',
      '/api/user/mcp-sync/clients',
      '/api/user/mcp-sync/clients/:id',
      '/api/user/mcp-sync/policy',
      '/api/user/mcp-sync/slug',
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
    const restCall = fetchMock.mock.calls.find(([u]) => String(u).includes('api.github.com'));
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
    const send = vi.fn(async () => new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } }));
    const res = await post(JSON.stringify({ message: 'boom', source: 'chat' }), { SUPREMEAI_EDGE_GATEWAY_URL: 'https://gw.example.workers.dev/' }, send as unknown as typeof fetch);
    expect(res.status).toBe(204);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(send).toHaveBeenCalledTimes(1);
    const [url, init] = send.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://gw.example.workers.dev/api/telemetry/client-error');
    expect(init.method).toBe('POST');
    expect(String(init.headers && (init.headers as Headers).get?.('content-type'))).toContain('application/json');
    expect(init.body).toBeTruthy();
  });

  it('env unset → legacy local sink answers 204 and logs the scrubbed summary (fail-closed fallback)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const send = vi.fn();
    const res = await post(JSON.stringify({ message: 'x'.repeat(500), source: 'chat', release: 'v2.5.0', token: 'secret-should-not-be-logged', context: { a: 1, b: 2 } }), {}, send as unknown as typeof fetch);
    expect(res.status).toBe(204);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(send).not.toHaveBeenCalled(); // নেটওয়ার্ক ছোঁয় না — লোকাল আচরণ
    const logged = JSON.parse(String(warn.mock.calls[0][1])) as Record<string, unknown>;
    expect(String(logged.message)).toHaveLength(300);
    expect(logged.release).toBe('v2.5.0');
    expect(logged.contextKeys).toEqual(['a', 'b']);
    expect(JSON.stringify(logged)).not.toContain('secret-should-not-be-logged');
  });

  it('env unset → legacy local sink still 204s malformed JSON and 413s oversized bodies', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const app = createApiApp();
    const malformed = await app.request('/api/telemetry/client-error', { method: 'POST', body: '{not json' });
    expect(malformed.status).toBe(204);
    expect(warn).not.toHaveBeenCalled();
    const oversized = await app.request('/api/telemetry/client-error', { method: 'POST', body: 'x'.repeat(9 * 1024) });
    expect(oversized.status).toBe(413);
  });

  it('env set → gateway verdict passes through untouched — 413 oversized, 405 other methods', async () => {
    const send = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === 'POST'
        ? new Response(null, { status: 413, headers: { 'Cache-Control': 'no-store' } })
        : new Response(null, { status: 405, headers: { Allow: 'POST' } })
    );
    const app = createApiApp({ fetch: send as unknown as typeof fetch });
    const env = { SUPREMEAI_EDGE_GATEWAY_URL: 'https://gw.example.workers.dev' };
    const tooBig = await app.request('/api/telemetry/client-error', { method: 'POST', body: 'x'.repeat(9 * 1024) }, env);
    expect(tooBig.status).toBe(413);
    const wrongMethod = await app.request('/api/telemetry/client-error', {}, env);
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.headers.get('Allow')).toBe('POST');
  });
});

describe('GET /api/auth/captcha-config & GET /api/platform/config', () => {
  it('env unset → legacy local captcha semantics (disabled until both keys, POST 405)', async () => {
    const app = createApiApp();
    const disabled = await app.request('/api/auth/captcha-config', {}, { TURNSTILE_SITE_KEY: 'site' });
    expect(disabled.status).toBe(200);
    await expect(disabled.json()).resolves.toEqual({ provider: 'turnstile', enabled: false, siteKey: '' });

    const enabled = await app.request(
      '/api/auth/captcha-config',
      {},
      { TURNSTILE_SITE_KEY: '0xSITE', TURNSTILE_SECRET_KEY: '0xSEC' }
    );
    expect(enabled.status).toBe(200);
    expect(enabled.headers.get('Cache-Control')).toBe('public, max-age=300');
    await expect(enabled.json()).resolves.toEqual({ provider: 'turnstile', enabled: true, siteKey: '0xSITE' });

    const badMethod = await app.request('/api/auth/captcha-config', { method: 'POST' });
    expect(badMethod.status).toBe(405);
  });

  it('W1a: relays captcha-config to the edge gateway and passes its verdict through', async () => {
    const send = vi.fn(async () =>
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
    await expect(res.json()).resolves.toEqual({ provider: 'turnstile', enabled: true, siteKey: '0xGW' });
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

  it('serves GET /api/packages via unified Hono (503 when unlinked, 200 when Supabase responds)', async () => {
    const unlinked = await createApiApp().request('/api/packages');
    expect(unlinked.status).toBe(503);

    const fetchMock = routedFetch({
      '/rest/v1/credit_packages': [
        {
          id: 'pkg_starter',
          name: 'Starter',
          credits: 500,
          price_bdt: 199,
          price_usd: 2,
          active: true,
          featured: false,
          sort_order: 1,
        },
      ],
    });
    const linked = createApiApp({ fetch: fetchMock as unknown as typeof fetch });
    const res = await linked.request(
      '/api/packages',
      {},
      { SUPABASE_URL: 'https://db.example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'srv-key' }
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

  it('serves unified Hono /api/research/deep, /api/research/history, and /api/research/:id with live LRU session retention', async () => {
    const mockFetch: typeof fetch = (async (input: RequestInfo | URL) => {
      const host = new URL(String(input)).hostname;
      if (host === 'en.wikipedia.org' || host === 'bn.wikipedia.org') {
        return Response.json({
          query: {
            search: [{ title: 'Hono Framework', snippet: 'Ultrafast Web-standard router.' }],
          },
        });
      }
      if (host === 'export.arxiv.org') {
        return new Response(
          '<feed><entry><id>https://arxiv.org/abs/2502.00001</id><title>Edge Routers</title><summary>Zero-cost routing.</summary></entry></feed>',
          { status: 200 }
        );
      }
      return Response.json({});
    }) as unknown as typeof fetch;

    const app = createApiApp({ fetch: mockFetch });
    const deepRes = await app.request('/api/research/deep', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'Hono Edge Routing', max_steps: 4 }),
    });
    expect(deepRes.status).toBe(200);
    const created = (await deepRes.json()) as { id: string; report: { title: string } };
    expect(created.id).toMatch(/^res_/);

    const historyRes = await app.request('/api/research/history');
    expect(historyRes.status).toBe(200);
    const history = (await historyRes.json()) as Array<{ id: string }>;
    expect(history.some((item) => item.id === created.id)).toBe(true);

    const detailRes = await app.request(`/api/research/${created.id}`);
    expect(detailRes.status).toBe(200);
    const detail = (await detailRes.json()) as { id: string; report: { title: string } };
    expect(detail.id).toBe(created.id);
    expect(detail.report.title).toBe(created.report.title);
  });

  it('serves unified Hono /api/feedback with admin RBAC on GET and audit hook on POST', async () => {
    const savedGw = process.env.SUPREMEAI_EDGE_GATEWAY_URL;
    delete process.env.SUPREMEAI_EDGE_GATEWAY_URL;
    try {
      const auditLog: Array<{ actor: string; action: string }> = [];
    const app = createApiApp({
      fetch: (async () => Response.json({})) as unknown as typeof fetch,
      verifyAdminWebRequest: async (req) => ({
        ok: req.headers.get('X-Test-Admin') === '1',
        status: req.headers.get('X-Test-Admin') ? 200 : 401,
      }),
      recordWebAudit: (actor, action) => {
        auditLog.push({ actor, action });
      },
    });

    const unauthGet = await app.request('/api/feedback');
    expect(unauthGet.status).toBe(401);

    const postRes = await app.request('/api/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rating: 'great',
        suggestion: 'Artifact version switcher works smoothly!',
        userEmail: 'dev@supremeai.local',
      }),
    });
    expect(postRes.status).toBe(200);
    expect(auditLog[0]).toEqual({ actor: 'dev@supremeai.local', action: 'PRODUCT_FEEDBACK' });

    const adminGet = await app.request('/api/feedback', {
      headers: { 'X-Test-Admin': '1' },
    });
    expect(adminGet.status).toBe(200);
    const listBody = (await adminGet.json()) as { feedback: Array<{ suggestion: string }> };
    expect(listBody.feedback[0]?.suggestion).toContain('Artifact version switcher');
    } finally {
      if (savedGw !== undefined) process.env.SUPREMEAI_EDGE_GATEWAY_URL = savedGw;
      else delete process.env.SUPREMEAI_EDGE_GATEWAY_URL;
    }
  });

  it('completes stateless W3C WebAuthn passkey registration, device listing, ECDSA P-256 login, and revocation', async () => {
    const toB64u = (bytes: Uint8Array) =>
      Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');

    const app = createApiApp({
      resolveWebCallerEmail: async () => 'passkey-user@supremeai.local',
    });

    // 1. Register options
    const optRes = await app.request('http://localhost/api/auth/passkey/register/options', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'passkey-user@supremeai.local', display_name: 'Niloy' }),
    });
    expect(optRes.status).toBe(200);
    const options = (await optRes.json()) as { challenge: string; rp: { id: string } };
    expect(options.rp.id).toBe('localhost');

    // 2. Generate real WebCrypto ECDSA P-256 keypair + CBOR attestationObject (`{"authData": <bytes>}`)
    const keyPair = await crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign', 'verify']
    );
    const spkiBuf = new Uint8Array(await crypto.subtle.exportKey('spki', keyPair.publicKey));
    const rpIdHash = new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode('localhost'))
    );
    const credIdBytes = new TextEncoder().encode('cred_win_hello_01');
    const authData = new Uint8Array(55 + credIdBytes.length);
    authData.set(rpIdHash, 0);
    authData[32] = 0x41; // UP (0x01) + AT (0x40)
    new DataView(authData.buffer).setUint32(33, 1, false);
    authData[53] = 0;
    authData[54] = credIdBytes.length;
    authData.set(credIdBytes, 55);

    // Minimal CBOR map `{ "authData": <bstr> }`: 0xa1 (map 1), 0x68 + "authData", 0x58 <len> + bytes
    const keyStr = new TextEncoder().encode('authData');
    const cborAtt = new Uint8Array(1 + 1 + keyStr.length + 2 + authData.length);
    cborAtt[0] = 0xa1;
    cborAtt[1] = 0x60 + keyStr.length;
    cborAtt.set(keyStr, 2);
    cborAtt[2 + keyStr.length] = 0x58;
    cborAtt[3 + keyStr.length] = authData.length;
    cborAtt.set(authData, 4 + keyStr.length);

    const clientDataReg = new TextEncoder().encode(
      JSON.stringify({
        type: 'webauthn.create',
        challenge: options.challenge,
        origin: 'http://localhost:3000',
      })
    );

    const verifyRegRes = await app.request('http://localhost/api/auth/passkey/register/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientDataJSON: toB64u(clientDataReg),
        attestationObject: toB64u(cborAtt),
        publicKey: toB64u(spkiBuf),
        device_name: 'Windows Hello (Chrome)',
      }),
    });
    expect(verifyRegRes.status).toBe(200);
    const regBody = (await verifyRegRes.json()) as { passkey: { credential_id: string; device_name: string } };
    expect(regBody.passkey.device_name).toBe('Windows Hello (Chrome)');

    // 3. Device list shows the newly saved passkey immediately
    const listRes = await app.request('http://localhost/api/auth/passkey/devices');
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { devices: Array<{ credential_id: string }> };
    expect(listJson.devices).toHaveLength(1);
    expect(listJson.devices[0].credential_id).toBe(regBody.passkey.credential_id);

    // 4. Biometric login assertion round-trip
    const loginOptRes = await app.request('http://localhost/api/auth/passkey/login/options', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'passkey-user@supremeai.local' }),
    });
    const loginOpts = (await loginOptRes.json()) as { challenge: string };

    const loginAuthData = new Uint8Array(37);
    loginAuthData.set(rpIdHash, 0);
    loginAuthData[32] = 0x01;
    new DataView(loginAuthData.buffer).setUint32(33, 2, false);

    const clientDataGet = new TextEncoder().encode(
      JSON.stringify({
        type: 'webauthn.get',
        challenge: loginOpts.challenge,
        origin: 'http://localhost:3000',
      })
    );
    const clientHash = new Uint8Array(await crypto.subtle.digest('SHA-256', clientDataGet));
    const toSign = new Uint8Array(loginAuthData.length + clientHash.length);
    toSign.set(loginAuthData, 0);
    toSign.set(clientHash, loginAuthData.length);

    const p1363Sig = new Uint8Array(
      await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keyPair.privateKey, toSign)
    );

    const loginVerifyRes = await app.request('http://localhost/api/auth/passkey/login/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: regBody.passkey.credential_id,
        rawId: regBody.passkey.credential_id,
        response: {
          clientDataJSON: toB64u(clientDataGet),
          authenticatorData: toB64u(loginAuthData),
          signature: toB64u(p1363Sig),
        },
      }),
    });
    expect(loginVerifyRes.status).toBe(200);
    const loginJson = (await loginVerifyRes.json()) as { access_token: string; device_name: string };
    expect(loginJson.access_token.split('.')).toHaveLength(3);
    expect(loginJson.device_name).toBe('Windows Hello (Chrome)');

    // 5. Revoke device
    const delRes = await app.request(
      `http://localhost/api/auth/passkey/devices/${regBody.passkey.credential_id}`,
      { method: 'DELETE' }
    );
    expect(delRes.status).toBe(200);
    const afterDel = (await (await app.request('http://localhost/api/auth/passkey/devices')).json()) as {
      devices: unknown[];
    };
    expect(afterDel.devices).toHaveLength(0);
  });

  it('syncs Cross-AI memories live over Streamable HTTP Remote MCP (#208) with quarantine & revocation', async () => {
    const ownerUuid = '11111111-2222-4333-8444-555555555555';
    const app = createApiApp({
      resolveWebCallerEmail: async () => ownerUuid,
    });

    // 1. Mint Claude Code Remote MCP client token
    const createRes = await app.request('http://localhost/api/user/mcp-sync/clients', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'claude-code', name: 'Claude Code CLI' }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      token: string;
      connectorUrl: string;
      client: { id: string };
    };
    expect(created.token).toMatch(/^smcp_/);

    // 2. External AI calls MCP `initialize` & `tools/call` (`save_memory` + `search_memories`)
    const initRes = await app.request(created.connectorUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });
    expect(initRes.status).toBe(200);

    const saveRes = await app.request(created.connectorUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'save_memory',
          arguments: {
            content: 'User prefers Bengali explanations with TypeScript strict code.',
            kind: 'preference',
          },
        },
      }),
    });
    expect(saveRes.status).toBe(200);

    const searchRes = await app.request('http://localhost/api/mcp/memory', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${created.token}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'search_memories', arguments: { query: 'Bengali TypeScript' } },
      }),
    });
    expect(searchRes.status).toBe(200);
    const searchJson = (await searchRes.json()) as {
      result: { structuredContent: { count: number } };
    };
    expect(searchJson.result.structuredContent.count).toBe(1);

    // 3. Enable Quarantine policy -> new external writes enter candidate review queue
    await app.request('http://localhost/api/user/mcp-sync/policy', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ quarantineEnabled: true }),
    });
    const quarantinedSave = await app.request(created.connectorUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'save_memory', arguments: { content: 'Unreviewed external fact' } },
      }),
    });
    const qBody = (await quarantinedSave.json()) as {
      result: { structuredContent: { status: string } };
    };
    expect(qBody.result.structuredContent.status).toBe('candidate');

    // 4. Revoke token -> subsequent MCP calls return 401
    const revRes = await app.request(
      `http://localhost/api/user/mcp-sync/clients/${created.client.id}`,
      { method: 'DELETE' }
    );
    expect(revRes.status).toBe(200);

    const rejected = await app.request(created.connectorUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'ping' }),
    });
    expect(rejected.status).toBe(401);
  });

  it('enforces admin RBAC and SSRF-safe HTTPS authUrl on MCP Tower AI Model Registry CRUD', async () => {
    const app = createApiApp({
      verifyAdminWebRequest: async (req) => ({
        ok: req.headers.get('X-Test-Admin') === '1',
      }),
    });

    expect((await app.request('/api/admin/mcp-models')).status).toBe(401);

    // Rejects private/loopback authUrl
    const badUrl = await app.request('/api/admin/mcp-models', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Test-Admin': '1' },
      body: JSON.stringify({
        modelKey: 'bad-local',
        displayName: 'Local',
        provider: 'local',
        authUrl: 'https://127.0.0.1/login',
        role: 'coder',
      }),
    });
    expect(badUrl.status).toBe(400);

    // Creates, updates, lists, and deletes valid model entry
    const createOk = await app.request('/api/admin/mcp-models', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Test-Admin': '1' },
      body: JSON.stringify({
        modelKey: 'claude-opus-mcp',
        displayName: 'Claude Opus MCP',
        provider: 'anthropic',
        authUrl: 'https://claude.ai/login',
        role: 'coder',
        authMethod: 'oauth_session',
      }),
    });
    expect(createOk.status).toBe(201);
    const created = (await createOk.json()) as { model: { id: string; role: string } };
    expect(created.model.role).toBe('coder');

    const patchOk = await app.request(`/api/admin/mcp-models/${created.model.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-Test-Admin': '1' },
      body: JSON.stringify({ role: 'orchestrator' }),
    });
    expect(patchOk.status).toBe(200);
    const patched = (await patchOk.json()) as { model: { role: string } };
    expect(patched.model.role).toBe('orchestrator');

    const delOk = await app.request(`/api/admin/mcp-models/${created.model.id}`, {
      method: 'DELETE',
      headers: { 'X-Test-Admin': '1' },
    });
    expect(delOk.status).toBe(200);
  });
});
