// @vitest-environment node
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { registerAuthRoutes, type AuthContext } from './auth';
import { hashPassword } from '../../shared/serverSecurity';
import type { ServerUser } from '../userDirectory';

// P1 #588 — refresh double-send (#3), expires_in TTL contract (#5), per-account lockout (#8).
// Raw http.createServer harness (repo-তে supertest নেই); প্রতিটি harness নিজের
// registerAuthRoutes → নিজের rate-limit bucket ও lockout Map পায়।

const realFetch = globalThis.fetch;
const servers: http.Server[] = [];
const LOCAL_PASSWORD = 'CorrectHorse!2026';

interface Harness {
  base: string;
  ctx: AuthContext;
}

function buildUser(id: string, email: string, passwordHash: string): ServerUser {
  return {
    id,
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
    issueLocalRefreshToken: (userId) => `rt_${userId}_${Math.random().toString(36).slice(2)}`,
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

async function createHarness(users: ServerUser[]): Promise<Harness> {
  const app = express();
  app.use(express.json());
  const ctx = buildCtx(users);
  registerAuthRoutes(app, ctx);
  const server = http.createServer(app);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, ctx };
}

async function postLogin(base: string, email: string, password: string) {
  const res = await realFetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function postRefresh(
  base: string,
  body: Record<string, unknown>,
  cookie?: string
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await realFetch(`${base}/api/auth/refresh`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

let main: Harness;
let lockout: Harness;
let localPasswordHash: string;

beforeAll(async () => {
  process.env.SUPREMEAI_BACKEND_URL = 'https://gateway.test';
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('https://gateway.test/api/v1/auth/login')) {
      return new Response(JSON.stringify({ detail: 'Invalid credentials.' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    // অন্য কোনো upstream কল হবে না (signup পরীক্ষা নেই) — কখনো real network যাবে না।
    return new Response(JSON.stringify({ detail: 'not found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  });

  localPasswordHash = await hashPassword(LOCAL_PASSWORD);
  const localUser = buildUser('usr_local', 'local@example.com', localPasswordHash);
  const resetUser = buildUser('usr_reset', 'reset@example.com', localPasswordHash);
  main = await createHarness([localUser, resetUser]);
  lockout = await createHarness([localUser, resetUser]);
});

afterAll(async () => {
  vi.restoreAllMocks();
  delete process.env.SUPREMEAI_BACKEND_URL;
  await Promise.all(
    servers.map((server) => new Promise<void>((resolve) => server.close(() => resolve())))
  );
});

describe('P1 #588 auth session hardening', () => {
  it('#5 local login and refresh advertise the real 7-day session TTL (604800s)', async () => {
    const login = await postLogin(main.base, 'local@example.com', LOCAL_PASSWORD);
    expect(login.status).toBe(200);
    expect(login.body.expires_in).toBe(Math.floor(7 * 24 * 60 * 60));
  });

  it('#3 an invalid refresh body gets a single 400 and cannot destroy the cookie token', async () => {
    main.ctx.activeRefreshTokens.set('rt_seed', {
      userId: 'usr_local',
      expiresAt: Date.now() + 60_000,
    });

    const bad = await postRefresh(
      main.base,
      { refresh_token: 123 },
      'supremeai_refresh_token=rt_seed'
    );
    // parseBody নিজে 400 পাঠায়; পুরনো কোড এখানে এগিয়ে গিয়ে rotate/delete করত
    // (ERR_HTTP_HEADERS_SENT double-send + কুকি নিঃশেষ)।
    expect(bad.status).toBe(400);
    expect(main.ctx.activeRefreshTokens.has('rt_seed')).toBe(true);

    const good = await postRefresh(main.base, { refresh_token: 'rt_seed' });
    expect(good.status).toBe(200);
    expect(good.body.expires_in).toBe(Math.floor(7 * 24 * 60 * 60));
    expect(main.ctx.activeRefreshTokens.has('rt_seed')).toBe(false);
  });

  it('#8 five wrong local passwords lock the account — even the right password gets 429', async () => {
    for (let i = 0; i < 5; i += 1) {
      const attempt = await postLogin(lockout.base, 'local@example.com', 'WrongPass!1');
      expect(attempt.status).toBe(401);
    }
    const locked = await postLogin(lockout.base, 'local@example.com', 'WrongPass!1');
    expect(locked.status).toBe(429);
    const stillLocked = await postLogin(lockout.base, 'local@example.com', LOCAL_PASSWORD);
    expect(stillLocked.status).toBe(429);
  });

  it('#8 a successful login clears earlier failures for that account', async () => {
    for (let i = 0; i < 4; i += 1) {
      const attempt = await postLogin(lockout.base, 'reset@example.com', 'WrongPass!1');
      expect(attempt.status).toBe(401);
    }
    const ok = await postLogin(lockout.base, 'reset@example.com', LOCAL_PASSWORD);
    expect(ok.status).toBe(200);
    // সফল লগইনের পর আর লক থাকবে না — পরের ভুল পাসওয়ার্ড আবার 401 (429 নয়)।
    const afterReset = await postLogin(lockout.base, 'reset@example.com', 'WrongPass!1');
    expect(afterReset.status).toBe(401);
  });

  it('#8 upstream credential rejections (401) also count toward the lockout', async () => {
    for (let i = 0; i < 5; i += 1) {
      const attempt = await postLogin(main.base, 'ghost@example.com', 'Whatever!1');
      expect(attempt.status).toBe(401);
    }
    const locked = await postLogin(main.base, 'ghost@example.com', 'Whatever!1');
    expect(locked.status).toBe(429);
  });
});
