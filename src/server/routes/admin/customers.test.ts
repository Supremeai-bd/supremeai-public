// @vitest-environment node
import type { Express, Request, Response } from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerAdminCustomerRoutes, type AdminCustomersContext } from './customers';

type RouteHandler = (req: Request, res: Response) => unknown;

interface CapturedResponse {
  statusCode: number;
  body: unknown;
}

function mountCustomerRoutes(initial?: Partial<AdminCustomersContext>) {
  const routes = new Map<string, RouteHandler>();
  const fakeApp = {
    get: (path: string, fn: RouteHandler) => routes.set(`GET ${path}`, fn),
    post: (path: string, fn: RouteHandler) => routes.set(`POST ${path}`, fn),
    patch: (path: string, fn: RouteHandler) => routes.set(`PATCH ${path}`, fn),
    delete: (path: string, fn: RouteHandler) => routes.set(`DELETE ${path}`, fn),
  } as unknown as Express;

  let customers = initial?.customerDirectory ? [...initial.customerDirectory] : [];
  let users = initial?.usersDb ? [...initial.usersDb] : [];
  const auditCalls: Array<{ actor: string; action: string; resource: string; details: string }> =
    [];

  const ctx: AdminCustomersContext = {
    get customerDirectory() {
      return customers;
    },
    set customerDirectory(next) {
      customers = next;
    },
    get usersDb() {
      return users;
    },
    set usersDb(next) {
      users = next;
    },
    resolveAuditActor: (_req, explicitActor) =>
      typeof explicitActor === 'string' && explicitActor.trim() ? explicitActor : 'admin@local',
    recordAudit: (actor, action, resource, details) => {
      auditCalls.push({ actor, action, resource, details });
    },
  };

  registerAdminCustomerRoutes(fakeApp, ctx);

  async function invoke(
    key: string,
    reqInit: { body?: unknown; params?: Record<string, string> } = {}
  ): Promise<CapturedResponse> {
    const handler = routes.get(key);
    if (!handler) throw new Error(`Route not registered: ${key}`);
    const out: CapturedResponse = { statusCode: 200, body: undefined };
    const fakeRes = {
      status(code: number) {
        out.statusCode = code;
        return this;
      },
      json(payload: unknown) {
        out.body = payload;
        return this;
      },
    } as unknown as Response;
    const fakeReq = {
      body: reqInit.body,
      params: reqInit.params ?? {},
      headers: {},
    } as unknown as Request;
    await handler(fakeReq, fakeRes);
    return out;
  }

  return {
    invoke,
    getCustomers: () => customers,
    getUsers: () => users,
    auditCalls,
  };
}

