// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  onRequest as homeRelayOnRequest,
  resetHomeRelayRateLimitForTests,
} from '../../../src/api/routes/workspaceHomeRelay';

const REPO_ROOT = resolve(__dirname, '../../..');
const TEST_UID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

describe('EXE System Tray Home-IP Tunnel & Rule 10 Repo Hygiene', () => {
  it('declares desktop-only tray-icon feature and SSRF-protected HomeTunnelState in src-tauri', () => {
    const cargoToml = readFileSync(resolve(REPO_ROOT, 'src-tauri/Cargo.toml'), 'utf8');
    expect(cargoToml).toContain('cfg(not(any(target_os = "android", target_os = "ios")))');
    expect(cargoToml).toContain('features = ["tray-icon"]');

    const trayRust = readFileSync(resolve(REPO_ROOT, 'src-tauri/src/tray_tunnel.rs'), 'utf8');
    expect(trayRust).toContain('TrayIconBuilder::with_id("supremeai-tray")');
    expect(trayRust).toContain('api.prevent_close()');
    expect(trayRust).toContain('worker_poll');

    const libRust = readFileSync(resolve(REPO_ROOT, 'src-tauri/src/lib.rs'), 'utf8');
    expect(libRust).toContain('is_private_or_local_url_host');
    expect(libRust).toContain('resolve_and_pin_public_addrs');
    expect(libRust).toContain('resolve_to_addrs');
    expect(libRust).toContain('get_home_tunnel_status');
    expect(libRust).toContain('set_home_tunnel_enabled');
    // বাংলা মন্তব্য: native আচরণ Rust suite-এ; এখানে shared fetch-এর cap wiring হারানো ঠেকাই।
    const browserFetch = libRust
      .split('pub(crate) async fn execute_local_browser_fetch(')[1]
      .split('async fn local_browser_fetch(')[0];
    expect(browserFetch).toContain('bounded_response::read_capped_stream(');
    expect(browserFetch).toContain('response.bytes_stream()');
    expect(browserFetch).toContain('bounded_response::MAX_BROWSER_RESPONSE_BYTES');
    expect(browserFetch).not.toMatch(/\.bytes\s*\(/);

    const trayTunnelRust = readFileSync(resolve(REPO_ROOT, 'src-tauri/src/tray_tunnel.rs'), 'utf8');
    expect(trayTunnelRust).toContain('enabled: AtomicBool::new(false)');
    expect(trayTunnelRust).toContain('enabled: false,');
    expect(trayTunnelRust).not.toContain('enabled: AtomicBool::new(true)');

    const routesJson = JSON.parse(
      readFileSync(resolve(REPO_ROOT, 'public/_routes.json'), 'utf8')
    ) as { exclude: string[] };
    expect(routesJson.exclude).toEqual(
      expect.arrayContaining(['/assets/*', '/*.png', '/*.html', '/.well-known/*', '/sitemap.xml'])
    );
  });

  it('blocks non-standard internal ports and binds worker_complete to claimed node_id (#377)', async () => {
    resetHomeRelayRateLimitForTests();
    const patchedUrls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/v1/auth/me')) {
        return Response.json({ valid: true, user_id: TEST_UID, email: 'user@supremeai.bd' });
      }
      if (url.includes('/rest/v1/home_ip_relay_jobs')) {
        patchedUrls.push(url);
        return new Response(null, { status: 204 });
      }
      return Response.json([]);
    }) as unknown as typeof fetch;

    const env = {
      SUPABASE_URL: 'https://supabase.supremeai.test',
      SUPABASE_SERVICE_ROLE_KEY: 'srv-test-key',
      SUPREMEAI_CORE_URL: 'https://core.supremeai.test',
    };

    vi.stubGlobal('fetch', fetchMock);
    try {
      const portBlockedRes = await homeRelayOnRequest(
        {
          env,
          request: new Request('https://studio.test/api/workspace/home-relay', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer live_user_${TEST_UID}`,
            },
            body: JSON.stringify({
              action: 'enqueue_and_wait',
              url: 'http://example.com:6379/redis',
            }),
          }),
        },
        fetchMock
      );
      expect(portBlockedRes.status).toBe(403);

      const jobId = '11111111-2222-4333-8444-555555555555';
      const completeRes = await homeRelayOnRequest(
        {
          env,
          request: new Request('https://studio.test/api/workspace/home-relay', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer live_user_${TEST_UID}`,
            },
            body: JSON.stringify({
              action: 'worker_complete',
              jobId,
              nodeId: 'exe-node42',
              result: { status: 200, body: 'ok' },
            }),
          }),
        },
        fetchMock
      );
      expect(completeRes.status).toBe(200);
      expect(patchedUrls[0]).toContain('status=eq.claimed');
      expect(patchedUrls[0]).toContain('node_id=eq.exe-node42');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('relays /api/workspace/home-relay via supremeai-core-edge when SUPREMEAI_EDGE_GATEWAY_URL is set', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe(
        'https://edge.supremeai.test/api/workspace/home-relay?action=status'
      );
      return Response.json({
        online: true,
        nodes: [{ nodeId: 'exe-home01', deviceName: 'SupremeAI Desktop EXE', os: 'windows' }],
      });
    }) as unknown as typeof fetch;

    const res = await homeRelayOnRequest(
      {
        env: { SUPREMEAI_EDGE_GATEWAY_URL: 'https://edge.supremeai.test' },
        request: new Request('https://studio.test/api/workspace/home-relay?action=status', {
          headers: { Authorization: `Bearer tok_${TEST_UID}` },
        }),
      },
      fetchMock
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ online: true });
  });

  it('removes legacy private server modules from supremeai-public per Rule 10 Repo Hygiene', () => {
    expect(existsSync(resolve(REPO_ROOT, 'src/server/controlPlaneLiveData.ts'))).toBe(false);
    expect(existsSync(resolve(REPO_ROOT, 'src/server/routes/admin/swarmQueue.ts'))).toBe(false);
    expect(existsSync(resolve(REPO_ROOT, 'src/server/routes/apiKeys.ts'))).toBe(false);
    expect(existsSync(resolve(REPO_ROOT, 'src/server/routes/webhooks.ts'))).toBe(false);
    // বাংলা মন্তব্য: Rule 10 ক্লিনআপ গেট — মার্জ হওয়া পুরোনো প্যাচ মুছে .patches/private/-এ সর্বোচ্চ ১টি সক্রিয় প্যাচ থাকবে।
    // #1157 .patches/private সম্পূর্ণ evict করেছে (private_only জোন থেকে) — ডিরেক্টরি না থাকলে
    // সক্রিয় প্যাচ শূন্য, তাই সরানোর দরকার নেই; fresh merge-checkout-এ readdir ENOENT দিত (PR #1158).
    const privatePatchesDir = resolve(REPO_ROOT, '.patches/private');
    const activePatches = existsSync(privatePatchesDir)
      ? readdirSync(privatePatchesDir).filter((f) => f.endsWith('.patch'))
      : [];
    expect(activePatches.length).toBeLessThanOrEqual(1);
  });
});
