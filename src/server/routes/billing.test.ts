// @vitest-environment node
/**
 * Billing route contracts (#670) — plans gateway/local fallback, wallet tier math,
 * history scoping, add-funds auth/topup/amount gates, metrics admin gate।
 *
 * Raw http harness (repo-তে supertest নেই)। `registerBillingRoutes`-এর wallet/
 * invoice/usage stores file-internal map — প্রতিটি harness instance আলাদা।
 * বিদ্যমান wallet/summary async-JWT contract `agentBillingOauthLatency.test.ts`-এ
 * থাকছে, এখানে সেগুলো নয় — tier-math ও বাকি চারটা route।
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import type { Request } from 'express';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { registerBillingRoutes, type BillingContext } from './billing';
import { PLAN_CATALOG, TOPUP_PACKAGES } from '../../config/plans';

const servers: http.Server[] = [];
const ORIGINAL_TOPUP_ENV = process.env.ALLOW_DIRECT_BILLING_TOPUP;

interface FakeCustomer {
  id: string;
  email: string;
  tier?: string;
}
interface FakeUser {
  id: string;
  email: string;
  plan?: string;
}

interface FakeState {
  customers: FakeCustomer[];
  users: FakeUser[];
  gateway: unknown;
  resolvedEmail: string | null;
  bearerEmail: string | null;
  admin: { ok: boolean; status?: number; error?: string; email?: string };
  audits: Array<{ actor: string; action: string; resource: string; details: string }>;
}

function makeCtx(state: FakeState): BillingContext {
  return {
    get customerDirectory() {
      return state.customers;
    },
    get usersDb() {
      return state.users;
    },
    fetchGatewayJson: async () => state.gateway,
    getRequestUserEmail: (req: Request) => String(req.headers['x-test-email'] || 'guest'),
    resolveAuthenticatedEmail: async () => state.resolvedEmail,
    verifyAdminAuthorization: async () => state.admin,
    verifyBearerIdentity: async (token: string) =>
      token && state.bearerEmail ? { email: state.bearerEmail } : null,
    recordAudit: (actor, action, resource, details) => {
      state.audits.push({ actor, action, resource, details });
    },
    resolveAuditActor: () => 'test-actor',
  };
}

async function createHarness(
  opts: Partial<{
    customers: FakeCustomer[];
    users: FakeUser[];
    gateway: unknown;
    resolvedEmail: string | null;
    bearerEmail: string | null;
    admin: FakeState['admin'];
  }> = {}
): Promise<{ base: string; state: FakeState }> {
  const state: FakeState = {
    customers: opts.customers ?? [],
    users: opts.users ?? [],
    gateway: opts.gateway ?? null,
    resolvedEmail: opts.resolvedEmail ?? null,
    bearerEmail: opts.bearerEmail ?? null,
    admin: opts.admin ?? { ok: false },
    audits: [],
  };
  const app = express();
  app.use(express.json());
  registerBillingRoutes(app, makeCtx(state));
  const server = http.createServer(app);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, state };
}

async function getJson(base: string, path: string, headers: Record<string, string> = {}) {
  const res = await fetch(`${base}${path}`, { headers });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function postJson(base: string, path: string, payload: unknown, token = '') {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(payload),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

beforeEach(() => {
  delete process.env.ALLOW_DIRECT_BILLING_TOPUP;
});

afterAll(async () => {
  if (ORIGINAL_TOPUP_ENV === undefined) delete process.env.ALLOW_DIRECT_BILLING_TOPUP;
  else process.env.ALLOW_DIRECT_BILLING_TOPUP = ORIGINAL_TOPUP_ENV;
  await Promise.all(servers.map((s) => new Promise<void>((resolve) => s.close(() => resolve()))));
});

describe('GET /api/billing/plans — gateway vs local fallback (#670)', () => {
  it('gateway null/garbage → local PLAN_CATALOG + TOPUP_PACKAGES (source: local)', async () => {
    const { base } = await createHarness({ gateway: null });
    const { status, body } = await getJson(base, '/api/billing/plans');
    expect(status).toBe(200);
    expect(body.source).toBe('local');
    const plans = body.plans as Record<string, unknown>;
    expect(Object.keys(plans)).toEqual(expect.arrayContaining(['Free', 'Pro', 'Enterprise']));
    expect((body.topupPackages as unknown[]).length).toBe(TOPUP_PACKAGES.length);
    expect(PLAN_CATALOG.Free.monthlyPriceUsd).toBe(0);
  });

  it('gateway object with plans map → passthrough (source: gateway)', async () => {
    const { base } = await createHarness({
      gateway: { plans: { Remote: { id: 'Remote' } }, topupPackages: [{ id: 'g1' }] },
    });
    const { body } = await getJson(base, '/api/billing/plans');
    expect(body.source).toBe('gateway');
    expect(Object.keys(body.plans as object)).toEqual(['Remote']);
    expect((body.topupPackages as Array<{ id: string }>)[0]?.id).toBe('g1');
  });

  it('gateway plans ARRAY (wrong shape) → local fallback, no crash', async () => {
    const { base } = await createHarness({ gateway: { plans: [1, 2] } });
    const { status, body } = await getJson(base, '/api/billing/plans');
    expect(status).toBe(200);
    expect(body.source).toBe('local');
  });
});

describe('GET /api/billing/wallet — tier math (#670)', () => {
  it('Pro customer → balance 29, allowance 100, customer id as user_id', async () => {
    const { base } = await createHarness({
      customers: [{ id: 'c_pro', email: 'pro@x.test', tier: 'Pro' }],
      resolvedEmail: 'pro@x.test',
    });
    const { body } = await getJson(base, '/api/billing/wallet');
    expect(body.user_id).toBe('c_pro');
    expect(body.balance_usd).toBe(29);
    expect(body.monthly_allowance_usd).toBe(100);
    expect((body.wallet as { balance: number }).balance).toBe(29);
  });

  it('Enterprise customer → allowance 500; unknown email → Free defaults (0/0, usr_ id)', async () => {
    const ent = await createHarness({
      customers: [{ id: 'c_ent', email: 'ent@x.test', tier: 'Enterprise' }],
      resolvedEmail: 'ent@x.test',
    });
    const entBody = (await getJson(ent.base, '/api/billing/wallet')).body;
    expect(entBody.monthly_allowance_usd).toBe(500);
    expect(entBody.balance_usd).toBe(199);

    const fresh = await createHarness({ resolvedEmail: 'nobody@x.test' });
    const freshBody = (await getJson(fresh.base, '/api/billing/wallet')).body;
    expect(freshBody.user_id).toBe('usr_nobody@x.test');
    expect(freshBody.balance_usd).toBe(0);
    expect(freshBody.monthly_allowance_usd).toBe(0);
  });
});

describe('GET /api/billing/summary + /analytics (#670)', () => {
  it('both aliases return zeroed totals for a fresh wallet', async () => {
    const { base } = await createHarness({ resolvedEmail: 'fresh@x.test' });
    for (const path of ['/api/billing/summary', '/api/billing/analytics']) {
      const { status, body } = await getJson(base, path);
      expect(status).toBe(200);
      expect(body).toEqual({ total_spent: 0, total_saved: 0, cached_queries: 0 });
    }
  });
});

describe('GET /api/billing/history — owner scoping (#670)', () => {
  it('no resolved identity → 401; owner sees only own invoices; admin sees all', async () => {
    process.env.ALLOW_DIRECT_BILLING_TOPUP = 'true';
    const { base, state } = await createHarness({ admin: { ok: false } });

    // কোনো resolve নেই → 401 (history fallback নেই)
    const anon = await getJson(base, '/api/billing/history');
    expect(anon.status).toBe(401);

    // দুইটা top-up invoice তৈরি: bearer a@ ও b@ (non-admin → pending)
    await postJson(base, '/api/billing/add-funds', { amount: 10 }, 'tok_a');
    state.bearerEmail = 'a@x.test';
    await postJson(base, '/api/billing/add-funds', { amount: 10 }, 'tok_a');
    state.bearerEmail = 'b@x.test';
    await postJson(base, '/api/billing/add-funds', { amount: 20 }, 'tok_b');

    // non-admin a@ → শুধু নিজের (প্রথমটা anon ছিল তাই মোট ২টা বিল, দুটোরই owner আলাদা)
    state.bearerEmail = null;
    state.resolvedEmail = 'a@x.test';
    const mine = await getJson(base, '/api/billing/history');
    expect(mine.status).toBe(200);
    const mineInvoices = mine.body.invoices as Array<{ ownerEmail?: string; amountUsd: number }>;
    expect(mineInvoices.length).toBe(1);
    expect(mineInvoices[0].ownerEmail).toBe('a@x.test');
    expect(mineInvoices[0].amountUsd).toBe(10);

    // admin → সবটা
    state.admin = { ok: true, email: 'admin@x.test' };
    const all = await getJson(base, '/api/billing/history');
    const allInvoices = all.body.invoices as unknown[];
    expect(allInvoices.length).toBe(2);
    // JSON serialize হলে দুই key আলাদা object — সমান কিন্তু identity নয়
    expect(all.body.history).toStrictEqual(all.body.invoices);
  });
});

describe('POST /api/billing/add-funds — gate ladder (#670)', () => {
  it('no bearer + no admin → 401', async () => {
    const { base } = await createHarness();
    const { status, body } = await postJson(base, '/api/billing/add-funds', { amount: 10 });
    expect(status).toBe(401);
    expect(String(body.error)).toContain('Authentication required');
  });

  it('bearer ok but topup env off + not admin → 403 (checkout/admin gate)', async () => {
    const { base } = await createHarness({ bearerEmail: 'u@x.test' });
    const { status, body } = await postJson(base, '/api/billing/add-funds', { amount: 10 }, 'tok');
    expect(status).toBe(403);
    expect(String(body.error)).toContain('administrator authorization');
  });

  it('invalid amounts → 400 (0, over 10k, NaN)', async () => {
    process.env.ALLOW_DIRECT_BILLING_TOPUP = 'true';
    const { base } = await createHarness({ bearerEmail: 'u@x.test' });
    for (const amount of [0, -5, 10001, 'abc']) {
      const { status, body } = await postJson(base, '/api/billing/add-funds', { amount }, 'tok');
      expect(status).toBe(400);
      expect(String(body.error)).toContain('between $0.01 and $10,000');
    }
  });

  it('bearer + env on → pending invoice, balance UNCHANGED, audit recorded', async () => {
    process.env.ALLOW_DIRECT_BILLING_TOPUP = 'true';
    const { base, state } = await createHarness({ bearerEmail: 'top@x.test' });
    const { status, body } = await postJson(
      base,
      '/api/billing/add-funds',
      { amount: 25, tokens: 500_000 },
      'tok'
    );
    expect(status).toBe(200);
    expect(body.success).toBe(true);
    const invoice = body.invoice as { status: string; planName: string; ownerEmail?: string };
    expect(invoice.status).toBe('pending'); // non-admin: টাকা যোগ হয় না
    expect(invoice.planName).toContain('0.50M Tokens');
    expect(invoice.ownerEmail).toBe('top@x.test');
    expect(body.balance_usd).toBe(0); // Free wallet অপরিবর্তিত
    expect(state.audits.map((a) => a.action)).toContain('BILLING_TOPUP');
  });

  it('admin → paid invoice + balance credited immediately', async () => {
    const { base } = await createHarness({
      admin: { ok: true, email: 'admin@x.test' },
    });
    const { status, body } = await postJson(base, '/api/billing/add-funds', { amount: 10 });
    expect(status).toBe(200);
    const invoice = body.invoice as { status: string; ownerEmail?: string };
    expect(invoice.status).toBe('paid');
    expect(invoice.ownerEmail).toBe('admin@x.test');
    expect(body.balance_usd).toBe(10);
  });

  it('guest identity → 401 even with env on', async () => {
    process.env.ALLOW_DIRECT_BILLING_TOPUP = 'true';
    const { base } = await createHarness({ bearerEmail: 'guest' });
    const { status, body } = await postJson(base, '/api/billing/add-funds', { amount: 5 }, 'tok');
    expect(status).toBe(401);
    expect(String(body.error)).toContain('Valid user account');
  });
});

describe('GET /metrics/usage — admin gate (#670)', () => {
  it('non-admin → ctx error passthrough (status + message)', async () => {
    const { base } = await createHarness({
      admin: { ok: false, status: 403, error: 'admin only' },
    });
    const { status, body } = await getJson(base, '/metrics/usage');
    expect(status).toBe(403);
    expect(body.error).toBe('admin only');
  });

  it('admin → { items: [], total: 0 } on a fresh store', async () => {
    const { base } = await createHarness({ admin: { ok: true, email: 'a@x.test' } });
    const { status, body } = await getJson(base, '/metrics/usage');
    expect(status).toBe(200);
    expect(body).toEqual({ items: [], total: 0 });
  });
});
