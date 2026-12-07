// @vitest-environment node
/**
 * W6 (#582) — admin security + tool-access Hono port-এর টেস্ট।
 * পুরোনো Express `security.test.ts` (৩ টেস্ট) অক্ষত ধরা হয়েছে + tool-access-এর
 * নতুন কভারেজ (guard/zod/503/success) যোগ। Harness: Hono `app.request` —
 * network নেই, supabase/audit/auth সব injected deps (docs recipe)।
 */
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminSecurityDeps } from './routes/adminSecurity';
import { createAdminSecurityRoutes } from './routes/adminSecurity';
import type { AdminToolAccessDeps } from './routes/adminToolAccess';
import { createAdminToolAccessRoutes } from './routes/adminToolAccess';
import { resetRouteRateLimitForTests } from './routes/routeRateLimit';

function buildApp(security: AdminSecurityDeps, toolAccess: AdminToolAccessDeps): Hono {
  const app = new Hono();
  app.route(
    '/',
    createAdminSecurityRoutes(() => security)
  );
  app.route(
    '/',
    createAdminToolAccessRoutes(() => toolAccess)
  );
  return app;
}

describe('src/api/routes/adminSecurity — WAF blocklist, honest provenance & URI safety', () => {
  const blockedIps: Array<{ ip: string; reason: string; date: string }> = [];
  const auditRecords: Array<Record<string, unknown>> = [];
  const recordedAudits: Array<{ actor: string; action: string; resource: string }> = [];
  let persistCalls = 0;

  const baseDeps = (): AdminSecurityDeps => ({
    blockedIps,
    auditRecords,
    persistPlatformState: () => {
      persistCalls += 1;
    },
    resolveAuditActor: (_req, explicit) =>
      typeof explicit === 'string' && explicit.trim() ? explicit : 'admin@local',
    recordAudit: (actor, action, resource) => {
      recordedAudits.push({ actor, action, resource });
    },
  });

  beforeEach(() => {
    blockedIps.length = 0;
    auditRecords.length = 0;
    recordedAudits.length = 0;
    persistCalls = 0;
    resetRouteRateLimitForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('blocks & unblocks IPs (deduplicating), persists state, records audit, and rejects empty IP or malformed encoding with 400', async () => {
    const app = buildApp(baseDeps(), {});

    const empty = await app.request('/api/admin/security/block-ip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ip: '   ' }),
    });
    expect(empty.status).toBe(400);

    const add1 = await app.request('/api/admin/security/block-ip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ip: '203.0.113.55', reason: 'brute force', actor: 'sec@ops' }),
    });
    expect(add1.status).toBe(200);
    expect(blockedIps).toHaveLength(1);
    expect(persistCalls).toBe(1);
    expect(recordedAudits[0]).toEqual({
      actor: 'sec@ops',
      action: 'WAF_BLOCK_IP',
      resource: 'IP: 203.0.113.55',
    });

    // Duplicate IP does not duplicate entry.
    await app.request('/api/admin/security/block-ip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ip: '203.0.113.55' }),
    });
    expect(blockedIps).toHaveLength(1);

    // Malformed & double-encoded percent-sequences return 400 instead of throwing URIError 500.
    const badUri = await app.request('/api/admin/security/block-ip/%E0%A4%A', {
      method: 'DELETE',
    });
    expect(badUri.status).toBe(400);
    const doubleEncodedBadUri = await app.request('/api/admin/security/block-ip/%25E0%25A4%25A', {
      method: 'DELETE',
    });
    expect(doubleEncodedBadUri.status).toBe(400);

    const del = await app.request('/api/admin/security/block-ip/203.0.113.55', {
      method: 'DELETE',
    });
    expect(del.status).toBe(200);
    expect(blockedIps).toHaveLength(0);
  });

  it('reports runtime-memory provenance honestly when Supabase is configured but both queries fail', async () => {
    const rest = vi.fn(async () => {
      throw new Error('unavailable');
    });
    const app = buildApp({ ...baseDeps(), supabase: { isConfigured: () => true, rest } }, {});

    const res = await app.request('/api/admin/security');
    expect(res.status).toBe(200);
    const data = (await res.json()) as { provenance: string };
    expect(data.provenance).toBe('runtime-memory');

    const auditRes = (await (await app.request('/api/admin/audit')).json()) as {
      provenance: string;
    };
    expect(auditRes.provenance).toBe('runtime-memory');
  });

  it('classifies live Supabase security events and reports live-supabase provenance on success', async () => {
    const nowIso = new Date().toISOString();
    const rest = vi.fn(async (pathAndQuery: string) => {
      if (
        pathAndQuery.startsWith('audit_logs?select=id,actor,action,resource,details,error_message')
      ) {
        return [
          {
            id: 'a1',
            actor: 'u@example.com',
            action: 'prompt inject attempt',
            details: 'injected payload',
            status: 'ok',
            created_at: nowIso,
          },
          {
            id: 'a2',
            actor: 'u@example.com',
            action: 'NORMAL_VIEW',
            details: 'harmless read',
            status: 'ok',
            created_at: nowIso,
          },
        ];
      }
      if (
        pathAndQuery.startsWith('audit_logs?select=id,actor,action,resource,details,ip_address')
      ) {
        return [
          { id: 'l1', actor: 'admin', action: 'WAF_BLOCK_IP', created_at: nowIso },
          { id: 'l2', actor: 'admin', action: 'CONFIG_SAVE', created_at: nowIso },
        ];
      }
      return [];
    });
    const app = buildApp({ ...baseDeps(), supabase: { isConfigured: () => true, rest } }, {});

    const sec = (await (await app.request('/api/admin/security')).json()) as {
      provenance: string;
      securityEvents: Array<{ id: string; severity: string; category: string }>;
    };
    expect(sec.provenance).toBe('live-supabase');
    expect(sec.securityEvents).toEqual([
      expect.objectContaining({
        id: 'a1',
        severity: 'critical',
        category: 'prompt_injection',
      }),
    ]);

    const audit = (await (await app.request('/api/admin/audit')).json()) as {
      provenance: string;
      auditRecords: Array<{ id: string }>;
    };
    expect(audit.provenance).toBe('live-supabase');
    expect(audit.auditRecords).toHaveLength(2);
  });
});

