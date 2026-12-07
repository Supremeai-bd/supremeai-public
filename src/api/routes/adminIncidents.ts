/**
 * Admin Incidents — Node ও Edge উভয় রানটাইমের একটিমাত্র ইমপ্লিমেন্টেশন (W5, #582)।
 *
 * - **Node:** `createApiApp`-এ mount; `server.ts` L358-এর Express `requireAdminMiddleware`
 *   Hono-mounted path দেখে না (mount তার আগেই হয়) → auth অবশ্যই in-route inject হয় (W3.5 নিয়ম)।
 * - **Edge:** `functions/api/admin/[[path]].ts` gateway relay + admin auth রেখে fallback-এর
 *   incidents অংশ এখানে delegate করে (supabase fetch adapter + `jsonEdgeResponse` inject করে)।
 *
 * Superset contract (পুরোনো Edge fallback-এর সাপেক্ষে drift ফিক্স): কঠোর validation
 * (title/severity/status না মানলে 400), Supabase ব্যর্থ হলে memory fallback, পূর্ণ audit
 * trail, এবং `{ success, storage, … }` response shape — সবই Node-এর canonical আচরণ।
 */
import { Hono } from 'hono';
import type { ApiContext, ApiEnv } from '../app';
import type { AdminIncident, IncidentSeverity, IncidentStatus } from '../../types/incidents';
import {
  INCIDENT_SEVERITIES,
  INCIDENT_STATUSES,
  adminIncidentToRow,
  applyIncidentPatch,
  buildNewIncident,
  rowToAdminIncident,
  summarizeIncidents,
  summarizeIncidentsByService,
  type IncidentServiceCount,
  type IncidentSummary,
} from '../../shared/incidentLifecycle';

const SAFE_INCIDENT_ID_RE = /^[A-Za-z0-9_-]{3,80}$/;
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 60;

/** WebCrypto `randomUUID` দুই রানটাইমেই আছে — `node:crypto` shared file-এ নয় (W3 নিয়ম)। */
function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
}

// ─── memory store + overview summary cache (Node-এর পুরোনো module state এখানে চলে এসেছে) ───

export function createIncidentStore() {
  const incidents: AdminIncident[] = [];

  const list = (): AdminIncident[] =>
    [...incidents].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));

  const create = (
    input: {
      title: string;
      description?: string;
      severity: IncidentSeverity;
      service?: string;
      assignee?: string | null;
      sourceAlertId?: string | null;
    },
    actor: string
  ): AdminIncident => {
    const incident = buildNewIncident(makeId('inc'), makeId('tl'), input, actor);
    incidents.unshift(incident);
    return incident;
  };

  const update = (
    id: string,
    patch: {
      status?: IncidentStatus;
      severity?: IncidentSeverity;
      assignee?: string | null;
      resolutionNotes?: string | null;
      note?: string;
    },
    actor: string
  ): AdminIncident | null => {
    const idx = incidents.findIndex((i) => i.id === id);
    if (idx === -1) return null;
    const updated = applyIncidentPatch(incidents[idx], patch, actor, () => makeId('tl'));
    incidents[idx] = updated;
    return updated;
  };

  const remove = (id: string): AdminIncident | null => {
    const idx = incidents.findIndex((i) => i.id === id);
    if (idx === -1) return null;
    const [removed] = incidents.splice(idx, 1);
    return removed;
  };

  return { list, create, update, remove };
}

/** Memory fallback — একটি runtime-এ একটি store (Edge isolate-ও একই আচরণ)। */
const store = createIncidentStore();

// Shared summary snapshot updated by live route operations for /api/admin/overview.
let cachedIncidentSummary: IncidentSummary = summarizeIncidents([]);
let cachedIncidentServiceCounts: Record<string, IncidentServiceCount> = {};

export function getGlobalIncidentSummary(): IncidentSummary {
  return cachedIncidentSummary;
}

export function getGlobalIncidentServiceCounts(): Record<string, IncidentServiceCount> {
  return cachedIncidentServiceCounts;
}

