// @vitest-environment node
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { registerAuthRoutes, type AuthContext } from './auth';
import type { ServerCustomerRecord, ServerUser } from '../userDirectory';

// Covers the upstream-gateway branches of routes/auth.ts, where untyped JSON is narrowed
// field-by-field (no `any`): nested `user`, snake_case aliases, non-string junk ignored.

const realFetch = globalThis.fetch;
let server: http.Server;
let base = '';
let upstreamBody: unknown = null;
let upstreamStatus = 200;
let upstreamHeaders: Record<string, string> = {};
let upstreamShouldThrow = false;
const upstreamCalls: Array<{ url: string; method?: string; cookie?: string | null }> = [];
const rbacCalls: unknown[][] = [];

function buildCtx(): AuthContext {
  return {
    customerDirectory: [],
    usersDb: [],
    activeAuthSessions: new Map(),
    activeAdminSessions: new Map(),
    activeRefreshTokens: new Map(),
    upstreamTokenAdminCache: new Map(),
    isIpBlocked: () => false,
    platformConfig: { allowNewSignups: true },
    buildSafeAuthUser: () => {
      throw new Error('local users are not part of this test');
    },
    signLocalSessionToken: () => 'local-token',
    verifyLocalSessionToken: () => null,
    issueLocalRefreshToken: () => 'rt_local',
    setRefreshTokenCookie: () => undefined,
    setAdminSessionCookie: () => undefined,
    resolveRbacUserProfile: (...args) => {
      rbacCalls.push(args);
      const hints = args[1] as { rbacRole?: string; isAdminEligible?: boolean } | undefined;
      const isAdmin = Boolean(hints?.isAdminEligible || hints?.rbacRole === 'admin');
      return {
        isAdminEligible: isAdmin,
        adminEmailMatched: false,
        rbacRole: isAdmin ? 'admin' : 'user',
        role: isAdmin ? 'admin' : 'user',
        isDeveloperEligible: isAdmin,
        adminUserId: undefined,
        adminEmails: args[3] ?? [],
      };
    },
    recordAudit: () => undefined,
  };
}

beforeAll(async () => {
  process.env.SUPREMEAI_BACKEND_URL = 'https://gateway.test';
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    let parsedOrigin: string;
    try {
      parsedOrigin = new URL(url).origin;
    } catch {
      parsedOrigin = '';
    }
    if (parsedOrigin === 'https://gateway.test') {
      const hdrs = new Headers(init?.headers);
      upstreamCalls.push({ url, method: init?.method, cookie: hdrs.get('cookie') });
      if (upstreamShouldThrow) {
        throw new Error('upstream gateway unreachable');
      }
      return new Response(JSON.stringify(upstreamBody), {
        status: upstreamStatus,
        headers: { 'Content-Type': 'application/json', ...upstreamHeaders },
      });
    }
    return realFetch(input, init);
  });
  const app = express();
  app.use(express.json());
  registerAuthRoutes(app, buildCtx());
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(() => {
  rbacCalls.length = 0;
  upstreamCalls.length = 0;
  upstreamStatus = 200;
  upstreamHeaders = {};
  upstreamShouldThrow = false;
});

