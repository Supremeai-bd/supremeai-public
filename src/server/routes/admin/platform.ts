import type { Express, Request, Response } from 'express';
import crypto from 'crypto';
import {
  collectLiveServiceHealth,
  getRealGatewayTrafficSummary,
  sampleHostRuntime,
} from '../../mcpHealthCollector';
import type { PlanTier } from '../../../types';
import { ADMIN_SESSION_TTL_MS } from '../../../shared/serverSecurity';
import { adminPasskeySchema, parseBody } from '../../validation';
import {
  getGlobalIncidentServiceCounts,
  getGlobalIncidentSummary,
  refreshGlobalIncidentsFromSupabase,
} from './incidents';
import { isSupabaseAdminConfigured, supabaseRestRequest } from '../../supabaseRest';

/**
 * Admin Platform — auth verify + platform config + overview + feature flags + model policy
 *
 * WHY THIS FILE EXISTS
 *   These 6 admin routes + 1 public platform config read were the densest
 *   part of the remaining monolith (auth verify touches session signing,
 *   overview aggregates live health/traffic/customer metrics, feature-flags
 *   mutates runtimeFeatureFlags). They close over the same handful of
 *   shared governance state (platformConfig, runtimeFeatureFlags, etc.),
 *   so grouping them avoids scattering the maintenance-mode/announcement
 *   logic across files.
 *
 * CONTRACT WITH server.ts
 *   - `platformConfig` is passed by object reference — property mutations
 *     (`platformConfig.maintenanceMode = ...`) are visible without a setter.
 *   - `runtimeFeatureFlags` is passed via getter/setter because it is
 *     reassigned (`runtimeFeatureFlags = { ... }`) in feature-flags POST.
 *   - `activeAdminSessions`, `signLocalSessionToken`, `isHttpsRequest` are
 *     function/store deps that live inside the bootstrap closure and cannot
 *     be imported, so they are injected via ctx.
 *   - `SUPPORTED_MODELS` is passed via ctx (top-level const in server.ts).
 *   - All other shared stores (customerDirectory, blockedIps, auditRecords)
 *     are read-only here, so they are passed as live array references.
 *   - Registration order is preserved — server.ts calls this exactly where
 *     the inline block sat, so Express precedence is unchanged.
 */

export interface AdminPlatformContext {
  platformConfig: Record<string, unknown> & {
    maintenanceMode: boolean;
    maintenanceMessage: string;
    announcementBanner: Record<string, unknown> & { active: boolean };
    allowNewSignups: boolean;
    defaultModelId: string;
    modelPolicies: Record<string, { enabled: boolean; minTier: PlanTier }>;
  };
  runtimeFeatureFlags: Record<string, boolean>;
  customerDirectory: unknown[];
  blockedIps: unknown[];
  auditRecords: unknown[];
  SUPPORTED_MODELS: Record<string, unknown>;
  activeAdminSessions: Map<string, number>;
  signLocalSessionToken: (payload: Record<string, unknown>, ttlMs: number) => string;
  isHttpsRequest: (req: Request) => boolean;
  persistPlatformState: () => void;
  resolveAuditActor: (req?: Request, explicitActor?: unknown) => string;
  recordAudit: (
    actor: string,
    action: string,
    resource: string,
    details: string,
    req?: Request
  ) => unknown;
}

