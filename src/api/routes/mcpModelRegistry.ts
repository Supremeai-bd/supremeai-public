/**
 * বাংলা মন্তব্য: MCP Tower AI Model Registry (DB-backed Admin CRUD — রোডম্যাপ আইটেম ৩.১)।
 * Supabase `public.mcp_model_registry` টেবিলে মডেলের Authentication URL, Role, Provider ও Auth Method
 * সংরক্ষণসহ Admin Dashboard থেকে সরাসরি Add / Edit / Remove সক্ষমতা প্রদান করে।
 */

import { Hono } from 'hono';
import {
  authorizeAdminRequest,
  isPrivateOrReservedIpLiteral,
  resolveUpstreamOrigin,
} from '../../../functions/_lib/edgeHelpers';
import { withAdminAudit } from '../../../functions/_lib/adminAudit';
import { resolveSupabaseAdmin } from '../../../functions/_lib/adminRealData';
import { type ApiContext, type ApiDeps, type ApiEnv } from '../app';

export interface McpRegisteredModelDto {
  id: string;
  modelKey: string;
  displayName: string;
  provider: string;
  authUrl: string;
  role: string;
  authMethod: string;
  endpointUrl: string | null;
  enabled: boolean;
  notes: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MODEL_KEY_RE = /^[a-z0-9][a-z0-9._/-]{1,62}[a-z0-9]$/i;
const ALLOWED_ROLES = new Set([
  'orchestrator',
  'coder',
  'researcher',
  'critic',
  'assistant',
  'vision',
  'voice',
]);
const ALLOWED_AUTH_METHODS = new Set([
  'oauth_session',
  'cookie_sync',
  'api_key',
  'mcp_bearer',
]);

// টেস্ট ও আনলিঙ্কড লোকাল ডেভের জন্য ফলব্যাক স্টোর (প্রোডাকশনে সবসময় Supabase `public.mcp_model_registry`)
const localRegistry = new Map<string, McpRegisteredModelDto>();

function validateHttpsPublicUrl(rawUrl: unknown, fieldName: string): { ok: true; url: string } | { ok: false; error: string } {
  const text = String(rawUrl || '').trim();
  if (!text || text.length > 512) {
    return { ok: false, error: `${fieldName} is required (max 512 chars).` };
  }
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    return { ok: false, error: `${fieldName} must be a valid URL.` };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: `${fieldName} must use https://.` };
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    isPrivateOrReservedIpLiteral(host)
  ) {
    return { ok: false, error: `${fieldName} cannot point to a private or loopback host.` };
  }
  return { ok: true, url: parsed.toString() };
}

function mapDbRow(raw: unknown): McpRegisteredModelDto {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    id: String(r.id || ''),
    modelKey: String(r.model_key || ''),
    displayName: String(r.display_name || ''),
    provider: String(r.provider || ''),
    authUrl: String(r.auth_url || ''),
    role: String(r.role || 'assistant'),
    authMethod: String(r.auth_method || 'oauth_session'),
    endpointUrl: r.endpoint_url ? String(r.endpoint_url) : null,
    enabled: r.enabled !== false,
    notes: r.notes ? String(r.notes) : null,
    createdBy: r.created_by ? String(r.created_by) : null,
    createdAt: String(r.created_at || ''),
    updatedAt: String(r.updated_at || r.created_at || ''),
  };
}

async function verifyAdminAccess(
  c: ApiContext,
  deps: ApiDeps
): Promise<{ ok: true; actor: string } | { ok: false; status: number; error: string }> {
  if (deps.verifyAdminWebRequest) {
    const local = await deps.verifyAdminWebRequest(c.req.raw);
    if (local.ok) {
      const email = deps.resolveWebCallerEmail
        ? await deps.resolveWebCallerEmail(c.req.raw).catch(() => null)
        : null;
      return { ok: true, actor: email || 'admin' };
    }
  }
  const upstreamOrigin = resolveUpstreamOrigin(c.env);
  const auth = await authorizeAdminRequest(c.req.raw, c.env, upstreamOrigin);
  if (!auth.isAdmin) {
    return {
      ok: false,
      status: auth.hasToken ? 403 : 401,
      error: auth.hasToken
        ? 'Administrator elevation is required.'
        : 'Administrator authentication is required.',
    };
  }
  return { ok: true, actor: auth.actor || 'admin' };
}