afterAll(async () => {
  vi.restoreAllMocks();
  delete process.env.SUPREMEAI_BACKEND_URL;
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function postLogin() {
  const res = await realFetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'Remote@Example.com', password: 'pw' }),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

describe('routes/auth upstream narrowing', () => {
  it('reads the nested user object, snake_case aliases and string-only admin emails', async () => {
    upstreamBody = {
      access_token: 'sk-upstream',
      admin_emails: ['ops@example.com', 42, null],
      user: { user_id: 'usr-abc', name: 'Remote', rbac_role: 'admin', plan: 'Enterprise' },
    };
    const { status, body } = await postLogin();
    expect(status).toBe(200);
    const user = body.user as Record<string, unknown>;
    expect(user).toMatchObject({
      id: 'usr-abc',
      name: 'Remote',
      email: 'remote@example.com',
      role: 'admin',
      plan: 'Enterprise',
      adminEmails: ['ops@example.com'],
    });
    expect(rbacCalls[0][1]).toMatchObject({ rbacRole: 'admin' });
    expect(rbacCalls[0][4]).toBe('admin');
  });

  it('ignores non-string role/plan values instead of trusting them', async () => {
    upstreamBody = { token: 'sk-upstream', role: { admin: true }, plan: 7, id: 'usr-x' };
    const { status, body } = await postLogin();
    expect(status).toBe(200);
    const user = body.user as Record<string, unknown>;
    expect(user.role).toBe('user');
    expect(user.plan).toBe('Pro');
    expect(rbacCalls[0][4]).toBeUndefined();
  });

  it('merges /me payloads with a nested user for upstream tokens', async () => {
    upstreamBody = {
      adminEmails: ['a@example.com'],
      user: { email: 'Me@Example.com', id: 'usr-me', is_admin: true },
    };
    const res = await realFetch(`${base}/api/auth/me`, {
      headers: { Authorization: 'Bearer sk-upstream-session' },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      id: 'usr-me',
      email: 'me@example.com',
      role: 'admin',
      adminEmails: ['a@example.com'],
    });
  });

  it('returns 401 when the upstream rejects the session', async () => {
    upstreamStatus = 401;
    upstreamBody = { detail: 'expired' };
    const res = await realFetch(`${base}/api/auth/me`, {
      headers: { Authorization: 'Bearer sk-upstream-session' },
    });
    expect(res.status).toBe(401);
  });
});

// #587 ফাইন্ডিং #1 — signup phantom-fallback hardening:
// upstream ব্যর্থ হলে আর নীরবে ইন-মেমরি usersDb-তে অ্যাকাউন্ট তৈরি হবে না (সৎ error);
// লোকাল ফলব্যাক কেবল SUPREMEAI_ALLOW_LOCAL_SIGNUP_FALLBACK=true explicit opt-in-এ।
describe('signup phantom-fallback hardening (#587 finding #1)', () => {
  const usersDb: ServerUser[] = [];
  const customerDirectory: ServerCustomerRecord[] = [];
  let localServer: http.Server;
  let localBase = '';

  function localCtx(): AuthContext {
    return {
      customerDirectory,
      usersDb,
      activeAuthSessions: new Map(),
      activeAdminSessions: new Map(),
      activeRefreshTokens: new Map(),
      upstreamTokenAdminCache: new Map(),
      isIpBlocked: () => false,
      platformConfig: { allowNewSignups: true },
      buildSafeAuthUser: (user) => ({
        id: user.id,
        user_id: user.id,
        name: user.name,
        email: user.email,
        avatar: user.name.charAt(0).toUpperCase(),
        plan: user.plan,
        role: user.role,
        rbacRole: user.rbacRole,
        isAdminEligible: user.isAdminEligible,
        adminEmailMatched: false,
        isDeveloperEligible: user.isDeveloperEligible ?? false,
        adminEmails: [],
        createdAt: user.createdAt,
      }),
      signLocalSessionToken: () => 'local-token',
      verifyLocalSessionToken: () => null,
      issueLocalRefreshToken: () => 'rt_local',
      setRefreshTokenCookie: () => undefined,
      setAdminSessionCookie: () => undefined,
      resolveRbacUserProfile: () => ({
        isAdminEligible: false,
        adminEmailMatched: false,
        rbacRole: 'user',
        role: 'user',
        isDeveloperEligible: false,
        adminEmails: [],
      }),
      recordAudit: () => undefined,
    };
  }

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    registerAuthRoutes(app, localCtx());
    localServer = http.createServer(app);
    await new Promise<void>((resolve) => localServer.listen(0, '127.0.0.1', resolve));
    localBase = `http://127.0.0.1:${(localServer.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => localServer.close(() => resolve()));
  });

  afterEach(() => {
    usersDb.length = 0;
    customerDirectory.length = 0;
    vi.unstubAllEnvs();
  });

  async function postSignup() {
    const res = await realFetch(`${localBase}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'New User', email: 'New@Example.com', password: 'pw12345678' }),
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  }

  it('upstream 500 → সৎ ফরওয়ার্ড; usersDb/customerDirectory-তে কোনো phantom অ্যাকাউন্ট নয়', async () => {
    upstreamStatus = 500;
    upstreamBody = {};
    const { status, body } = await postSignup();
    expect(status).toBe(500);
    expect(String(body.error)).toContain('HTTP 500');
    expect(usersDb).toHaveLength(0);
    expect(customerDirectory).toHaveLength(0);
  });

  it('upstream 429 → সৎ ফরওয়ার্ড; phantom signup নয়', async () => {
    upstreamStatus = 429;
    upstreamBody = {};
    const { status } = await postSignup();
    expect(status).toBe(429);
    expect(usersDb).toHaveLength(0);
    expect(customerDirectory).toHaveLength(0);
  });

  it('SUPREMEAI_ALLOW_LOCAL_SIGNUP_FALLBACK=true হলে legacy লোকাল রেজিস্ট্রেশন চলে (explicit opt-in)', async () => {
    vi.stubEnv('SUPREMEAI_ALLOW_LOCAL_SIGNUP_FALLBACK', 'true');
    upstreamStatus = 500;
    upstreamBody = {};
    const { status, body } = await postSignup();
    expect(status).toBe(200);
    expect(body.token).toBe('local-token');
    expect(usersDb).toHaveLength(1);
    expect(usersDb[0].email).toBe('new@example.com');
    expect(customerDirectory).toHaveLength(1);
  });

  it('upstream 409 ফরওয়ার্ড অপরিবর্তিত থাকে (রিগ্রেশন গার্ড)', async () => {
    upstreamStatus = 409;
    upstreamBody = { detail: 'exists' };
    const { status, body } = await postSignup();
    expect(status).toBe(409);
    expect(body.error).toBe('exists');
    expect(usersDb).toHaveLength(0);
  });
});

