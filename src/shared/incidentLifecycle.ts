import type {
  AdminIncident,
  CreateIncidentInput,
  IncidentSeverity,
  IncidentStatus,
  IncidentTimelineEntry,
  UpdateIncidentInput,
} from '../types/incidents';

export const INCIDENT_STATUSES = new Set<IncidentStatus>([
  'open',
  'acknowledged',
  'mitigated',
  'resolved',
]);

export const INCIDENT_SEVERITIES = new Set<IncidentSeverity>([
  'critical',
  'high',
  'medium',
  'low',
]);

export interface IncidentSummary {
  total: number;
  open: number;
  acknowledged: number;
  mitigated: number;
  resolved: number;
  criticalOpen: number;
}

export function summarizeIncidents(list: ReadonlyArray<AdminIncident>): IncidentSummary {
  let open = 0;
  let acknowledged = 0;
  let mitigated = 0;
  let resolved = 0;
  let criticalOpen = 0;

  for (const inc of list) {
    if (inc.status === 'open') open += 1;
    else if (inc.status === 'acknowledged') acknowledged += 1;
    else if (inc.status === 'mitigated') mitigated += 1;
    else if (inc.status === 'resolved') resolved += 1;

    if (inc.status !== 'resolved' && inc.severity === 'critical') {
      criticalOpen += 1;
    }
  }

  return {
    total: list.length,
    open,
    acknowledged,
    mitigated,
    resolved,
    criticalOpen,
  };
}

export interface IncidentServiceCount {
  total: number;
  open: number;
  critical: number;
}

export function summarizeIncidentsByService(
  list: ReadonlyArray<AdminIncident>
): Record<string, IncidentServiceCount> {
  const counts: Record<string, IncidentServiceCount> = {};
  for (const inc of list) {
    if (inc.status === 'resolved') continue;
    const key = (inc.service || 'platform').trim().toLowerCase() || 'platform';
    const entry = counts[key] || { total: 0, open: 0, critical: 0 };
    entry.total += 1;
    if (inc.status === 'open') entry.open += 1;
    if (inc.severity === 'critical') entry.critical += 1;
    counts[key] = entry;
  }
  return counts;
}

export function buildNewIncident(
  id: string,
  timelineId: string,
  input: CreateIncidentInput,
  actor: string,
  now = new Date().toISOString()
): AdminIncident {
  const description = (input.description || '').trim().slice(0, 2000);
  const entry: IncidentTimelineEntry = {
    id: timelineId,
    at: now,
    actor,
    action: 'created',
    toStatus: 'open',
    note: description || undefined,
  };
  return {
    id,
    title: input.title.trim().slice(0, 200),
    description,
    status: 'open',
    severity: input.severity,
    service: (input.service || 'platform').trim().slice(0, 80) || 'platform',
    assignee: input.assignee ? String(input.assignee).trim().slice(0, 120) : null,
    sourceAlertId: input.sourceAlertId ? String(input.sourceAlertId).trim().slice(0, 120) : null,
    createdAt: now,
    updatedAt: now,
    acknowledgedAt: null,
    acknowledgedBy: null,
    mitigatedAt: null,
    mitigatedBy: null,
    resolvedAt: null,
    resolvedBy: null,
    resolutionNotes: null,
    timeline: [entry],
  };
}

