// @vitest-environment node
/**
 * Login user-enumeration uniformity (#649) — known-wrong-password ও unknown-email
 * একই federation path + একই response class পায়; local success আগের মতো local।
 * Raw http.createServer harness (repo-তে supertest নেই)।
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerAuthRoutes, type AuthContext } from './auth';
import { hashPassword } from '../../shared/serverSecurity';
import type { ServerUser } from '../userDirectory';

const realFetch = globalThis.fetch;
const servers: http.Server[] = [];
const LOCAL_PASSWORD = 'CorrectHorse!2026';

let upstreamCalls: string[] = [];
let upstreamStatus = 401;
let upstreamBody: unknown = { detail: 'Invalid credentials.' };

function buildUser(email: string, passwordHash: string): ServerUser {
  return {
    id: `u_${email.split('@')[0]}`,
    name: email.split('@')[0],
    email,
    passwordHash,
    role: 'user',
    isAdminEligible: false,
    isDeveloperEligible: false,
    plan: 'Pro',
    createdAt: '2026-01-01',
  };
}

function buildCtx(users: ServerUser[]): AuthContext {
  return {
    get customerDirectory() {
      return [];
    },
    get usersDb() {
      return users;
    },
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
      avatar: 'U',
      plan: user.plan,
      createdAt: user.createdAt,
      role: 'user',
      rbacRole: 'user',
      isAdminEligible: false,
      adminEmailMatched: false,
      isDeveloperEligible: false,
      adminEmails: [],
    }),
    signLocalSessionToken: (payload) => `tok_${payload.sub}_${payload.iat}`,
    verifyLocalSessionToken: () => null,
    issueLocalRefreshToken: (userId) => `rt_${userId}`,
    setRefreshTokenCookie: () => undefined,
    setAdminSessionCookie: () => undefined,
    resolveRbacUserProfile: () => ({
      isAdminEligible: false,
      adminEmailMatched: false,
      rbacRole: 'user',
      role: 'user',
      isDeveloperEligible: false,
      adminUserId: undefined,
      adminEmails: [],
    }),
    recordAudit: () => undefined,
  };
}

async function createHarness(users: ServerUser[]): Promise<string> {
  const app = express();
  app.use(express.json());
  registerAuthRoutes(app, buildCtx(users));
  const server = http.createServer(app);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function postLogin(base: string, email: string, password: string) {
  const res = await realFetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

beforeAll(() => {
  process.env.SUPREMEAI_BACKEND_URL = 'https://gateway.test';
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('https://gateway.test/api/v1/auth/login')) {
      upstreamCalls.push(url);
      return new Response(JSON.stringify(upstreamBody), {
        status: upstreamStatus,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ detail: 'not found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  });
});

beforeEach(() => {
  upstreamCalls = [];
  upstreamStatus = 401;
  upstreamBody = { detail: 'Invalid credentials.' };
});

afterAll(async () => {
  vi.restoreAllMocks();
  delete process.env.SUPREMEAI_BACKEND_URL;
  await Promise.all(servers.map((s) => new Promise<void>((resolve) => s.close(() => resolve()))));
});

describe('login enumeration uniformity (#649)', () => {
  it('known wrong-password goes through the SAME federation path as unknown email', async () => {
    const localHash = await hashPassword(LOCAL_PASSWORD);
    const base = await createHarness([buildUser('local@example.com', localHash)]);

    const known = await postLogin(base, 'local@example.com', 'WrongPass!1');
    expect(upstreamCalls.length).toBe(1);

    const unknown = await postLogin(base, 'ghost@example.com', 'WrongPass!1');
    expect(upstreamCalls.length).toBe(2);

    // একই status class + একই body (gateway same 401 reply)
    expect(known.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(known.body).toEqual(unknown.body);
  });

  it('gateway 5xx hits BOTH classes identically (no 401-vs-502 oracle)', async () => {
    upstreamStatus = 502;
    upstreamBody = { detail: 'gateway exploded' };
    const localHash = await hashPassword(LOCAL_PASSWORD);
    const base = await createHarness([buildUser('local@example.com', localHash)]);

    const known = await postLogin(base, 'local@example.com', 'WrongPass!1');
    const unknown = await postLogin(base, 'ghost@example.com', 'WrongPass!1');

    expect(known.status).toBe(502);
    expect(unknown.status).toBe(502);
    expect(known.body).toEqual(unknown.body);
    expect(upstreamCalls.length).toBe(2);
  });

  it('local SUCCESS stays local — no federation call', async () => {
    const localHash = await hashPassword(LOCAL_PASSWORD);
    const base = await createHarness([buildUser('local@example.com', localHash)]);

    const ok = await postLogin(base, 'local@example.com', LOCAL_PASSWORD);
    expect(ok.status).toBe(200);
    expect(upstreamCalls.length).toBe(0);
  });

  it('known wrong-password still counts toward lockout even when gateway 5xx', async () => {
    upstreamStatus = 500;
    upstreamBody = { detail: 'boom' };
    const localHash = await hashPassword(LOCAL_PASSWORD);
    const base = await createHarness([buildUser('lock@example.com', localHash)]);

    for (let i = 0; i < 5; i += 1) {
      const attempt = await postLogin(base, 'lock@example.com', 'WrongPass!1');
      // handler upstream >=500 কে 502-তে map করে — fate shared, কিন্তু count হয়েছে
      expect(attempt.status).toBe(502);
    }
    const locked = await postLogin(base, 'lock@example.com', 'WrongPass!1');
    expect(locked.status).toBe(429); // lockout check lookup-এর আগে
  });

  it('unknown email without gateway 401 still locks after five (existing contract)', async () => {
    const base = await createHarness([]);
    for (let i = 0; i < 5; i += 1) {
      const attempt = await postLogin(base, 'ghost2@example.com', 'Whatever!1');
      expect(attempt.status).toBe(401);
    }
    const locked = await postLogin(base, 'ghost2@example.com', 'Whatever!1');
    expect(locked.status).toBe(429);
  });
});