describe('src/server/routes/admin/customers (#589 #17)', () => {
  const originalFetch = globalThis.fetch;
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of [
      'SUPABASE_URL',
      'SUPREMEAI_SUPABASE_URL',
      'VITE_SUPABASE_URL',
      'SUPABASE_SERVICE_ROLE_KEY',
    ]) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    for (const [key, val] of Object.entries(savedEnv)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
    vi.restoreAllMocks();
  });

  it('GET /api/admin/customers returns local-snapshot with configured=false when Supabase env is absent', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const harness = mountCustomerRoutes({
      customerDirectory: [
        {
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
        },
      ],
    });

    const res = await harness.invoke('GET /api/admin/customers');
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      provenance: 'local-snapshot',
      configured: false,
    });
    expect((res.body as { customers: unknown[] }).customers).toHaveLength(1);
  });

  it('GET /api/admin/customers merges Supabase auth.users and public.customers without duplicating emails', async () => {
    process.env.SUPABASE_URL = 'https://proj.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-secret';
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

    const harness = mountCustomerRoutes();
    const res = await harness.invoke('GET /api/admin/customers');
    const payload = res.body as {
      provenance: string;
      configured: boolean;
      customers: Array<Record<string, unknown>>;
    };

    expect(res.statusCode).toBe(200);
    expect(payload.provenance).toBe('live-supabase');
    expect(payload.configured).toBe(true);
    expect(payload.customers).toHaveLength(2);
    expect(payload.customers[0]).toMatchObject({
      id: 'cust-db-1',
      name: 'Alice Directory',
      tier: 'Enterprise',
      status: 'suspended',
      isAdminEligible: true,
      isDeveloperEligible: true,
    });
    expect(payload.customers[1]).toMatchObject({
      id: 'cust-db-2',
      email: 'bob@example.com',
      status: 'past_due',
      isAdminEligible: false,
    });
  });

  it('GET /api/admin/customers falls back to local-snapshot with configured=true when both Supabase probes fail', async () => {
    process.env.SUPABASE_URL = 'https://proj.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-secret';
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    globalThis.fetch = vi.fn(async () => {
      throw new Error('network down');
    }) as unknown as typeof fetch;

    const harness = mountCustomerRoutes();
    const res = await harness.invoke('GET /api/admin/customers');
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ provenance: 'local-snapshot', configured: true });
  });

  it('POST /api/admin/customers rejects missing name/email and creates normalized record with audit entry', async () => {
    const harness = mountCustomerRoutes();

    const bad = await harness.invoke('POST /api/admin/customers', { body: { name: 'Only Name' } });
    expect(bad.statusCode).toBe(400);

    const ok = await harness.invoke('POST /api/admin/customers', {
      body: {
        name: '  Nadia Rahman  ',
        email: '  NADIA@Example.COM ',
        tier: 'Enterprise',
        isAdminEligible: true,
        actor: 'super@supremeai.dev',
      },
    });
    expect(ok.statusCode).toBe(200);
    const created = (ok.body as { customer: Record<string, unknown> }).customer;
    expect(created).toMatchObject({
      name: 'Nadia Rahman',
      email: 'nadia@example.com',
      tier: 'Enterprise',
      status: 'active',
      isAdminEligible: true,
      isDeveloperEligible: true,
      rbacRole: 'admin',
    });
    expect(harness.getCustomers()).toHaveLength(1);
    expect(harness.auditCalls).toHaveLength(1);
    expect(harness.auditCalls[0]).toMatchObject({
      actor: 'super@supremeai.dev',
      action: 'CUSTOMER_CREATE',
      resource: 'Customer: nadia@example.com',
    });
  });

  it('PATCH /api/admin/customers/:id ignores non-allowlisted fields like id/actor and unknown keys', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const harness = mountCustomerRoutes({
      customerDirectory: [
        {
          id: 'cust_orig',
          name: 'Tariq',
          email: 'tariq@example.com',
          tier: 'Free',
          status: 'active',
          mrr: 0,
          tokensUsed: 0,
          tokenLimit: 500,
          connectedRepos: 0,
          joinedDate: today,
          lastActive: 'Today',
          region: 'Global',
          isDeveloperEligible: false,
          isAdminEligible: false,
          rbacRole: 'user',
        },
      ],
    });

    const missing = await harness.invoke('PATCH /api/admin/customers/:id', {
      params: { id: 'does_not_exist' },
      body: { name: 'Ghost' },
    });
    expect(missing.statusCode).toBe(404);

    const res = await harness.invoke('PATCH /api/admin/customers/:id', {
      params: { id: 'cust_orig' },
      body: {
        id: 'cust_hijacked',
        name: 'Tariq Updated',
        actor: 'ops@supremeai.dev',
        arbitraryInjected: 'evil',
      },
    });
    expect(res.statusCode).toBe(200);
    const updated = harness.getCustomers()[0] as unknown as Record<string, unknown>;
    expect(updated.id).toBe('cust_orig');
    expect(updated.name).toBe('Tariq Updated');
    expect('actor' in updated).toBe(false);
    expect('arbitraryInjected' in updated).toBe(false);
    expect(harness.auditCalls[0]?.actor).toBe('ops@supremeai.dev');
  });

  it('PATCH /api/admin/customers/:id syncs RBAC promotion AND demotion consistently across usersDb and customerDirectory', async () => {
    const nowIso = new Date().toISOString();
    const harness = mountCustomerRoutes({
      customerDirectory: [
        {
          id: 'cust_42',
          name: 'Samira',
          email: 'samira@example.com',
          tier: 'Pro',
          status: 'active',
          mrr: 19,
          tokensUsed: 0,
          tokenLimit: 1000,
          connectedRepos: 2,
          joinedDate: nowIso.slice(0, 10),
          lastActive: 'Today',
          region: 'SG',
          isDeveloperEligible: false,
          isAdminEligible: false,
          rbacRole: 'user',
        },
      ],
      usersDb: [
        {
          id: 'u_42',
          name: 'Samira',
          email: 'samira@example.com',
          passwordHash: 'hash',
          role: 'user',
          rbacRole: 'user',
          isAdminEligible: false,
          isDeveloperEligible: false,
          plan: 'Pro',
          createdAt: nowIso,
        },
      ],
    });

    // Promote via rbacRole
    await harness.invoke('PATCH /api/admin/customers/:id', {
      params: { id: 'cust_42' },
      body: { rbacRole: 'admin' },
    });
    expect(harness.getUsers()[0]).toMatchObject({
      role: 'admin',
      rbacRole: 'admin',
      isAdminEligible: true,
      isDeveloperEligible: true,
    });
    expect(harness.getCustomers()[0].isAdminEligible).toBe(true);

    // Demote via rbacRole alone (without passing isAdminEligible: false)
    await harness.invoke('PATCH /api/admin/customers/:id', {
      params: { id: 'cust_42' },
      body: { rbacRole: 'user' },
    });
    expect(harness.getUsers()[0]).toMatchObject({
      role: 'user',
      rbacRole: 'user',
      isAdminEligible: false,
    });
    expect(harness.getCustomers()[0].isAdminEligible).toBe(false);

    // Revoking both admin and developer flags in one request clears both
    await harness.invoke('PATCH /api/admin/customers/:id', {
      params: { id: 'cust_42' },
      body: { isAdminEligible: false, isDeveloperEligible: false },
    });
    expect(harness.getUsers()[0]).toMatchObject({
      role: 'user',
      rbacRole: 'user',
      isAdminEligible: false,
      isDeveloperEligible: false,
    });
  });

  it('DELETE /api/admin/customers/:id returns 404 when missing and reassigns ctx.customerDirectory via setter', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const harness = mountCustomerRoutes({
      customerDirectory: [
        {
          id: 'cust_del',
          name: 'Remove Me',
          email: 'remove@example.com',
          tier: 'Free',
          status: 'active',
          mrr: 0,
          tokensUsed: 0,
          tokenLimit: 100,
          connectedRepos: 0,
          joinedDate: today,
          lastActive: 'Never',
          region: 'Global',
          isDeveloperEligible: false,
        },
      ],
    });

    const missing = await harness.invoke('DELETE /api/admin/customers/:id', {
      params: { id: 'missing' },
    });
    expect(missing.statusCode).toBe(404);

    const ok = await harness.invoke('DELETE /api/admin/customers/:id', {
      params: { id: 'cust_del' },
    });
    expect(ok.statusCode).toBe(200);
    expect(harness.getCustomers()).toHaveLength(0);
    expect(harness.auditCalls[0]).toMatchObject({
      action: 'CUSTOMER_DELETE',
      resource: 'Customer: remove@example.com',
    });
  });
});