function refreshSummary(list: ReadonlyArray<AdminIncident>): void {
  cachedIncidentSummary = summarizeIncidents(list);
  cachedIncidentServiceCounts = summarizeIncidentsByService(list);
}

/** শুধু Node consumer (platform overview) ব্যবহার করে; Edge কখনো এটা কল করে না। */
export async function refreshGlobalIncidentsFromSupabase(): Promise<void> {
  const env = (globalThis as unknown as { process?: Record<string, string | undefined> }).process
    ?.env;
  const res = await createSupabaseAdminFetch(() => env ?? {})(
    'admin_incidents?select=*&order=updated_at.desc&limit=200'
  );
  if (!res?.ok) return;
  const rows = (await res.json().catch(() => [])) as Record<string, unknown>[];
  if (Array.isArray(rows)) refreshSummary(rows.map(rowToAdminIncident));
}

// ─── Supabase REST adapter (env map + injectable fetch; Node default, Edge নিজেরটা দেয়) ───

interface SupabaseAdminConfig {
  url: string;
  key: string;
}

/** env প্রতি request-এ পড়া হয় (টেস্ট stub কাজ করে); key-তে SECRET_KEY fallback superset। */
function resolveSupabaseAdminConfig(
  env: Record<string, string | undefined>
): SupabaseAdminConfig | null {
  const url = String(env.SUPABASE_URL || env.SUPREMEAI_SUPABASE_URL || env.VITE_SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SECRET_KEY || '').trim();
  if (!url || !key) return null;
  return { url, key };
}

export function createSupabaseAdminFetch(
  env: () => Record<string, string | undefined>,
  fetchImpl: typeof fetch = fetch
): (path: string, init?: RequestInit) => Promise<globalThis.Response | null> {
  return async (path, init = {}) => {
    const cfg = resolveSupabaseAdminConfig(env());
    if (!cfg) return null;
    try {
      return await fetchImpl(`${cfg.url}/rest/v1/${path}`, {
        ...init,
        headers: {
          apikey: cfg.key,
          Authorization: `Bearer ${cfg.key}`,
          Accept: 'application/json',
          'Content-Type': 'application/json',
          ...((init.headers as Record<string, string> | undefined) || {}),
        },
        signal: AbortSignal.timeout(5500),
      });
    } catch {
      return null;
    }
  };
}

// ─── Core: path/method dispatch, দুই রানটাইমের জন্য একটিমাত্র handler ───

export interface AdminIncidentsRequestDeps {
  /** Node: `process.env`; Edge: `context.env` (supabase config পড়ার জন্য)। */
  env: Record<string, string | undefined>;
  /** Session/relay থেকে প্রাপ্ত actor; `body.actor` শুধু session না থাকলে fallback (পুরোনো resolveAuditActor নিয়ম)। */
  actor: string;
  /** null/undefined → env থেকে নিজে তৈরি; Edge fetchImpl-সহ নিজেরটা দেয়। */
  supabaseFetch?: (path: string, init?: RequestInit) => Promise<globalThis.Response | null>;
  /** Node: server.ts-এর durable audit; Edge/হার্নেস: না দিলে no-op। */
  recordAudit?: (
    actor: string,
    action: string,
    resource: string,
    details: string,
    request?: Request
  ) => unknown;
  /** Edge: `jsonEdgeResponse` (request-id/security headers); না দিলে plain JSON। */
  respond?: (body: Record<string, unknown>, status: number) => globalThis.Response;
}

function defaultRespond(body: Record<string, unknown>, status: number): globalThis.Response {
  return globalThis.Response.json(body, { status });
}

/** session actor না থাকলে (`system-operator` fallback) body.actor চলে আসে — আগের নিয়মেই। */
function pickActor(depsActor: string, body: Record<string, unknown>): string {
  if (depsActor && depsActor !== 'system-operator') return depsActor;
  const explicit = typeof body.actor === 'string' ? body.actor.trim() : '';
  return explicit || depsActor || 'system-operator';
}

function methodNotAllowed(allow: string[]): globalThis.Response {
  return globalThis.Response.json(
    { success: false, error: 'Method not allowed.' },
    { status: 405, headers: { Allow: allow.join(', '), 'Content-Type': 'application/json' } }
  );
}

