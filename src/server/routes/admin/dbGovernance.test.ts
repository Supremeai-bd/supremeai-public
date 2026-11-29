import express from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mockGetConfig = vi.fn();
const mockRestRequest = vi.fn();

vi.mock('../../supabaseRest', () => ({
  getSupabaseRestConfig: (...args: unknown[]) => mockGetConfig(...args),
  supabaseRestRequest: (...args: unknown[]) => mockRestRequest(...args),
}));

import { registerAdminDbGovernanceRoutes } from './dbGovernance';

describe('registerAdminDbGovernanceRoutes — Live Supabase Governance Suite', () => {
  afterEach(() => {
    mockGetConfig.mockReset();
    mockRestRequest.mockReset();
  });

  function createApp() {
    const app = express();
    app.use(express.json());
    const audits: Array<{ action: string; resource: string }> = [];
    registerAdminDbGovernanceRoutes(app, {
      resolveAuditActor: () => 'admin@supremeai.dev',
      recordAudit: (_actor, action, resource) => {
        audits.push({ action, resource });
      },
    });
    return { app, audits };
  }

  it('supports in-memory fallback across decisions, evolution, tenants, feature-flags, guardrails, and crawl-policies', async () => {
    mockGetConfig.mockReturnValue(null);
    mockRestRequest.mockResolvedValue(null);
    const { app, audits } = createApp();
    const server = app.listen(0);
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;

    try {
      // 1. Decisions & promote
      const decGet = await fetch(`${base}/api/admin/governance/decisions`);
      expect(decGet.status).toBe(200);
      const decJson = (await decGet.json()) as {
        storage: string;
        candidates: Array<{ id: number }>;
      };
      expect(decJson.storage).toBe('memory');
      expect(decJson.candidates.length).toBeGreaterThan(0);

      const promoteRes = await fetch(
        `${base}/api/admin/governance/decisions/${decJson.candidates[0].id}/promote`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ taskFamily: 'architecture' }),
        }
      );
      expect(promoteRes.status).toBe(200);

      // 2. Evolution & cron update
      const evoRes = await fetch(`${base}/api/admin/governance/evolution`);
      expect(evoRes.status).toBe(200);
      const cronRes = await fetch(`${base}/api/admin/governance/cron/1`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active: false }),
      });
      expect(cronRes.status).toBe(200);

      // 3. Tenants update
      const tenantPatch = await fetch(`${base}/api/admin/governance/tenants/tenant_default`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ max_tools_per_min: 180, requests_per_minute: 240 }),
      });
      expect(tenantPatch.status).toBe(200);

      // 4. Feature flag canary rollout
      const flagPut = await fetch(`${base}/api/admin/governance/feature-flags/canary_mesh_v2`, {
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
      const grCreate = await fetch(`${base}/api/admin/governance/guardrails`, {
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
      const crawlPut = await fetch(`${base}/api/admin/governance/crawl-policies/default`, {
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
    } finally {
      server.close();
    }
  });

  it('delegates to Supabase PostgREST RPCs when configured, excludes secrets, and rejects unsafe route identifiers', async () => {
    mockGetConfig.mockReturnValue({
      url: 'https://xtvkltzmberxekoamala.supabase.co',
      serviceKey: 'srv_test_key',
    });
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

    const { app } = createApp();
    const server = app.listen(0);
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;

    try {
      // Promote via SECURITY DEFINER RPC
      const promoteRes = await fetch(`${base}/api/admin/governance/decisions/42/promote`, {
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
      const pruneRes = await fetch(`${base}/api/admin/governance/storage/prune`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target: 'evolution_logs', retentionDays: 7 }),
      });
      expect(pruneRes.status).toBe(200);
      const pruneJson = (await pruneRes.json()) as { deletedCount: number };
      expect(pruneJson.deletedCount).toBe(1250);

      // Verify community keys select NEVER requests encrypted_key
      const keysRes = await fetch(`${base}/api/admin/governance/community-keys`);
      expect(keysRes.status).toBe(200);
      const calledPaths = mockRestRequest.mock.calls.map((c) => String(c[0]));
      const keySelectPath = calledPaths.find((p) => p.includes('user_contributed_api_keys'));
      expect(keySelectPath).toBeDefined();
      expect(keySelectPath).not.toContain('encrypted_key');

      // Unsafe PostgREST filter injection id must be rejected with 400
      const unsafeRes = await fetch(
        `${base}/api/admin/governance/agent-leases/${encodeURIComponent('slot1&or=(state.eq.active)')}/release`,
        { method: 'POST' }
      );
      expect(unsafeRes.status).toBe(400);
    } finally {
      server.close();
    }
  });
});
