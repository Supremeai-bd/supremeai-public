// @vitest-environment node
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { getRequestListener } from '@hono/node-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAdminIncidentsRoutes } from '../../../api/routes/adminIncidents';
import { registerAdminSystemRoutes } from './system';

const realFetch = globalThis.fetch;
const SB_ORIGIN = 'https://sys-test.supabase.co';

describe('admin/system routes — schema parity, gateway pricing guards & mounted incidents', () => {
  let srv: http.Server;
  let url = '';
  const recorded: string[] = [];

  beforeAll(async () => {
    const app = express();
    // W5: incidents এখন Hono route — express.json()-এর আগে mount (নইলে body stream
    // আগে পড়ে হারায়; server.ts-ও mountApiOnExpress ঠিক এভাবেই আগে বসায়)।
    const incidentsApi = createAdminIncidentsRoutes({});
    const incidentsListener = getRequestListener((request) =>
      incidentsApi.fetch(request, process.env)
    );
    app.all(
      ['/api/admin/incidents', '/api/admin/incidents/:id'],
      (req, res) => void incidentsListener(req, res)
    );
    app.use(express.json());
    registerAdminSystemRoutes(app, {
      resolveAuditActor: () => 'ops@local',
      recordAudit: (_actor, action) => recorded.push(action),
    });
    srv = http.createServer(app);
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((r) => srv.close(() => r()));
  });

  beforeEach(() => {
    recorded.length = 0;
    vi.stubEnv('SUPABASE_URL', '');
    vi.stubEnv('SUPREMEAI_SUPABASE_URL', '');
    vi.stubEnv('VITE_SUPABASE_URL', '');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '');
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('reports unconfigured schema parity honestly and blocks sync without Supabase credentials', async () => {
    const getRes = (await (await realFetch(`${url}/api/admin/schema-parity`)).json()) as {
      configured: boolean;
      provenance: string;
      tables: unknown[];
    };
    expect(getRes.configured).toBe(false);
    expect(getRes.provenance).toBe('unconfigured');
    expect(getRes.tables.length).toBeGreaterThan(0);

    const syncRes = await realFetch(`${url}/api/admin/schema-parity/sync`, { method: 'POST' });
    expect(syncRes.status).toBe(400);
  });

  it('detects live Supabase schema drift and returns 502 when introspection fails', async () => {
    vi.stubEnv('SUPABASE_URL', SB_ORIGIN);
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'sb-key');

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (new URL(String(input)).origin === SB_ORIGIN) {
        return new Response(
          JSON.stringify({
            definitions: {
              users: {
                properties: Object.fromEntries(Array.from({ length: 18 }, (_, i) => [`c${i}`, {}])),
              },
              customers: { properties: { id: {} } },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return realFetch(input, init);
    }) as unknown as typeof fetch;

    const ok = (await (await realFetch(`${url}/api/admin/schema-parity`)).json()) as {
      provenance: string;
      tables: Array<{ tableName: string; driftDetected: boolean; prodColumns: number }>;
    };
    expect(ok.provenance).toBe('live-supabase');
    expect(ok.tables.find((t) => t.tableName === 'users')?.driftDetected).toBe(false);
    expect(ok.tables.find((t) => t.tableName === 'customers')?.driftDetected).toBe(true);

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (new URL(String(input)).origin === SB_ORIGIN) {
        return new Response('err', { status: 503 });
      }
      return realFetch(input, init);
    }) as unknown as typeof fetch;

    expect((await realFetch(`${url}/api/admin/schema-parity`)).status).toBe(502);
  });

  it('rejects null/empty/boolean gateway prices instead of coercing to $0, toggles failover, and exposes mounted incidents', async () => {
    for (const bad of [null, '', '   ', false, -1, 'abc']) {
      const res = await realFetch(`${url}/api/admin/llm-gateway/route_core_primary/price`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customerPricePer1M: bad }),
      });
      expect(res.status).toBe(400);
    }

    const okPrice = await realFetch(`${url}/api/admin/llm-gateway/route_core_primary/price`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customerPricePer1M: 1.5 }),
    });
    expect(okPrice.status).toBe(200);
    expect(
      ((await okPrice.json()) as { route: { customerPricePer1M: number } }).route.customerPricePer1M
    ).toBe(1.5);

    const toggle = await realFetch(`${url}/api/admin/llm-gateway/route_core_primary/failover`, {
      method: 'POST',
    });
    expect(toggle.status).toBe(200);

    // Mounted incidents route smoke-check (memory fallback + validation).
    expect(
      (
        await realFetch(`${url}/api/admin/incidents`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: '  ' }),
        })
      ).status
    ).toBe(400);
    const created = await realFetch(`${url}/api/admin/incidents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Latency spike', severity: 'high' }),
    });
    expect(created.status).toBe(201);
  });
});
