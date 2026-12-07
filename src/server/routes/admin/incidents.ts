import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import type { AdminIncident, IncidentSeverity, IncidentStatus } from '../../../types/incidents';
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
} from '../../../shared/incidentLifecycle';

export interface AdminIncidentsContext {
  resolveAuditActor: (req?: Request, explicitActor?: unknown) => string;
  recordAudit: (
    actor: string,
    action: string,
    resource: string,
    details: string,
    req?: Request
  ) => unknown;
}

const SAFE_INCIDENT_ID_RE = /^[A-Za-z0-9_-]{3,80}$/;

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
}

function resolveSupabaseAdminConfig(): { url: string; key: string } | null {
  const url = String(
    process.env.SUPABASE_URL ||
      process.env.SUPREMEAI_SUPABASE_URL ||
      process.env.VITE_SUPABASE_URL ||
      ''
  )
    .trim()
    .replace(/\/+$/, '');
  const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !key) return null;
  return { url, key };
}

async function supabaseFetchIncidents(
  cfg: { url: string; key: string },
  path: string,
  init: RequestInit = {}
): Promise<globalThis.Response | null> {
  try {
    return await fetch(`${cfg.url}/rest/v1/${path}`, {
      ...init,
      headers: {
        apikey: cfg.key,
        Authorization: `Bearer ${cfg.key}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(init.headers || {}),
      },
      signal: AbortSignal.timeout(5500),
    });
  } catch {
    return null;
  }
}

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

// Shared summary snapshot updated by live route operations for /api/admin/overview
let cachedIncidentSummary: IncidentSummary = summarizeIncidents([]);
let cachedIncidentServiceCounts: Record<string, IncidentServiceCount> = {};

export function getGlobalIncidentSummary(): IncidentSummary {
  return cachedIncidentSummary;
}

export function getGlobalIncidentServiceCounts(): Record<string, IncidentServiceCount> {
  return cachedIncidentServiceCounts;
}

export async function refreshGlobalIncidentsFromSupabase(): Promise<void> {
  const cfg = resolveSupabaseAdminConfig();
  if (!cfg) return;
  const sbRes = await supabaseFetchIncidents(
    cfg,
    'admin_incidents?select=*&order=updated_at.desc&limit=200'
  );
  if (!sbRes?.ok) return;
  const rows = (await sbRes.json().catch(() => [])) as Record<string, unknown>[];
  if (Array.isArray(rows)) {
    const list = rows.map(rowToAdminIncident);
    cachedIncidentSummary = summarizeIncidents(list);
    cachedIncidentServiceCounts = summarizeIncidentsByService(list);
  }
}

export function registerAdminIncidentRoutes(app: Express, ctx: AdminIncidentsContext): void {
  const store = createIncidentStore();
  const refreshSummary = (list: ReadonlyArray<AdminIncident>) => {
    cachedIncidentSummary = summarizeIncidents(list);
    cachedIncidentServiceCounts = summarizeIncidentsByService(list);
  };

  app.get('/api/admin/incidents', async (_req: Request, res: Response) => {
    const cfg = resolveSupabaseAdminConfig();
    if (cfg) {
      const sbRes = await supabaseFetchIncidents(
        cfg,
        'admin_incidents?select=*&order=updated_at.desc&limit=200'
      );
      if (sbRes?.ok) {
        const rows = (await sbRes.json().catch(() => [])) as Record<string, unknown>[];
        const list = Array.isArray(rows) ? rows.map(rowToAdminIncident) : [];
        refreshSummary(list);
        res.json({
          success: true,
          storage: 'supabase',
          incidents: list,
          summary: cachedIncidentSummary,
        });
        return;
      }
    }

    const list = store.list();
    refreshSummary(list);
    res.json({
      success: true,
      storage: 'memory',
      incidents: list,
      summary: cachedIncidentSummary,
    });
  });

  app.post('/api/admin/incidents', async (req: Request, res: Response) => {
    const body = (req.body as Record<string, unknown>) || {};
    const title = String(body.title || '')
      .trim()
      .slice(0, 200);
    if (!title) {
      res.status(400).json({ success: false, error: 'Incident title is required.' });
      return;
    }
    const rawSeverity = String(body.severity || 'high').toLowerCase() as IncidentSeverity;
    if (!INCIDENT_SEVERITIES.has(rawSeverity)) {
      res.status(400).json({
        success: false,
        error: 'Severity must be one of: critical, high, medium, low.',
      });
      return;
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

    const actor = ctx.resolveAuditActor(req, body.actor);
    const cfg = resolveSupabaseAdminConfig();
    if (cfg) {
      const candidate = buildNewIncident(
        makeId('inc'),
        makeId('tl'),
        { title, description, severity: rawSeverity, service, assignee, sourceAlertId },
        actor
      );
      const sbRes = await supabaseFetchIncidents(cfg, 'admin_incidents', {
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
        ctx.recordAudit(
          actor,
          'INCIDENT_CREATED',
          `Incident: ${incident.id}`,
          `[${incident.severity.toUpperCase()}] ${incident.title} (${incident.service}) [supabase]`,
          req
        );
        res.status(201).json({ success: true, storage: 'supabase', incident });
        return;
      }
    }

    const incident = store.create(
      { title, description, severity: rawSeverity, service, assignee, sourceAlertId },
      actor
    );
    refreshSummary(store.list());
    ctx.recordAudit(
      actor,
      'INCIDENT_CREATED',
      `Incident: ${incident.id}`,
      `[${incident.severity.toUpperCase()}] ${incident.title} (${incident.service})`,
      req
    );
    res.status(201).json({ success: true, storage: 'memory', incident });
  });

  app.patch('/api/admin/incidents/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    if (!id || !SAFE_INCIDENT_ID_RE.test(id)) {
      res.status(400).json({ success: false, error: 'Valid Incident ID is required.' });
      return;
    }
    const body = (req.body as Record<string, unknown>) || {};

    let status: IncidentStatus | undefined;
    if (body.status !== undefined) {
      const candidate = String(body.status).toLowerCase() as IncidentStatus;
      if (!INCIDENT_STATUSES.has(candidate)) {
        res.status(400).json({
          success: false,
          error: 'Status must be one of: open, acknowledged, mitigated, resolved.',
        });
        return;
      }
      status = candidate;
    }

    let severity: IncidentSeverity | undefined;
    if (body.severity !== undefined) {
      const candidate = String(body.severity).toLowerCase() as IncidentSeverity;
      if (!INCIDENT_SEVERITIES.has(candidate)) {
        res.status(400).json({
          success: false,
          error: 'Severity must be one of: critical, high, medium, low.',
        });
        return;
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

    const actor = ctx.resolveAuditActor(req, body.actor);
    const cfg = resolveSupabaseAdminConfig();
    if (cfg) {
      const existingRes = await supabaseFetchIncidents(
        cfg,
        `admin_incidents?id=eq.${encodeURIComponent(id)}&select=*&limit=1`
      );
      if (existingRes?.ok) {
        const rows = (await existingRes.json().catch(() => [])) as Record<string, unknown>[];
        if (!Array.isArray(rows) || rows.length === 0) {
          res.status(404).json({ success: false, error: 'Incident not found.' });
          return;
        }
        const current = rowToAdminIncident(rows[0]);
        const updated = applyIncidentPatch(current, patch, actor, () => makeId('tl'));
        const saveRes = await supabaseFetchIncidents(
          cfg,
          `admin_incidents?id=eq.${encodeURIComponent(id)}`,
          {
            method: 'PATCH',
            headers: { Prefer: 'return=representation' },
            body: JSON.stringify(adminIncidentToRow(updated)),
          }
        );
        if (saveRes?.ok) {
          ctx.recordAudit(
            actor,
            'INCIDENT_UPDATED',
            `Incident: ${updated.id}`,
            `status=${updated.status}, severity=${updated.severity} [supabase]`,
            req
          );
          res.json({ success: true, storage: 'supabase', incident: updated });
          return;
        }
      }
    }

    const updated = store.update(id, patch, actor);
    if (!updated) {
      res.status(404).json({ success: false, error: 'Incident not found.' });
      return;
    }
    refreshSummary(store.list());
    ctx.recordAudit(
      actor,
      'INCIDENT_UPDATED',
      `Incident: ${updated.id}`,
      `status=${updated.status}, severity=${updated.severity}`,
      req
    );
    res.json({ success: true, storage: 'memory', incident: updated });
  });

  app.delete('/api/admin/incidents/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    if (!id || !SAFE_INCIDENT_ID_RE.test(id)) {
      res.status(400).json({ success: false, error: 'Valid Incident ID is required.' });
      return;
    }

    const actor = ctx.resolveAuditActor(req);
    const cfg = resolveSupabaseAdminConfig();
    if (cfg) {
      const delRes = await supabaseFetchIncidents(
        cfg,
        `admin_incidents?id=eq.${encodeURIComponent(id)}`,
        {
          method: 'DELETE',
          headers: { Prefer: 'return=representation' },
        }
      );
      if (delRes?.ok) {
        const rows = (await delRes.json().catch(() => [])) as Record<string, unknown>[];
        if (!Array.isArray(rows) || rows.length === 0) {
          res.status(404).json({ success: false, error: 'Incident not found.' });
          return;
        }
        const removed = rowToAdminIncident(rows[0]);
        ctx.recordAudit(
          actor,
          'INCIDENT_DELETED',
          `Incident: ${removed.id}`,
          `Deleted incident "${removed.title}" [supabase]`,
          req
        );
        res.json({ success: true, storage: 'supabase' });
        return;
      }
    }

    const removed = store.remove(id);
    if (!removed) {
      res.status(404).json({ success: false, error: 'Incident not found.' });
      return;
    }
    refreshSummary(store.list());
    ctx.recordAudit(
      actor,
      'INCIDENT_DELETED',
      `Incident: ${removed.id}`,
      `Deleted incident "${removed.title}"`,
      req
    );
    res.json({ success: true, storage: 'memory' });
  });
}
