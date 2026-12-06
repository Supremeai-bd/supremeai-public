import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import { routeRateLimit } from '../../routeRateLimit';
import { supabaseRestRequest, isSupabaseAdminConfigured } from '../../supabaseRest';
import { parseBody } from '../../validation';

/**
 * Admin Tool-Access Policy routes (#1694 ধাপ ৩)
 *
 * WHY THIS FILE EXISTS
 *   Dynamic tool-access is admin-decidable: the `tool_access_policy` +
 *   `tool_capabilities` Supabase tables are the SSOT, and the MCP Tower
 *   `tool_policy_*` / `tool_capabilities_*` admin tools are the runtime
 *   interface. This route exposes that SSOT to the Admin Dashboard UI so
 *   admins can inspect and edit per-role/per-client tool grants without
 *   touching code — the UI reads/writes Supabase directly (robust against
 *   MCP Tower 429s / agent-scope policy denials) and every mutation is
 *   audited + admin-authenticated.
 *
 * CONTRACT WITH server.ts
 *   Only `verifyAdminAuthorization`, `resolveAuditActor`, `recordAudit` are
 *   closed over — passed in as ctx. Supabase is reached via the shared
 *   `supabaseRestRequest` helper (service-role creds from env).
 */

export interface AdminToolAccessContext {
  verifyAdminAuthorization: (
    req: Request,
  ) => Promise<{ ok: true; email: string } | { ok: false; status: number; error: string }>;
  resolveAuditActor: (req?: Request, explicitActor?: unknown) => string;
  recordAudit: (
    actor: string,
    action: string,
    resource: string,
    details: string,
    req?: Request,
  ) => unknown;
}

const SCOPE_TYPES = ['role', 'client', 'profile'] as const;
const EFFECTS = ['allow', 'deny'] as const;

const policyUpsertSchema = z.object({
  scopeType: z.enum(SCOPE_TYPES),
  scopeValue: z.string().min(1).max(200),
  toolName: z.string().min(1).max(200),
  effect: z.enum(EFFECTS),
  priority: z.number().int().min(0).max(10_000).optional(),
});

