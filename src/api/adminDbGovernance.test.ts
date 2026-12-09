// @vitest-environment node
/**
 * W10 (#582) — admin DB governance Hono port-এর টেস্ট। পুরনো Express
 * `dbGovernance.test.ts`-এর ২টি আচরণ অক্ষত: in-memory fallback sweep
 * (decisions/evolution/tenants/flags/guardrails/crawl + audits), আর
 * Supabase RPC delegation (promote/prune), secret-free select ও unsafe
 * id → 400। Harness: Hono `app.request`; `supabaseRestRequest` deps-এ
 * injected (পুরনো vi.mock-এর সমতুল্য)।
 */
import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AdminDbGovernanceDeps } from './routes/adminDbGovernance';
import { createAdminDbGovernanceRoutes } from './routes/adminDbGovernance';
import { resetRouteRateLimitForTests } from './routes/routeRateLimit';

const mockRestRequest = vi.fn();

function buildApp(): { app: Hono; audits: Array<{ action: string; resource: string }> } {
  const audits: Array<{ action: string; resource: string }> = [];
  const deps: AdminDbGovernanceDeps = {
    resolveAuditActor: () => 'admin@supremeai.dev',
    recordAudit: (_actor, action, resource) => {
      audits.push({ action, resource });
    },
    supabaseRestRequest: (...args: unknown[]) =>
      mockRestRequest(...(args as [string, string, unknown?, string?])),
  };
  const app = new Hono();
  app.route(
    '/',
    createAdminDbGovernanceRoutes(() => deps)
  );
  return { app, audits };
}

