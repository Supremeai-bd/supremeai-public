import { Hono } from 'hono';
import { z } from 'zod';
import type { ApiContext } from '../app';
import { createGuardedHandler, parseZodJsonBody } from './honoRouteKit';

/**
 * Admin Tool-Access Policy routes (#1694 ধাপ ৩) — Hono port (W6, #582)।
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
 * Node/Edge contract: এটা Node-only রাউট (Edge `/api/admin/*` relay-first,
 * gateway সার্ভ করে)। `createApiApp` শর্তসাপেক্ষে mount হয় — Edge honoAdapter
 * deps না পেলে mount হয় না। Supabase/audit/auth সব injected (route file
 * runtime-neutral — docs নিয়ম ১); holder `server/adminSecurityNodeDeps.ts`।
 * পুরোনো Express `routes/admin/toolAccess.ts` মুছে ফেলা।
 */

export type VerifyAdminResult =
  { ok: true; email: string } | { ok: false; status: number; error: string };

export interface AdminToolAccessDeps {
  /** Express L358-এর area guard-এর Hono সমতুল্য (না দিলে unit-harness auth-less)। */
  authenticate?: (c: ApiContext) => Promise<globalThis.Response | null>;
  /** পুরোনো in-handler guard: প্রতিটি mutation-এ admin session/token। */
  verifyAdminAuthorization?: (request: Request) => Promise<VerifyAdminResult>;
  resolveAuditActor?: (request?: Request, explicitActor?: unknown) => string;
  recordAudit?: (
    actor: string,
    action: string,
    resource: string,
    details: string,
    request?: Request
  ) => unknown;
  /** Node holder service-role Supabase; না থাকলে 503 (পুরোনো env-সেটিং সমতুল্য)। */
  supabase?: {
    isConfigured: () => boolean;
    rest: (
      pathAndQuery: string,
      method: string,
      body?: unknown,
      prefer?: string
    ) => Promise<unknown>;
  };
  rateLimit?: { windowMs: number; max: number; scope?: string };
}

const DEFAULT_RATE = { windowMs: 60_000, max: 120, scope: 'tool-access' } as const;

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