export function registerAdminPlatformRoutes(app: Express, ctx: AdminPlatformContext): void {
  // POST /api/admin/auth/verify - Validate Admin Key/Passcode
  app.post('/api/admin/auth/verify', (req: Request, res: Response) => {
    const validPass = process.env.ADMIN_PASSKEY;

    if (!validPass) {
      res.status(503).json({
        success: false,
        authenticated: false,
        error: 'Admin access is not configured. Set ADMIN_PASSKEY in the environment.',
      });
      return;
    }

    const parsed = parseBody(adminPasskeySchema, req, res);
    if (!parsed.ok) return;
    const { passkey } = parsed.data;

    const a = Buffer.from(String(passkey ?? ''));
    const b = Buffer.from(validPass);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      const operator = ctx.resolveAuditActor(req, 'Admin Operator');
      const adminToken = ctx.signLocalSessionToken(
        {
          sub: 'admin_passkey',
          email: operator.includes('@') ? operator.toLowerCase() : 'admin@supremeai.bd',
          iat: Date.now(),
          role: 'admin',
        },
        ADMIN_SESSION_TTL_MS
      );
      ctx.activeAdminSessions.set(adminToken, Date.now() + ADMIN_SESSION_TTL_MS);
      res.cookie('supremeai_admin_session', adminToken, {
        httpOnly: true,
        sameSite: 'lax',
        secure: ctx.isHttpsRequest(req),
        path: '/api/admin',
        maxAge: ADMIN_SESSION_TTL_MS,
      });
      res.json({
        success: true,
        authenticated: true,
        role: 'admin',
        token: adminToken,
        operator,
      });
    } else {
      res.status(401).json({
        success: false,
        authenticated: false,
        error: 'Invalid administrator passkey. Access denied.',
      });
    }
  });

  // Admin: update platform config (maintenance, announcement banner, signup toggle, default model)
  app.post('/api/admin/config', (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const changedFields: string[] = [];

    if (typeof body.maintenanceMode === 'boolean') {
      ctx.platformConfig.maintenanceMode = body.maintenanceMode as boolean;
      ctx.runtimeFeatureFlags.maintenance_mode = body.maintenanceMode as boolean;
      changedFields.push(`maintenanceMode=${body.maintenanceMode}`);
    }
    if (typeof body.maintenanceMessage === 'string') {
      ctx.platformConfig.maintenanceMessage = body.maintenanceMessage as string;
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
      ctx.platformConfig.announcementBanner = {
        ...(ctx.platformConfig.announcementBanner as unknown as Record<string, unknown>),
        ...bannerPatch,
      } as Record<string, unknown> & { active: boolean };
      changedFields.push(
        `banner(${(ctx.platformConfig.announcementBanner as { active: boolean }).active ? 'active' : 'off'})`
      );
    }
    if (typeof body.allowNewSignups === 'boolean') {
      ctx.platformConfig.allowNewSignups = body.allowNewSignups as boolean;
      changedFields.push(`allowNewSignups=${body.allowNewSignups}`);
    }
    if (
      typeof body.defaultModelId === 'string' &&
      ctx.SUPPORTED_MODELS[body.defaultModelId as string]
    ) {
      ctx.platformConfig.defaultModelId = body.defaultModelId as string;
      changedFields.push(`defaultModel=${body.defaultModelId}`);
    }

    if (changedFields.length > 0) {
      ctx.persistPlatformState();
      ctx.recordAudit(
        ctx.resolveAuditActor(req, body.actor),
        'PLATFORM_CONFIG_UPDATE',
        'Platform Control Plane',
        `Updated: ${changedFields.join(', ')}`,
        req
      );
    }

    res.json({
      success: true,
      config: {
        ...ctx.platformConfig,
        featureFlags: ctx.runtimeFeatureFlags,
      },
    });
  });

  // বাংলা মন্তব্য: ক্যানোনিকাল একক রুট /api/admin/overview (ডুপ্লিকেট /admin-api/overview বর্জন করা হয়েছে)।
  app.get('/api/admin/overview', async (_req: Request, res: Response) => {
    const [healthSnap, sbCustRows, sbAuditRows] = await Promise.all([
      collectLiveServiceHealth(false).catch(() => null),
      isSupabaseAdminConfigured()
        ? supabaseRestRequest('customers?select=mrr,status&limit=500', 'GET').catch(() => null)
        : Promise.resolve(null),
      isSupabaseAdminConfigured()
        ? supabaseRestRequest('audit_logs?select=id&limit=500', 'GET').catch(() => null)
        : Promise.resolve(null),
      refreshGlobalIncidentsFromSupabase().catch(() => {}),
    ]);
    const traffic = getRealGatewayTrafficSummary();
    const host = sampleHostRuntime();
    const customers = Array.isArray(sbCustRows)
      ? (sbCustRows as Array<{ mrr: number; status: string }>)
      : (ctx.customerDirectory as Array<{ mrr: number; status: string }>);
    const totalMrr = customers.reduce((sum, c) => sum + (Number(c.mrr) || 0), 0);
    const activeCustomers = customers.filter((c) => c.status === 'active').length;
    const auditCount = Array.isArray(sbAuditRows) ? sbAuditRows.length : ctx.auditRecords.length;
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

    const integrations = {
      supabaseConfigured: Boolean(
        (process.env.SUPABASE_URL?.trim() || process.env.VITE_SUPABASE_URL?.trim()) &&
        process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
      ),
      infisicalConfigured: Boolean(
        process.env.INFISICAL_PROJECT_ID?.trim() && process.env.INFISICAL_TOKEN?.trim()
      ),
      githubConfigured: Boolean(
        process.env.GITHUB_TOKEN?.trim() || process.env.GITHUB_READONLY_TOKEN?.trim()
      ),
      cloudflareConfigured: Boolean(
        process.env.CLOUDFLARE_API_TOKEN?.trim() && process.env.CLOUDFLARE_ACCOUNT_ID?.trim()
      ),
      renderConfigured: Boolean(process.env.RENDER_API_KEY?.trim()),
      grafanaConfigured: Boolean(process.env.GRAFANA_URL?.trim()),
      stripeConfigured: Boolean(process.env.STRIPE_SECRET_KEY?.trim()),
    };

    res.json({
      checkedAt: new Date().toISOString(),
      provenance: 'live-gateway',
      summary: {
        totalUsers: customers.length,
        activeCustomers,
        suspendedCustomers: customers.filter((c) => c.status === 'suspended').length,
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
        blockedIpCount: ctx.blockedIps.length,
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
      featureFlags: ctx.runtimeFeatureFlags,
      platformConfig: ctx.platformConfig,
    });
  });

  // GET & POST /api/admin/feature-flags (plus /api/v1 alias used by adminService)
  app.get(
    ['/api/admin/feature-flags', '/api/v1/admin/feature-flags'],
    (_req: Request, res: Response) => {
      const flags = Object.entries(ctx.runtimeFeatureFlags).map(([name, enabled]) => ({
        name,
        enabled,
      }));
      res.json({ flags, flagsRecord: ctx.runtimeFeatureFlags });
    }
  );

  app.post(
    ['/api/admin/feature-flags', '/api/v1/admin/feature-flags'],
    (req: Request, res: Response) => {
      const body =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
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
      // Reassignment via ctx setter — keeps the original `let runtimeFeatureFlags`
      // binding in server.ts coherent. Object.assign would keep the same
      // reference but the original code intentionally replaces the object.
      ctx.runtimeFeatureFlags = { ...ctx.runtimeFeatureFlags, ...updates };
      const maintToggle = updatesMap.get('maintenance_mode');
      if (typeof maintToggle === 'boolean') {
        ctx.platformConfig.maintenanceMode = maintToggle;
      }
      ctx.persistPlatformState();

      const summary = Array.from(updatesMap.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join(', ');
      if (summary) {
        ctx.recordAudit(
          ctx.resolveAuditActor(req, body.actor),
          'FEATURE_FLAG_TOGGLE',
          'Runtime Flags',
          `Updated ${summary}`,
          req
        );
      }

      const flagList = Object.entries(ctx.runtimeFeatureFlags).map(([name, enabled]) => ({
        name,
        enabled,
      }));
      res.json({
        success: true,
        flag: flagList.find((f) => updatesMap.has(f.name)) || flagList[0],
        flags: flagList,
        flagsRecord: ctx.runtimeFeatureFlags,
        platformConfig: ctx.platformConfig,
      });
    }
  );

  // POST /api/admin/models/policy - Enable/disable models and restrict min tier
  app.post('/api/admin/models/policy', (req: Request, res: Response) => {
    const { modelId, enabled, minTier } = (
      req.body && typeof req.body === 'object' ? req.body : {}
    ) as Record<string, unknown>;
    const canonicalModelId =
      typeof modelId === 'string'
        ? Object.keys(ctx.SUPPORTED_MODELS).find((id) => id === modelId)
        : undefined;
    if (!canonicalModelId) {
      res.status(400).json({ error: 'Valid modelId is required.' });
      return;
    }

    const policiesMap = new Map<string, { enabled: boolean; minTier: PlanTier }>(
      Object.entries(
        ctx.platformConfig.modelPolicies as Record<string, { enabled: boolean; minTier: PlanTier }>
      )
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
    ctx.platformConfig.modelPolicies = Object.fromEntries(policiesMap);
    // বাংলা মন্তব্য: সার্ভার রিস্টার্টের পরও মডেল পলিসি অক্ষত রাখতে প্ল্যাটফর্ম স্টেট পারসিস্ট করা হচ্ছে
    ctx.persistPlatformState();

    ctx.recordAudit(
      ctx.resolveAuditActor(req, (req.body as Record<string, unknown>)?.actor),
      'MODEL_POLICY_UPDATE',
      `Model: ${modelId}`,
      `enabled=${(ctx.platformConfig.modelPolicies as Record<string, { enabled: boolean; minTier: PlanTier }>)[modelId as string].enabled}, minTier=${(ctx.platformConfig.modelPolicies as Record<string, { enabled: boolean; minTier: PlanTier }>)[modelId as string].minTier}`,
      req
    );

    res.json({ success: true, modelPolicies: ctx.platformConfig.modelPolicies });
  });
}
