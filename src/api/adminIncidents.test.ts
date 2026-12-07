// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createAdminIncidentsRoutes,
  resetAdminIncidentsRateLimitForTests,
} from './routes/adminIncidents';

type AuditCall = [string, string, string, string, Request?];

function jsonRequest(path: string, method: string, body?: unknown): Request {
  return new Request(`https://api.test${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function call(
  path: string,
  method: string,
  body?: unknown,
  deps: Parameters<typeof createAdminIncidentsRoutes>[0] = {}
): Promise<Response> {
  const app = createAdminIncidentsRoutes(deps);
  return app.fetch(jsonRequest(path, method, body), {});
}

describe('admin incidents shared route (W5)', () => {
  beforeEach(() => {
    resetAdminIncidentsRateLimitForTests();
    vi.unstubAllEnvs();
  });

  it('serves memory-storage CRUD when Supabase is unconfigured', async () => {
    const created = await call('/api/admin/incidents', 'POST', {
      title: 'Pool exhaustion',
      severity: 'critical',
      service: 'supabase-db',
    });
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as {
      success: boolean;
      storage: string;
      incident: { id: string; severity: string };
    };
    expect(createdBody.storage).toBe('memory');
    expect(createdBody.incident.severity).toBe('critical');

    const list = (await (await call('/api/admin/incidents', 'GET')).json()) as {
      storage: string;
      incidents: unknown[];
      summary: { total: number };
    };
    expect(list.storage).toBe('memory');
    expect(list.incidents.length).toBeGreaterThan(0);
    expect(list.summary.total).toBeGreaterThan(0);

    const patched = (await (
      await call(`/api/admin/incidents/${createdBody.incident.id}`, 'PATCH', {
        status: 'acknowledged',
        note: 'looking',
      })
    ).json()) as { incident: { status: string } };
    expect(patched.incident.status).toBe('acknowledged');

    const deleted = await call(`/api/admin/incidents/${createdBody.incident.id}`, 'DELETE');
    expect(deleted.status).toBe(200);
    expect(((await deleted.json()) as { storage: string }).storage).toBe('memory');

    const missing = await call('/api/admin/incidents/inc_nope123', 'DELETE');
    expect(missing.status).toBe(404);
  });

  it('rejects invalid input with Node-strict validation (drift fix over old Edge coercion)', async () => {
    expect((await call('/api/admin/incidents', 'POST', { title: '   ' })).status).toBe(400);
    expect(
      (await call('/api/admin/incidents', 'POST', { title: 'x', severity: 'mega' })).status
    ).toBe(400);
    const badPatch = await call('/api/admin/incidents/inc_abc123', 'PATCH', { status: 'meh' });
    expect(badPatch.status).toBe(400);
    expect((await call('/api/admin/incidents/bad id!', 'DELETE')).status).toBe(400);
    expect((await call('/api/admin/incidents', 'PUT')).status).toBe(405);
  });

  it('injects auth in-route (L358 guard never sees Hono-mounted paths)', async () => {
    const denied = new Response(JSON.stringify({ success: false, error: 'admin only' }), {
      status: 401,
    });
    const authenticate = vi.fn(async () => denied);
    const res = await call('/api/admin/incidents', 'GET', undefined, { authenticate });
    expect(res.status).toBe(401);
    expect(authenticate).toHaveBeenCalledTimes(1);

    const allowed = vi.fn(async () => null);
    const ok = await call('/api/admin/incidents', 'GET', undefined, { authenticate: allowed });
    expect(ok.status).toBe(200);
  });

  it('records audit through the injected adapter with resolved actor', async () => {
    const calls: AuditCall[] = [];
    const recordAudit = (...args: AuditCall) => {
      calls.push(args);
    };
    const created = await call(
      '/api/admin/incidents',
      'POST',
      { title: 'Audit me', severity: 'high' },
      { resolveActor: () => 'ops@local', recordAudit }
    );
    expect(created.status).toBe(201);
    expect(calls.length).toBe(1);
    expect(calls[0][0]).toBe('ops@local');
    expect(calls[0][1]).toBe('INCIDENT_CREATED');
    // body.actor শুধু session actor না থাকলে fallback (পুরোনো resolveAuditActor নিয়ম)।
    const calls2: AuditCall[] = [];
    await call(
      '/api/admin/incidents',
      'POST',
      { title: 'Explicit actor', severity: 'low', actor: 'admin@explicit' },
      { resolveActor: () => 'system-operator', recordAudit: (...a) => calls2.push(a) }
    );
    expect(calls2[0][0]).toBe('admin@explicit');
  });

  it('rate-limits per area key (60/min replacement for bypassed L358 limiter)', async () => {
    const app = createAdminIncidentsRoutes({ rateLimit: { windowMs: 60_000, max: 2 } });
    const hit = () => app.fetch(jsonRequest('/api/admin/incidents', 'GET'), {});
    expect((await hit()).status).toBe(200);
    expect((await hit()).status).toBe(200);
    expect((await hit()).status).toBe(429);
    resetAdminIncidentsRateLimitForTests();
    expect((await hit()).status).toBe(200);
  });

  it('serves Supabase storage when the injected fetch succeeds', async () => {
    const row = {
      id: 'inc_live01',
      title: 'Live',
      severity: 'high',
      status: 'open',
      service: 'platform',
      created_at: new Date(Date.now() - 60_000).toISOString(),
      updated_at: new Date(Date.now() - 30_000).toISOString(),
      created_by: 'ops',
    };
    const supabaseFetch = vi.fn(async (path: string, init?: RequestInit) => {
      if (!init || !init.method || init.method === 'GET') {
        return new Response(JSON.stringify([row]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify([row]), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    const list = (await (
      await call('/api/admin/incidents', 'GET', undefined, { supabaseFetch })
    ).json()) as { storage: string; incidents: Array<{ id: string }> };
    expect(list.storage).toBe('supabase');
    expect(list.incidents[0]?.id).toBe('inc_live01');
    expect(supabaseFetch).toHaveBeenCalled();
  });
});