/**
 * `/api/admin/incidents` (+ `/:id`) সার্ভ করে; incidents path না হলে `null`
 * (Edge wrapper path দিয়ে আগেই guard করে, এটা defensive)।
 */
export async function handleAdminIncidentsRequest(
  request: Request,
  deps: AdminIncidentsRequestDeps
): Promise<globalThis.Response | null> {
  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, '');
  const respond = deps.respond ?? defaultRespond;
  const supabaseFetch = deps.supabaseFetch ?? createSupabaseAdminFetch(() => deps.env);
  const recordAudit = deps.recordAudit ?? ((..._args: unknown[]): void => undefined);

  const audit = (actor: string, action: string, resource: string, details: string): void => {
    void recordAudit(actor, action, resource, details, request);
  };

  if (pathname === '/api/admin/incidents') {
    if (request.method === 'GET') {
      const sbRes = await supabaseFetch('admin_incidents?select=*&order=updated_at.desc&limit=200');
      if (sbRes?.ok) {
        const rows = (await sbRes.json().catch(() => [])) as Record<string, unknown>[];
        const list = Array.isArray(rows) ? rows.map(rowToAdminIncident) : [];
        refreshSummary(list);
        return respond(
          { success: true, storage: 'supabase', incidents: list, summary: cachedIncidentSummary },
          200
        );
      }
      const list = store.list();
      refreshSummary(list);
      return respond(
        { success: true, storage: 'memory', incidents: list, summary: cachedIncidentSummary },
        200
      );
    }

    if (request.method === 'POST') {
      const body = ((await request.json().catch(() => ({}))) || {}) as Record<string, unknown>;
      const title = String(body.title || '')
        .trim()
        .slice(0, 200);
      if (!title) return respond({ success: false, error: 'Incident title is required.' }, 400);
      const rawSeverity = String(body.severity || 'high').toLowerCase() as IncidentSeverity;
      if (!INCIDENT_SEVERITIES.has(rawSeverity)) {
        return respond(
          {
            success: false,
            error: 'Severity must be one of: critical, high, medium, low.',
          },
          400
        );
      }
      const description = String(body.description || '')
        .trim()
        .slice(0, 2000);
      const service =
        String(body.service || 'platform')
          .trim()
          .slice(0, 80) || 'platform';
      const assignee = body.assignee ? String(body.assignee).trim().slice(0, 120) : null;
      const sourceAlertId = body.sourceAlertId
        ? String(body.sourceAlertId).trim().slice(0, 120)
        : null;

      const actor = pickActor(deps.actor, body);
      const candidate = buildNewIncident(
        makeId('inc'),
        makeId('tl'),
        { title, description, severity: rawSeverity, service, assignee, sourceAlertId },
        actor
      );
      const sbRes = await supabaseFetch('admin_incidents', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(adminIncidentToRow(candidate)),
      });
      if (sbRes?.ok) {
        const rows = (await sbRes.json().catch(() => [candidate])) as Record<string, unknown>[];
        const incident = Array.isArray(rows) && rows[0] ? rowToAdminIncident(rows[0]) : candidate;
        cachedIncidentSummary = {
          ...cachedIncidentSummary,
          total: cachedIncidentSummary.total + 1,
          open: cachedIncidentSummary.open + 1,
          criticalOpen:
            cachedIncidentSummary.criticalOpen + (incident.severity === 'critical' ? 1 : 0),
        };
        audit(
          actor,
          'INCIDENT_CREATED',
          `Incident: ${incident.id}`,
          `[${incident.severity.toUpperCase()}] ${incident.title} (${incident.service}) [supabase]`
        );
        return respond({ success: true, storage: 'supabase', incident }, 201);
      }

      const incident = store.create(
        { title, description, severity: rawSeverity, service, assignee, sourceAlertId },
        actor
      );
      refreshSummary(store.list());
      audit(
        actor,
        'INCIDENT_CREATED',
        `Incident: ${incident.id}`,
        `[${incident.severity.toUpperCase()}] ${incident.title} (${incident.service})`
      );
      return respond({ success: true, storage: 'memory', incident }, 201);
    }

    return methodNotAllowed(['GET', 'POST']);
  }

  if (pathname.startsWith('/api/admin/incidents/')) {
    const id = decodeURIComponent(pathname.slice('/api/admin/incidents/'.length));
    if (!id || !SAFE_INCIDENT_ID_RE.test(id)) {
      return respond({ success: false, error: 'Valid Incident ID is required.' }, 400);
    }

    if (request.method === 'PATCH') {
      const body = ((await request.json().catch(() => ({}))) || {}) as Record<string, unknown>;

      let status: IncidentStatus | undefined;
      if (body.status !== undefined) {
        const candidate = String(body.status).toLowerCase() as IncidentStatus;
        if (!INCIDENT_STATUSES.has(candidate)) {
          return respond(
            {
              success: false,
              error: 'Status must be one of: open, acknowledged, mitigated, resolved.',
            },
            400
          );
        }
        status = candidate;
      }

      let severity: IncidentSeverity | undefined;
      if (body.severity !== undefined) {
        const candidate = String(body.severity).toLowerCase() as IncidentSeverity;
        if (!INCIDENT_SEVERITIES.has(candidate)) {
          return respond(
            { success: false, error: 'Severity must be one of: critical, high, medium, low.' },
            400
          );
        }
        severity = candidate;
      }

      const patch = {
        status,
        severity,
        assignee:
          body.assignee !== undefined
            ? body.assignee === null
              ? null
              : String(body.assignee)
            : undefined,
        resolutionNotes:
          body.resolutionNotes !== undefined
            ? body.resolutionNotes === null
              ? null
              : String(body.resolutionNotes)
            : undefined,
        note: typeof body.note === 'string' ? body.note.slice(0, 1000) : undefined,
      };

      const actor = pickActor(deps.actor, body);
      const existingRes = await supabaseFetch(
        `admin_incidents?id=eq.${encodeURIComponent(id)}&select=*&limit=1`
      );
      if (existingRes?.ok) {
        const rows = (await existingRes.json().catch(() => [])) as Record<string, unknown>[];
        if (!Array.isArray(rows) || rows.length === 0) {
          return respond({ success: false, error: 'Incident not found.' }, 404);
        }
        const current = rowToAdminIncident(rows[0]);
        const updated = applyIncidentPatch(current, patch, actor, () => makeId('tl'));
        const saveRes = await supabaseFetch(`admin_incidents?id=eq.${encodeURIComponent(id)}`, {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify(adminIncidentToRow(updated)),
        });
        if (saveRes?.ok) {
          audit(
            actor,
            'INCIDENT_UPDATED',
            `Incident: ${updated.id}`,
            `status=${updated.status}, severity=${updated.severity} [supabase]`
          );
          return respond({ success: true, storage: 'supabase', incident: updated }, 200);
        }
      }

      const updated = store.update(id, patch, actor);
      if (!updated) return respond({ success: false, error: 'Incident not found.' }, 404);
      refreshSummary(store.list());
      audit(
        actor,
        'INCIDENT_UPDATED',
        `Incident: ${updated.id}`,
        `status=${updated.status}, severity=${updated.severity}`
      );
      return respond({ success: true, storage: 'memory', incident: updated }, 200);
    }

    if (request.method === 'DELETE') {
      const actor = pickActor(deps.actor, {});
      const delRes = await supabaseFetch(`admin_incidents?id=eq.${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { Prefer: 'return=representation' },
      });
      if (delRes?.ok) {
        const rows = (await delRes.json().catch(() => [])) as Record<string, unknown>[];
        if (!Array.isArray(rows) || rows.length === 0) {
          return respond({ success: false, error: 'Incident not found.' }, 404);
        }
        const removed = rowToAdminIncident(rows[0]);
        audit(
          actor,
          'INCIDENT_DELETED',
          `Incident: ${removed.id}`,
          `Deleted incident "${removed.title}" [supabase]`
        );
        return respond({ success: true, storage: 'supabase' }, 200);
      }

      const removed = store.remove(id);
      if (!removed) return respond({ success: false, error: 'Incident not found.' }, 404);
      refreshSummary(store.list());
      audit(
        actor,
        'INCIDENT_DELETED',
        `Incident: ${removed.id}`,
        `Deleted incident "${removed.title}"`
      );
      return respond({ success: true, storage: 'memory' }, 200);
    }

    return methodNotAllowed(['PATCH', 'DELETE']);
  }

  return null;
}

// ─── Hono wrapper (Node): rate-limit → auth → actor → core ───

export interface AdminIncidentsDeps {
  /**
   * L358-এর Express guard Hono-mounted path দেখে না → এখানে inject করতে হয় (W3.5)।
   * হার্নেস/ইউনিট টেস্টে না দিলে কোনো auth থাকবে না (পুরোনো unit-harness আচরণ)।
   */
  authenticate?: (c: ApiContext) => Promise<globalThis.Response | null>;
  /** Session থেকে actor; body.actor fallback core-এ। */
  resolveActor?: (c: ApiContext) => string;
  recordAudit?: (
    actor: string,
    action: string,
    resource: string,
    details: string,
    request?: Request
  ) => unknown;
  /** ইউনিট-হার্নেসে mock Supabase বসানোর জন্য; প্রোড Node এটা দেয় না (env default)। */
  supabaseFetch?: AdminIncidentsRequestDeps['supabaseFetch'];
  /** টেস্টের জন্য limiter reset; default 60 req/min per area (L358-এর 60/min বাক্য)। */
  rateLimit?: { windowMs: number; max: number };
}

const rateHits = new Map<string, { count: number; resetAt: number }>();

export function resetAdminIncidentsRateLimitForTests(): void {
  rateHits.clear();
}

function limiterKey(c: ApiContext): string {
  const fwd = c.req.header('x-forwarded-for') || c.req.header('x-real-ip') || '';
  return fwd.split(',')[0].trim() || 'unknown';
}

function checkRateLimit(
  c: ApiContext,
  { windowMs, max }: { windowMs: number; max: number },
  now: () => number
): globalThis.Response | null {
  const key = limiterKey(c);
  const ts = now();
  const hit = rateHits.get(key);
  if (!hit || hit.resetAt <= ts) {
    rateHits.set(key, { count: 1, resetAt: ts + windowMs });
    if (rateHits.size > 5_000) {
      for (const [k, v] of rateHits) if (v.resetAt <= ts) rateHits.delete(k);
    }
    return null;
  }
  hit.count += 1;
  if (hit.count > max) {
    return globalThis.Response.json(
      { success: false, error: 'Too many requests. Please wait a moment and retry.' },
      { status: 429 }
    );
  }
  return null;
}

/**
 * Node mount entry — পূর্ণ path নিয়ে রেজিস্টার করে (`listApiPaths` wildcard বাদ দেয়,
 * তাই `/api/admin/incidents/:id`-ও non-wildcard)।
 */
export function createAdminIncidentsRoutes(
  deps: AdminIncidentsDeps | (() => AdminIncidentsDeps) = {}
): Hono<ApiEnv> {
  const app = new Hono<ApiEnv>();
  const resolveDeps = (): AdminIncidentsDeps => (typeof deps === 'function' ? deps() : deps);

  const handle = async (c: ApiContext): Promise<globalThis.Response> => {
    const d = resolveDeps();
    const limited = checkRateLimit(
      c,
      d.rateLimit ?? { windowMs: RATE_WINDOW_MS, max: RATE_MAX },
      Date.now
    );
    if (limited) return limited;
    if (d.authenticate) {
      const denied = await d.authenticate(c);
      if (denied) return denied;
    }
    const actor = d.resolveActor ? d.resolveActor(c) : 'admin';
    const env = (c.env ?? {}) as Record<string, string | undefined>;
    const res = await handleAdminIncidentsRequest(c.req.raw, {
      env,
      actor,
      recordAudit: d.recordAudit,
      supabaseFetch: d.supabaseFetch,
    });
    return res ?? c.json({ success: false, error: 'Not found.' }, 404);
  };

  app.all('/api/admin/incidents', handle);
  app.all('/api/admin/incidents/:id', handle);
  return app;
}
