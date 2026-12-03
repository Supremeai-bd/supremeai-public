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
    if (url.startsWith('https://gateway.test/')) {
      return new Response(JSON.stringify(upstreamBody), {
        status: upstreamStatus,
        headers: { 'Content-Type': 'application/json' },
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
  upstreamStatus = 200;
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
