import type { Hono } from 'hono';
import type { McpTenantItem, TenantLimitItem } from '../../../types/adminDbGovernance';
import {
  createGovernanceRouter,
  clampInt,
  sanitizeStringArray,
  safeIdOr400,
  type AdminDbGovernanceDeps,
} from './shared';

export function createTenantRoutes(
  getDeps: AdminDbGovernanceDeps | (() => AdminDbGovernanceDeps)
): Hono {
  const memTenants: McpTenantItem[] = [
    {
      id: 'tenant_default',
      name: 'Default Tenant',
      owner_email: null,
      type: 'organization',
      status: 'active',
      plan: 'free',
      max_clients: 10,
      max_tools_per_min: 120,
      max_token_days: 30,
      allowed_categories: ['core', 'github', 'memory', 'diagnostics'],
      updated_at: new Date().toISOString(),
    },
  ];
  const memTenantLimits: TenantLimitItem[] = [
    {
      tenant_id: 'tenant_default',
      org_name: 'Default Tenant',
      requests_per_minute: 120,
      max_tokens_per_day: 500_000,
      max_concurrent_sessions: 10,
      billing_tier: 'free',
      updated_at: new Date().toISOString(),
    },
  ];
  const app = createGovernanceRouter({
    deps: getDeps,
    routes: [
      ['GET', '/api/admin/governance/tenants'],
      ['PATCH', '/api/admin/governance/tenants/:tenantId'],
    ],
    run: async (c, d, { audit, path, method, body, actorOf }) => {
      // =========================================================================
      // 4. MCP Tenants & Tenant Quotas (mcp_tenants + tenant_limits)
      // =========================================================================
      if (method === 'GET' && path === '/api/admin/governance/tenants') {
        try {
          // বাংলা মন্তব্য: admin_token_hash কখনই সিলেক্ট বা রেসপন্সে পাঠানো হয় না।
          const [tenants, limits] = await Promise.all([
            d.supabaseRestRequest(
              'mcp_tenants?select=id,name,owner_email,type,status,plan,max_clients,max_tools_per_min,max_token_days,allowed_categories,updated_at&order=id.asc',
              'GET'
            ),
            d.supabaseRestRequest(
              'tenant_limits?select=tenant_id,org_name,requests_per_minute,max_tokens_per_day,max_concurrent_sessions,billing_tier,updated_at&order=tenant_id.asc',
              'GET'
            ),
          ]);
          if (Array.isArray(tenants) && Array.isArray(limits)) {
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              tenants: tenants as McpTenantItem[],
              limits: limits as TenantLimitItem[],
            });
          }
        } catch {
          // Fall back cleanly
        }

        return globalThis.Response.json({
          success: true,
          storage: 'memory',
          tenants: memTenants,
          limits: memTenantLimits,
        });
      }

      if (method === 'PATCH' && /^\/api\/admin\/governance\/tenants\/[^/]+$/.test(path)) {
        const tenantId = safeIdOr400(c.req.param('tenantId'), 'tenantId');
        if (tenantId instanceof globalThis.Response) return tenantId;
        const actor = actorOf();
        const nowIso = new Date().toISOString();

        const tenantPatch: Record<string, unknown> = { updated_at: nowIso };
        if (body?.status === 'active' || body?.status === 'suspended') {
          tenantPatch.status = body.status;
        }
        if (typeof body?.plan === 'string' && body.plan.trim()) {
          tenantPatch.plan = body.plan.trim().slice(0, 32);
        }
        if (body?.max_clients !== undefined) {
          tenantPatch.max_clients = clampInt(body.max_clients, 1, 1000, 10);
        }
        if (body?.max_tools_per_min !== undefined) {
          tenantPatch.max_tools_per_min = clampInt(body.max_tools_per_min, 1, 50_000, 120);
        }
        if (body?.allowed_categories !== undefined) {
          tenantPatch.allowed_categories = sanitizeStringArray(body.allowed_categories, 30, 60);
        }

        const limitPatch: Record<string, unknown> = { updated_at: nowIso };
        let hasLimitPatch = false;
        if (body?.requests_per_minute !== undefined) {
          limitPatch.requests_per_minute = clampInt(body.requests_per_minute, 1, 100_000, 120);
          hasLimitPatch = true;
        }
        if (body?.max_tokens_per_day !== undefined) {
          limitPatch.max_tokens_per_day = clampInt(
            body.max_tokens_per_day,
            1000,
            1_000_000_000,
            500_000
          );
          hasLimitPatch = true;
        }
        if (body?.max_concurrent_sessions !== undefined) {
          limitPatch.max_concurrent_sessions = clampInt(body.max_concurrent_sessions, 1, 5000, 10);
          hasLimitPatch = true;
        }

        try {
          const updatedTenant = await d.supabaseRestRequest(
            `mcp_tenants?id=eq.${encodeURIComponent(tenantId)}&select=id,name,owner_email,type,status,plan,max_clients,max_tools_per_min,max_token_days,allowed_categories,updated_at`,
            'PATCH',
            tenantPatch,
            'return=representation'
          );
          if (hasLimitPatch) {
            await d
              .supabaseRestRequest(
                `tenant_limits?tenant_id=eq.${encodeURIComponent(tenantId)}`,
                'PATCH',
                limitPatch,
                'return=minimal'
              )
              .catch(() => null);
          }
          if (Array.isArray(updatedTenant)) {
            if (updatedTenant.length === 0) {
              return globalThis.Response.json(
                { success: false, error: 'Tenant not found.' },
                { status: 404 }
              );
            }
            audit(
              actor,
              'MCP_TENANT_UPDATED',
              `mcp_tenants:${tenantId}`,
              `Updated tenant quotas/status for ${tenantId} [supabase]`
            );
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              tenant: updatedTenant[0],
            });
          }
        } catch {
          // Fall back to memory
        }

        const tIdx = memTenants.findIndex((t) => t.id === tenantId);
        if (tIdx === -1) {
          return globalThis.Response.json(
            { success: false, error: 'Tenant not found.' },
            { status: 404 }
          );
        }
        memTenants[tIdx] = { ...memTenants[tIdx], ...tenantPatch } as McpTenantItem;
        if (hasLimitPatch) {
          const lIdx = memTenantLimits.findIndex((l) => l.tenant_id === tenantId);
          if (lIdx !== -1) {
            memTenantLimits[lIdx] = { ...memTenantLimits[lIdx], ...limitPatch } as TenantLimitItem;
          }
        }
        audit(
          actor,
          'MCP_TENANT_UPDATED',
          `mcp_tenants:${tenantId}`,
          `Updated tenant quotas/status for ${tenantId}`
        );
        return globalThis.Response.json({
          success: true,
          storage: 'memory',
          tenant: memTenants[tIdx],
        });
      }

      return null;
    },
  });
  return app;
}