describe('signup success, upstream refresh & local token rotation (#589 #14)', () => {
  const usersDb: ServerUser[] = [];
  const customerDirectory: ServerCustomerRecord[] = [];
  const activeAuthSessions = new Map<string, string>();
  const activeAdminSessions = new Map<string, string>();
  const activeRefreshTokens = new Map<string, { userId: string; expiresAt: number }>();
  const platformConfig = { allowNewSignups: true };
  let ipBlocked = false;
  let refreshCounter = 0;
  const setRefreshCookieCalls: string[] = [];
  const setAdminCookieCalls: string[] = [];
  let rotServer: http.Server;
  let rotBase = '';

  function buildRotationCtx(): AuthContext {
    return {
      customerDirectory,
      usersDb,
      activeAuthSessions,
      activeAdminSessions,
      activeRefreshTokens,
      upstreamTokenAdminCache: new Map(),
      isIpBlocked: () => ipBlocked,
      platformConfig,
      buildSafeAuthUser: (user) => ({
        id: user.id,
        user_id: user.id,
        name: user.name,
        email: user.email,
        avatar: user.name.charAt(0).toUpperCase(),
        plan: user.plan,
        role: user.role,
        rbacRole: user.rbacRole,
        isAdminEligible: user.isAdminEligible,
        adminEmailMatched: false,
        isDeveloperEligible: user.isDeveloperEligible ?? false,
        adminEmails: [],
        createdAt: user.createdAt,
      }),
      signLocalSessionToken: (payload) => `tok_rot_${String(payload.sub)}_${refreshCounter}`,
      verifyLocalSessionToken: () => null,
      issueLocalRefreshToken: (userId) => {
        refreshCounter += 1;
        const next = `rt_rotated_${refreshCounter}`;
        activeRefreshTokens.set(next, { userId, expiresAt: Date.now() + 60_000 });
        return next;
      },
      setRefreshTokenCookie: (_req, _res, token) => {
        setRefreshCookieCalls.push(token);
      },
      setAdminSessionCookie: (_req, _res, token) => {
        setAdminCookieCalls.push(token);
      },
      resolveRbacUserProfile: (_email, hints) => {
        const isAdmin = Boolean(hints?.isAdminEligible || hints?.rbacRole === 'admin');
        return {
          isAdminEligible: isAdmin,
          adminEmailMatched: false,
          rbacRole: isAdmin ? 'admin' : 'user',
          role: isAdmin ? 'admin' : 'user',
          isDeveloperEligible: isAdmin,
          adminEmails: [],
        };
      },
      recordAudit: () => undefined,
    };
  }

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    registerAuthRoutes(app, buildRotationCtx());
    rotServer = http.createServer(app);
    await new Promise<void>((resolve) => rotServer.listen(0, '127.0.0.1', resolve));
    rotBase = `http://127.0.0.1:${(rotServer.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => rotServer.close(() => resolve()));
  });

  afterEach(() => {
    usersDb.length = 0;
    customerDirectory.length = 0;
    activeAuthSessions.clear();
    activeAdminSessions.clear();
    activeRefreshTokens.clear();
    platformConfig.allowNewSignups = true;
    ipBlocked = false;
    refreshCounter = 0;
    setRefreshCookieCalls.length = 0;
    setAdminCookieCalls.length = 0;
    vi.unstubAllEnvs();
    process.env.SUPREMEAI_BACKEND_URL = 'https://gateway.test';
  });

  it('upstream signup (/api/v1/auth/register) narrows nested user, sets admin + refresh cookies, and ignores non-string junk', async () => {
    upstreamStatus = 200;
    upstreamBody = {
      access_token: 'up_signup_tok',
      refresh_token: 'up_signup_rt',
      user: {
        user_id: 'u_remote_9',
        name: 'Ayesha',
        role: { bad: true },
        plan: 42,
        is_admin_eligible: true,
      },
    };

    const res = await realFetch(`${rotBase}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Ayesha',
        email: 'Ayesha@Example.com',
        password: 'pw-strong-1234',
      }),
    });
    const body = (await res.json()) as {
      token: string;
      refresh_token: string;
      isAdminEligible: boolean;
      user: { id: string; email: string; plan: string };
    };

    expect(res.status).toBe(200);
    expect(body.token).toBe('up_signup_tok');
    expect(body.refresh_token).toBe('up_signup_rt');
    expect(body.isAdminEligible).toBe(true);
    expect(body.user).toMatchObject({
      id: 'u_remote_9',
      email: 'ayesha@example.com',
      plan: 'Free',
    });
    expect(setAdminCookieCalls).toEqual(['up_signup_tok']);
    expect(setRefreshCookieCalls).toEqual(['up_signup_rt']);
  });

  it('signup rejects blocked IPs (403), paused registrations (403), and local duplicate email (409) without calling upstream', async () => {
    ipBlocked = true;
    const blockedRes = await realFetch(`${rotBase}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'A', email: 'a@example.com', password: 'pw12345678' }),
    });
    expect(blockedRes.status).toBe(403);

    ipBlocked = false;
    platformConfig.allowNewSignups = false;
    const pausedRes = await realFetch(`${rotBase}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'A', email: 'a@example.com', password: 'pw12345678' }),
    });
    expect(pausedRes.status).toBe(403);

    platformConfig.allowNewSignups = true;
    usersDb.push({
      id: 'u_dup',
      name: 'Dup',
      email: 'dup@example.com',
      passwordHash: 'hash',
      role: 'user',
      isAdminEligible: false,
      isDeveloperEligible: false,
      plan: 'Free',
      createdAt: new Date().toISOString(),
    });
    const dupRes = await realFetch(`${rotBase}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Dup', email: 'DUP@example.com', password: 'pw12345678' }),
    });
    expect(dupRes.status).toBe(409);
    expect(upstreamCalls).toHaveLength(0);
  });

  it('upstream refresh forwards non-rt cookie token, appends upstream Set-Cookie, and rotates refresh cookie', async () => {
    upstreamStatus = 200;
    upstreamHeaders = { 'Set-Cookie': 'edge_session=xyz; Path=/; HttpOnly' };
    upstreamBody = {
      access_token: 'up_access_new',
      refreshToken: 'up_refresh_rotated',
      user: { email: 'active@example.com' },
    };

    const res = await realFetch(`${rotBase}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: 'supremeai_refresh_token=opaque_upstream_rt_1',
      },
      body: JSON.stringify({}),
    });
    const body = (await res.json()) as { access_token: string; refreshToken: string };

    expect(res.status).toBe(200);
    expect(body.access_token).toBe('up_access_new');
    expect(setRefreshCookieCalls).toEqual(['up_refresh_rotated']);
    expect(res.headers.get('set-cookie')).toContain('edge_session=xyz');
    expect(upstreamCalls[0]?.url).toBe('https://gateway.test/api/v1/auth/refresh');
  });

  it('upstream refresh rejects locally suspended customers with 403 without emitting cookies (#663 parity)', async () => {
    customerDirectory.push({
      id: 'cust_susp',
      name: 'Suspended',
      email: 'suspended@example.com',
      tier: 'Pro',
      status: 'suspended',
      mrr: 0,
      tokensUsed: 0,
      tokenLimit: 1000,
      connectedRepos: 0,
      joinedDate: new Date().toISOString().slice(0, 10),
      lastActive: 'Today',
      region: 'BD',
      isDeveloperEligible: false,
    });
    upstreamStatus = 200;
    upstreamBody = {
      access_token: 'should_not_leak',
      refresh_token: 'should_not_set',
      user: { email: 'SUSPENDED@example.com' },
    };

    const res = await realFetch(`${rotBase}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: 'opaque_upstream_rt_2' }),
    });

    expect(res.status).toBe(403);
    expect(setRefreshCookieCalls).toEqual([]);
  });

  it('upstream refresh returns 401 on rejection, missing token payload, or network failure', async () => {
    upstreamStatus = 401;
    upstreamBody = { error: 'revoked' };
    const rejRes = await realFetch(`${rotBase}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: 'opaque_revoked' }),
    });
    expect(rejRes.status).toBe(401);

    upstreamStatus = 200;
    upstreamBody = { ok: true };
    const emptyTokRes = await realFetch(`${rotBase}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: 'opaque_empty_payload' }),
    });
    expect(emptyTokRes.status).toBe(401);

    upstreamShouldThrow = true;
    const errRes = await realFetch(`${rotBase}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: 'opaque_err' }),
    });
    expect(errRes.status).toBe(401);
  });

  it('local rt_ refresh rotates once and rejects replay of the consumed token with 401', async () => {
    usersDb.push({
      id: 'u_rot',
      name: 'Rafiq',
      email: 'rafiq@example.com',
      passwordHash: 'hash',
      role: 'user',
      isAdminEligible: false,
      isDeveloperEligible: false,
      plan: 'Pro',
      createdAt: new Date().toISOString(),
    });
    activeRefreshTokens.set('rt_initial_1', { userId: 'u_rot', expiresAt: Date.now() + 60_000 });

    const first = await realFetch(`${rotBase}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: 'rt_initial_1' }),
    });
    const firstBody = (await first.json()) as { token: string; refresh_token: string };
    expect(first.status).toBe(200);
    expect(firstBody.refresh_token).toBe('rt_rotated_1');
    expect(activeRefreshTokens.has('rt_initial_1')).toBe(false);
    expect(activeRefreshTokens.has('rt_rotated_1')).toBe(true);
    expect(activeAuthSessions.get(firstBody.token)).toBe('u_rot');
    expect(setRefreshCookieCalls).toEqual(['rt_rotated_1']);

    // Replay of consumed old token must fail with 401
    const replay = await realFetch(`${rotBase}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: 'rt_initial_1' }),
    });
    expect(replay.status).toBe(401);

    // Malformed body returns 400 without consuming the valid rotated cookie token (#588 #3)
    const malformed = await realFetch(`${rotBase}/api/auth/refresh`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: 'supremeai_refresh_token=rt_rotated_1',
      },
      body: JSON.stringify({ refresh_token: 12345 }),
    });
    expect(malformed.status).toBe(400);
    expect(activeRefreshTokens.has('rt_rotated_1')).toBe(true);
  });

  it('local rt_ refresh purges expired, orphaned, and suspended tokens appropriately', async () => {
    activeRefreshTokens.set('rt_exp', { userId: 'u_none', expiresAt: Date.now() - 1000 });
    const expRes = await realFetch(`${rotBase}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: 'rt_exp' }),
    });
    expect(expRes.status).toBe(401);
    expect(activeRefreshTokens.has('rt_exp')).toBe(false);

    activeRefreshTokens.set('rt_orphan', { userId: 'u_missing', expiresAt: Date.now() + 60_000 });
    const orphanRes = await realFetch(`${rotBase}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: 'rt_orphan' }),
    });
    expect(orphanRes.status).toBe(401);
    expect(activeRefreshTokens.has('rt_orphan')).toBe(false);

    usersDb.push({
      id: 'u_ban',
      name: 'Banned',
      email: 'banned@example.com',
      passwordHash: 'hash',
      role: 'user',
      isAdminEligible: false,
      isDeveloperEligible: false,
      plan: 'Free',
      createdAt: new Date().toISOString(),
    });
    customerDirectory.push({
      id: 'cust_ban',
      name: 'Banned',
      email: 'banned@example.com',
      tier: 'Free',
      status: 'suspended',
      mrr: 0,
      tokensUsed: 0,
      tokenLimit: 100,
      connectedRepos: 0,
      joinedDate: new Date().toISOString().slice(0, 10),
      lastActive: 'Never',
      region: 'Global',
      isDeveloperEligible: false,
    });
    activeRefreshTokens.set('rt_ban', { userId: 'u_ban', expiresAt: Date.now() + 60_000 });
    const banRes = await realFetch(`${rotBase}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: 'rt_ban' }),
    });
    expect(banRes.status).toBe(403);
    expect(activeRefreshTokens.has('rt_ban')).toBe(false);
  });
});
