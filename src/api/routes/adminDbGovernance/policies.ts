import type { Hono } from 'hono';
import type {
  CommunityContributedKeyItem,
  CrawlPolicyItem,
  DbFeatureFlagItem,
  DbGuardrailItem,
  McpTenantItem,
  SystemAutoIncidentItem,
  TenantLimitItem,
  UserBonusQuotaItem,
  UserPasskeyAdminItem,
} from '../../../types/adminDbGovernance';
import {
  createGovernanceRouter,
  isSafeId,
  clampInt,
  sanitizeStringArray,
  safeIdOr400,
  type AdminDbGovernanceDeps,
} from './shared';

export function createPolicyRoutes(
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
  const memFeatureFlags = new Map<string, DbFeatureFlagItem>([
    [
      'live_voice_avatar',
      {
        feature_name: 'live_voice_avatar',
        enabled: true,
        rollout_percentage: 100,
        allowed_users: [],
        description: '3D Live Voice Avatar & lip-sync pipeline',
      },
    ],
    [
      'deep_research_swarm',
      {
        feature_name: 'deep_research_swarm',
        enabled: true,
        rollout_percentage: 100,
        allowed_users: [],
        description: 'Multi-step verified web & citation research engine',
      },
    ],
  ]);
  let memGuardrails: DbGuardrailItem[] = [
    {
      id: 'gr_default_ssrf',
      layer_name: 'ssrf_egress_shield',
      rule_definition: { blockPrivateIp: true, blockCloudMetadata: true },
      priority: 10,
      is_active: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
  ];
  const memCommunityKeys: CommunityContributedKeyItem[] = [];
  const memBonusQuotas: UserBonusQuotaItem[] = [];
  let memCrawlPolicies: CrawlPolicyItem[] = [
    {
      id: 'default',
      tenant_id: 'tenant_default',
      name: 'Default Safe Research Crawler Policy',
      is_active: true,
      max_depth: 2,
      max_results: 10,
      default_rate_limit_per_min: 30,
      request_timeout_seconds: 12,
      cache_ttl_hours: 24,
      allowed_domains: [],
      blocked_domains: ['localhost', '169.254.169.254', 'metadata.google.internal'],
      updated_at: new Date().toISOString(),
    },
  ];
  const memPasskeys: UserPasskeyAdminItem[] = [];
  const memSystemIncidents: SystemAutoIncidentItem[] = [];

  const app = createGovernanceRouter({
    deps: getDeps,
    routes: [
      ['GET', '/api/admin/governance/tenants'],
      ['PATCH', '/api/admin/governance/tenants/:tenantId'],
      ['GET', '/api/admin/governance/feature-flags'],
      ['PUT', '/api/admin/governance/feature-flags/:featureName'],
      ['GET', '/api/admin/governance/guardrails'],
      ['POST', '/api/admin/governance/guardrails'],
      ['PATCH', '/api/admin/governance/guardrails/:id'],
      ['GET', '/api/admin/governance/community-keys'],
      ['PATCH', '/api/admin/governance/community-keys/:id'],
      ['GET', '/api/admin/governance/crawl-policies'],
      ['PUT', '/api/admin/governance/crawl-policies/:id'],
      ['GET', '/api/admin/governance/passkeys'],
      ['PATCH', '/api/admin/governance/passkeys/:credentialId'],
      ['GET', '/api/admin/governance/system-incidents'],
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

      // =========================================================================
      // 5. Persistent Feature Flags (rollout_percentage & allowed_users)
      // =========================================================================
      if (method === 'GET' && path === '/api/admin/governance/feature-flags') {
        try {
          const rows = await d.supabaseRestRequest(
            'feature_flags?select=feature_name,enabled,rollout_percentage,allowed_users,description&order=feature_name.asc',
            'GET'
          );
          if (Array.isArray(rows)) {
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              flags: rows.map((r: Record<string, unknown>) => ({
                feature_name: String(r.feature_name || ''),
                enabled: Boolean(r.enabled),
                rollout_percentage: clampInt(r.rollout_percentage, 0, 100, 100),
                allowed_users: sanitizeStringArray(r.allowed_users, 100, 120),
                description: String(r.description || ''),
              })),
            });
          }
        } catch {
          // Fall back cleanly
        }

        return globalThis.Response.json({
          success: true,
          storage: 'memory',
          flags: Array.from(memFeatureFlags.values()),
        });
      }

      if (method === 'PUT' && /^\/api\/admin\/governance\/feature-flags\/[^/]+$/.test(path)) {
        const featureName = safeIdOr400(c.req.param('featureName'), 'featureName');
        if (featureName instanceof globalThis.Response) return featureName;
        const actor = actorOf();
        const item: DbFeatureFlagItem = {
          feature_name: featureName,
          enabled: Boolean(body?.enabled),
          rollout_percentage: clampInt(body?.rollout_percentage, 0, 100, 100),
          allowed_users: sanitizeStringArray(body?.allowed_users, 100, 120),
          description: String(body?.description || '')
            .trim()
            .slice(0, 300),
        };

        try {
          const saved = await d.supabaseRestRequest(
            'feature_flags?on_conflict=feature_name',
            'POST',
            item,
            'resolution=merge-duplicates,return=representation'
          );
          if (Array.isArray(saved)) {
            audit(
              actor,
              'DB_FEATURE_FLAG_UPSERTED',
              `feature_flags:${featureName}`,
              `enabled=${item.enabled}, rollout=${item.rollout_percentage}% [supabase]`
            );
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              flag: saved[0] || item,
            });
          }
        } catch {
          // Fall back to memory
        }

        memFeatureFlags.set(featureName, item);
        audit(
          actor,
          'DB_FEATURE_FLAG_UPSERTED',
          `feature_flags:${featureName}`,
          `enabled=${item.enabled}, rollout=${item.rollout_percentage}%`
        );
        return globalThis.Response.json({ success: true, storage: 'memory', flag: item });
      }

      // =========================================================================
      // 6. Runtime AI Guardrails (public.guardrails)
      // =========================================================================
      if (method === 'GET' && path === '/api/admin/governance/guardrails') {
        try {
          const rows = await d.supabaseRestRequest(
            'guardrails?select=*&order=priority.asc,created_at.desc&limit=100',
            'GET'
          );
          if (Array.isArray(rows)) {
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              guardrails: rows as DbGuardrailItem[],
            });
          }
        } catch {
          // Fall back cleanly
        }

        return globalThis.Response.json({
          success: true,
          storage: 'memory',
          guardrails: memGuardrails,
        });
      }

      if (method === 'POST' && path === '/api/admin/governance/guardrails') {
        const layerName = String(body?.layer_name || '')
          .trim()
          .slice(0, 80);
        if (!layerName) {
          return globalThis.Response.json(
            { success: false, error: 'layer_name is required.' },
            { status: 400 }
          );
        }
        const priority = clampInt(body?.priority, 1, 1000, 100);
        const isActive = body?.is_active !== false;
        const ruleDefinition =
          body?.rule_definition && typeof body.rule_definition === 'object'
            ? (body.rule_definition as Record<string, unknown>)
            : {};
        const actor = actorOf();

        try {
          const created = await d.supabaseRestRequest(
            'guardrails',
            'POST',
            {
              layer_name: layerName,
              rule_definition: ruleDefinition,
              priority,
              is_active: isActive,
            },
            'return=representation'
          );
          if (Array.isArray(created) && created[0]) {
            audit(
              actor,
              'GUARDRAIL_CREATED',
              `guardrails:${layerName}`,
              `Created guardrail ${layerName} (priority=${priority}) [supabase]`
            );
            return globalThis.Response.json(
              { success: true, storage: 'supabase', guardrail: created[0] },
              { status: 201 }
            );
          }
        } catch {
          // Fall back to memory
        }

        const nowIso = new Date().toISOString();
        const item: DbGuardrailItem = {
          id: crypto.randomUUID(),
          layer_name: layerName,
          rule_definition: ruleDefinition,
          priority,
          is_active: isActive,
          created_at: nowIso,
          updated_at: nowIso,
        };
        memGuardrails = [...memGuardrails, item].sort((a, b) => a.priority - b.priority);
        audit(
          actor,
          'GUARDRAIL_CREATED',
          `guardrails:${layerName}`,
          `Created guardrail ${layerName} (priority=${priority})`
        );
        return globalThis.Response.json(
          { success: true, storage: 'memory', guardrail: item },
          { status: 201 }
        );
      }

      if (method === 'PATCH' && /^\/api\/admin\/governance\/guardrails\/[^/]+$/.test(path)) {
        const id = safeIdOr400(c.req.param('id'), 'guardrail ID');
        if (id instanceof globalThis.Response) return id;
        const actor = actorOf();
        const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
        if (typeof body?.is_active === 'boolean') patch.is_active = body.is_active;
        if (body?.priority !== undefined) {
          patch.priority = clampInt(body.priority, 1, 1000, 100);
        }
        if (body?.rule_definition && typeof body.rule_definition === 'object') {
          patch.rule_definition = body.rule_definition;
        }

        try {
          const updated = await d.supabaseRestRequest(
            `guardrails?id=eq.${encodeURIComponent(id)}`,
            'PATCH',
            patch,
            'return=representation'
          );
          if (Array.isArray(updated)) {
            if (updated.length === 0) {
              return globalThis.Response.json(
                { success: false, error: 'Guardrail not found.' },
                { status: 404 }
              );
            }
            audit(
              actor,
              'GUARDRAIL_UPDATED',
              `guardrails:${id}`,
              `Updated guardrail ${id} [supabase]`
            );
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              guardrail: updated[0],
            });
          }
        } catch {
          // Fall back to memory
        }

        const idx = memGuardrails.findIndex((g) => g.id === id);
        if (idx === -1) {
          return globalThis.Response.json(
            { success: false, error: 'Guardrail not found.' },
            { status: 404 }
          );
        }
        memGuardrails[idx] = { ...memGuardrails[idx], ...patch } as DbGuardrailItem;
        audit(actor, 'GUARDRAIL_UPDATED', `guardrails:${id}`, `Updated guardrail ${id}`);
        return globalThis.Response.json({
          success: true,
          storage: 'memory',
          guardrail: memGuardrails[idx],
        });
      }

      // =========================================================================
      // 7. Community BYOK Keys & Bonus Quotas (user_contributed_api_keys + user_bonus_quotas)
      // =========================================================================
      if (method === 'GET' && path === '/api/admin/governance/community-keys') {
        try {
          // বাংলা মন্তব্য: সিকিউরিটি নীতিমালা অনুযায়ী encrypted_key কখনোই সিলেক্ট করা হয় না।
          const [keys, quotas] = await Promise.all([
            d.supabaseRestRequest(
              'user_contributed_api_keys?select=id,user_id,provider,key_fingerprint,key_hint,status,bonus_weight,last_verified_at,created_at,updated_at&order=created_at.desc&limit=100',
              'GET'
            ),
            d.supabaseRestRequest(
              'user_bonus_quotas?select=user_id,valid_keys_count,daily_bonus_tokens,updated_at&order=updated_at.desc&limit=100',
              'GET'
            ),
          ]);
          if (Array.isArray(keys) && Array.isArray(quotas)) {
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              keys: keys as CommunityContributedKeyItem[],
              quotas: quotas as UserBonusQuotaItem[],
            });
          }
        } catch {
          // Fall back cleanly
        }

        return globalThis.Response.json({
          success: true,
          storage: 'memory',
          keys: memCommunityKeys,
          quotas: memBonusQuotas,
        });
      }

      if (method === 'PATCH' && /^\/api\/admin\/governance\/community-keys\/[^/]+$/.test(path)) {
        const id = safeIdOr400(c.req.param('id'), 'key ID');
        if (id instanceof globalThis.Response) return id;
        const actor = actorOf();
        const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
        const allowedStatuses = new Set(['active', 'revoked', 'invalid', 'rate_limited']);
        if (typeof body?.status === 'string' && allowedStatuses.has(body.status)) {
          patch.status = body.status;
        }
        if (body?.bonus_weight !== undefined) {
          patch.bonus_weight = clampInt(body.bonus_weight, 0, 100, 1);
        }

        try {
          const updated = await d.supabaseRestRequest(
            `user_contributed_api_keys?id=eq.${encodeURIComponent(id)}&select=id,user_id,provider,key_fingerprint,key_hint,status,bonus_weight,last_verified_at,created_at,updated_at`,
            'PATCH',
            patch,
            'return=representation'
          );
          if (Array.isArray(updated)) {
            if (updated.length === 0) {
              return globalThis.Response.json(
                { success: false, error: 'Contributed key not found.' },
                { status: 404 }
              );
            }
            audit(
              actor,
              'COMMUNITY_KEY_MODERATED',
              `user_contributed_api_keys:${id}`,
              `Moderated community key ${id} [supabase]`
            );
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              key: updated[0],
            });
          }
        } catch {
          // Fall back to memory
        }

        const idx = memCommunityKeys.findIndex((k) => k.id === id);
        if (idx === -1) {
          return globalThis.Response.json(
            { success: false, error: 'Contributed key not found.' },
            { status: 404 }
          );
        }
        memCommunityKeys[idx] = {
          ...memCommunityKeys[idx],
          ...patch,
        } as CommunityContributedKeyItem;
        audit(
          actor,
          'COMMUNITY_KEY_MODERATED',
          `user_contributed_api_keys:${id}`,
          `Moderated community key ${id}`
        );
        return globalThis.Response.json({
          success: true,
          storage: 'memory',
          key: memCommunityKeys[idx],
        });
      }

      // =========================================================================
      // 8. Crawler & Source Domain Policies (crawl_policies — Rule 12)
      // =========================================================================
      if (method === 'GET' && path === '/api/admin/governance/crawl-policies') {
        try {
          const rows = await d.supabaseRestRequest(
            'crawl_policies?select=id,tenant_id,name,is_active,max_depth,max_results,default_rate_limit_per_min,request_timeout_seconds,cache_ttl_hours,allowed_domains,blocked_domains,updated_at&order=id.asc',
            'GET'
          );
          if (Array.isArray(rows)) {
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              policies: rows as CrawlPolicyItem[],
            });
          }
        } catch {
          // Fall back cleanly
        }

        return globalThis.Response.json({
          success: true,
          storage: 'memory',
          policies: memCrawlPolicies,
        });
      }

      if (method === 'PUT' && /^\/api\/admin\/governance\/crawl-policies\/[^/]+$/.test(path)) {
        const id = safeIdOr400(c.req.param('id'), 'policy id');
        if (id instanceof globalThis.Response) return id;
        const actor = actorOf();
        const nowIso = new Date().toISOString();
        const policy: CrawlPolicyItem = {
          id,
          tenant_id:
            typeof body?.tenant_id === 'string' && isSafeId(body.tenant_id)
              ? body.tenant_id
              : 'tenant_default',
          name: String(body?.name || 'Crawler Policy')
            .trim()
            .slice(0, 120),
          is_active: body?.is_active !== false,
          max_depth: clampInt(body?.max_depth, 1, 10, 2),
          max_results: clampInt(body?.max_results, 1, 100, 10),
          default_rate_limit_per_min: clampInt(body?.default_rate_limit_per_min, 1, 600, 30),
          request_timeout_seconds: clampInt(body?.request_timeout_seconds, 2, 60, 12),
          cache_ttl_hours: clampInt(body?.cache_ttl_hours, 0, 720, 24),
          allowed_domains: sanitizeStringArray(body?.allowed_domains, 100, 120),
          blocked_domains: sanitizeStringArray(body?.blocked_domains, 100, 120),
          updated_at: nowIso,
        };

        try {
          const saved = await d.supabaseRestRequest(
            'crawl_policies?on_conflict=id',
            'POST',
            policy,
            'resolution=merge-duplicates,return=representation'
          );
          if (Array.isArray(saved)) {
            audit(
              actor,
              'CRAWL_POLICY_UPSERTED',
              `crawl_policies:${id}`,
              `Updated crawl policy ${id} (blocked=${policy.blocked_domains.length}) [supabase]`
            );
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              policy: saved[0] || policy,
            });
          }
        } catch {
          // Fall back to memory
        }

        const idx = memCrawlPolicies.findIndex((p) => p.id === id);
        if (idx === -1) memCrawlPolicies = [...memCrawlPolicies, policy];
        else memCrawlPolicies[idx] = policy;
        audit(actor, 'CRAWL_POLICY_UPSERTED', `crawl_policies:${id}`, `Updated crawl policy ${id}`);
        return globalThis.Response.json({ success: true, storage: 'memory', policy });
      }

      // =========================================================================
      // 9. WebAuthn Passkey Revocation & System Auto-Incidents Sync
      // =========================================================================
      if (method === 'GET' && path === '/api/admin/governance/passkeys') {
        try {
          // বাংলা মন্তব্য: public_key_spki বাদ দিয়ে কেবল ডিভাইস মেটাডেটা ও revoked স্ট্যাটাস রিটার্ন করা হয়।
          const rows = await d.supabaseRestRequest(
            'user_passkeys?select=credential_id,user_id,role,device_name,counter,created_at,last_used_at,revoked&order=created_at.desc&limit=100',
            'GET'
          );
          if (Array.isArray(rows)) {
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              passkeys: rows as UserPasskeyAdminItem[],
            });
          }
        } catch {
          // Fall back cleanly
        }

        return globalThis.Response.json({
          success: true,
          storage: 'memory',
          passkeys: memPasskeys,
        });
      }

      if (method === 'PATCH' && /^\/api\/admin\/governance\/passkeys\/[^/]+$/.test(path)) {
        const credentialId = safeIdOr400(c.req.param('credentialId'), 'credentialId');
        if (credentialId instanceof globalThis.Response) return credentialId;
        const revoked = Boolean(body?.revoked);
        const actor = actorOf();

        try {
          const updated = await d.supabaseRestRequest(
            `user_passkeys?credential_id=eq.${encodeURIComponent(credentialId)}&select=credential_id,user_id,role,device_name,counter,created_at,last_used_at,revoked`,
            'PATCH',
            { revoked },
            'return=representation'
          );
          if (Array.isArray(updated)) {
            if (updated.length === 0) {
              return globalThis.Response.json(
                { success: false, error: 'Passkey not found.' },
                { status: 404 }
              );
            }
            audit(
              actor,
              revoked ? 'PASSKEY_REVOKED' : 'PASSKEY_RESTORED',
              `user_passkeys:${credentialId}`,
              `Passkey ${credentialId} revoked=${revoked} [supabase]`
            );
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              passkey: updated[0],
            });
          }
        } catch {
          // Fall back to memory
        }

        const idx = memPasskeys.findIndex((p) => p.credential_id === credentialId);
        if (idx === -1) {
          return globalThis.Response.json(
            { success: false, error: 'Passkey not found.' },
            { status: 404 }
          );
        }
        memPasskeys[idx] = { ...memPasskeys[idx], revoked };
        audit(
          actor,
          revoked ? 'PASSKEY_REVOKED' : 'PASSKEY_RESTORED',
          `user_passkeys:${credentialId}`,
          `Passkey ${credentialId} revoked=${revoked}`
        );
        return globalThis.Response.json({
          success: true,
          storage: 'memory',
          passkey: memPasskeys[idx],
        });
      }

      if (method === 'GET' && path === '/api/admin/governance/system-incidents') {
        try {
          const rows = await d.supabaseRestRequest(
            'system_incidents?select=id,incident_type,severity,is_auto_resolved,remediation_log,resolved_at&limit=50',
            'GET'
          );
          if (Array.isArray(rows)) {
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              systemIncidents: rows as SystemAutoIncidentItem[],
            });
          }
        } catch {
          // Fall back cleanly
        }

        return globalThis.Response.json({
          success: true,
          storage: 'memory',
          systemIncidents: memSystemIncidents,
        });
      }

      return null;
    },
  });
  return app;
}
