// @vitest-environment node
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAdminDbGovernanceRoutes, type AdminDbGovernanceDeps } from '../adminDbGovernance';
import { resetRouteRateLimitForTests } from '../routeRateLimit';

const cases: Array<[string, string, Record<string, unknown>?]> = [
  ['GET', 'decisions'],
  ['POST', 'decisions/1/promote', { taskFamily: 'architecture' }],
  ['POST', 'decisions/1/reject', { reason: 'contract' }],
  ['DELETE', 'verified-memories/1'],
  ['GET', 'evolution'],
  ['PATCH', 'proposals/1', { status: 'APPROVED' }],
  ['POST', 'proposals/bulk-status', { status: 'ARCHIVED' }],
  ['POST', 'storage/prune', { target: 'evolution_logs', retentionDays: 7 }],
  ['PATCH', 'cron/1', { active: false }],
  ['GET', 'slots'],
  ['POST', 'agent-leases/slot-1/release'],
  ['PATCH', 'client-slots/slot-1', { action: 'suspend' }],
  ['GET', 'tenants'],
  ['PATCH', 'tenants/tenant_default', { max_tools_per_min: 180 }],
  ['GET', 'feature-flags'],
  ['PUT', 'feature-flags/sample', { enabled: true, rollout_percentage: 25 }],
  ['GET', 'guardrails'],
  ['POST', 'guardrails', { layer_name: 'contract', priority: 2 }],
  ['PATCH', 'guardrails/gr_default_ssrf', { priority: 4 }],
  ['GET', 'community-keys'],
  ['PATCH', 'community-keys/key-1', { status: 'revoked' }],
  ['GET', 'crawl-policies'],
  ['PUT', 'crawl-policies/default', { max_depth: 2 }],
  ['GET', 'passkeys'],
  ['PATCH', 'passkeys/credential-1', { revoked: true }],
  ['GET', 'system-incidents'],
];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-11T00:00:00Z'));
  vi.spyOn(crypto, 'randomUUID').mockReturnValue('00000000-0000-4000-8000-000000000001');
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetRouteRateLimitForTests();
});

// বাংলা মন্তব্য: split-পূর্ব golden; status, payload, PostgREST arguments ও audit একসাথে অক্ষত চাই।
for (const mode of ['memory', 'rejected', 'supabase'] as const) {
  describe(`${mode} pre-split route contract`, () => {
    it.each(cases)('%s %s', async (method, path, body) => {
      const audits: unknown[][] = [];
      const rest = vi.fn(async () => {
        if (mode === 'rejected') throw new Error('unavailable');
        return mode === 'memory' ? null : [];
      });
      const app = createAdminDbGovernanceRoutes({
        supabaseRestRequest: rest,
        resolveAuditActor: () => 'contract-admin',
        recordAudit: (...args) => {
          audits.push(args);
        },
      });
      const response = await app.request(`/api/admin/governance/${path}`, {
        method,
        ...(body
          ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
          : {}),
      });
      const payload = await response.json();
      const digest = createHash('sha256')
        .update(
          JSON.stringify({
            payload,
            calls: rest.mock.calls,
            audits,
            headers: [...response.headers],
          })
        )
        .digest('hex');
      expect({ status: response.status, digest }).toMatchSnapshot();
    });
  });
}

it('resolves mutable injected dependencies per request and fails auth before data/audit', async () => {
  const rest = vi.fn(async () => null);
  const audit = vi.fn();
  const auth = vi.fn(async () => Response.json({ error: 'denied' }, { status: 403 }));
  let deps: AdminDbGovernanceDeps = {
    supabaseRestRequest: rest,
    recordAudit: audit,
    authenticate: auth,
  };
  const app = createAdminDbGovernanceRoutes(() => deps);
  for (const path of ['decisions', 'tenants']) {
    expect((await app.request(`/api/admin/governance/${path}`)).status).toBe(403);
  }
  expect(rest).not.toHaveBeenCalled();
  expect(audit).not.toHaveBeenCalled();
  deps = { ...deps, authenticate: undefined };
  for (const path of ['decisions', 'tenants']) {
    expect((await app.request(`/api/admin/governance/${path}`)).status).toBe(200);
  }
  expect(auth).toHaveBeenCalledTimes(2);
});

it('shares the configured area rate budget across resource groups', async () => {
  const rest = vi.fn(async () => null);
  const app = createAdminDbGovernanceRoutes({
    supabaseRestRequest: rest,
    rateLimit: { windowMs: 60000, max: 1 },
  });
  expect((await app.request('/api/admin/governance/decisions')).status).toBe(200);
  const before = rest.mock.calls.length;
  expect((await app.request('/api/admin/governance/tenants')).status).toBe(429);
  expect(rest.mock.calls).toHaveLength(before);
});

