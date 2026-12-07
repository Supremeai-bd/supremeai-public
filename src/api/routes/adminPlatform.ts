import { Hono } from 'hono';
import type { ApiContext } from '../app';
import { timingSafeEqualStrings } from '../../../functions/_lib/edgeHelpers';
import type { PlanTier } from '../../types';
import { ADMIN_SESSION_TTL_MS } from '../../shared/serverSecurity';
import { adminPasskeySchema } from '../../server/validation';
import type { AdminToolAccessDeps } from './adminToolAccess';
import {
  createAdminAuditHelpers,
  createAdminDispatchHandler,
  parseZodJsonBody,
  runGuardedRoute,
} from './honoRouteKit';
import {
  getGlobalIncidentServiceCounts,
  getGlobalIncidentSummary,
  refreshGlobalIncidentsFromSupabase,
} from './adminIncidents';

/**
 * Admin Platform — auth verify + platform config + overview + feature flags
 * + model policy (Hono port, W7 #582)।
 *
 * পুরনো Express `routes/admin/platform.ts`-এর হুবহু twin (৬টি রুট)।
 * Node/Edge contract: Node-only (Edge `/api/admin/*` relay-first)।
 * `runtimeFeatureFlags` reassignment (setter), `platformConfig`
 * object-ref mutation, `activeAdminSessions`/`signLocalSessionToken`/
 * `persistPlatformState` সব injected — holder `server/adminPlatformNodeDeps.ts`।
 * Node-only collectors (`os`/`perf_hooks`) holder থেকে; ADMIN_PASSKEY ও
 * integrations env `globalThis.process` পড়ে (adminIncidents-এর প্যাটার্ন)।
 */
export type PlatformStateShape = Record<string, unknown> & {
  maintenanceMode: boolean;
  maintenanceMessage: string;
  announcementBanner: Record<string, unknown> & { active: boolean };
  allowNewSignups: boolean;
  defaultModelId: string;
  modelPolicies: Record<string, { enabled: boolean; minTier: PlanTier }>;
};

export interface AdminPlatformDeps extends AdminToolAccessDeps {
  platformConfig: PlatformStateShape;
  /** reassignment হয় (feature-flags POST) — setter passthrough লাগবে। */
  runtimeFeatureFlags: Record<string, boolean>;
  customerDirectory: unknown[];
  blockedIps: unknown[];
  auditRecords: unknown[];
  SUPPORTED_MODELS: Record<string, unknown>;
  activeAdminSessions: Map<string, number>;
  signLocalSessionToken: (payload: Record<string, unknown>, ttlMs: number) => string;
  /** Web Request (Hono) — Express socket-ভিত্তিক isHttpsRequest-এর Hono সমতুল্য। */
  isHttpsRequest: (request: Request) => boolean;
  persistPlatformState: () => void;
  /** Node-only live collectors — holder inject (mcpHealthCollector: os/perf_hooks)। */
  overview: {
    collectHealth: (live?: boolean) => Promise<unknown>;
    traffic: () => {
      rpm: number;
      totalRequests: number;
      avgLatencyMs: number;
      errorRatePercent: number;
      history: unknown[];
    };
    host: () => {
      cpuPercent: number;
      systemMemUsedPct: number;
      processRssMb: number;
      uptimeSec: number;
    };
  };
}

const AREA_RATE = { windowMs: 60_000, max: 600 } as const;