export function applyIncidentPatch(
  current: AdminIncident,
  patch: UpdateIncidentInput,
  actor: string,
  makeTimelineId: () => string,
  now = new Date().toISOString()
): AdminIncident {
  const nextTimeline = [...current.timeline];
  const updated: AdminIncident = { ...current, updatedAt: now };

  if (patch.status && patch.status !== current.status) {
    const fromStatus = current.status;
    const toStatus = patch.status;
    updated.status = toStatus;

    if (toStatus === 'acknowledged') {
      updated.acknowledgedAt = updated.acknowledgedAt ?? now;
      updated.acknowledgedBy = updated.acknowledgedBy ?? actor;
    } else if (toStatus === 'mitigated') {
      updated.acknowledgedAt = updated.acknowledgedAt ?? now;
      updated.acknowledgedBy = updated.acknowledgedBy ?? actor;
      updated.mitigatedAt = now;
      updated.mitigatedBy = actor;
    } else if (toStatus === 'resolved') {
      updated.acknowledgedAt = updated.acknowledgedAt ?? now;
      updated.acknowledgedBy = updated.acknowledgedBy ?? actor;
      updated.resolvedAt = now;
      updated.resolvedBy = actor;
    } else if (toStatus === 'open') {
      updated.resolvedAt = null;
      updated.resolvedBy = null;
    }

    nextTimeline.unshift({
      id: makeTimelineId(),
      at: now,
      actor,
      action: 'status_changed',
      fromStatus,
      toStatus,
      note: patch.note?.trim() || undefined,
    });
  } else if (patch.note && patch.note.trim()) {
    nextTimeline.unshift({
      id: makeTimelineId(),
      at: now,
      actor,
      action: 'note_added',
      note: patch.note.trim().slice(0, 1000),
    });
  }

  if (patch.severity && patch.severity !== current.severity) {
    nextTimeline.unshift({
      id: makeTimelineId(),
      at: now,
      actor,
      action: 'severity_changed',
      fromSeverity: current.severity,
      toSeverity: patch.severity,
    });
    updated.severity = patch.severity;
  }

  if (patch.assignee !== undefined) {
    updated.assignee = patch.assignee ? String(patch.assignee).trim().slice(0, 120) : null;
  }

  if (patch.resolutionNotes !== undefined) {
    updated.resolutionNotes = patch.resolutionNotes
      ? String(patch.resolutionNotes).trim().slice(0, 2000)
      : null;
  }

  updated.timeline = nextTimeline;
  return updated;
}

export function rowToAdminIncident(row: Record<string, unknown>): AdminIncident {
  const statusRaw = String(row.status || 'open').toLowerCase() as IncidentStatus;
  const severityRaw = String(row.severity || 'high').toLowerCase() as IncidentSeverity;
  const rawTimeline = row.timeline;
  const timeline = Array.isArray(rawTimeline)
    ? (rawTimeline as IncidentTimelineEntry[])
    : [];

  return {
    id: String(row.id || ''),
    title: String(row.title || 'Untitled Incident'),
    description: String(row.description || ''),
    status: INCIDENT_STATUSES.has(statusRaw) ? statusRaw : 'open',
    severity: INCIDENT_SEVERITIES.has(severityRaw) ? severityRaw : 'high',
    service: String(row.service || 'platform'),
    assignee: row.assignee ? String(row.assignee) : null,
    sourceAlertId: (row.source_alert_id ?? row.sourceAlertId)
      ? String(row.source_alert_id ?? row.sourceAlertId)
      : null,
    createdAt: String(row.created_at ?? row.createdAt ?? new Date().toISOString()),
    updatedAt: String(row.updated_at ?? row.updatedAt ?? new Date().toISOString()),
    acknowledgedAt: (row.acknowledged_at ?? row.acknowledgedAt)
      ? String(row.acknowledged_at ?? row.acknowledgedAt)
      : null,
    acknowledgedBy: (row.acknowledged_by ?? row.acknowledgedBy)
      ? String(row.acknowledged_by ?? row.acknowledgedBy)
      : null,
    mitigatedAt: (row.mitigated_at ?? row.mitigatedAt)
      ? String(row.mitigated_at ?? row.mitigatedAt)
      : null,
    mitigatedBy: (row.mitigated_by ?? row.mitigatedBy)
      ? String(row.mitigated_by ?? row.mitigatedBy)
      : null,
    resolvedAt: (row.resolved_at ?? row.resolvedAt)
      ? String(row.resolved_at ?? row.resolvedAt)
      : null,
    resolvedBy: (row.resolved_by ?? row.resolvedBy)
      ? String(row.resolved_by ?? row.resolvedBy)
      : null,
    resolutionNotes: (row.resolution_notes ?? row.resolutionNotes)
      ? String(row.resolution_notes ?? row.resolutionNotes)
      : null,
    timeline,
  };
}

export function adminIncidentToRow(inc: AdminIncident): Record<string, unknown> {
  return {
    id: inc.id,
    title: inc.title,
    description: inc.description,
    status: inc.status,
    severity: inc.severity,
    service: inc.service,
    assignee: inc.assignee,
    source_alert_id: inc.sourceAlertId,
    created_at: inc.createdAt,
    updated_at: inc.updatedAt,
    acknowledged_at: inc.acknowledgedAt,
    acknowledged_by: inc.acknowledgedBy,
    mitigated_at: inc.mitigatedAt,
    mitigated_by: inc.mitigatedBy,
    resolved_at: inc.resolvedAt,
    resolved_by: inc.resolvedBy,
    resolution_notes: inc.resolutionNotes,
    timeline: inc.timeline,
  };
}