it('applies the auth gate to all 26 endpoints without touching data or audit', async () => {
  const rest = vi.fn(async () => null);
  const audit = vi.fn();
  const auth = vi.fn(async () => Response.json({ error: 'denied' }, { status: 403 }));
  const app = createAdminDbGovernanceRoutes({
    supabaseRestRequest: rest,
    recordAudit: audit,
    authenticate: auth,
  });
  for (const [method, path, body] of cases) {
    const response = await app.request(`/api/admin/governance/${path}`, {
      method,
      ...(body
        ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
        : {}),
    });
    expect(response.status, `${method} ${path}`).toBe(403);
  }
  expect(auth).toHaveBeenCalledTimes(26);
  expect(rest).not.toHaveBeenCalled();
  expect(audit).not.toHaveBeenCalled();
});

it('keeps fallback state across requests but isolates each composed router instance', async () => {
  const a = createAdminDbGovernanceRoutes({ supabaseRestRequest: async () => null });
  const b = createAdminDbGovernanceRoutes({ supabaseRestRequest: async () => null });
  const request = (app: typeof a, path: string, method = 'GET', body?: Record<string, unknown>) =>
    app.request(`/api/admin/governance/${path}`, {
      method,
      ...(body
        ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
        : {}),
    });
  expect((await request(a, 'decisions/1/promote', 'POST')).status).toBe(200);
  const aEvolution = await (await request(a, 'evolution')).json();
  const bEvolution = await (await request(b, 'evolution')).json();
  expect(aEvolution.overview.verified_memories_count).toBe(1);
  expect(bEvolution.overview.verified_memories_count).toBe(0);
  expect(aEvolution.overview.pending_decisions_count).toBe(0);
  expect(bEvolution.overview.pending_decisions_count).toBe(1);
  expect((await request(a, 'verified-memories/1', 'DELETE')).status).toBe(200);
  expect((await (await request(a, 'evolution')).json()).overview.verified_memories_count).toBe(0);
  expect((await request(b, 'decisions/1/reject', 'POST')).status).toBe(200);
  expect((await (await request(b, 'evolution')).json()).overview.pending_decisions_count).toBe(0);

  expect(
    (await request(a, 'tenants/tenant_default', 'PATCH', { max_tools_per_min: 180 })).status
  ).toBe(200);
  expect((await (await request(a, 'tenants')).json()).tenants[0].max_tools_per_min).toBe(180);
  expect((await (await request(b, 'tenants')).json()).tenants[0].max_tools_per_min).toBe(120);

  expect((await request(a, 'feature-flags/isolated', 'PUT', { enabled: true })).status).toBe(200);
  const aFlags = (await (await request(a, 'feature-flags')).json()).flags;
  const bFlags = (await (await request(b, 'feature-flags')).json()).flags;
  expect(aFlags.some((flag: { feature_name: string }) => flag.feature_name === 'isolated')).toBe(
    true
  );
  expect(bFlags.some((flag: { feature_name: string }) => flag.feature_name === 'isolated')).toBe(
    false
  );
});

it('preserves all 26 method/path registrations and their order', () => {
  const app = createAdminDbGovernanceRoutes({ supabaseRestRequest: async () => null });
  expect(app.routes.map(({ method, path }) => `${method} ${path}`)).toEqual([
    'GET /api/admin/governance/decisions',
    'POST /api/admin/governance/decisions/:id/promote',
    'POST /api/admin/governance/decisions/:id/reject',
    'DELETE /api/admin/governance/verified-memories/:id',
    'GET /api/admin/governance/evolution',
    'PATCH /api/admin/governance/proposals/:id',
    'POST /api/admin/governance/proposals/bulk-status',
    'POST /api/admin/governance/storage/prune',
    'PATCH /api/admin/governance/cron/:jobId',
    'GET /api/admin/governance/slots',
    'POST /api/admin/governance/agent-leases/:slotId/release',
    'PATCH /api/admin/governance/client-slots/:slotId',
    'GET /api/admin/governance/tenants',
    'PATCH /api/admin/governance/tenants/:tenantId',
    'GET /api/admin/governance/feature-flags',
    'PUT /api/admin/governance/feature-flags/:featureName',
    'GET /api/admin/governance/guardrails',
    'POST /api/admin/governance/guardrails',
    'PATCH /api/admin/governance/guardrails/:id',
    'GET /api/admin/governance/community-keys',
    'PATCH /api/admin/governance/community-keys/:id',
    'GET /api/admin/governance/crawl-policies',
    'PUT /api/admin/governance/crawl-policies/:id',
    'GET /api/admin/governance/passkeys',
    'PATCH /api/admin/governance/passkeys/:credentialId',
    'GET /api/admin/governance/system-incidents',
  ]);
});
