// @vitest-environment node
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express, { type Request } from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServerIdentityManager, type ServerUser } from '../userDirectory';
import { signSessionToken } from '../../shared/serverSecurity';

/**
 * #923 evidence boundary for the local Node identity manager.
 *
 * This suite uses synthetic, locally signed sessions and an ephemeral HTTP server. It does not
 * claim to validate the private gateway's JWT issuer/audience/JWKS configuration or Supabase RLS.
 */
const ROOT = process.cwd();
const ENV_KEYS = [
  'AUTH_TOKEN_SECRET',
  'SESSION_SECRET',
  'ADMIN_EMAIL',
  'ADMIN_EMAILS',
  'ADMIN_USER_IDS',
  'REDIS_URL',
  'SUPREMEAI_BACKEND_URL',
] as const;
const savedEnv: Record<string, string | undefined> = {};
const realFetch = globalThis.fetch;

function readRepoFile(...parts: string[]): string {
  return fs.readFileSync(path.join(ROOT, ...parts), 'utf8');
}

function makeUser(id: string, email: string, isAdminEligible = false): ServerUser {
  return {
    id,
    name: email.split('@')[0],
    email,
    passwordHash: 'test-only-not-a-password-hash',
    role: isAdminEligible ? 'admin' : 'user',
    isAdminEligible,
    isDeveloperEligible: false,
    plan: isAdminEligible ? 'Enterprise' : 'Pro',
    createdAt: '2026-01-01',
  };
}

function makeIdentityManager(
  users: ServerUser[] = [
    makeUser('tenant-a-user', 'tenant-a@example.test'),
    makeUser('tenant-b-user', 'tenant-b@example.test'),
    makeUser('admin-user', 'security-admin@example.test', true),
  ]
) {
  return createServerIdentityManager({
    getUsersDb: () => users,
    getCustomerDirectory: () => [],
    isHttpsRequest: () => false,
  });
}