describe('src/api/routes/adminToolAccess — SSOT reads, mutation guard, zod contract', () => {
  const recordedAudits: Array<{ actor: string; action: string; resource: string }> = [];

  const baseDeps = (overrides: Partial<AdminToolAccessDeps> = {}): AdminToolAccessDeps => ({
    resolveAuditActor: (_req, explicit) =>
      typeof explicit === 'string' && explicit.trim() ? explicit : 'admin@local',
    recordAudit: (actor, action, resource) => {
      recordedAudits.push({ actor, action, resource });
    },
    verifyAdminAuthorization: async () => ({ ok: true, email: 'admin@local' }),
    ...overrides,
  });

  beforeEach(() => {
    recordedAudits.length = 0;
    resetRouteRateLimitForTests();
  });

  it('returns 503 when Supabase admin is not configured (all three reads)', async () => {
    const app = buildApp(
      {},
      baseDeps({ supabase: { isConfigured: () => false, rest: async () => null } })
    );
    for (const path of [
      '/api/admin/tool-access/overview',
      '/api/admin/tool-access/policies',
      '/api/admin/tool-access/capabilities',
    ]) {
      const res = await app.request(path);
      expect(res.status).toBe(503);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe('Supabase admin credentials not configured');
    }
  });

  it('enforces verifyAdminAuthorization on mutations and returns its status/body on denial', async () => {
    const app = buildApp(
      {},
      baseDeps({
        supabase: { isConfigured: () => true, rest: async () => [] },
        verifyAdminAuthorization: async () => ({
          ok: false,
          status: 403,
          error: 'Administrator privileges are required for this endpoint.',
        }),
      })
    );
    const res = await app.request('/api/admin/tool-access/policies', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scopeType: 'role',
        scopeValue: 'admin',
        toolName: 'shell',
        effect: 'allow',
      }),
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('Administrator privileges');
    expect(recordedAudits).toHaveLength(0);
  });

  it('validates policy upsert body (zod 400 with issues) and succeeds with audit on valid input', async () => {
    const rest = vi.fn(async (pathAndQuery: string) => {
      if (pathAndQuery.startsWith('tool_access_policy?on_conflict')) return [{ id: 'p1' }];
      return [];
    });
    const app = buildApp({}, baseDeps({ supabase: { isConfigured: () => true, rest } }));

    const bad = await app.request('/api/admin/tool-access/policies', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scopeType: 'nope', scopeValue: '', toolName: 'x', effect: 'maybe' }),
    });
    expect(bad.status).toBe(400);
    const badBody = (await bad.json()) as {
      success: boolean;
      error: string;
      issues: Array<{ path: string }>;
    };
    expect(badBody.success).toBe(false);
    expect(badBody.issues.length).toBeGreaterThan(0);

    const ok = await app.request('/api/admin/tool-access/policies', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scopeType: 'role',
        scopeValue: 'admin',
        toolName: 'shell',
        effect: 'allow',
        priority: 10,
      }),
    });
    expect(ok.status).toBe(200);
    const okBody = (await ok.json()) as { success: boolean; policy: { id: string } };
    expect(okBody.success).toBe(true);
    expect(okBody.policy.id).toBe('p1');
    expect(recordedAudits[0]).toEqual({
      actor: 'admin@local',
      action: 'TOOL_ACCESS_POLICY_SET',
      resource: 'role:admin',
    });
  });

  it('rejects unsafe ids on delete with 400 and deletes safe ids with audit', async () => {
    const rest = vi.fn(async () => []);
    const app = buildApp({}, baseDeps({ supabase: { isConfigured: () => true, rest } }));

    const bad = await app.request('/api/admin/tool-access/policies/bad%20id!', {
      method: 'DELETE',
    });
    expect(bad.status).toBe(400);

    const ok = await app.request('/api/admin/tool-access/policies/p-1_x.y', {
      method: 'DELETE',
    });
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { success: boolean };
    expect(body.success).toBe(true);
    expect(recordedAudits[0]).toEqual({
      actor: 'admin@local',
      action: 'TOOL_ACCESS_POLICY_DELETE',
      resource: 'p-1_x.y',
    });
  });

  it('lists overview counts from live Supabase rows', async () => {
    const rest = vi.fn(async (pathAndQuery: string) => {
      if (pathAndQuery.startsWith('tool_access_policy')) return [{ id: 1 }, { id: 2 }];
      if (pathAndQuery.startsWith('tool_capabilities')) return [{ id: 3 }];
      return [{ id: 't1' }, { id: 't2' }, { id: 't3' }];
    });
    const app = buildApp({}, baseDeps({ supabase: { isConfigured: () => true, rest } }));
    const res = await app.request('/api/admin/tool-access/overview');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      counts: { policies: number; capabilities: number; tools: number };
    };
    expect(body.counts).toEqual({ policies: 2, capabilities: 1, tools: 3 });
  });
});