const capabilitySetSchema = z.object({
  patternType: z.enum(['exact', 'prefix']),
  pattern: z.string().min(1).max(200),
  access: z.enum(['safe', 'restricted']),
  riskLevel: z.enum(['R0', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6']),
  dataClass: z.enum(['public', 'internal', 'secret']),
  requiredScope: z.string().max(200).nullish(),
  approvalRequired: z.boolean().optional(),
  priority: z.number().int().min(0).max(10_000).optional(),
  description: z.string().max(500).nullish(),
});

const SAFE_ID_RE = /^[A-Za-z0-9._:-]{1,64}$/;

export function registerAdminToolAccessRoutes(
  app: Express,
  ctx: AdminToolAccessContext,
): void {
  const rateLimit = routeRateLimit(120);
  const { verifyAdminAuthorization, resolveAuditActor, recordAudit } = ctx;

  /** Guard: admin auth on every mutating route. */
  const guard = async (req: Request, res: Response): Promise<boolean> => {
    const auth = await verifyAdminAuthorization(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return false;
    }
    return true;
  };

  /** Overview: counts + recent rows for the dashboard summary strip. */
  app.get(
    '/api/admin/tool-access/overview',
    rateLimit,
    async (_req: Request, res: Response) => {
      if (!isSupabaseAdminConfigured()) {
        res.status(503).json({ error: 'Supabase admin credentials not configured' });
        return;
      }
      try {
        const [policies, capabilities, tools] = await Promise.all([
          supabaseRestRequest('tool_access_policy?select=*', 'GET'),
          supabaseRestRequest('tool_capabilities?select=*', 'GET'),
          supabaseRestRequest('tools_registry?select=id,name,risk_level&limit=1000', 'GET'),
        ]);
        res.json({
          policies: Array.isArray(policies) ? policies : [],
          capabilities: Array.isArray(capabilities) ? capabilities : [],
          tools: Array.isArray(tools) ? tools : [],
          counts: {
            policies: Array.isArray(policies) ? policies.length : 0,
            capabilities: Array.isArray(capabilities) ? capabilities.length : 0,
            tools: Array.isArray(tools) ? tools.length : 0,
          },
        });
      } catch (err: unknown) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Failed to read tool-access SSOT',
        });
      }
    },
  );

  /** List tool_access_policy rules. */
  app.get(
    '/api/admin/tool-access/policies',
    rateLimit,
    async (req: Request, res: Response) => {
      if (!isSupabaseAdminConfigured()) {
        res.status(503).json({ error: 'Supabase admin credentials not configured' });
        return;
      }
      try {
        const rows = await supabaseRestRequest('tool_access_policy?select=*', 'GET');
        res.json({ policies: Array.isArray(rows) ? rows : [] });
      } catch (err: unknown) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Failed to read policy rules',
        });
      }
    },
  );

  /** Upsert a policy rule (allow/deny for a scope+tool). */
  app.post(
    '/api/admin/tool-access/policies',
    rateLimit,
    async (req: Request, res: Response) => {
      if (!(await guard(req, res))) return;
      const parsed = parseBody(policyUpsertSchema, req, res);
      if (!parsed.ok) return;
      const { scopeType, scopeValue, toolName, effect, priority } = parsed.data;
      if (!isSupabaseAdminConfigured()) {
        res.status(503).json({ error: 'Supabase admin credentials not configured' });
        return;
      }
      try {
        // Upsert by (scope_type, scope_value, tool_name) unique key.
        const body: Record<string, unknown> = {
          scope_type: scopeType,
          scope_value: scopeValue,
          tool_name: toolName,
          effect,
          priority: priority ?? 100,
          updated_by: resolveAuditActor(req),
        };
        const upserted = await supabaseRestRequest(
          'tool_access_policy?on_conflict=scope_type,scope_value,tool_name',
          'POST',
          body,
          'return=representation',
        );
        const row = Array.isArray(upserted) ? upserted[0] : upserted;
        recordAudit(
          resolveAuditActor(req),
          'TOOL_ACCESS_POLICY_SET',
          `${scopeType}:${scopeValue}`,
          `${effect} ${toolName} (priority ${priority ?? 100})`,
          req,
        );
        res.json({ success: true, policy: row });
      } catch (err: unknown) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Failed to upsert policy rule',
        });
      }
    },
  );

  /** Delete a policy rule by id. */
  app.delete(
    '/api/admin/tool-access/policies/:id',
    rateLimit,
    async (req: Request, res: Response) => {
      if (!(await guard(req, res))) return;
      const id = String(req.params.id ?? '').trim();
      if (!SAFE_ID_RE.test(id)) {
        res.status(400).json({ error: 'Invalid policy id' });
        return;
      }
      if (!isSupabaseAdminConfigured()) {
        res.status(503).json({ error: 'Supabase admin credentials not configured' });
        return;
      }
      try {
        const deleted = await supabaseRestRequest(
          `tool_access_policy?id=eq.${encodeURIComponent(id)}`,
          'DELETE',
        );
        recordAudit(
          resolveAuditActor(req),
          'TOOL_ACCESS_POLICY_DELETE',
          id,
          'Deleted policy rule',
          req,
        );
        res.json({ success: true, deleted });
      } catch (err: unknown) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Failed to delete policy rule',
        });
      }
    },
  );

  /** List tool_capabilities rows. */
  app.get(
    '/api/admin/tool-access/capabilities',
    rateLimit,
    async (_req: Request, res: Response) => {
      if (!isSupabaseAdminConfigured()) {
        res.status(503).json({ error: 'Supabase admin credentials not configured' });
        return;
      }
      try {
        const rows = await supabaseRestRequest('tool_capabilities?select=*', 'GET');
        res.json({ capabilities: Array.isArray(rows) ? rows : [] });
      } catch (err: unknown) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Failed to read tool capabilities',
        });
      }
    },
  );

  /** Set/upsert a tool capability metadata row (Rule 12 SSOT). */
  app.post(
    '/api/admin/tool-access/capabilities',
    rateLimit,
    async (req: Request, res: Response) => {
      if (!(await guard(req, res))) return;
      const parsed = parseBody(capabilitySetSchema, req, res);
      if (!parsed.ok) return;
      const d = parsed.data;
      if (!isSupabaseAdminConfigured()) {
        res.status(503).json({ error: 'Supabase admin credentials not configured' });
        return;
      }
      try {
        const body: Record<string, unknown> = {
          pattern_type: d.patternType,
          pattern: d.pattern,
          access: d.access,
          risk_level: d.riskLevel,
          data_class: d.dataClass,
          required_scope: d.requiredScope ?? null,
          approval_required: d.approvalRequired ?? false,
          priority: d.priority ?? 100,
          description: d.description ?? null,
          updated_by: resolveAuditActor(req),
        };
        const upserted = await supabaseRestRequest(
          'tool_capabilities?on_conflict=pattern_type,pattern',
          'POST',
          body,
          'return=representation',
        );
        const row = Array.isArray(upserted) ? upserted[0] : upserted;
        recordAudit(
          resolveAuditActor(req),
          'TOOL_CAPABILITY_SET',
          d.pattern,
          `${d.patternType}/${d.access}/${d.riskLevel} (${d.dataClass})`,
          req,
        );
        res.json({ success: true, capability: row });
      } catch (err: unknown) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Failed to set tool capability',
        });
      }
    },
  );

  /** Clear a tool capability row by id. */
  app.delete(
    '/api/admin/tool-access/capabilities/:id',
    rateLimit,
    async (req: Request, res: Response) => {
      if (!(await guard(req, res))) return;
      const id = String(req.params.id ?? '').trim();
      if (!SAFE_ID_RE.test(id)) {
        res.status(400).json({ error: 'Invalid capability id' });
        return;
      }
      if (!isSupabaseAdminConfigured()) {
        res.status(503).json({ error: 'Supabase admin credentials not configured' });
        return;
      }
      try {
        const deleted = await supabaseRestRequest(
          `tool_capabilities?id=eq.${encodeURIComponent(id)}`,
          'DELETE',
        );
        recordAudit(
          resolveAuditActor(req),
          'TOOL_CAPABILITY_CLEAR',
          id,
          'Cleared tool capability row',
          req,
        );
        res.json({ success: true, deleted });
      } catch (err: unknown) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Failed to clear tool capability',
        });
      }
    },
  );
}
