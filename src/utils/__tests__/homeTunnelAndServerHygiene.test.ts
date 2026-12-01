// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { onRequest as homeRelayOnRequest } from '../../../functions/api/workspace/home-relay';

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
    expect(libRust).toContain('get_home_tunnel_status');
    expect(libRust).toContain('set_home_tunnel_enabled');
  });

  it('relays /api/workspace/home-relay via supremeai-core-edge when SUPREMEAI_EDGE_GATEWAY_URL is set', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe('https://edge.supremeai.test/api/workspace/home-relay?action=status');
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
    // বাংলা মন্তব্য: Rule 10 ক্লিনআপ গেট — মার্জ হওয়া পুরোনো প্যাচ মুছে .patches/private/-এ সর্বোচ্চ ১টি সক্রিয় প্যাচ থাকবে
    const activePatches = readdirSync(resolve(REPO_ROOT, '.patches/private')).filter((f) =>
      f.endsWith('.patch')
    );
    expect(activePatches.length).toBeLessThanOrEqual(1);
  });
});
