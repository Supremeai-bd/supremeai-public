import {
  buildSupabaseEdgeHeaders,
  createAdminPagesRelay,
  handleCorsPreflight,
  jsonEdgeResponse,
  relayPagesToEdgeGateway,
  timingSafeEqualStrings,
  type AdminAuthorization,
  type EdgeBindings,
  type PagesContext,
} from '../../_lib/edgeHelpers';
import {
  INCIDENT_SEVERITIES,
  adminIncidentToRow,
  applyIncidentPatch,
  buildNewIncident,
  rowToAdminIncident,
  summarizeIncidents,
} from '../../../src/shared/incidentLifecycle';
import type { IncidentSeverity, UpdateIncidentInput } from '../../../src/types/incidents';

function resolveEdgeSupabase(env?: EdgeBindings): { url: string; serviceKey: string } | null {
  const url = String(
    env?.SUPABASE_URL || env?.SUPREMEAI_SUPABASE_URL || env?.VITE_SUPABASE_URL || ''
  )
    .trim()
    .replace(/\/+$/, '');
  const serviceKey = String(
    env?.SUPABASE_SERVICE_ROLE_KEY || env?.SUPABASE_SECRET_KEY || ''
  ).trim();
  if (!url || !serviceKey) return null;
  return { url, serviceKey };
}

async function edgeSupabaseRest(
  cfg: { url: string; serviceKey: string },
  subPath: string,
  init: RequestInit,
  fetchImpl: typeof fetch
): Promise<Response> {
  return fetchImpl(`${cfg.url}/rest/v1/${subPath}`, {
    ...init,
    headers: buildSupabaseEdgeHeaders(cfg.serviceKey, {
      Accept: 'application/json',
      ...((init.headers as Record<string, string> | undefined) || {}),
    }),
  });
}

async function handleEdgeAdminFallback(
  context: PagesContext,
  auth: AdminAuthorization,
  fetchImpl: typeof fetch
): Promise<Response | null> {
  const { request, env } = context;
  const pathname = new URL(request.url).pathname.replace(/\/+$/, '');
  const cfg = resolveEdgeSupabase(env);
  if (!cfg) return null;

  // 1. Live Edge Supabase Incidents (`/api/admin/incidents` & `/api/admin/incidents/:id`)
  if (pathname === '/api/admin/incidents' && request.method === 'GET') {
    const sbRes = await edgeSupabaseRest(
      cfg,
      'admin_incidents?select=*&order=updated_at.desc&limit=200',
      { method: 'GET' },
      fetchImpl
    );
    if (!sbRes.ok)
      return jsonEdgeResponse(
        { error: 'Supabase incidents query failed.' },
        502,
        request,
        undefined,
        env
      );
    const rows = (await sbRes.json().catch(() => [])) as Record<string, unknown>[];
    const incidents = Array.isArray(rows) ? rows.map(rowToAdminIncident) : [];
    return jsonEdgeResponse(
      { incidents, summary: summarizeIncidents(incidents), provenance: 'live-supabase' },
      200,
      request,
      undefined,
      env
    );
  }

  if (pathname === '/api/admin/incidents' && request.method === 'POST') {
    const body = ((await request.json().catch(() => ({}))) || {}) as Record<string, unknown>;
    const title = String(body.title || '').trim();
    if (!title)
      return jsonEdgeResponse(
        { error: 'Incident title is required.' },
        400,
        request,
        undefined,
        env
      );
    const rawSev = String(body.severity || 'medium').toLowerCase() as IncidentSeverity;
    const severity: IncidentSeverity = INCIDENT_SEVERITIES.has(rawSev) ? rawSev : 'medium';
    const actor = auth.actor || 'edge-admin';
    const created = buildNewIncident(
      `inc_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 6)}`,
      `tl_${crypto.randomUUID().slice(0, 8)}`,
      {
        title,
        description: String(body.description || '').trim(),
        severity,
        service: String(body.service || 'platform').trim(),
      },
      actor
    );
    const ins = await edgeSupabaseRest(
      cfg,
      'admin_incidents',
      {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(adminIncidentToRow(created)),
      },
      fetchImpl
    );
    if (!ins.ok)
      return jsonEdgeResponse(
        { error: 'Failed to create incident in Supabase.' },
        502,
        request,
        undefined,
        env
      );
    const rows = (await ins.json().catch(() => [])) as Record<string, unknown>[];
    const incident = rows[0] ? rowToAdminIncident(rows[0]) : created;
    return jsonEdgeResponse({ success: true, incident }, 201, request, undefined, env);
  }

  if (pathname.startsWith('/api/admin/incidents/')) {
    const id = decodeURIComponent(pathname.slice('/api/admin/incidents/'.length));
    if (!id) return null;
    if (request.method === 'DELETE') {
      const del = await edgeSupabaseRest(
        cfg,
        `admin_incidents?id=eq.${encodeURIComponent(id)}`,
        { method: 'DELETE' },
        fetchImpl
      );
      return jsonEdgeResponse({ success: del.ok }, del.ok ? 200 : 502, request, undefined, env);
    }
    if (request.method === 'PATCH') {
      const curRes = await edgeSupabaseRest(
        cfg,
        `admin_incidents?id=eq.${encodeURIComponent(id)}&select=*&limit=1`,
        { method: 'GET' },
        fetchImpl
      );
      const curRows = curRes.ok
        ? ((await curRes.json().catch(() => [])) as Record<string, unknown>[])
        : [];
      if (!curRows[0])
        return jsonEdgeResponse({ error: 'Incident not found.' }, 404, request, undefined, env);
      const body = ((await request.json().catch(() => ({}))) || {}) as UpdateIncidentInput;
      const updated = applyIncidentPatch(
        rowToAdminIncident(curRows[0]),
        body,
        auth.actor || 'edge-admin',
        () => `tl_${crypto.randomUUID().slice(0, 8)}`
      );
      const patchRes = await edgeSupabaseRest(
        cfg,
        `admin_incidents?id=eq.${encodeURIComponent(id)}`,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify(adminIncidentToRow(updated)),
        },
        fetchImpl
      );
      if (!patchRes.ok)
        return jsonEdgeResponse({ error: 'Incident update failed.' }, 502, request, undefined, env);
      const pRows = (await patchRes.json().catch(() => [])) as Record<string, unknown>[];
      return jsonEdgeResponse(
        { success: true, incident: pRows[0] ? rowToAdminIncident(pRows[0]) : updated },
        200,
        request,
        undefined,
        env
      );
    }
  }

  // 2. Live Edge Supabase 9-Domain Governance Suite (`/api/admin/governance/*`)
  const rpcMap: Record<string, { rpc: string; method: string }> = {
    '/api/admin/governance/summary': { rpc: 'admin_governance_summary', method: 'GET' },
    '/api/admin/governance/rls-audit': { rpc: 'admin_governance_rls_audit', method: 'POST' },
    '/api/admin/governance/sql-audit': { rpc: 'admin_governance_sql_audit', method: 'POST' },
    '/api/admin/governance/outbox-flush': { rpc: 'admin_governance_flush_outbox', method: 'POST' },
  };
  const rpcEntry = rpcMap[pathname];
  if (rpcEntry && request.method === rpcEntry.method) {
    const rpcRes = await edgeSupabaseRest(
      cfg,
      `rpc/${rpcEntry.rpc}`,
      { method: 'POST', body: '{}' },
      fetchImpl
    );
    if (!rpcRes.ok) {
      return jsonEdgeResponse(
        { error: `Supabase RPC ${rpcEntry.rpc} failed.` },
        502,
        request,
        undefined,
        env
      );
    }
    const payload = await rpcRes.json().catch(() => ({}));
    return jsonEdgeResponse(
      { success: true, configured: true, provenance: 'live-supabase', ...(payload as object) },
      200,
      request,
      undefined,
      env
    );
  }

  return null;
}

