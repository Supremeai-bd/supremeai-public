// @vitest-environment node
// বাংলা মন্তব্য: W2 port — পুরনো `src/server/routes/workspace/browserSchedules.test.ts` থেকে
// (Express server-এর বদলে শেয়ার্ড Hono route + Node file-store deps, assertion হুবহু অক্ষত)।
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createBrowserSchedulesRoutes } from './routes/browserSchedules';
import { createNodeBrowserSchedulesDeps } from '../server/workspaceNodeDeps';

describe('workspace/browserSchedules routes — auth, ownership, SSRF & run-stage guards', () => {
  let tmpDir = '';
  const fetchMock = vi.fn<(initialUrl: string | URL) => Promise<globalThis.Response>>();
  const app = () =>
    createBrowserSchedulesRoutes(
      createNodeBrowserSchedulesDeps({
        APP_VERSION: '2.5.0-test',
        dataDir: tmpDir,
        resolveAuthenticatedEmail: async (req) => {
          const u = req.headers['x-user'];
          return typeof u === 'string' && u.trim() ? u.trim() : null;
        },
        safeFetchWithRedirectCheck: (target) => fetchMock(target),
      })
    );

  const call = (urlPath: string, opts: { method?: string; user?: string; body?: unknown } = {}) => {
    const headers: Record<string, string> = {};
    if (opts.user) headers['x-user'] = opts.user;
    const init: RequestInit = { method: opts.method ?? 'GET', headers };
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    return app().request(`http://127.0.0.1/api/workspace${urlPath}`, init);
  };

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'supremeai-sched-'));
    const ts = new Date().toISOString();
    fs.writeFileSync(
      path.join(tmpDir, 'browser-schedules.json'),
      JSON.stringify([
        {
          id: 'legacy_unowned_sched',
          title: 'Legacy',
          domain: 'example.com',
          targetUrl: 'https://example.com',
          vaultEntryId: 'v0',
          vaultMode: 'session',
          cadence: 'daily',
          cronExpression: '0 8 * * *',
          instruction: 'check',
          enabled: false,
          createdAt: ts,
          updatedAt: ts,
        },
      ]),
      'utf-8'
    );
  });

  afterAll(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('requires auth (401) across GET, POST, run, PATCH, and DELETE', async () => {
    expect((await call('/browser-schedules')).status).toBe(401);
    expect((await call('/browser-schedules', { method: 'POST' })).status).toBe(401);
    expect((await call('/browser-schedules/run', { method: 'POST' })).status).toBe(401);
    expect((await call('/browser-schedules/s1', { method: 'PATCH' })).status).toBe(401);
    expect((await call('/browser-schedules/s1', { method: 'DELETE' })).status).toBe(401);
  });

  it('blocks hijacking unowned legacy schedules, rejects restricted SSRF targets & invalid statuses, and generates unique same-ms IDs', async () => {
    const hijack = await call('/browser-schedules', {
      method: 'POST',
      user: 'eve@example.com',
      body: {
        id: 'legacy_unowned_sched',
        domain: 'example.com',
        vaultEntryId: 'v1',
      },
    });
    expect(hijack.status).toBe(403);

    const ssrf = await call('/browser-schedules', {
      method: 'POST',
      user: 'Alice@Example.com',
      body: {
        domain: 'internal.local',
        targetUrl: 'http://169.254.169.254/latest/meta-data/',
        vaultEntryId: 'v1',
      },
    });
    expect(ssrf.status).toBe(400);

    const badStatus = await call('/browser-schedules', {
      method: 'POST',
      user: 'Alice@Example.com',
      body: {
        domain: 'example.com',
        vaultEntryId: 'v1',
        lastRunStatus: 'tampered',
      },
    });
    expect(badStatus.status).toBe(400);

    vi.spyOn(Date, 'now').mockReturnValue(1_796_400_123_000);
    const c1 = (await (
      await call('/browser-schedules', {
        method: 'POST',
        user: 'Alice@Example.com',
        body: { domain: 'example.com', vaultEntryId: 'v1', title: 'First' },
      })
    ).json()) as { schedule: { id: string } };
    const c2 = (await (
      await call('/browser-schedules', {
        method: 'POST',
        user: 'alice@example.com',
        body: { domain: 'example.org', vaultEntryId: 'v2', title: 'Second' },
      })
    ).json()) as { schedule: { id: string } };
    expect(c1.schedule.id).not.toBe(c2.schedule.id);

    // Invalid PATCH lastRunStage rejected with 400.
    const badPatch = await call(`/browser-schedules/${c1.schedule.id}`, {
      method: 'PATCH',
      user: 'alice@example.com',
      body: { lastRunStage: 'bogus_stage' },
    });
    expect(badPatch.status).toBe(400);

    // Cross-owner isolation on run & delete.
    expect(
      (
        await call(`/browser-schedules/run?id=${c1.schedule.id}`, {
          method: 'POST',
          user: 'bob@example.com',
        })
      ).status
    ).toBe(404);

    // Owner executes schedule and deletes both cleanly.
    vi.stubEnv('GEMINI_API_KEY', '');
    fetchMock.mockResolvedValueOnce(
      new Response('<html><head><title>Status OK</title></head><body>All good</body></html>', {
        status: 200,
      })
    );
    const runRes = (await (
      await call('/browser-schedules/run', {
        method: 'POST',
        user: 'alice@example.com',
        body: { id: c1.schedule.id },
      })
    ).json()) as { success: boolean; schedule: { lastRunStage: string; lastRunSummary: string } };
    expect(runRes.success).toBe(true);
    expect(runRes.schedule.lastRunStage).toBe('fetched');
    expect(runRes.schedule.lastRunSummary).toContain('Status OK');
    vi.unstubAllEnvs();

    expect(
      (
        await call(`/browser-schedules/${c1.schedule.id}`, {
          method: 'DELETE',
          user: 'alice@example.com',
        })
      ).status
    ).toBe(200);
    expect(
      (
        await call(`/browser-schedules?id=${c2.schedule.id}`, {
          method: 'DELETE',
          user: 'alice@example.com',
        })
      ).status
    ).toBe(200);
  });
});
