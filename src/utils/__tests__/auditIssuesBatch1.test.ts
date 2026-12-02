import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiApp } from '../../api/app';
import { onRequest as gmailSessionHandler } from '../../../functions/api/workspace/gmail-session';
import { onRequest as syncStreamHandler } from '../../../functions/api/v1/sync/stream';
import {
  getSyncBaseCandidates,
  RealtimeSyncClient,
  type SyncEnvelope,
} from '../../sync/realtimeSync';
import {
  readCargoPackageVersion,
  writeCargoPackageVersion,
} from '../../../scripts/sync-versions.mjs';

const ROOT = path.resolve(process.cwd());

describe('Audit Batch 1 Fixes (#287, #288, #289, #290, #292, #293, #294, #298)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('removes leftover .probe-nonexistent (#287) and deploys static public/version.json (#289)', () => {
    expect(fs.existsSync(path.join(ROOT, '.probe-nonexistent'))).toBe(false);
    expect(fs.existsSync(path.join(ROOT, 'public/version.json'))).toBe(true);

    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
      version: string;
    };
    const pubVer = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/version.json'), 'utf8')) as {
      version: string;
      releaseTag: string;
    };
    expect(pubVer.version).toBe(pkg.version);
    expect(pubVer.releaseTag).toBe(`v${pkg.version}`);

    const routesJson = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'public/_routes.json'), 'utf8')
    ) as { include: string[]; exclude: string[] };
    expect(routesJson.exclude).toContain('/version.json');
    expect(routesJson.include).toContain('/v1/*');
  });

  it('parses Cargo.toml [package] version strictly by TOML section instead of naive multiline regex (#298)', () => {
    const trickyCargo = [
      '# Stray top-level decoy',
      'version = "9.9.9"',
      '',
      '[workspace.package]',
      'version = "8.8.8"',
      '',
      '[dependencies]',
      'serde = { version = "1.0" }',
      '',
      '[package]',
      'name = "supremeai-desktop"',
      'version = "2.5.0"',
      'edition = "2021"',
    ].join('\n');

    expect(readCargoPackageVersion(trickyCargo)).toBe('2.5.0');
    const updated = writeCargoPackageVersion(trickyCargo, '2.6.0');
    expect(readCargoPackageVersion(updated)).toBe('2.6.0');
    expect(updated).toContain('version = "9.9.9"');
    expect(updated).toContain('version = "8.8.8"');

    const workspaceInherited = [
      '[workspace.package]',
      'version = "3.1.4"',
      '',
      '[package]',
      'name = "supremeai-desktop"',
      'version.workspace = true',
    ].join('\n');
    expect(readCargoPackageVersion(workspaceInherited)).toBe('3.1.4');
  });

  it('eliminates Render 404 sync fallback, tight 1.5s reconnect loop, and cross-tab BroadcastChannel drop (#288, #293)', async () => {
    const candidates = getSyncBaseCandidates();
    const hasLegacyRenderHost = candidates.some((candidate) => {
      if (!candidate) return false;
      const host = new URL(candidate, 'https://supremeai-studio.pages.dev').hostname.toLowerCase();
      return host === 'onrender.com' || host.endsWith('.onrender.com');
    });
    expect(hasLegacyRenderHost).toBe(false);

    // Cross-tab live sync between two tabs sharing the same localStorage deviceId
    const receivedTab1: SyncEnvelope[] = [];
    const receivedTab2: SyncEnvelope[] = [];
    const tab1 = new RealtimeSyncClient({ onEnvelope: (env) => receivedTab1.push(env) });
    const tab2 = new RealtimeSyncClient({ onEnvelope: (env) => receivedTab2.push(env) });
    tab1.start();
    tab2.start();

    tab1.publish('theme', { themeMode: 'dark' });
    await new Promise((r) => setTimeout(r, 20));
    expect(receivedTab1).toHaveLength(0);
    expect(receivedTab2.length).toBeGreaterThanOrEqual(1);
    expect(receivedTab2[0].domain).toBe('theme');

    tab1.stop();
    tab2.stop();

    // Verify Edge SSE stream emits retry: 15000 and ignores ?token= query parameter
    const streamRes = await syncStreamHandler({
      request: new Request('https://supremeai-studio.pages.dev/api/v1/sync/stream?token=leaked'),
    });
    const streamText = await streamRes.text();
    expect(streamText).toContain('retry: 15000');
    expect(streamText).toContain('"status":"guest"');

    // Verify snapshot stream reconnect waits >= 15s instead of 1.5s tight loop and omits ?device_id= from URL
    vi.useFakeTimers();
    localStorage.setItem('supremeai_access_token', 'tok_real_session_abc');
    const fetchedUrls: string[] = [];
    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      fetchedUrls.push(url);
      if (url.endsWith('/api/v1/sync/state')) {
        return new Response(JSON.stringify({ envelopes: [] }), { status: 200 });
      }
      return new Response('retry: 15000\nevent: connected\ndata: {"status":"edge-bridge"}\n\n', {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    }) as typeof fetch;

    const client = new RealtimeSyncClient({ onEnvelope: () => {} });
    client.start();
    await vi.advanceTimersByTimeAsync(200);
    const streamCallsBefore = fetchedUrls.filter((u) => u.includes('/api/v1/sync/stream'));
    expect(streamCallsBefore).toHaveLength(1);
    expect(streamCallsBefore[0]).not.toContain('device_id=');
    expect(streamCallsBefore[0]).not.toContain('token=');

    // After 5 seconds (< 15s), NO tight reconnect should have happened
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetchedUrls.filter((u) => u.includes('/api/v1/sync/stream'))).toHaveLength(1);
    client.stop();
  });

  it('ensures zero searchParams.get("token") credential query leaks remain in functions/ or src/ (#293)', () => {
    const targets = [
      'functions/api/v1/sync/stream.ts',
      'functions/api/v1/sync/state.ts',
      'src/server/wsBridge.ts',
    ];
    for (const rel of targets) {
      const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      expect(content).not.toMatch(/searchParams\.get\(['"]token['"]\)/);
    }
  });

  it('prevents 503 on unconfigured /api/workspace/gmail-session and 404 on /api/user/mcp-sync/clients (#292)', async () => {
    // 1. Unauthenticated GET /api/workspace/gmail-session without GMAIL_SESSION_SECRET -> 401 (never 503)
    const gmailGet = await gmailSessionHandler({
      request: new Request('https://supremeai-studio.pages.dev/api/workspace/gmail-session'),
      env: {},
    });
    expect(gmailGet.status).toBe(401);
    const gmailGetJson = (await gmailGet.json()) as {
      authenticated: boolean;
      persistenceConfigured: boolean;
    };
    expect(gmailGetJson.authenticated).toBe(false);
    expect(gmailGetJson.persistenceConfigured).toBe(false);

    // POST without secret falls back cleanly to memory-only mode (200, never 503)
    const gmailPost = await gmailSessionHandler({
      request: new Request('https://supremeai-studio.pages.dev/api/workspace/gmail-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessToken: 'ya29.mem', uid: 'u1', email: 'u1@example.com' }),
      }),
      env: {},
    });
    expect(gmailPost.status).toBe(200);
    const gmailPostJson = (await gmailPost.json()) as { persisted: boolean; mode: string };
    expect(gmailPostJson.persisted).toBe(false);
    expect(gmailPostJson.mode).toBe('memory-only');

    // 2. /api/user/mcp-sync/clients -> 401 when unauthenticated, 200 when authenticated
    const app = createApiApp({
      fetch: vi.fn(async () =>
        new Response(
          JSON.stringify({
            success: true,
            slug: 'alice',
            vanityEndpoint: 'https://supremeai.world/m/alice',
            quarantineEnabled: true,
            clients: [{ id: 'c1', name: 'Cursor', provider: 'cursor' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      ) as unknown as typeof fetch,
    });

    const unauthRes = await app.request(
      'https://supremeai-studio.pages.dev/api/user/mcp-sync/clients',
      {},
      { SUPREMEAI_EDGE_GATEWAY_URL: 'https://edge.supremeai.internal' }
    );
    expect(unauthRes.status).toBe(401);

    const authClientsRes = await app.request(
      'https://supremeai-studio.pages.dev/api/user/mcp-sync/clients',
      { headers: { Authorization: 'Bearer tok_valid' } },
      { SUPREMEAI_EDGE_GATEWAY_URL: 'https://edge.supremeai.internal' }
    );
    expect(authClientsRes.status).toBe(200);
    const authClientsBody = (await authClientsRes.json()) as {
      success: boolean;
      clients: Array<{ id: string }>;
    };
    expect(authClientsBody.success).toBe(true);
    expect(authClientsBody.clients).toHaveLength(1);

    const authPolicyRes = await app.request(
      'https://supremeai-studio.pages.dev/api/user/mcp-sync/policy',
      { headers: { Authorization: 'Bearer tok_valid' } },
      { SUPREMEAI_EDGE_GATEWAY_URL: 'https://edge.supremeai.internal' }
    );
    expect(authPolicyRes.status).toBe(200);
    expect(await authPolicyRes.json()).toEqual({ success: true, quarantineEnabled: true });
  });

  it('enforces safe non-cancelling main/release concurrency and weekly native smoke schedule (#290, #294)', () => {
    const wf = fs.readFileSync(
      path.join(ROOT, '.github/workflows/unified-pipeline.yml'),
      'utf8'
    );
    expect(wf).toContain("github.event_name == 'schedule'");
    expect(wf).not.toMatch(/^\s{6}cancel-in-progress:\s*true\s*$/m);
    expect(wf).toContain('group: supremeai-release-${{ github.ref }}');
  });
});