async function withServer(
  setup: (app: express.Express) => void,
  run: (baseUrl: string) => Promise<void>
): Promise<void> {
  const app = express();
  app.use(express.json());
  setup(app);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function requestJson(
  url: string,
  options: {
    method?: string;
    token?: string;
    headers?: Record<string, string>;
    body?: unknown;
  } = {}
): Promise<{ status: number; text: string; body: Record<string, unknown> }> {
  const response = await realFetch(url, {
    method: options.method || 'GET',
    headers: {
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    // All harness endpoints are JSON; retain a safe empty result for useful assertion failures.
  }
  return { status: response.status, text, body };
}

beforeEach(() => {
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
  process.env.AUTH_TOKEN_SECRET = 'security-matrix-local-secret-not-for-production';
  process.env.ADMIN_EMAIL = '';
  process.env.ADMIN_EMAILS = '';
  process.env.ADMIN_USER_IDS = '';
  process.env.SUPREMEAI_BACKEND_URL = 'https://gateway.test';
  delete process.env.SESSION_SECRET;
  delete process.env.REDIS_URL;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const key of ENV_KEYS) {
    const prior = savedEnv[key];
    if (prior === undefined) delete process.env[key];
    else process.env[key] = prior;
  }
});

describe('auth and authorization boundary matrix (#923)', () => {
  it('denies anonymous callers, malformed/expired/forged local sessions, and user-to-admin escalation', async () => {
    const identity = makeIdentityManager();
    const userToken = identity.signLocalSessionToken({
      sub: 'tenant-a-user',
      email: 'tenant-a@example.test',
      iat: Date.now(),
      role: 'user',
    });
    const adminToken = identity.signLocalSessionToken({
      sub: 'admin-user',
      email: 'security-admin@example.test',
      iat: Date.now(),
      role: 'admin',
    });
    const expiredToken = identity.signLocalSessionToken({
      sub: 'tenant-a-user',
      email: 'tenant-a@example.test',
      iat: Date.now() - 120_000,
      exp: Date.now() - 60_000,
      role: 'user',
    });
    const wrongSignature = signSessionToken(
      {
        sub: 'admin-user',
        email: 'security-admin@example.test',
        iat: Date.now(),
        role: 'admin',
      },
      'a-different-secret-that-is-not-configured'
    );
    const invalidTokens = ['tok_malformed-local-session', expiredToken, wrongSignature];
    const sideEffects: string[] = [];
    const logSpies = [
      vi.spyOn(console, 'info').mockImplementation(() => {}),
      vi.spyOn(console, 'log').mockImplementation(() => {}),
      vi.spyOn(console, 'warn').mockImplementation(() => {}),
      vi.spyOn(console, 'error').mockImplementation(() => {}),
    ];

    await withServer(
      (app) => {
        app.get('/private', identity.requireAuthMiddleware, (req, res) => {
          const auth = (
            req as Request & {
              authIdentity?: { email: string; userId?: string; isAdmin: boolean };
            }
          ).authIdentity;
          res.json({ email: auth?.email, userId: auth?.userId, isAdmin: auth?.isAdmin });
        });
        app.post('/admin/mutate', identity.requireAdminMiddleware, (req, res) => {
          sideEffects.push(String(req.body?.change || 'unspecified'));
          res.json({ ok: true, actor: 'verified-admin' });
        });
      },
      async (baseUrl) => {
        const anonymous = await requestJson(`${baseUrl}/private`, {
          headers: { 'X-Tenant-ID': 'tenant-b', 'X-User-ID': 'admin-user' },
        });
        expect(anonymous.status).toBe(401);
        expect(anonymous.text).not.toContain('admin-user');

        const normalUser = await requestJson(`${baseUrl}/private`, { token: userToken });
        expect(normalUser.status).toBe(200);
        expect(normalUser.body).toMatchObject({
          email: 'tenant-a@example.test',
          userId: 'tenant-a-user',
          isAdmin: false,
        });

        for (const token of invalidTokens) {
          const denied = await requestJson(`${baseUrl}/private`, { token });
          expect(denied.status).toBe(401);
          expect(denied.text).not.toContain(token);
          expect(denied.text).not.toContain('tenant-a@example.test');
        }

        const anonymousAdmin = await requestJson(`${baseUrl}/admin/mutate`, {
          method: 'POST',
          headers: { 'X-Admin-Role': 'admin', 'X-Tenant-ID': 'tenant-a' },
          body: { role: 'admin', ownerId: 'admin-user', change: 'anonymous-attempt' },
        });
        expect(anonymousAdmin.status).toBe(401);
        expect(sideEffects).toEqual([]);

        const forgedUserAdmin = await requestJson(`${baseUrl}/admin/mutate`, {
          method: 'POST',
          token: userToken,
          headers: { 'X-Admin-Role': 'admin', 'X-Tenant-ID': 'security-admin' },
          body: {
            role: 'admin',
            isAdmin: true,
            ownerId: 'admin-user',
            tenantId: 'security-admin',
            change: 'forged-user-attempt',
          },
        });
        expect(forgedUserAdmin.status).toBe(403);
        expect(forgedUserAdmin.text).not.toContain(userToken);
        expect(sideEffects).toEqual([]);

        const acceptedAdmin = await requestJson(`${baseUrl}/admin/mutate`, {
          method: 'POST',
          token: adminToken,
          body: { change: 'authorized-admin-write' },
        });
        expect(acceptedAdmin.status).toBe(200);
        expect(sideEffects).toEqual(['authorized-admin-write']);

        const observedLogs = JSON.stringify(logSpies.flatMap((spy) => spy.mock.calls));
        for (const sensitive of [
          ...invalidTokens,
          userToken,
          adminToken,
          'tenant-a@example.test',
        ]) {
          expect(observedLogs).not.toContain(sensitive);
        }
      }
    );
  });

  it('delegates external JWT rejection to the configured gateway; this mocked 401 is not issuer/audience proof', async () => {
    const identity = makeIdentityManager();
    const wrongIssuerAudienceJwt = [
      Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'),
      Buffer.from(
        JSON.stringify({
          sub: 'tenant-a-user',
          iss: 'https://wrong-issuer.example.test',
          aud: 'wrong-audience',
          exp: Math.floor(Date.now() / 1000) + 60,
        })
      ).toString('base64url'),
      'synthetic-invalid-signature',
    ].join('.');
    const upstreamCalls: Array<{ url: string; authorization: string | null }> = [];
    const gatewayFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      upstreamCalls.push({
        url,
        authorization: new Headers(init?.headers).get('authorization'),
      });
      return Response.json({ detail: 'invalid token claims' }, { status: 401 });
    });
    vi.stubGlobal('fetch', gatewayFetch);
    const logSpies = [
      vi.spyOn(console, 'info').mockImplementation(() => {}),
      vi.spyOn(console, 'log').mockImplementation(() => {}),
      vi.spyOn(console, 'warn').mockImplementation(() => {}),
      vi.spyOn(console, 'error').mockImplementation(() => {}),
    ];

    await withServer(
      (app) => {
        app.get('/private', identity.requireAuthMiddleware, (_req, res) => res.json({ ok: true }));
      },
      async (baseUrl) => {
        const rejected = await requestJson(`${baseUrl}/private`, { token: wrongIssuerAudienceJwt });
        expect(rejected.status).toBe(401);
        expect(rejected.text).not.toContain(wrongIssuerAudienceJwt);
        expect(rejected.text).not.toContain('invalid token claims');
      }
    );
    expect(upstreamCalls).toEqual([
      {
        url: 'https://gateway.test/api/v1/auth/me',
        authorization: `Bearer ${wrongIssuerAudienceJwt}`,
      },
    ]);
    const observedLogs = JSON.stringify(logSpies.flatMap((spy) => spy.mock.calls));
    expect(observedLogs).not.toContain(wrongIssuerAudienceJwt);
    expect(observedLogs).not.toContain('tenant-a@example.test');
  });

  it('keeps upstream session-cache entries token-specific and stores only token digests as keys', async () => {
    const responses: Record<string, { email: string; user_id: string }> = {
      'remote-session-tenant-a': { email: 'tenant-a@example.test', user_id: 'tenant-a-user' },
      'remote-session-tenant-b': { email: 'tenant-b@example.test', user_id: 'tenant-b-user' },
    };
    const observedTokens: string[] = [];
    const gatewayFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const authorization = new Headers(init?.headers).get('authorization') || '';
      const token = authorization.replace(/^Bearer\s+/i, '');
      observedTokens.push(token);
      return Response.json({ user: responses[token] }, { status: 200 });
    });
    vi.stubGlobal('fetch', gatewayFetch);
    const identity = makeIdentityManager();

    const tenantA = await identity.verifyBearerIdentity('remote-session-tenant-a');
    const tenantB = await identity.verifyBearerIdentity('remote-session-tenant-b');
    const tenantAAgain = await identity.verifyBearerIdentity('remote-session-tenant-a');

    expect(tenantA).toMatchObject({ email: 'tenant-a@example.test', userId: 'tenant-a-user' });
    expect(tenantB).toMatchObject({ email: 'tenant-b@example.test', userId: 'tenant-b-user' });
    expect(tenantAAgain).toEqual(tenantA);
    expect(gatewayFetch).toHaveBeenCalledTimes(2);
    expect(observedTokens).toEqual(['remote-session-tenant-a', 'remote-session-tenant-b']);
    expect(identity.upstreamTokenAdminCache.size).toBe(2);
    for (const cacheKey of identity.upstreamTokenAdminCache.keys()) {
      expect(cacheKey).toMatch(/^[a-f0-9]{64}$/);
      expect(cacheKey).not.toContain('remote-session');
    }
  });
});

