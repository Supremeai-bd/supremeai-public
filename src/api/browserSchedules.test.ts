// @vitest-environment node
// বাংলা মন্তব্য: W2 port — পুরনো `src/server/routes/workspace/browserSchedules.test.ts` থেকে।
// আসল assertion হুবহু অক্ষত; Express `register…`-এর জায়গায় শেয়ার্ড Hono route + Node file-store
// deps, কিন্তু এখনও real http.Server (getRequestListener) — আগের মতোই।
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { getRequestListener } from '@hono/node-server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  createBrowserSchedulesRoutes,
  type ScheduleStore,
  type StoredSchedule,
} from './routes/browserSchedules';
import { createNodeBrowserSchedulesDeps } from '../server/workspaceNodeDeps';

describe('workspace/browserSchedules routes — auth, ownership, SSRF & run-stage guards', () => {
  let tmpDir = '';
  let srv: http.Server;
  let url = '';
  const fetchMock =
    vi.fn<
      (
        initialUrl: string | URL,
        init?: RequestInit,
        isLocalRelative?: boolean,
        maxRedirects?: number,
        beforeRequest?: (target: URL) => Promise<void>
      ) => Promise<globalThis.Response>
    >();
  const threatChecker = vi.fn(async (target: string | URL) => {
    return new URL(target).hostname === 'bad.example.test';
  });
  let simulatedRedirect: URL | null = null;

  beforeAll(async () => {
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

    const app = createBrowserSchedulesRoutes(
      createNodeBrowserSchedulesDeps({
        APP_VERSION: '2.5.0-test',
        dataDir: tmpDir,
        resolveAuthenticatedEmail: async (req) => {
          const u = req.headers['x-user'];
          return typeof u === 'string' && u.trim() ? u.trim() : null;
        },
        isKnownThreatUrl: threatChecker,
        safeFetchWithRedirectCheck: async (target, init, isLocal, maxRedirects, beforeRequest) => {
          const initialTarget = target instanceof URL ? target : new URL(target);
          await beforeRequest?.(initialTarget);
          if (simulatedRedirect) await beforeRequest?.(simulatedRedirect);
          return fetchMock(target, init, isLocal, maxRedirects, beforeRequest);
        },
      })
    );

    srv = http.createServer(getRequestListener((request) => app.fetch(request)));
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await new Promise<void>((r) => srv.close(() => r()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('requires auth (401) across GET, POST, run, PATCH, and DELETE', async () => {
    expect((await fetch(`${url}/api/workspace/browser-schedules`)).status).toBe(401);
    expect((await fetch(`${url}/api/workspace/browser-schedules`, { method: 'POST' })).status).toBe(
      401
    );
    expect(
      (await fetch(`${url}/api/workspace/browser-schedules/run`, { method: 'POST' })).status
    ).toBe(401);
    expect(
      (await fetch(`${url}/api/workspace/browser-schedules/s1`, { method: 'PATCH' })).status
    ).toBe(401);
    expect(
      (await fetch(`${url}/api/workspace/browser-schedules/s1`, { method: 'DELETE' })).status
    ).toBe(401);
  });

  it('blocks hijacking unowned legacy schedules, rejects restricted SSRF targets & invalid statuses, and generates unique same-ms IDs', async () => {
    const hijack = await fetch(`${url}/api/workspace/browser-schedules`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-user': 'eve@example.com' },
      body: JSON.stringify({
        id: 'legacy_unowned_sched',
        domain: 'example.com',
        vaultEntryId: 'v1',
      }),
    });
    expect(hijack.status).toBe(403);

    const ssrf = await fetch(`${url}/api/workspace/browser-schedules`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-user': 'Alice@Example.com' },
      body: JSON.stringify({
        domain: 'internal.local',
        targetUrl: 'http://169.254.169.254/latest/meta-data/',
        vaultEntryId: 'v1',
      }),
    });
    expect(ssrf.status).toBe(400);

    const badStatus = await fetch(`${url}/api/workspace/browser-schedules`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-user': 'Alice@Example.com' },
      body: JSON.stringify({
        domain: 'example.com',
        vaultEntryId: 'v1',
        lastRunStatus: 'tampered',
      }),
    });
    expect(badStatus.status).toBe(400);

    vi.spyOn(Date, 'now').mockReturnValue(1_796_400_123_000);
    const c1 = (await (
      await fetch(`${url}/api/workspace/browser-schedules`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-user': 'Alice@Example.com' },
        body: JSON.stringify({ domain: 'example.com', vaultEntryId: 'v1', title: 'First' }),
      })
    ).json()) as { schedule: { id: string } };
    const c2 = (await (
      await fetch(`${url}/api/workspace/browser-schedules`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-user': 'alice@example.com' },
        body: JSON.stringify({ domain: 'example.org', vaultEntryId: 'v2', title: 'Second' }),
      })
    ).json()) as { schedule: { id: string } };
    expect(c1.schedule.id).not.toBe(c2.schedule.id);

    // Invalid PATCH lastRunStage rejected with 400.
    const badPatch = await fetch(`${url}/api/workspace/browser-schedules/${c1.schedule.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-user': 'alice@example.com' },
      body: JSON.stringify({ lastRunStage: 'bogus_stage' }),
    });
    expect(badPatch.status).toBe(400);

    // Cross-owner isolation on run & delete.
    expect(
      (
        await fetch(`${url}/api/workspace/browser-schedules/run?id=${c1.schedule.id}`, {
          method: 'POST',
          headers: { 'x-user': 'bob@example.com' },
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
      await fetch(`${url}/api/workspace/browser-schedules/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-user': 'alice@example.com' },
        body: JSON.stringify({ id: c1.schedule.id }),
      })
    ).json()) as { success: boolean; schedule: { lastRunStage: string; lastRunSummary: string } };
    expect(runRes.success).toBe(true);
    expect(runRes.schedule.lastRunStage).toBe('fetched');
    expect(runRes.schedule.lastRunSummary).toContain('Status OK');
    vi.unstubAllEnvs();

    expect(
      (
        await fetch(`${url}/api/workspace/browser-schedules/${c1.schedule.id}`, {
          method: 'DELETE',
          headers: { 'x-user': 'alice@example.com' },
        })
      ).status
    ).toBe(200);
    expect(
      (
        await fetch(`${url}/api/workspace/browser-schedules?id=${c2.schedule.id}`, {
          method: 'DELETE',
          headers: { 'x-user': 'alice@example.com' },
        })
      ).status
    ).toBe(200);
  });

  it('checks Node schedule redirects against the threat feed before fetching them', async () => {
    vi.stubEnv('GEMINI_API_KEY', '');
    fetchMock.mockReset();
    threatChecker.mockClear();
    const created = await fetch(`${url}/api/workspace/browser-schedules`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-user': 'alice@example.com' },
      body: JSON.stringify({
        domain: 'example.com',
        targetUrl: 'https://example.com/start',
        vaultEntryId: 'v-threat-redirect',
      }),
    });
    const createdPayload = (await created.json()) as { schedule: { id: string } };

    simulatedRedirect = new URL('https://bad.example.test/landing');
    const run = await fetch(`${url}/api/workspace/browser-schedules/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-user': 'alice@example.com' },
      body: JSON.stringify({ id: createdPayload.schedule.id }),
    });
    const runPayload = (await run.json()) as {
      success: boolean;
      status: string;
      schedule: { lastRunStatus: string; lastRunSummary: string };
    };

    expect(run.status).toBe(200);
    expect(runPayload).toMatchObject({
      success: false,
      status: 'error',
      schedule: { lastRunStatus: 'error' },
    });
    expect(runPayload.schedule.lastRunSummary).toContain(
      'listed in a malware or phishing threat feed'
    );
    expect(threatChecker).toHaveBeenCalledWith(simulatedRedirect);
    expect(fetchMock).not.toHaveBeenCalled();
    simulatedRedirect = null;
    vi.unstubAllEnvs();
  });
});

describe('browser schedule URL threat checks', () => {
  it('blocks feed-listed targets on create and run before storing or fetching them', async () => {
    const record: StoredSchedule = {
      id: 'sched-threat',
      domain: 'bad.example.test',
      targetUrl: 'https://bad.example.test/login',
      vaultEntryId: 'vault-1',
    };
    const store = {
      list: vi.fn(async () => ({ ok: true, status: 200, schedules: [record] })),
      run: vi.fn(async () => ({
        success: true,
        persisted: true,
        status: 'ok' as const,
        summary: 'unexpected run',
      })),
      create: vi.fn(async (_owner: string, schedule: StoredSchedule) => ({
        ok: true,
        schedule,
        schedules: [schedule],
      })),
      update: vi.fn(),
      remove: vi.fn(),
    } as unknown as ScheduleStore;
    const app = createBrowserSchedulesRoutes({
      resolveScheduleOwner: async () => 'user-1',
      validateTargetUrl: () => ({ valid: true }),
      isKnownThreatUrl: async () => true,
      store,
    });

    const create = await app.request('/api/workspace/browser-schedules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        domain: 'bad.example.test',
        targetUrl: record.targetUrl,
        vaultEntryId: 'vault-1',
      }),
    });
    expect(create.status).toBe(403);
    await expect(create.json()).resolves.toMatchObject({ code: 'known_threat_url' });
    expect(store.create).not.toHaveBeenCalled();

    const run = await app.request('/api/workspace/browser-schedules/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: record.id }),
    });
    expect(run.status).toBe(403);
    await expect(run.json()).resolves.toMatchObject({ code: 'known_threat_url' });
    expect(store.run).not.toHaveBeenCalled();
  });
});
