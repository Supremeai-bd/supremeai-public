export type IncidentStatus = 'open' | 'acknowledged' | 'mitigated' | 'resolved';

export type IncidentSeverity = 'critical' | 'high' | 'medium' | 'low';

export interface IncidentTimelineEntry {
  id: string;
  at: string;
  actor: string;
  action: 'created' | 'status_changed' | 'note_added' | 'severity_changed';
  fromStatus?: IncidentStatus;
  toStatus?: IncidentStatus;
  fromSeverity?: IncidentSeverity;
  toSeverity?: IncidentSeverity;
  note?: string;
}

export interface AdminIncident {
  id: string;
  title: string;
  description: string;
  status: IncidentStatus;
  severity: IncidentSeverity;
  service: string;
  assignee: string | null;
  sourceAlertId: string | null;
  createdAt: string;
  updatedAt: string;
  acknowledgedAt: string | null;
  acknowledgedBy: string | null;
  mitigatedAt: string | null;
  mitigatedBy: string | null;
  resolvedAt: string | null;
  resolvedBy: string | null;
  resolutionNotes: string | null;
  timeline: IncidentTimelineEntry[];
}

export interface CreateIncidentInput {
  title: string;
  description?: string;
  severity: IncidentSeverity;
  service?: string;
  assignee?: string | null;
  sourceAlertId?: string | null;
}

export interface UpdateIncidentInput {
  status?: IncidentStatus;
  severity?: IncidentSeverity;
  assignee?: string | null;
  resolutionNotes?: string | null;
  note?: string;
}