export function createMcpModelRegistryRoutes(deps: ApiDeps = {}): Hono<ApiEnv> {
  const routes = new Hono<ApiEnv>();
  const fetchImpl = deps.fetch ?? fetch;

  routes.get('/api/admin/mcp-models', async (c) => {
    const admin = await verifyAdminAccess(c, deps);
    if (!admin.ok) return c.json({ success: false, error: admin.error }, admin.status as 401 | 403);

    const cfg = resolveSupabaseAdmin(c.env);
    if (!cfg) {
      return c.json(
        {
          success: true,
          source: 'memory-fallback',
          models: [...localRegistry.values()],
        },
        200,
        { 'Cache-Control': 'no-store' }
      );
    }

    const res = await fetchImpl(
      `${cfg.url}/rest/v1/mcp_model_registry?select=*&order=created_at.asc&limit=200`,
      {
        headers: {
          apikey: cfg.key,
          Authorization: `Bearer ${cfg.key}`,
          Accept: 'application/json',
        },
      }
    );
    if (!res.ok) {
      return c.json({ success: false, error: 'Failed to load MCP model registry from Supabase.' }, 502);
    }
    const rows = await res.json().catch(() => []);
    return c.json(
      {
        success: true,
        source: 'supabase',
        models: (Array.isArray(rows) ? rows : []).map(mapDbRow),
      },
      200,
      { 'Cache-Control': 'no-store' }
    );
  });

  routes.post('/api/admin/mcp-models', async (c) =>
    withAdminAudit({ request: c.req.raw, env: c.env }, async (audit) => {
      const admin = await verifyAdminAccess(c, deps);
      if (!admin.ok) {
        audit.skip = true;
        return c.json({ success: false, error: admin.error }, admin.status as 401 | 403);
      }
      audit.actor = admin.actor;

      const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
      const modelKey = String(body.modelKey || body.model_key || '').trim();
      const displayName = String(body.displayName || body.display_name || '').trim();
      const provider = String(body.provider || '').trim().toLowerCase();
      const role = String(body.role || 'assistant').trim().toLowerCase();
      const authMethod = String(body.authMethod || body.auth_method || 'oauth_session')
        .trim()
        .toLowerCase();
      const enabled = body.enabled !== false;
      const notes = body.notes ? String(body.notes).trim().slice(0, 500) : null;

      if (!MODEL_KEY_RE.test(modelKey)) {
        return c.json(
          { success: false, error: 'Invalid modelKey (3–64 alphanumeric, dot, slash, or hyphen chars).' },
          400
        );
      }
      if (!displayName || displayName.length > 120) {
        return c.json({ success: false, error: 'Display name is required (max 120 chars).' }, 400);
      }
      if (!provider || provider.length > 64) {
        return c.json({ success: false, error: 'Provider is required.' }, 400);
      }
      if (!ALLOWED_ROLES.has(role)) {
        return c.json({ success: false, error: `Unsupported role: ${role}` }, 400);
      }
      if (!ALLOWED_AUTH_METHODS.has(authMethod)) {
        return c.json({ success: false, error: `Unsupported authMethod: ${authMethod}` }, 400);
      }

      const checkedAuthUrl = validateHttpsPublicUrl(body.authUrl ?? body.auth_url, 'Authentication URL');
      if (!checkedAuthUrl.ok) {
        return c.json({ success: false, error: checkedAuthUrl.error }, 400);
      }

      let endpointUrl: string | null = null;
      if (body.endpointUrl || body.endpoint_url) {
        const checkedEndpoint = validateHttpsPublicUrl(
          body.endpointUrl ?? body.endpoint_url,
          'Endpoint URL'
        );
        if (!checkedEndpoint.ok) {
          return c.json({ success: false, error: checkedEndpoint.error }, 400);
        }
        endpointUrl = checkedEndpoint.url;
      }

      const resource = `/api/admin/mcp-models/${modelKey}`;
      audit.details = `MCP_MODEL_REGISTER role=${role} provider=${provider}`;
      deps.recordWebAudit?.(admin.actor, 'MCP_MODEL_REGISTER', resource, audit.details);

      const cfg = resolveSupabaseAdmin(c.env);
      if (!cfg) {
        const nowIso = new Date().toISOString();
        const item: McpRegisteredModelDto = {
          id: crypto.randomUUID(),
          modelKey,
          displayName,
          provider,
          authUrl: checkedAuthUrl.url,
          role,
          authMethod,
          endpointUrl,
          enabled,
          notes,
          createdBy: admin.actor,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        localRegistry.set(item.id, item);
        return c.json({ success: true, model: item }, 201);
      }

      const res = await fetchImpl(`${cfg.url}/rest/v1/mcp_model_registry?select=*`, {
        method: 'POST',
        headers: {
          apikey: cfg.key,
          Authorization: `Bearer ${cfg.key}`,
          'Content-Type': 'application/json',
          Prefer: 'return=representation',
        },
        body: JSON.stringify({
          model_key: modelKey,
          display_name: displayName,
          provider,
          auth_url: checkedAuthUrl.url,
          role,
          auth_method: authMethod,
          endpoint_url: endpointUrl,
          enabled,
          notes,
          created_by: admin.actor,
        }),
      });
      if (!res.ok) {
        return c.json(
          {
            success: false,
            error:
              res.status === 409
                ? `Model key "${modelKey}" already exists in MCP registry.`
                : 'Failed to save model in Supabase.',
          },
          res.status === 409 ? 409 : 502
        );
      }
      const inserted = await res.json().catch(() => []);
      return c.json(
        { success: true, model: mapDbRow(Array.isArray(inserted) ? inserted[0] : inserted) },
        201
      );
    })
  );

  routes.patch('/api/admin/mcp-models/:id', async (c) =>
    withAdminAudit({ request: c.req.raw, env: c.env }, async (audit) => {
      const admin = await verifyAdminAccess(c, deps);
      if (!admin.ok) {
        audit.skip = true;
        return c.json({ success: false, error: admin.error }, admin.status as 401 | 403);
      }
      audit.actor = admin.actor;

      const id = c.req.param('id');
      if (!UUID_RE.test(id)) {
        return c.json({ success: false, error: 'Invalid model registry UUID.' }, 400);
      }

      const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };

      if (body.displayName !== undefined || body.display_name !== undefined) {
        const dn = String(body.displayName ?? body.display_name ?? '').trim();
        if (!dn || dn.length > 120) {
          return c.json({ success: false, error: 'Invalid displayName.' }, 400);
        }
        patch.display_name = dn;
      }
      if (body.provider !== undefined) {
        const pv = String(body.provider || '').trim().toLowerCase();
        if (!pv || pv.length > 64) return c.json({ success: false, error: 'Invalid provider.' }, 400);
        patch.provider = pv;
      }
      if (body.role !== undefined) {
        const rl = String(body.role || '').trim().toLowerCase();
        if (!ALLOWED_ROLES.has(rl)) return c.json({ success: false, error: 'Invalid role.' }, 400);
        patch.role = rl;
      }
      if (body.authMethod !== undefined || body.auth_method !== undefined) {
        const am = String(body.authMethod ?? body.auth_method ?? '').trim().toLowerCase();
        if (!ALLOWED_AUTH_METHODS.has(am)) {
          return c.json({ success: false, error: 'Invalid authMethod.' }, 400);
        }
        patch.auth_method = am;
      }
      if (body.authUrl !== undefined || body.auth_url !== undefined) {
        const checked = validateHttpsPublicUrl(body.authUrl ?? body.auth_url, 'Authentication URL');
        if (!checked.ok) return c.json({ success: false, error: checked.error }, 400);
        patch.auth_url = checked.url;
      }
      if (body.endpointUrl !== undefined || body.endpoint_url !== undefined) {
        const rawEp = String(body.endpointUrl ?? body.endpoint_url ?? '').trim();
        if (!rawEp) {
          patch.endpoint_url = null;
        } else {
          const checked = validateHttpsPublicUrl(rawEp, 'Endpoint URL');
          if (!checked.ok) return c.json({ success: false, error: checked.error }, 400);
          patch.endpoint_url = checked.url;
        }
      }
      if (typeof body.enabled === 'boolean') {
        patch.enabled = body.enabled;
      }
      if (body.notes !== undefined) {
        patch.notes = body.notes ? String(body.notes).trim().slice(0, 500) : null;
      }

      const resource = `/api/admin/mcp-models/${id}`;
      audit.details = `MCP_MODEL_UPDATE ${id}`;
      deps.recordWebAudit?.(admin.actor, 'MCP_MODEL_UPDATE', resource, '');

      const cfg = resolveSupabaseAdmin(c.env);
      if (!cfg) {
        const existing = localRegistry.get(id);
        if (!existing) return c.json({ success: false, error: 'Model not found.' }, 404);
        const updated: McpRegisteredModelDto = {
          ...existing,
          ...(patch.display_name ? { displayName: String(patch.display_name) } : {}),
          ...(patch.provider ? { provider: String(patch.provider) } : {}),
          ...(patch.role ? { role: String(patch.role) } : {}),
          ...(patch.auth_method ? { authMethod: String(patch.auth_method) } : {}),
          ...(patch.auth_url ? { authUrl: String(patch.auth_url) } : {}),
          ...(patch.endpoint_url !== undefined
            ? { endpointUrl: patch.endpoint_url ? String(patch.endpoint_url) : null }
            : {}),
          ...(typeof patch.enabled === 'boolean' ? { enabled: patch.enabled } : {}),
          ...(patch.notes !== undefined ? { notes: patch.notes ? String(patch.notes) : null } : {}),
          updatedAt: String(patch.updated_at),
        };
        localRegistry.set(id, updated);
        return c.json({ success: true, model: updated });
      }

      const res = await fetchImpl(`${cfg.url}/rest/v1/mcp_model_registry?id=eq.${id}&select=*`, {
        method: 'PATCH',
        headers: {
          apikey: cfg.key,
          Authorization: `Bearer ${cfg.key}`,
          'Content-Type': 'application/json',
          Prefer: 'return=representation',
        },
        body: JSON.stringify(patch),
      });
      if (!res.ok) return c.json({ success: false, error: 'Failed to update model.' }, 502);
      const rows = await res.json().catch(() => []);
      if (!Array.isArray(rows) || !rows[0]) {
        return c.json({ success: false, error: 'Model not found.' }, 404);
      }
      return c.json({ success: true, model: mapDbRow(rows[0]) });
    })
  );

  routes.delete('/api/admin/mcp-models/:id', async (c) =>
    withAdminAudit({ request: c.req.raw, env: c.env }, async (audit) => {
      const admin = await verifyAdminAccess(c, deps);
      if (!admin.ok) {
        audit.skip = true;
        return c.json({ success: false, error: admin.error }, admin.status as 401 | 403);
      }
      audit.actor = admin.actor;

      const id = c.req.param('id');
      if (!UUID_RE.test(id)) {
        return c.json({ success: false, error: 'Invalid model registry UUID.' }, 400);
      }

      const resource = `/api/admin/mcp-models/${id}`;
      audit.details = `MCP_MODEL_DELETE ${id}`;
      deps.recordWebAudit?.(admin.actor, 'MCP_MODEL_DELETE', resource, '');

      const cfg = resolveSupabaseAdmin(c.env);
      if (!cfg) {
        if (!localRegistry.delete(id)) {
          return c.json({ success: false, error: 'Model not found.' }, 404);
        }
        return c.json({ success: true, deleted: id });
      }

      const res = await fetchImpl(`${cfg.url}/rest/v1/mcp_model_registry?id=eq.${id}&select=id`, {
        method: 'DELETE',
        headers: {
          apikey: cfg.key,
          Authorization: `Bearer ${cfg.key}`,
          Prefer: 'return=representation',
        },
      });
      if (!res.ok) return c.json({ success: false, error: 'Failed to delete model.' }, 502);
      const rows = await res.json().catch(() => []);
      if (!Array.isArray(rows) || !rows[0]) {
        return c.json({ success: false, error: 'Model not found.' }, 404);
      }
      return c.json({ success: true, deleted: id });
    })
  );

  return routes;
}
