// @vitest-environment node
/**
 * W7 (#582) — admin customers Hono port-এর টেস্ট। পুরনো Express
 * `customers.test.ts`-এর ৭টি আচরণ অক্ষত: local-snapshot/live merge
 * (auth.users↔public.customers ইমেইল-ডুপ নয়), create defaults + audit,
 * validation 400, patch + usersDb rbac sync, delete reassignment, 404s।
 * Harness: Hono `app.request` — supabase creds/audit/auth injected (docs recipe)।
 */
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminCustomersDeps } from './routes/adminCustomers';
import { createAdminCustomersRoutes } from './routes/adminCustomers';
import { resetRouteRateLimitForTests } from './routes/routeRateLimit';
import type { ServerCustomerRecord, ServerUser } from '../server/userDirectory';

function buildApp(deps: AdminCustomersDeps): Hono {
  const app = new Hono();
  app.route(
    '/',
    createAdminCustomersRoutes(() => deps)
  );
  return app;
}

describe('src/api/routes/adminCustomers — W7 Hono port', () => {
  const originalFetch = globalThis.fetch;
  const recordedAudits: Array<{
    actor: string;
    action: string;
    resource: string;
    details: string;
  }> = [];

  const today = new Date().toISOString().slice(0, 10);

  const seedCustomer = (overrides: Partial<ServerCustomerRecord> = {}): ServerCustomerRecord => ({
    id: 'cust_1',
    name: 'Local User',
    email: 'local@example.com',
    tier: 'Pro',
    status: 'active',
    mrr: 19,
    tokensUsed: 100,
    tokenLimit: 1000,
    connectedRepos: 1,
    joinedDate: today,
    lastActive: 'Just now',
    region: 'BD',
    isDeveloperEligible: false,
    ...overrides,
  });

  const seedUser = (overrides: Partial<ServerUser> = {}): ServerUser => ({
    id: 'u_1',
    name: 'Local User',
    email: 'local@example.com',
    passwordHash: 'x',
    role: 'user',
    isAdminEligible: false,
    isDeveloperEligible: false,
    plan: 'Pro',
    createdAt: today,
    ...overrides,
  });

  const baseDeps = (
    customers: ServerCustomerRecord[],
    users: ServerUser[] = []
  ): AdminCustomersDeps => ({
    customerDirectory: customers,
    usersDb: users,
    resolveAuditActor: (_req, explicit) =>
      typeof explicit === 'string' && explicit.trim() ? explicit : 'admin@local',
    recordAudit: (actor, action, resource, details) => {
      recordedAudits.push({ actor, action, resource, details });
    },
  });

  beforeEach(() => {
    recordedAudits.length = 0;
    resetRouteRateLimitForTests();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('GET returns local-snapshot with configured=false when Supabase creds are absent', async () => {
    const app = buildApp(baseDeps([seedCustomer()]));
    const res = await app.request('/api/admin/customers');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      provenance: string;
      configured: boolean;
      customers: unknown[];
    };
    expect(body).toMatchObject({ provenance: 'local-snapshot', configured: false });
    expect(body.customers).toHaveLength(1);
  });

  it('GET merges Supabase auth.users and public.customers without duplicating emails', async () => {
    const createdIso = new Date().toISOString();
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/auth/v1/admin/users')) {
        return new Response(
          JSON.stringify({
            users: [
              {
                id: 'auth-u1',
                email: 'Alice@Example.com',
                banned_until: createdIso,
                created_at: createdIso,
                user_metadata: { full_name: 'Alice Meta' },
                app_metadata: { is_admin: true },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify([
          {
            id: 'cust-db-1',
            email: 'alice@example.com',
            name: 'Alice Directory',
            tier: 'Enterprise',
            status: 'active',
            mrr: 99,
            is_developer_eligible: true,
          },
          {
            id: 'cust-db-2',
            email: 'bob@example.com',
            name: 'Bob Only',
            tier: 'Free',
            status: 'past_due',
            mrr: 0,
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as unknown as typeof fetch;

    const app = buildApp({
      ...baseDeps([]),
      supabase: {
        isConfigured: () => true,
        resolveCreds: () => ({ url: 'https://proj.supabase.co', key: 'service-role-secret' }),
      },
    });
    const res = await app.request('/api/admin/customers');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      provenance: string;
      configured: boolean;
      customers: Array<Record<string, unknown>>;
    };
    expect(body.provenance).toBe('live-supabase');
    expect(body.configured).toBe(true);
    expect(body.customers).toHaveLength(2);
    expect(body.customers[0]).toMatchObject({
      id: 'cust-db-1',
      email: 'Alice@Example.com',
      status: 'suspended', // banned_until → suspended
      mrr: 99,
      isAdminEligible: true,
    });
    expect(body.customers[1]).toMatchObject({ id: 'cust-db-2', email: 'bob@example.com' });
  });

  it('POST creates a customer with plan defaults, unshifts, and records CUSTOMER_CREATE', async () => {
    const deps = baseDeps([seedCustomer()]);
    const app = buildApp(deps);
    const res = await app.request('/api/admin/customers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: '  New Person ',
        email: 'New@Example.COM',
        actor: 'ops@admin',
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      success: boolean;
      customer: ServerCustomerRecord;
      customers: ServerCustomerRecord[];
    };
    expect(body.success).toBe(true);
    expect(body.customer.email).toBe('new@example.com');
    expect(body.customer.name).toBe('New Person');
    expect(body.customer.tier).toBe('Pro');
    expect(body.customer.id).toMatch(/^cust_\d{4}$/);
    expect(body.customers[0]!.id).toBe(body.customer.id);
    expect(deps.customerDirectory).toHaveLength(2);
    expect(recordedAudits[0]).toEqual({
      actor: 'ops@admin',
      action: 'CUSTOMER_CREATE',
      resource: 'Customer: new@example.com',
      details: 'Created Pro account (active)',
    });
  });

  it('POST without name/email returns 400', async () => {
    const app = buildApp(baseDeps([]));
    const res = await app.request('/api/admin/customers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Only Name' }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('Customer name and email are required.');
  });

  it('PATCH applies field patch, syncs usersDb rbac via setter, and audits', async () => {
    const deps = baseDeps([seedCustomer()], [seedUser({ email: 'local@example.com' })]);
    const app = buildApp(deps);
    const res = await app.request('/api/admin/customers/cust_1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mrr: 49, isAdminEligible: true, actor: 'ops@admin' }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean; customer: ServerCustomerRecord };
    expect(body.success).toBe(true);
    expect(body.customer.mrr).toBe(49);
    expect(body.customer.isAdminEligible).toBe(true);
    expect(body.customer.isDeveloperEligible).toBe(true);
    // usersDb reassignment went through the deps setter (মূল `let` binding-এর সমতুল্য)।
    expect(deps.usersDb).toHaveLength(1);
    expect(deps.usersDb[0]).toMatchObject({
      email: 'local@example.com',
      isAdminEligible: true,
      role: 'admin',
      rbacRole: 'admin',
    });
    expect(recordedAudits[0]).toEqual({
      actor: 'ops@admin',
      action: 'CUSTOMER_UPDATE',
      resource: 'Customer: local@example.com',
      details: 'Updated mrr, isAdminEligible, isDeveloperEligible',
    });
  });

  it('PATCH unknown id returns 404', async () => {
    const app = buildApp(baseDeps([seedCustomer()]));
    const res = await app.request('/api/admin/customers/cust_nope', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mrr: 1 }),
    });
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('Customer not found');
  });

  it('DELETE reassigns the directory (setter) and records CUSTOMER_DELETE; unknown id 404s', async () => {
    const deps = baseDeps([
      seedCustomer(),
      seedCustomer({ id: 'cust_2', email: 'two@example.com' }),
    ]);
    const app = buildApp(deps);

    const del = await app.request('/api/admin/customers/cust_1', { method: 'DELETE' });
    expect(del.status).toBe(200);
    const body = (await del.json()) as { success: boolean; customers: ServerCustomerRecord[] };
    expect(body.success).toBe(true);
    expect(body.customers).toHaveLength(1);
    expect(deps.customerDirectory).toHaveLength(1);
    expect(deps.customerDirectory[0]!.id).toBe('cust_2');
    expect(recordedAudits[0]).toEqual({
      actor: 'admin@local',
      action: 'CUSTOMER_DELETE',
      resource: 'Customer: local@example.com',
      details: 'Removed customer record from platform directory',
    });

    const missing = await app.request('/api/admin/customers/cust_1', { method: 'DELETE' });
    expect(missing.status).toBe(404);
  });
});
