// @vitest-environment node
/**
 * W7 (#582) — admin platform Hono port-এর টেস্ট (নতুন; আগে platform.test
 * ছিল না)। auth/verify (503/400/401/200 + Set-Cookie), config mutation +
 * audit, feature-flags reassignment + proto-safe keys, models/policy,
 * overview shape — সব injected deps দিয়ে, network ছাড়া।
 */
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminPlatformDeps, PlatformStateShape } from './routes/adminPlatform';
import { createAdminPlatformRoutes } from './routes/adminPlatform';
import { resetRouteRateLimitForTests } from './routes/routeRateLimit';
import { ADMIN_SESSION_TTL_MS } from '../shared/serverSecurity';

function buildApp(deps: AdminPlatformDeps): Hono {
  const app = new Hono();
  app.route(
    '/',
    createAdminPlatformRoutes(() => deps)
  );
  return app;
}

describe('src/api/routes/adminPlatform — W7 Hono port', () => {
  const recordedAudits: Array<{
    actor: string;
    action: string;
    resource: string;
    details: string;
  }> = [];
  let persistCalls = 0;
  let sessionMap: Map<string, number>;
  const savedEnv: Record<string, string | undefined> = {};

  const makeConfig = (): PlatformStateShape => ({
    maintenanceMode: false,
    maintenanceMessage: '',
    announcementBanner: { active: false },
    allowNewSignups: true,
    defaultModelId: 'm1',
    modelPolicies: {},
  });

  const baseDeps = (overrides: Partial<AdminPlatformDeps> = {}): AdminPlatformDeps => ({
    platformConfig: makeConfig(),
    runtimeFeatureFlags: { maintenance_mode: false, api_access: true },
    customerDirectory: [],
    blockedIps: [],
    auditRecords: [],
    SUPPORTED_MODELS: { m1: { id: 'm1' }, m2: { id: 'm2' } },
    activeAdminSessions: sessionMap,
    signLocalSessionToken: (payload, ttlMs) =>
      `tok_${String(payload.sub ?? 'x')}_${ttlMs > 0 ? 'ttl' : 'nottl'}`,
    isHttpsRequest: () => false,
    persistPlatformState: () => {
      persistCalls += 1;
    },
    resolveAuditActor: (_req, explicit) =>
      typeof explicit === 'string' && explicit.trim() ? explicit : 'admin@local',
    recordAudit: (actor, action, resource, details) => {
      recordedAudits.push({ actor, action, resource, details });
    },
    overview: {
      collectHealth: async () => ({
        summary: {
          avgLatencyMs: 12,
          healthy: 4,
          degraded: 1,
          critical: 0,
          unreachable: 0,
          total: 5,
        },
        services: [{ id: 's1', name: 'svc', displayName: 'Svc', status: 'healthy', latencyMs: 9 }],
        hostHistory: [{ t: 1 }],
      }),
      traffic: () => ({
        rpm: 3,
        totalRequests: 100,
        avgLatencyMs: 40,
        errorRatePercent: 1.5,
        history: [{ t: 1 }],
      }),
      host: () => ({ cpuPercent: 7, systemMemUsedPct: 40, processRssMb: 120, uptimeSec: 999 }),
    },
    ...overrides,
  });

  beforeEach(() => {
    recordedAudits.length = 0;
    persistCalls = 0;
    sessionMap = new Map();
    resetRouteRateLimitForTests();
    for (const key of ['ADMIN_PASSKEY']) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const [key, val] of Object.entries(savedEnv)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
    vi.restoreAllMocks();
  });

  it('auth/verify: 503 unconfigured, 400 bad body, 401 wrong passkey, 200 + Set-Cookie on match', async () => {
    const app = buildApp(baseDeps());

    const unconfigured = await app.request('/api/admin/auth/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passkey: 'anything' }),
    });
    expect(unconfigured.status).toBe(503);
    const unconfiguredBody = (await unconfigured.json()) as { error: string };
    expect(unconfiguredBody.error).toContain('ADMIN_PASSKEY');

    process.env.ADMIN_PASSKEY = 'correct-horse';

    const badBody = await app.request('/api/admin/auth/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(badBody.status).toBe(400);

    const wrong = await app.request('/api/admin/auth/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passkey: 'nope' }),
    });
    expect(wrong.status).toBe(401);
    const wrongBody = (await wrong.json()) as { authenticated: boolean; error: string };
    expect(wrongBody.authenticated).toBe(false);
    expect(wrongBody.error).toContain('Invalid administrator passkey');

    const ok = await app.request('/api/admin/auth/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passkey: 'correct-horse' }),
    });
    expect(ok.status).toBe(200);
    const okBody = (await ok.json()) as {
      success: boolean;
      authenticated: boolean;
      role: string;
      token: string;
      operator: string;
    };
    expect(okBody).toMatchObject({ success: true, authenticated: true, role: 'admin' });
    expect(okBody.operator).toBe('Admin Operator');
    const cookie = ok.headers.get('set-cookie') ?? '';
    expect(cookie).toContain(`supremeai_admin_session=${okBody.token}`);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Path=/api/admin');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain(`Max-Age=${Math.floor(ADMIN_SESSION_TTL_MS / 1000)}`);
    expect(cookie).not.toContain('Secure');
    expect(sessionMap.size).toBe(1);
    expect(sessionMap.has(okBody.token)).toBe(true);
  });

  it('auth/verify adds Secure cookie flag when isHttpsRequest says https', async () => {
    process.env.ADMIN_PASSKEY = 'k';
    const app = buildApp(baseDeps({ isHttpsRequest: () => true }));
    const ok = await app.request('/api/admin/auth/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passkey: 'k' }),
    });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('set-cookie') ?? '').toContain('Secure');
  });

  it('POST /api/admin/config mutates settings, syncs maintenance flag, persists + audits', async () => {
    const deps = baseDeps();
    const app = buildApp(deps);
    const res = await app.request('/api/admin/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        maintenanceMode: true,
        maintenanceMessage: 'Back soon',
        defaultModelId: 'm2',
        actor: 'ops@admin',
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      success: boolean;
      config: {
        maintenanceMode: boolean;
        defaultModelId: string;
        featureFlags: Record<string, boolean>;
      };
    };
    expect(body.success).toBe(true);
    expect(body.config.maintenanceMode).toBe(true);
    expect(body.config.defaultModelId).toBe('m2');
    expect(body.config.featureFlags.maintenance_mode).toBe(true);
    expect(deps.platformConfig.maintenanceMessage).toBe('Back soon');
    expect(deps.runtimeFeatureFlags.maintenance_mode).toBe(true);
    expect(persistCalls).toBe(1);
    expect(recordedAudits[0]).toEqual({
      actor: 'ops@admin',
      action: 'PLATFORM_CONFIG_UPDATE',
      resource: 'Platform Control Plane',
      details: 'Updated: maintenanceMode=true, maintenanceMessage, defaultModel=m2',
    });
  });

  it('GET feature-flags returns flags+flagsRecord; POST reassigns flags, rejects proto keys, syncs maintenance', async () => {
    const deps = baseDeps();
    const app = buildApp(deps);

    const get = await app.request('/api/admin/feature-flags');
    expect(get.status).toBe(200);
    const getBody = (await get.json()) as {
      flags: Array<{ name: string; enabled: boolean }>;
      flagsRecord: Record<string, boolean>;
    };
    expect(getBody.flagsRecord).toEqual({ maintenance_mode: false, api_access: true });
    expect(getBody.flags).toHaveLength(2);

    const prevRecord = deps.runtimeFeatureFlags;
    const post = await app.request('/api/admin/feature-flags', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'maintenance_mode', enabled: true, actor: 'ops@admin' }),
    });
    expect(post.status).toBe(200);
    const postBody = (await post.json()) as {
      success: boolean;
      flag: { name: string; enabled: boolean };
      flagsRecord: Record<string, boolean>;
    };
    expect(postBody.success).toBe(true);
    expect(postBody.flag).toEqual({ name: 'maintenance_mode', enabled: true });
    // reassignment — নতুন অবজেক্ট (মূল কোডের ইচ্ছাকৃত আচরণ)
    expect(deps.runtimeFeatureFlags).not.toBe(prevRecord);
    expect(deps.runtimeFeatureFlags.maintenance_mode).toBe(true);
    expect(deps.platformConfig.maintenanceMode).toBe(true);
    expect(persistCalls).toBe(1);
    expect(recordedAudits[0]).toMatchObject({
      action: 'FEATURE_FLAG_TOGGLE',
      resource: 'Runtime Flags',
      details: 'Updated maintenance_mode=true',
    });

    // proto-pollution keys are ignored (isSafeFlagKey)।
    const proto = await app.request('/api/admin/feature-flags', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ __proto__: true, constructor: true, safe_flag: true }),
    });
    expect(proto.status).toBe(200);
    expect(Object.prototype.hasOwnProperty.call(deps.runtimeFeatureFlags, 'safe_flag')).toBe(true);
    expect(
      Object.prototype.hasOwnProperty.call(
        deps.runtimeFeatureFlags as unknown as Record<string, unknown>,
        '__proto__'
      )
    ).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(deps.runtimeFeatureFlags, 'constructor')).toBe(
      false
    );
    // ({}).constructor এখনো prototype-এর constructor — pollution হয়নি।
    expect(({} as Record<string, unknown>).constructor).toBe(Object);
  });

  it('POST /api/admin/models/policy validates modelId, updates policy, persists + audits', async () => {
    const deps = baseDeps();
    const app = buildApp(deps);

    const bad = await app.request('/api/admin/models/policy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ modelId: 'nope', enabled: false }),
    });
    expect(bad.status).toBe(400);
    const badBody = (await bad.json()) as { error: string };
    expect(badBody.error).toBe('Valid modelId is required.');

    const ok = await app.request('/api/admin/models/policy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ modelId: 'm1', enabled: false, minTier: 'Pro', actor: 'ops@admin' }),
    });
    expect(ok.status).toBe(200);
    const okBody = (await ok.json()) as {
      success: boolean;
      modelPolicies: Record<string, { enabled: boolean; minTier: string }>;
    };
    expect(okBody.success).toBe(true);
    expect(okBody.modelPolicies.m1).toEqual({ enabled: false, minTier: 'Pro' });
    expect(deps.platformConfig.modelPolicies.m1).toEqual({ enabled: false, minTier: 'Pro' });
    expect(persistCalls).toBe(1);
    expect(recordedAudits[0]).toMatchObject({
      action: 'MODEL_POLICY_UPDATE',
      resource: 'Model: m1',
      details: 'enabled=false, minTier=Pro',
    });
  });

  it('GET /api/admin/overview aggregates live collectors, fallbacks + incidents', async () => {
    const deps = baseDeps({
      customerDirectory: [
        { mrr: 10, status: 'active' },
        { mrr: 5, status: 'suspended' },
      ],
      auditRecords: [{}, {}],
      blockedIps: [{ ip: '1.2.3.4' }],
    });
    const app = buildApp(deps);
    const res = await app.request('/api/admin/overview');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      checkedAt: string;
      provenance: string;
      summary: Record<string, number>;
      incidents: unknown;
      incidentsByService: Record<string, number>;
      services: unknown[];
      integrations: Record<string, boolean>;
      trafficHistory: unknown[];
      hostHistory: unknown[];
      featureFlags: Record<string, boolean>;
      platformConfig: PlatformStateShape;
    };
    expect(body.provenance).toBe('live-gateway');
    expect(body.summary).toMatchObject({
      totalUsers: 2,
      activeCustomers: 1,
      suspendedCustomers: 1,
      totalMrr: 15,
      gatewayRpm: 3,
      totalRequestsObserved: 100,
      avgLatencyMs: 12,
      errorRatePercent: 1.5,
      healthyServices: 4,
      unhealthyServices: 1,
      totalServices: 5,
      blockedIpCount: 1,
      auditCount: 2,
      hostCpuPercent: 7,
      uptimeSec: 999,
    });
    expect(body.services).toHaveLength(1);
    expect(body.integrations.supabaseConfigured).toBe(false);
    expect(body.trafficHistory).toHaveLength(1);
    expect(body.hostHistory).toHaveLength(1);
    expect(body.featureFlags.maintenance_mode).toBe(false);
    expect(body.platformConfig.defaultModelId).toBe('m1');
    expect(body.incidentsByService).toBeDefined();
    expect(typeof body.checkedAt).toBe('string');
  });
});