export function createAdminToolAccessRoutes(
  deps: AdminToolAccessDeps | (() => AdminToolAccessDeps)
): Hono {
  const app = new Hono();

  const handle = createGuardedHandler<AdminToolAccessDeps>({
    deps,
    defaultRateLimit: DEFAULT_RATE,
    run: async (c, d) => {
      const resolveActor = (request?: Request, explicitActor?: unknown): string =>
        d.resolveAuditActor
          ? d.resolveAuditActor(request, explicitActor)
          : typeof explicitActor === 'string' && explicitActor.trim()
            ? explicitActor.trim()
            : 'admin';
      const audit = (
        actor: string,
        action: string,
        resource: string,
        details: string,
        request?: Request
      ): void => {
        d.recordAudit?.(actor, action, resource, details, request);
      };
      const supabaseConfigured = (): boolean => d.supabase?.isConfigured() ?? false;
      const rest = async (
        pathAndQuery: string,
        method: string,
        body?: unknown,
        prefer?: string
      ): Promise<unknown> => {
        if (!d.supabase) return null;
        return d.supabase.rest(pathAndQuery, method, body, prefer);
      };
      /** Mutation guard — পুরোনো Express in-handler `guard()`। */
      const requireAdmin = async (): Promise<globalThis.Response | null> => {
        if (!d.verifyAdminAuthorization) return null;
        const auth = await d.verifyAdminAuthorization(c.req.raw);
        if (auth.ok) return null;
        return globalThis.Response.json({ error: auth.error }, { status: auth.status });
      };
      const notConfigured = (): globalThis.Response =>
        globalThis.Response.json(
          { error: 'Supabase admin credentials not configured' },
          { status: 503 }
        );
      const serverError = (err: unknown, fallback: string): globalThis.Response =>
        globalThis.Response.json(
          { error: err instanceof Error ? err.message : fallback },
          { status: 502 }
        );

      const pathname = c.req.path;

      // ── Overview: counts + recent rows for the dashboard summary strip. ──
      if (pathname === '/api/admin/tool-access/overview' && c.req.method === 'GET') {
        if (!supabaseConfigured()) return notConfigured();
        try {
          const [policies, capabilities, tools] = await Promise.all([
            rest('tool_access_policy?select=*', 'GET'),
            rest('tool_capabilities?select=*', 'GET'),
            rest('tools_registry?select=id,name,risk_level&limit=1000', 'GET'),
          ]);
          return c.json({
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
          return serverError(err, 'Failed to read tool-access SSOT');
        }
      }

      // ── List tool_access_policy rules. ──
      if (pathname === '/api/admin/tool-access/policies' && c.req.method === 'GET') {
        if (!supabaseConfigured()) return notConfigured();
        try {
          const rows = await rest('tool_access_policy?select=*', 'GET');
          return c.json({ policies: Array.isArray(rows) ? rows : [] });
        } catch (err: unknown) {
          return serverError(err, 'Failed to read policy rules');
        }
      }

      // ── Upsert a policy rule (allow/deny for a scope+tool). ──
      if (pathname === '/api/admin/tool-access/policies' && c.req.method === 'POST') {
        const denied = await requireAdmin();
        if (denied) return denied;
        const parsed = await parseZodJsonBody(c, policyUpsertSchema);
        if (!parsed.ok) return parsed.response;
        const { scopeType, scopeValue, toolName, effect, priority } = parsed.data;
        if (!supabaseConfigured()) return notConfigured();
        try {
          // Upsert by (scope_type, scope_value, tool_name) unique key.
          const body: Record<string, unknown> = {
            scope_type: scopeType,
            scope_value: scopeValue,
            tool_name: toolName,
            effect,
            priority: priority ?? 100,
            updated_by: resolveActor(c.req.raw),
          };
          const upserted = await rest(
            'tool_access_policy?on_conflict=scope_type,scope_value,tool_name',
            'POST',
            body,
            'return=representation'
          );
          const row = Array.isArray(upserted) ? upserted[0] : upserted;
          audit(
            resolveActor(c.req.raw),
            'TOOL_ACCESS_POLICY_SET',
            `${scopeType}:${scopeValue}`,
            `${effect} ${toolName} (priority ${priority ?? 100})`,
            c.req.raw
          );
          return c.json({ success: true, policy: row });
        } catch (err: unknown) {
          return serverError(err, 'Failed to upsert policy rule');
        }
      }

      // ── Delete a policy rule by id. ──
      if (pathname.startsWith('/api/admin/tool-access/policies/') && c.req.method === 'DELETE') {
        const denied = await requireAdmin();
        if (denied) return denied;
        const id = String(c.req.param('id') ?? '').trim();
        if (!SAFE_ID_RE.test(id)) return c.json({ error: 'Invalid policy id' }, 400);
        if (!supabaseConfigured()) return notConfigured();
        try {
          const deleted = await rest(
            `tool_access_policy?id=eq.${encodeURIComponent(id)}`,
            'DELETE'
          );
          audit(
            resolveActor(c.req.raw),
            'TOOL_ACCESS_POLICY_DELETE',
            id,
            'Deleted policy rule',
            c.req.raw
          );
          return c.json({ success: true, deleted });
        } catch (err: unknown) {
          return serverError(err, 'Failed to delete policy rule');
        }
      }

      // ── List tool_capabilities rows. ──
      if (pathname === '/api/admin/tool-access/capabilities' && c.req.method === 'GET') {
        if (!supabaseConfigured()) return notConfigured();
        try {
          const rows = await rest('tool_capabilities?select=*', 'GET');
          return c.json({ capabilities: Array.isArray(rows) ? rows : [] });
        } catch (err: unknown) {
          return serverError(err, 'Failed to read tool capabilities');
        }
      }

      // ── Set/upsert a tool capability metadata row (Rule 12 SSOT). ──
      if (pathname === '/api/admin/tool-access/capabilities' && c.req.method === 'POST') {
        const denied = await requireAdmin();
        if (denied) return denied;
        const parsed = await parseZodJsonBody(c, capabilitySetSchema);
        if (!parsed.ok) return parsed.response;
        const d2 = parsed.data;
        if (!supabaseConfigured()) return notConfigured();
        try {
          const body: Record<string, unknown> = {
            pattern_type: d2.patternType,
            pattern: d2.pattern,
            access: d2.access,
            risk_level: d2.riskLevel,
            data_class: d2.dataClass,
            required_scope: d2.requiredScope ?? null,
            approval_required: d2.approvalRequired ?? false,
            priority: d2.priority ?? 100,
            description: d2.description ?? null,
            updated_by: resolveActor(c.req.raw),
          };
          const upserted = await rest(
            'tool_capabilities?on_conflict=pattern_type,pattern',
            'POST',
            body,
            'return=representation'
          );
          const row = Array.isArray(upserted) ? upserted[0] : upserted;
          audit(
            resolveActor(c.req.raw),
            'TOOL_CAPABILITY_SET',
            d2.pattern,
            `${d2.patternType}/${d2.access}/${d2.riskLevel} (${d2.dataClass})`,
            c.req.raw
          );
          return c.json({ success: true, capability: row });
        } catch (err: unknown) {
          return serverError(err, 'Failed to set tool capability');
        }
      }

      // ── Clear a tool capability row by id. ──
      if (
        pathname.startsWith('/api/admin/tool-access/capabilities/') &&
        c.req.method === 'DELETE'
      ) {
        const denied = await requireAdmin();
        if (denied) return denied;
        const id = String(c.req.param('id') ?? '').trim();
        if (!SAFE_ID_RE.test(id)) return c.json({ error: 'Invalid capability id' }, 400);
        if (!supabaseConfigured()) return notConfigured();
        try {
          const deleted = await rest(`tool_capabilities?id=eq.${encodeURIComponent(id)}`, 'DELETE');
          audit(
            resolveActor(c.req.raw),
            'TOOL_CAPABILITY_CLEAR',
            id,
            'Cleared tool capability row',
            c.req.raw
          );
          return c.json({ success: true, deleted });
        } catch (err: unknown) {
          return serverError(err, 'Failed to clear tool capability');
        }
      }

      return c.json({ success: false, error: 'Not found.' }, 404);
    },
  });

  const route = (pattern: string, method: string) => {
    app.on(method, pattern, handle);
  };
  route('/api/admin/tool-access/overview', 'GET');
  route('/api/admin/tool-access/policies', 'GET');
  route('/api/admin/tool-access/policies', 'POST');
  route('/api/admin/tool-access/policies/:id', 'DELETE');
  route('/api/admin/tool-access/capabilities', 'GET');
  route('/api/admin/tool-access/capabilities', 'POST');
  route('/api/admin/tool-access/capabilities/:id', 'DELETE');
  return app;
}