describe('src/api/routes/adminDbGovernance — Live Supabase Governance Suite', () => {
  afterEach(() => {
    mockRestRequest.mockReset();
    resetRouteRateLimitForTests();
  });

  it('supports in-memory fallback across decisions, evolution, tenants, feature-flags, guardrails, and crawl-policies', async () => {
    mockRestRequest.mockResolvedValue(null);
    const { app, audits } = buildApp();

    // 1. Decisions & promote
    const decGet = await app.request('/api/admin/governance/decisions');
    expect(decGet.status).toBe(200);
    const decJson = (await decGet.json()) as {
      storage: string;
      candidates: Array<{ id: number }>;
    };
    expect(decJson.storage).toBe('memory');
    expect(decJson.candidates.length).toBeGreaterThan(0);

    const promoteRes = await app.request(
      `/api/admin/governance/decisions/${decJson.candidates[0]!.id}/promote`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskFamily: 'architecture' }),
      }
    );
    expect(promoteRes.status).toBe(200);

    // 2. Evolution & cron update
    const evoRes = await app.request('/api/admin/governance/evolution');
    expect(evoRes.status).toBe(200);
    const cronRes = await app.request('/api/admin/governance/cron/1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ active: false }),
    });
    expect(cronRes.status).toBe(200);

    // 3. Tenants update
    const tenantPatch = await app.request('/api/admin/governance/tenants/tenant_default', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ max_tools_per_min: 180, requests_per_minute: 240 }),
    });
    expect(tenantPatch.status).toBe(200);

    // 4. Feature flag canary rollout
    const flagPut = await app.request('/api/admin/governance/feature-flags/canary_mesh_v2', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enabled: true,
        rollout_percentage: 25,
        allowed_users: ['ops@supremeai.dev'],
        description: '25% canary rollout',
      }),
    });
    expect(flagPut.status).toBe(200);
    const flagBody = (await flagPut.json()) as {
      flag: { rollout_percentage: number; feature_name: string };
    };
    expect(flagBody.flag.rollout_percentage).toBe(25);

    // 5. Guardrails create
    const grCreate = await app.request('/api/admin/governance/guardrails', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        layer_name: 'ssrf_egress_block',
        priority: 5,
        is_active: true,
        rule_definition: { blockPrivateRanges: true },
      }),
    });
    expect(grCreate.status).toBe(201);

    // 6. Crawl policy save
    const crawlPut = await app.request('/api/admin/governance/crawl-policies/default', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        allowed_domains: ['docs.github.com'],
        blocked_domains: ['169.254.169.254'],
        max_depth: 2,
        default_rate_limit_per_min: 20,
      }),
    });
    expect(crawlPut.status).toBe(200);

    expect(audits.length).toBeGreaterThanOrEqual(5);
  });

  it('delegates to Supabase PostgREST RPCs when configured, excludes secrets, and rejects unsafe route identifiers', async () => {
    mockRestRequest.mockImplementation(async (subpath: string) => {
      if (subpath.includes('rpc/admin_promote_decision_candidate')) {
        return { candidate_id: 42, memory_id: 99, status: 'promoted' };
      }
      if (subpath.includes('rpc/prune_evolution_logs')) {
        return 1250;
      }
      if (subpath.includes('user_contributed_api_keys')) {
        return [
          {
            id: 'key_1',
            user_id: 'usr_1',
            provider: 'openai',
            key_fingerprint: 'fp_9a8b',
            key_hint: '9a8b',
            status: 'active',
            bonus_weight: 1,
            last_verified_at: null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
        ];
      }
      return [];
    });
    const { app } = buildApp();

    // Promote via SECURITY DEFINER RPC
    const promoteRes = await app.request('/api/admin/governance/decisions/42/promote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskFamily: 'security' }),
    });
    expect(promoteRes.status).toBe(200);
    const promoteJson = (await promoteRes.json()) as {
      storage: string;
      result: { memory_id: number };
    };
    expect(promoteJson.storage).toBe('supabase');
    expect(promoteJson.result.memory_id).toBe(99);

    // Prune storage via RPC
    const pruneRes = await app.request('/api/admin/governance/storage/prune', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'evolution_logs', retentionDays: 7 }),
    });
    expect(pruneRes.status).toBe(200);
    const pruneJson = (await pruneRes.json()) as { deletedCount: number };
    expect(pruneJson.deletedCount).toBe(1250);

    // Verify community keys select NEVER requests encrypted_key
    const keysRes = await app.request('/api/admin/governance/community-keys');
    expect(keysRes.status).toBe(200);
    const calledPaths = mockRestRequest.mock.calls.map((call) => String(call[0]));
    const keySelectPath = calledPaths.find((p) => p.includes('user_contributed_api_keys'));
    expect(keySelectPath).toBeDefined();
    expect(keySelectPath).not.toContain('encrypted_key');

    // Unsafe PostgREST filter injection id must be rejected with 400
    const unsafeRes = await app.request(
      `/api/admin/governance/agent-leases/${encodeURIComponent('slot1&or=(state.eq.active)')}/release`,
      { method: 'POST' }
    );
    expect(unsafeRes.status).toBe(400);
  });

  /**
   * বাংলা মন্তব্য: **prune "সফল" বলে দেখানো বন্ধ।** আগে Supabase RPC fail করলে exception
   * গিলে `success: true, deletedCount: 0` আর "Simulated prune" audit ফেরত যেত, অর্থাৎ
   * ব্যবহারকারী ভাবত retention purge সত্যিই হয়েছে। এখন কিছু না মুছলে সৎ 502/503, আর
   * audit-ও লেখা হয় না।
   */
  it('never reports a successful retention prune when the store rejected it', async () => {
    // (ক) store আছে কিন্তু RPC fail
    mockRestRequest.mockRejectedValue(new Error('rpc boom'));
    const { app, audits } = buildApp();
    const failed = await app.request('/api/admin/governance/storage/prune', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'evolution_logs', retentionDays: 7 }),
    });
    expect(failed.status).toBe(502);
    const failedJson = (await failed.json()) as { success: boolean; deletedCount?: number };
    expect(failedJson.success).toBe(false);
    expect(failedJson.deletedCount).toBeUndefined();
    expect(audits.filter((a) => a.action === 'DB_RETENTION_PRUNE')).toHaveLength(0);

    // (খ) কোনো store-ই কনফিগার নেই (null) → 503, সাফল্য নয়
    mockRestRequest.mockReset();
    mockRestRequest.mockResolvedValue(null);
    const unconfigured = await app.request('/api/admin/governance/storage/prune', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'evolution_logs', retentionDays: 7 }),
    });
    expect(unconfigured.status).toBe(503);
    expect(((await unconfigured.json()) as { success: boolean }).success).toBe(false);
  });
});

describe('retention prune honesty about missing tables', () => {
  it('flags learning_data / ai_memory as having no defined table', async () => {
    // বাংলা মন্তব্য: এই দুই target-এর টেবিল কোনো মাইগ্রেশনে নেই — তাই API-কে
    // "সব পরিষ্কার" ভাব দিতে পারবে না। evolution_logs আছে, তাই সেটা tablePresent:true।
    for (const [target, present] of [
      ['evolution_logs', true],
      ['learning_data', false],
      ['ai_memory', false],
    ] as const) {
      mockRestRequest.mockResolvedValue(0);
      const { app } = buildApp();
      const res = await app.request('/api/admin/governance/storage/prune', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target, retentionDays: 7 }),
      });
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        success: boolean;
        tablePresent?: boolean;
        note?: string;
      };
      expect(json.success).toBe(true);
      expect(json.tablePresent).toBe(present);
      if (!present) expect(json.note).toMatch(/no table defined/i);
    }
  });
});
