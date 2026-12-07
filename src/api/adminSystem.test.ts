// @vitest-environment node
/**
 * W9 (#582) — admin system (schema parity + LLM gateway) Hono port-এর টেস্ট।
 * পুরনো Express `system.test.ts`-এর ৩টি আচরণ অক্ষত: unconfigured parity +
 * sync 400, live drift detection + introspection 502, price validation
 * (null/''/boolean/negative → 400) + failover toggle + mounted incidents
 * smoke। Harness: Hono `app.request` — supabase/traffic/audit injected
 * (docs recipe)।
 */
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAdminIncidentsRoutes } from './routes/adminIncidents';
import type { AdminSystemDeps } from './routes/adminSystem';
import { createAdminSystemRoutes } from './routes/adminSystem';
import { resetRouteRateLimitForTests } from './routes/routeRateLimit';
import {
  isSupabaseAdminConfigured,
  resolveSupabaseAdminCredentials,
  supabaseRestRequest,
} from '../server/supabaseRest';
import { getRealGatewayTrafficSummary } from '../server/mcpHealthCollector';

const realFetch = globalThis.fetch;
const SB_ORIGIN = 'https://sys-test.supabase.co';

function buildApp(deps: AdminSystemDeps): Hono {
  const app = new Hono();
  // পুরনো harness-এর মতো incidents Hono route একই app-এ mount (smoke parity)।
  app.route('/', createAdminIncidentsRoutes({}));
  app.route(
    '/',
    createAdminSystemRoutes(() => deps)
  );
  return app;
}

describe('src/api/routes/adminSystem — schema parity, gateway pricing guards & mounted incidents', () => {
  const recorded: string[] = [];

  const makeDeps = (): AdminSystemDeps => ({
    resolveAuditActor: () => 'ops@local',
    recordAudit: (_actor, action) => recorded.push(action),
    isSupabaseAdminConfigured,
    resolveSupabaseAdminCredentials,
    supabaseRestRequest,
    getRealGatewayTrafficSummary,
  });

  beforeEach(() => {
    recorded.length = 0;
    resetRouteRateLimitForTests();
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
    const app = buildApp(makeDeps());

    const getRes = (await (await app.request('/api/admin/schema-parity')).json()) as {
      configured: boolean;
      provenance: string;
      tables: unknown[];
    };
    expect(getRes.configured).toBe(false);
    expect(getRes.provenance).toBe('unconfigured');
    expect(getRes.tables.length).toBeGreaterThan(0);

    const syncRes = await app.request('/api/admin/schema-parity/sync', { method: 'POST' });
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

    const app = buildApp(makeDeps());
    const ok = (await (await app.request('/api/admin/schema-parity')).json()) as {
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

    expect((await app.request('/api/admin/schema-parity')).status).toBe(502);
  });

  it('rejects null/empty/boolean gateway prices instead of coercing to $0, toggles failover, and exposes mounted incidents', async () => {
    const app = buildApp(makeDeps());

    for (const bad of [null, '', '   ', false, -1, 'abc']) {
      const res = await app.request('/api/admin/llm-gateway/route_core_primary/price', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customerPricePer1M: bad }),
      });
      expect(res.status).toBe(400);
    }

    const okPrice = await app.request('/api/admin/llm-gateway/route_core_primary/price', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customerPricePer1M: 1.5 }),
    });
    expect(okPrice.status).toBe(200);
    expect(
      ((await okPrice.json()) as { route: { customerPricePer1M: number } }).route.customerPricePer1M
    ).toBe(1.5);

    const toggle = await app.request('/api/admin/llm-gateway/route_core_primary/failover', {
      method: 'POST',
    });
    expect(toggle.status).toBe(200);

    // Mounted incidents route smoke-check (memory fallback + validation).
    expect(
      (
        await app.request('/api/admin/incidents', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: '  ' }),
        })
      ).status
    ).toBe(400);
    const created = await app.request('/api/admin/incidents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Latency spike', severity: 'high' }),
    });
    expect(created.status).toBe(201);
  });
});