describe('source and migration reference reflection (#923)', () => {
  it('keeps the gateway/core/admin/resource route inventory anchored to the current bootstrap', () => {
    const bootstrap = readRepoFile('server.ts');
    for (const marker of [
      'registerAuthRoutes(app',
      'registerAuthTotpRoutes(app',
      'registerProjectsRoutes(app',
      'registerTeamRoutes(app',
      'registerPreferencesRoutes(app',
      'registerEdgeParityRoutes(app',
      'registerStreamRoutes(app',
      'registerConversationsRoutes(app',
      'registerControlPlaneRoutes(app',
      'requireAdminMiddleware',
      'requireAuthMiddleware',
    ]) {
      expect(bootstrap).toContain(marker);
    }

    const apiApp = readRepoFile('src', 'api', 'app.ts');
    expect(apiApp).toContain('createSyncRoutes');
    expect(apiApp).toContain('createWorkspaceRoutes');

    const workspaceRoutes = readRepoFile('src', 'api', 'routes', 'workspace.ts');
    expect(workspaceRoutes).toContain('deps.requireWorkspaceAuth');
    expect(workspaceRoutes).toContain('resolveVaultIdentity');

    const workspaceNode = readRepoFile('src', 'server', 'workspaceNodeDeps.ts');
    expect(workspaceNode).toContain('ownerEmail: identity');
    expect(workspaceNode).toContain("(r.ownerEmail || '') === identity");
    expect(workspaceNode).toContain("(existing.ownerEmail || '') !== identity");

    const stream = readRepoFile('src', 'server', 'routes', 'stream.ts');
    expect(stream).toContain('Identity is read only from server-side verification');
    expect(stream).toContain('verifiedUsageIdentity?.userId');

    const sync = readRepoFile('src', 'api', 'routes', 'sync.ts');
    expect(sync).toContain('function extractSyncToken');
    expect(sync).toContain("c.req.header('Authorization')");
    expect(sync).toContain('backend.subscribe(userKey');
  });

  it('reflects tracked Supabase RLS policies without claiming a live authenticated-role test', () => {
    const memories = readRepoFile(
      'supabase',
      'migrations',
      '20261126040000_memories_ssot_phase0.sql'
    );
    expect(memories).toContain('ALTER TABLE public.memories ENABLE ROW LEVEL SECURITY;');
    expect(memories).toContain('ALTER TABLE public.memory_events ENABLE ROW LEVEL SECURITY;');
    expect(memories).toContain('owner_id = auth.uid()');
    expect(memories).toContain("workspace_id IS NOT NULL AND status = 'confirmed'");

    const contributedKeys = readRepoFile(
      'supabase',
      'migrations',
      '20261124021500_user_contributed_api_keys_and_bonus_quotas.sql'
    );
    expect(contributedKeys).toContain('auth.uid()::text = user_id');
    expect(contributedKeys).toContain("auth.jwt() ->> 'role' = 'service_role'");

    const completionUsage = readRepoFile(
      'supabase',
      'migrations',
      '20261209200441_completion_usage_ledger.sql'
    );
    expect(completionUsage).toContain(
      'ALTER TABLE public.completion_usage ENABLE ROW LEVEL SECURITY;'
    );
    expect(completionUsage).toContain(
      'REVOKE ALL ON public.completion_usage FROM PUBLIC, anon, authenticated;'
    );
    expect(completionUsage).toContain('GRANT INSERT ON public.completion_usage TO service_role;');

    const team = readRepoFile(
      'supabase',
      'migrations',
      '20261127163844_team_members_and_team_chat.sql'
    );
    expect(team).toContain('ALTER TABLE public.team_members ENABLE ROW LEVEL SECURITY;');
    expect(team).toContain('REVOKE ALL ON public.team_members FROM anon, authenticated;');
    expect(team).toContain('GRANT EXECUTE ON FUNCTION public.team_access');
  });
});