const adminRelay = createAdminPagesRelay(handleEdgeAdminFallback);

async function evaluateLocalAdminPasskey(request: Request, env?: EdgeBindings): Promise<Response> {
  const expectedPasskey = String(env?.ADMIN_PASSKEY || env?.ADMIN_KEY || '').trim();
  if (!expectedPasskey) {
    return jsonEdgeResponse(
      {
        success: false,
        authenticated: false,
        error: 'Admin access is not configured. Set ADMIN_PASSKEY in the environment.',
      },
      503,
      request,
      undefined,
      env
    );
  }
  const payload = (await request.json().catch(() => null)) as { passkey?: unknown } | null;
  const candidate = typeof payload?.passkey === 'string' ? payload.passkey.trim() : '';
  if (!candidate) {
    return jsonEdgeResponse(
      { success: false, error: 'Passkey is required.' },
      400,
      request,
      undefined,
      env
    );
  }
  if (!timingSafeEqualStrings(candidate, expectedPasskey)) {
    return jsonEdgeResponse(
      { success: false, error: 'Invalid administrator passkey. Access denied.' },
      401,
      request,
      undefined,
      env
    );
  }
  return jsonEdgeResponse(
    { success: true, authenticated: true, role: 'admin', source: 'edge-passkey' },
    200,
    request,
    undefined,
    env
  );
}

/** W7 hard-cut — ক্যানোনিক্যাল উৎস: `supremeai-core-edge` (`/api/admin/*`) + নতুন ইনসিডেন্ট/গভর্ন্যান্স এজ ফলব্যাক। */
export async function onRequest(
  context: PagesContext,
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  const { request, env } = context;
  if (request.method === 'OPTIONS') return handleCorsPreflight(request, env);

  const normalizedPath = new URL(request.url).pathname.replace(/\/+$/, '');
  if (normalizedPath === '/api/admin/auth/verify' && request.method === 'POST') {
    return (
      (await relayPagesToEdgeGateway(context, fetchImpl)) ?? evaluateLocalAdminPasskey(request, env)
    );
  }

  return adminRelay(context, fetchImpl);
}