/** Express L358 area-guard skip: `/auth/verify` কখনো in-route auth পায় না। */
export function createAdminPlatformRoutes(
  deps: AdminPlatformDeps | (() => AdminPlatformDeps)
): Hono {
  const app = new Hono();
  const resolve = (): AdminPlatformDeps => (typeof deps === 'function' ? deps() : deps);

  // ── POST /api/admin/auth/verify — rate-only (auth bypass, Express-এর মতো) ──
  app.on('POST', '/api/admin/auth/verify', async (c: ApiContext) =>
    runGuardedRoute(c, { rateLimit: AREA_RATE }, async () => {
      const d = resolve();
      const env = (
        globalThis as unknown as { process?: { env?: Record<string, string | undefined> } }
      ).process?.env;
      const validPass = env?.ADMIN_PASSKEY;

      if (!validPass) {
        return c.json(
          {
            success: false,
            authenticated: false,
            error: 'Admin access is not configured. Set ADMIN_PASSKEY in the environment.',
          },
          503
        );
      }

      const parsed = await parseZodJsonBody(c, adminPasskeySchema);
      if (!parsed.ok) return parsed.response;
      const { passkey } = parsed.data;

      if (timingSafeEqualStrings(String(passkey ?? ''), validPass)) {
        const { resolveActor } = createAdminAuditHelpers(d);
        const operator = resolveActor(c.req.raw, 'Admin Operator');
        const adminToken = d.signLocalSessionToken(
          {
            sub: 'admin_passkey',
            email: operator.includes('@') ? operator.toLowerCase() : 'admin@supremeai.bd',
            iat: Date.now(),
            role: 'admin',
          },
          ADMIN_SESSION_TTL_MS
        );
        d.activeAdminSessions.set(adminToken, Date.now() + ADMIN_SESSION_TTL_MS);
        // DRIFT: Express `res.cookie` socket/proxy দেখে Secure ঠিক করত; এখানে
        // deps.isHttpsRequest header-based (x-forwarded-proto)।
        const cookieParts = [
          `supremeai_admin_session=${adminToken}`,
          'HttpOnly',
          'Path=/api/admin',
          'SameSite=Lax',
          `Max-Age=${Math.floor(ADMIN_SESSION_TTL_MS / 1000)}`,
        ];
        if (d.isHttpsRequest(c.req.raw)) cookieParts.push('Secure');
        c.header('Set-Cookie', cookieParts.join('; '));
        return c.json({
          success: true,
          authenticated: true,
          role: 'admin',
          token: adminToken,
          operator,
        });
      }
      return c.json(
        {
          success: false,
          authenticated: false,
          error: 'Invalid administrator passkey. Access denied.',
        },
        401
      );
    })
  );

  const handle = createAdminDispatchHandler<AdminPlatformDeps>({
    deps,
    defaultRateLimit: AREA_RATE,
    run: async (c, d, { resolveActor, audit, path, method }) => {
      // ── POST /api/admin/config — maintenance/banner/signup/model সেটিংস। ──
      if (path === '/api/admin/config' && method === 'POST') {
        const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
        const body: Record<string, unknown> = raw || {};
        const changedFields: string[] = [];

        if (typeof body.maintenanceMode === 'boolean') {
          d.platformConfig.maintenanceMode = body.maintenanceMode;
          d.runtimeFeatureFlags.maintenance_mode = body.maintenanceMode;
          changedFields.push(`maintenanceMode=${body.maintenanceMode}`);
        }
        if (typeof body.maintenanceMessage === 'string') {
          d.platformConfig.maintenanceMessage = body.maintenanceMessage;
          changedFields.push('maintenanceMessage');
        }
        if (
          body.announcementBanner &&
          typeof body.announcementBanner === 'object' &&
          !Array.isArray(body.announcementBanner)
        ) {
          const rawBanner = body.announcementBanner as Record<string, unknown>;
          const bannerPatch: Record<string, unknown> = {};
          if (typeof rawBanner.active === 'boolean') bannerPatch.active = rawBanner.active;
          if (typeof rawBanner.message === 'string') bannerPatch.message = rawBanner.message;
          if (
            rawBanner.level === 'info' ||
            rawBanner.level === 'warning' ||
            rawBanner.level === 'critical'
          ) {
            bannerPatch.level = rawBanner.level;
          }
          d.platformConfig.announcementBanner = {
            ...(d.platformConfig.announcementBanner as unknown as Record<string, unknown>),
            ...bannerPatch,
          } as Record<string, unknown> & { active: boolean };
          changedFields.push(
            `banner(${(d.platformConfig.announcementBanner as { active: boolean }).active ? 'active' : 'off'})`
          );
        }
        if (typeof body.allowNewSignups === 'boolean') {
          d.platformConfig.allowNewSignups = body.allowNewSignups;
          changedFields.push(`allowNewSignups=${body.allowNewSignups}`);
        }
        if (typeof body.defaultModelId === 'string' && d.SUPPORTED_MODELS[body.defaultModelId]) {
          d.platformConfig.defaultModelId = body.defaultModelId;
          changedFields.push(`defaultModel=${body.defaultModelId}`);
        }

        if (changedFields.length > 0) {
          d.persistPlatformState();
          audit(
            resolveActor(c.req.raw, body.actor),
            'PLATFORM_CONFIG_UPDATE',
            'Platform Control Plane',
            `Updated: ${changedFields.join(', ')}`,
            c.req.raw
          );
        }

        return c.json({
          success: true,
          config: {
            ...d.platformConfig,
            featureFlags: d.runtimeFeatureFlags,
          },
        });
      }

      // ── GET /api/admin/overview — live collectors + supabase counts + incidents ──
      if (path === '/api/admin/overview' && method === 'GET') {
        const [healthSnap, sbCustRows, sbAuditRows] = await Promise.all([
          d.overview.collectHealth(false).catch(() => null),
          d.supabase?.isConfigured()
            ? d.supabase.rest('customers?select=mrr,status&limit=500', 'GET').catch(() => null)
            : Promise.resolve(null),
          d.supabase?.isConfigured()
            ? d.supabase.rest('audit_logs?select=id&limit=500', 'GET').catch(() => null)
            : Promise.resolve(null),
          refreshGlobalIncidentsFromSupabase().catch(() => {}),
        ]);
        const traffic = d.overview.traffic();
        const host = d.overview.host();
        const customers = Array.isArray(sbCustRows)
          ? (sbCustRows as Array<{ mrr: number; status: string }>)
          : (d.customerDirectory as Array<{ mrr: number; status: string }>);
        const totalMrr = customers.reduce((sum, x) => sum + (Number(x.mrr) || 0), 0);
        const activeCustomers = customers.filter((x) => x.status === 'active').length;
        const auditCount = Array.isArray(sbAuditRows) ? sbAuditRows.length : d.auditRecords.length;
        const incidents = getGlobalIncidentSummary();
        const incidentsByService = getGlobalIncidentServiceCounts();
        const snap = healthSnap as {
          summary?: {
            avgLatencyMs?: number;
            healthy?: number;
            degraded?: number;
            critical?: number;
            unreachable?: number;
            total?: number;
          };
          services?: Array<{
            id?: string;
            name?: string;
            displayName?: string;
            status?: string;
            latencyMs?: number;
          }>;
          hostHistory?: unknown[];
        } | null;

        const env = (
          globalThis as unknown as { process?: { env?: Record<string, string | undefined> } }
        ).process?.env;
        const integrations = {
          supabaseConfigured: Boolean(
            (env?.SUPABASE_URL?.trim() || env?.VITE_SUPABASE_URL?.trim()) &&
            env?.SUPABASE_SERVICE_ROLE_KEY?.trim()
          ),
          infisicalConfigured: Boolean(
            env?.INFISICAL_PROJECT_ID?.trim() && env?.INFISICAL_TOKEN?.trim()
          ),
          githubConfigured: Boolean(
            env?.GITHUB_TOKEN?.trim() || env?.GITHUB_READONLY_TOKEN?.trim()
          ),
          cloudflareConfigured: Boolean(
            env?.CLOUDFLARE_API_TOKEN?.trim() && env?.CLOUDFLARE_ACCOUNT_ID?.trim()
          ),
          renderConfigured: Boolean(env?.RENDER_API_KEY?.trim()),
          grafanaConfigured: Boolean(env?.GRAFANA_URL?.trim()),
          stripeConfigured: Boolean(env?.STRIPE_SECRET_KEY?.trim()),
        };

        return c.json({
          checkedAt: new Date().toISOString(),
          provenance: 'live-gateway',
          summary: {
            totalUsers: customers.length,
            activeCustomers,
            suspendedCustomers: customers.filter((x) => x.status === 'suspended').length,
            totalMrr,
            gatewayRpm: traffic.rpm,
            totalRequestsObserved: traffic.totalRequests,
            avgLatencyMs: snap?.summary?.avgLatencyMs ?? traffic.avgLatencyMs,
            errorRatePercent: traffic.errorRatePercent,
            healthyServices: snap?.summary?.healthy ?? 0,
            unhealthyServices:
              (snap?.summary?.degraded ?? 0) +
              (snap?.summary?.critical ?? 0) +
              (snap?.summary?.unreachable ?? 0),
            totalServices: snap?.summary?.total ?? 0,
            blockedIpCount: d.blockedIps.length,
            auditCount,
            hostCpuPercent: host.cpuPercent,
            hostMemUsedPct: host.systemMemUsedPct,
            hostProcessRssMb: host.processRssMb,
            uptimeSec: host.uptimeSec,
          },
          incidents,
          incidentsByService,
          services: Array.isArray(snap?.services)
            ? snap.services.map((s) => ({
                id: s.id,
                name: s.displayName || s.name,
                status: s.status,
                latencyMs: s.latencyMs,
              }))
            : [],
          integrations,
          trafficHistory: traffic.history,
          hostHistory: snap?.hostHistory || [],
          featureFlags: d.runtimeFeatureFlags,
          platformConfig: d.platformConfig,
        });
      }

      // ── GET/POST /api/admin/feature-flags (+ /api/v1 alias adminService-এর জন্য) ──
      const isFlagsPath =
        path === '/api/admin/feature-flags' || path === '/api/v1/admin/feature-flags';

      if (isFlagsPath && method === 'GET') {
        const flags = Object.entries(d.runtimeFeatureFlags).map(([name, enabled]) => ({
          name,
          enabled,
        }));
        return c.json({ flags, flagsRecord: d.runtimeFeatureFlags });
      }

      if (isFlagsPath && method === 'POST') {
        const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
        const body: Record<string, unknown> = raw || {};
        const updatesMap = new Map<string, boolean>();
        const isSafeFlagKey = (k: string): boolean =>
          k !== '__proto__' &&
          k !== 'constructor' &&
          k !== 'prototype' &&
          /^[a-zA-Z0-9_.-]{1,64}$/.test(k);

        if (typeof body.key === 'string' && typeof body.enabled === 'boolean') {
          if (isSafeFlagKey(body.key)) updatesMap.set(body.key, body.enabled);
        } else if (typeof body.name === 'string' && typeof body.enabled === 'boolean') {
          if (isSafeFlagKey(body.name)) updatesMap.set(body.name, body.enabled);
        } else {
          for (const [k, v] of Object.entries(body)) {
            if (typeof v === 'boolean' && isSafeFlagKey(k)) {
              updatesMap.set(k, v);
            }
          }
        }

        const updates = Object.fromEntries(updatesMap);
        // Reassignment via deps setter — server.ts-এর `let runtimeFeatureFlags`
        // binding সঠিক থাকে (Object.assign একই রেফারেন্স রাখত, মূল কোড ইচ্ছাকৃত
        // অবজেক্ট প্রতিস্থাপন করে)।
        d.runtimeFeatureFlags = { ...d.runtimeFeatureFlags, ...updates };
        const maintToggle = updatesMap.get('maintenance_mode');
        if (typeof maintToggle === 'boolean') {
          d.platformConfig.maintenanceMode = maintToggle;
        }
        d.persistPlatformState();

        const summary = Array.from(updatesMap.entries())
          .map(([k, v]) => `${k}=${v}`)
          .join(', ');
        if (summary) {
          audit(
            resolveActor(c.req.raw, body.actor),
            'FEATURE_FLAG_TOGGLE',
            'Runtime Flags',
            `Updated ${summary}`,
            c.req.raw
          );
        }

        const flagList = Object.entries(d.runtimeFeatureFlags).map(([name, enabled]) => ({
          name,
          enabled,
        }));
        return c.json({
          success: true,
          flag: flagList.find((f) => updatesMap.has(f.name)) || flagList[0],
          flags: flagList,
          flagsRecord: d.runtimeFeatureFlags,
          platformConfig: d.platformConfig,
        });
      }

      // ── POST /api/admin/models/policy — enable/disable + minTier ──
      if (path === '/api/admin/models/policy' && method === 'POST') {
        const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
        const body: Record<string, unknown> = raw || {};
        const { modelId, enabled, minTier } = body;
        const canonicalModelId =
          typeof modelId === 'string'
            ? Object.keys(d.SUPPORTED_MODELS).find((id) => id === modelId)
            : undefined;
        if (!canonicalModelId) {
          return c.json({ error: 'Valid modelId is required.' }, 400);
        }

        const policiesMap = new Map<string, { enabled: boolean; minTier: PlanTier }>(
          Object.entries(d.platformConfig.modelPolicies)
        );
        const prev = policiesMap.get(canonicalModelId) || {
          enabled: true,
          minTier: 'Free' as PlanTier,
        };
        policiesMap.set(canonicalModelId, {
          enabled: typeof enabled === 'boolean' ? enabled : prev.enabled,
          minTier:
            minTier === 'Free' || minTier === 'Pro' || minTier === 'Enterprise'
              ? minTier
              : prev.minTier,
        });
        d.platformConfig.modelPolicies = Object.fromEntries(policiesMap);
        // বাংলা মন্তব্য: সার্ভার রিস্টার্টের পরও মডেল পলিসি অক্ষত রাখতে প্ল্যাটফর্ম স্টেট পারসিস্ট করা হচ্ছে
        d.persistPlatformState();

        audit(
          resolveActor(c.req.raw, body.actor),
          'MODEL_POLICY_UPDATE',
          `Model: ${modelId}`,
          `enabled=${d.platformConfig.modelPolicies[modelId as string].enabled}, minTier=${d.platformConfig.modelPolicies[modelId as string].minTier}`,
          c.req.raw
        );

        return c.json({ success: true, modelPolicies: d.platformConfig.modelPolicies });
      }

      return c.json({ success: false, error: 'Not found.' }, 404);
    },
  });

  app.on('POST', '/api/admin/config', handle);
  app.on('GET', '/api/admin/overview', handle);
  app.on('GET', ['/api/admin/feature-flags', '/api/v1/admin/feature-flags'], handle);
  app.on('POST', ['/api/admin/feature-flags', '/api/v1/admin/feature-flags'], handle);
  app.on('POST', '/api/admin/models/policy', handle);
  return app;
}
