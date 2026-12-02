import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Info,
  Loader2,
  MessageSquarePlus,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { adminIncidentService } from '../../services/adminIncidentService';
import type {
  AdminIncident,
  IncidentSeverity,
  IncidentStatus,
} from '../../types/incidents';
import { useAdminHealthSummary } from '../../hooks/useAdminHealthSummary';
import { adminWriteErrorMessage, guardAdminAction } from '../../utils/adminGuard';
import { toast } from '../../stores/useToastStore';
import { DataSourceBadge } from '../common/DataSourceBadge';
import {
  AdminChartTooltip,
  ADMIN_AXIS_TICK,
  ADMIN_GRID_STROKE,
  ADMIN_TOOLTIP_CURSOR,
} from './AdminChartTooltip';
import { timeAgo } from './AdminSessionsView';
import { SystemAutoIncidentsCard } from './governance/SystemAutoIncidentsCard';

interface AdminIncidentsViewProps {
  onNavigateTab?: (tab: string) => void;
}

const LIFECYCLE_STAGES: readonly IncidentStatus[] = [
  'open',
  'acknowledged',
  'mitigated',
  'resolved',
];

const SEVERITIES: readonly IncidentSeverity[] = ['critical', 'high', 'medium', 'low'];

const STATUS_META: Record<
  IncidentStatus,
  {
    label: string;
    badgeClass: string;
    kpiClass: string;
    description: string;
  }
> = {
  open: {
    label: 'Open',
    badgeClass:
      'bg-rose-500/12 text-rose-700 dark:text-rose-300 border border-rose-500/30',
    kpiClass: 'text-rose-600 dark:text-rose-400',
    description: 'Active impact awaiting triage',
  },
  acknowledged: {
    label: 'Acknowledged',
    badgeClass:
      'bg-amber-500/12 text-amber-700 dark:text-amber-300 border border-amber-500/30',
    kpiClass: 'text-amber-600 dark:text-amber-400',
    description: 'Responder assigned & investigating',
  },
  mitigated: {
    label: 'Mitigated',
    badgeClass:
      'bg-sky-500/12 text-sky-700 dark:text-sky-300 border border-sky-500/30',
    kpiClass: 'text-sky-600 dark:text-sky-400',
    description: 'Impact contained; monitoring fix',
  },
  resolved: {
    label: 'Resolved',
    badgeClass:
      'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30',
    kpiClass: 'text-emerald-600 dark:text-emerald-400',
    description: 'Service healthy & incident closed',
  },
};

const SEVERITY_META: Record<
  IncidentSeverity,
  {
    label: string;
    badgeClass: string;
    Icon: React.FC<{ className?: string }>;
  }
> = {
  critical: {
    label: 'Critical',
    badgeClass:
      'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/35',
    Icon: AlertOctagon,
  },
  high: {
    label: 'High',
    badgeClass:
      'bg-orange-500/15 text-orange-700 dark:text-orange-300 border border-orange-500/35',
    Icon: AlertTriangle,
  },
  medium: {
    label: 'Medium',
    badgeClass:
      'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/35',
    Icon: ShieldAlert,
  },
  low: {
    label: 'Low',
    badgeClass:
      'bg-sky-500/12 text-sky-700 dark:text-sky-300 border border-sky-500/30',
    Icon: Info,
  },
};

const SEVERITY_BAR_COLOR: Record<IncidentSeverity, string> = {
  critical: '#f43f5e',
  high: '#f97316',
  medium: '#f59e0b',
  low: '#0ea5e9',
};

export const SeverityBadge: React.FC<{ severity: IncidentSeverity }> = ({ severity }) => {
  const meta = SEVERITY_META[severity];
  const Icon = meta.Icon;
  return (
    <span
      data-testid={`severity-badge-${severity}`}
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 ${meta.badgeClass}`}
    >
      <Icon className="w-3 h-3 shrink-0" aria-hidden="true" />
      <span>{meta.label}</span>
    </span>
  );
};

export const StatusBadge: React.FC<{ status: IncidentStatus }> = ({ status }) => {
  const meta = STATUS_META[status];
  return (
    <span
      data-testid={`status-badge-${status}`}
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 ${meta.badgeClass}`}
    >
      <span>{meta.label}</span>
    </span>
  );
};

export const AdminIncidentsView: React.FC<AdminIncidentsViewProps> = ({ onNavigateTab }) => {
  const healthSummary = useAdminHealthSummary();

  const [incidents, setIncidents] = useState<AdminIncident[]>([]);
  const [sourceKind, setSourceKind] = useState<'live' | 'local' | null>(null);
  const [lastUpdatedMs, setLastUpdatedMs] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<'all' | IncidentStatus>('all');
  const [severityFilter, setSeverityFilter] = useState<'all' | IncidentSeverity>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // New Incident form state
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newService, setNewService] = useState('core-api');
  const [newSeverity, setNewSeverity] = useState<IncidentSeverity>('high');
  const [newAssignee, setNewAssignee] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newSourceAlertId, setNewSourceAlertId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Detail inspector note & transition state
  const [noteDraft, setNoteDraft] = useState('');
  const [assigneeDraft, setAssigneeDraft] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadIncidents = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminIncidentService.list();
      setIncidents(res.incidents);
      setSourceKind(res.source);
      setLastUpdatedMs(res.lastUpdatedMs);
      setLoadError(null);
      setSelectedId((prev) => {
        if (prev && res.incidents.some((i) => i.id === prev)) return prev;
        return res.incidents[0]?.id ?? null;
      });
    } catch (err) {
      setLoadError(adminWriteErrorMessage(err, 'Could not load incidents.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadIncidents();
  }, [loadIncidents]);

  const counts = useMemo(() => {
    return {
      total: incidents.length,
      open: incidents.filter((i) => i.status === 'open').length,
      acknowledged: incidents.filter((i) => i.status === 'acknowledged').length,
      mitigated: incidents.filter((i) => i.status === 'mitigated').length,
      resolved: incidents.filter((i) => i.status === 'resolved').length,
    };
  }, [incidents]);

  const severityChartData = useMemo(
    () =>
      SEVERITIES.map((sev) => {
        const matching = incidents.filter((i) => i.severity === sev);
        const activeCount = matching.filter((i) => i.status !== 'resolved').length;
        return {
          severity: sev,
          label: SEVERITY_META[sev].label,
          count: matching.length,
          activeCount,
          fill: SEVERITY_BAR_COLOR[sev],
        };
      }),
    [incidents]
  );

  const filteredIncidents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return incidents.filter((inc) => {
      if (statusFilter !== 'all' && inc.status !== statusFilter) return false;
      if (severityFilter !== 'all' && inc.severity !== severityFilter) return false;
      if (!q) return true;
      return (
        inc.title.toLowerCase().includes(q) ||
        inc.service.toLowerCase().includes(q) ||
        inc.description.toLowerCase().includes(q) ||
        (inc.assignee || '').toLowerCase().includes(q) ||
        inc.id.toLowerCase().includes(q)
      );
    });
  }, [incidents, statusFilter, severityFilter, searchQuery]);

  const selectedIncident = useMemo(() => {
    if (!selectedId) return filteredIncidents[0] ?? null;
    return (
      incidents.find((i) => i.id === selectedId) ?? filteredIncidents[0] ?? null
    );
  }, [incidents, filteredIncidents, selectedId]);

  useEffect(() => {
    setAssigneeDraft(selectedIncident?.assignee ?? '');
  }, [selectedIncident?.id, selectedIncident?.assignee]);

  // Live system issues not yet tracked as active (non-resolved) incidents
  const unlinkedHealthIssues = useMemo(() => {
    const trackedAlertIds = new Set(
      incidents
        .filter((i) => i.status !== 'resolved' && i.sourceAlertId)
        .map((i) => i.sourceAlertId!)
    );
    return healthSummary.issues
      .filter((issue) => issue.severity !== 'info' && !trackedAlertIds.has(issue.id))
      .slice(0, 3);
  }, [healthSummary.issues, incidents]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newTitle.trim();
    if (!title) return;
    setSubmitting(true);
    try {
      const result = await adminIncidentService.create({
        title,
        service: newService.trim() || 'platform',
        severity: newSeverity,
        assignee: newAssignee.trim() || null,
        description: newDescription.trim(),
        sourceAlertId: newSourceAlertId,
      });
      setIncidents((prev) => [result.incident, ...prev]);
      setSourceKind(result.source);
      setLastUpdatedMs(Date.now());
      setSelectedId(result.incident.id);
      setCreateOpen(false);
      setNewTitle('');
      setNewDescription('');
      setNewAssignee('');
      setNewSourceAlertId(null);
      toast.success('Incident opened', result.incident.title);
    } catch (err) {
      toast.error('Failed to open incident', adminWriteErrorMessage(err, 'Could not create incident.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleTransition = async (
    incident: AdminIncident,
    nextStatus: IncidentStatus,
    note?: string
  ) => {
    setBusyId(incident.id);
    try {
      const result = await adminIncidentService.update(incident.id, {
        status: nextStatus,
        note: note?.trim() || undefined,
      });
      setIncidents((prev) =>
        prev.map((item) => (item.id === incident.id ? result.incident : item))
      );
      setSourceKind(result.source);
      setLastUpdatedMs(Date.now());
      if (note?.trim()) setNoteDraft('');
      toast.success(
        `Incident ${STATUS_META[nextStatus].label}`,
        incident.title
      );
    } catch (err) {
      toast.error('Update failed', adminWriteErrorMessage(err, 'Could not update status.'));
    } finally {
      setBusyId(null);
    }
  };

  const handleSeverityChange = async (
    incident: AdminIncident,
    severity: IncidentSeverity
  ) => {
    if (severity === incident.severity) return;
    setBusyId(incident.id);
    try {
      const result = await adminIncidentService.update(incident.id, { severity });
      setIncidents((prev) =>
        prev.map((item) => (item.id === incident.id ? result.incident : item))
      );
      setLastUpdatedMs(Date.now());
      toast.success('Severity updated', `${incident.title} · ${SEVERITY_META[severity].label}`);
    } catch (err) {
      toast.error('Update failed', adminWriteErrorMessage(err, 'Could not update severity.'));
    } finally {
      setBusyId(null);
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedIncident || !noteDraft.trim()) return;
    setBusyId(selectedIncident.id);
    try {
      const result = await adminIncidentService.update(selectedIncident.id, {
        note: noteDraft.trim(),
        assignee: assigneeDraft.trim() || null,
      });
      setIncidents((prev) =>
        prev.map((item) => (item.id === selectedIncident.id ? result.incident : item))
      );
      setNoteDraft('');
      setLastUpdatedMs(Date.now());
      toast.success('Timeline updated', 'Note recorded on incident.');
    } catch (err) {
      toast.error('Note failed', adminWriteErrorMessage(err, 'Could not add note.'));
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveAssignee = async () => {
    if (!selectedIncident) return;
    const clean = assigneeDraft.trim() || null;
    if (clean === selectedIncident.assignee) return;
    setBusyId(selectedIncident.id);
    try {
      const result = await adminIncidentService.update(selectedIncident.id, {
        assignee: clean,
      });
      setIncidents((prev) =>
        prev.map((item) => (item.id === selectedIncident.id ? result.incident : item))
      );
      setLastUpdatedMs(Date.now());
      toast.success('Owner updated', clean || 'Unassigned');
    } catch (err) {
      toast.error('Update failed', adminWriteErrorMessage(err, 'Could not update owner.'));
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = (incident: AdminIncident) => {
    guardAdminAction({
      title: 'Delete Incident',
      description: `Permanently delete "${incident.title}" and its lifecycle history?`,
      impactSummary: `incident=${incident.id} (${incident.status})`,
      riskLevel: 'medium',
      run: async () => {
        try {
          await adminIncidentService.remove(incident.id);
          setIncidents((prev) => prev.filter((item) => item.id !== incident.id));
          setSelectedId((prev) => (prev === incident.id ? null : prev));
          toast.success('Incident deleted', incident.title);
        } catch (err) {
          toast.error('Delete failed', adminWriteErrorMessage(err, 'Could not delete incident.'));
        }
      },
    });
  };

  const prefillFromIssue = (issue: (typeof unlinkedHealthIssues)[number]) => {
    setNewTitle(issue.title);
    setNewService(issue.area);
    setNewSeverity(issue.severity === 'critical' ? 'critical' : 'high');
    setNewDescription(issue.detail);
    setNewSourceAlertId(issue.id);
    setCreateOpen(true);
  };

  return (
    <div
      data-testid="admin-incidents"
      className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-5"
    >
      <div className="max-w-[1440px] mx-auto space-y-5">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[var(--theme-admin-border)]">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
                Incident Management
              </h1>
              <DataSourceBadge
                source={
                  sourceKind === 'live'
                    ? 'live'
                    : sourceKind === 'local'
                      ? 'degraded'
                      : 'unknown'
                }
                reason={
                  sourceKind === 'live'
                    ? 'Synced with /api/admin/incidents'
                    : sourceKind === 'local'
                      ? 'Backend incident endpoint unavailable; stored locally in browser'
                      : 'Connecting to incident store'
                }
                ageMs={lastUpdatedMs ? Date.now() - lastUpdatedMs : undefined}
              />
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Track operational incidents through Open, Acknowledged, Mitigated, and Resolved lifecycle stages.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onNavigateTab && (
              <button
                type="button"
                onClick={() => onNavigateTab('alerts')}
                className="px-3 py-2 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                Alert Channels
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadIncidents()}
              disabled={loading}
              aria-label="Refresh incidents"
              className="p-2 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] text-slate-600 dark:text-slate-300 cursor-pointer shrink-0 transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              data-testid="open-incident-btn"
              onClick={() => setCreateOpen((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg theme-btn-primary text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Open Incident</span>
            </button>
          </div>
        </div>

        {/* 4-Column Lifecycle Summary Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {LIFECYCLE_STAGES.map((stage) => {
            const meta = STATUS_META[stage];
            const active = statusFilter === stage;
            const count = counts[stage];
            return (
              <button
                key={stage}
                type="button"
                data-testid={`incident-kpi-${stage}`}
                aria-pressed={active}
                onClick={() => setStatusFilter((prev) => (prev === stage ? 'all' : stage))}
                className={`text-left rounded-xl border p-4 transition-colors cursor-pointer ${
                  active
                    ? 'border-[var(--theme-accent)] bg-[var(--theme-accent-soft)]'
                    : 'theme-admin-card hover:border-[var(--theme-accent)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    {meta.label}
                  </span>
                  <StatusBadge status={stage} />
                </div>
                <div className={`text-2xl font-bold font-mono tabular-nums mt-2 ${meta.kpiClass}`}>
                  {count}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 truncate">
                  {meta.description}
                </p>
              </button>
            );
          })}
        </div>

        {/* Severity Distribution Bar Chart (Recharts) */}
        <section
          data-testid="incidents-severity-chart"
          aria-label="Incidents grouped by severity level"
          className="rounded-xl border theme-admin-card p-4 space-y-3"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-semibold text-slate-900 dark:text-white">
                Incidents by Severity
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Count grouped across Critical, High, Medium, and Low tiers — click any bar to filter
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {severityChartData.map((entry) => {
                const isSelected = severityFilter === entry.severity;
                return (
                  <button
                    key={entry.severity}
                    type="button"
                    data-testid={`severity-chart-chip-${entry.severity}`}
                    aria-pressed={isSelected}
                    onClick={() =>
                      setSeverityFilter((prev) =>
                        prev === entry.severity ? 'all' : entry.severity
                      )
                    }
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      isSelected
                        ? 'border-[var(--theme-accent)] bg-[var(--theme-accent-soft)] text-slate-900 dark:text-white'
                        : 'theme-admin-subtle text-slate-600 dark:text-slate-300 hover:border-[var(--theme-accent)]'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="w-2 h-2 rounded-xs shrink-0"
                      style={{ backgroundColor: entry.fill }}
                    />
                    <span>{entry.label}</span>
                    <span className="font-mono font-bold tabular-nums">{entry.count}</span>
                  </button>
                );
              })}
              {severityFilter !== 'all' && (
                <button
                  type="button"
                  data-testid="severity-chart-clear"
                  onClick={() => setSeverityFilter('all')}
                  className="px-2 py-1 rounded-md text-[11px] font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          <div className="h-[185px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={severityChartData}
                margin={{ top: 8, right: 12, left: -16, bottom: 0 }}
                onClick={(state) => {
                  const activePayload = (
                    state as {
                      activePayload?: Array<{ payload?: { severity?: IncidentSeverity } }>;
                    }
                  )?.activePayload;
                  const clickedSeverity = activePayload?.[0]?.payload?.severity;
                  if (clickedSeverity) {
                    setSeverityFilter((prev) =>
                      prev === clickedSeverity ? 'all' : clickedSeverity
                    );
                  }
                }}
              >
                <CartesianGrid vertical={false} strokeDasharray="3 3" stroke={ADMIN_GRID_STROKE} />
                <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={ADMIN_AXIS_TICK} />
                <XAxis dataKey="label" axisLine={false} tickLine={false} tick={ADMIN_AXIS_TICK} />
                <Tooltip
                  cursor={ADMIN_TOOLTIP_CURSOR}
                  content={
                    <AdminChartTooltip
                      subtitleFormatter={(_label, payload) => {
                        const row = payload?.[0]?.payload as
                          | { activeCount?: number }
                          | undefined;
                        return typeof row?.activeCount === 'number'
                          ? `${row.activeCount} active (non-resolved)`
                          : null;
                      }}
                      valueFormatter={(val) => [`${String(val)} incidents`, 'Total']}
                      footerHint="Click bar to toggle severity filter"
                    />
                  }
                />
                <Bar dataKey="count" name="Incidents" radius={[6, 6, 0, 0]} maxBarSize={64}>
                  {severityChartData.map((entry) => (
                    <Cell
                      key={entry.severity}
                      fill={entry.fill}
                      fillOpacity={
                        severityFilter === 'all' || severityFilter === entry.severity ? 0.95 : 0.3
                      }
                      className="cursor-pointer"
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Unlinked Live Health Issues Banner */}
        {unlinkedHealthIssues.length > 0 && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                Active health detections ready to track
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                {unlinkedHealthIssues.map((i) => i.title).join(' · ')}
              </p>
            </div>
            <div className="flex items-center gap-2 flex-wrap shrink-0">
              {unlinkedHealthIssues.map((issue) => (
                <button
                  key={issue.id}
                  type="button"
                  onClick={() => prefillFromIssue(issue)}
                  className="px-2.5 py-1.5 rounded-lg border border-amber-500/35 bg-white/80 dark:bg-slate-900/80 text-[11px] font-semibold text-amber-800 dark:text-amber-300 hover:border-amber-500 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  + Track: {issue.title.slice(0, 28)}
                  {issue.title.length > 28 ? '…' : ''}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Create Incident Form */}
        {createOpen && (
          <form
            onSubmit={handleCreate}
            data-testid="create-incident-form"
            className="rounded-xl border theme-admin-card p-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--theme-admin-border)]">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Open New Incident
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Creates a tracked incident starting in the Open lifecycle state.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close new incident form"
                onClick={() => setCreateOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="md:col-span-2">
                <label
                  htmlFor="inc-title"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
                >
                  Incident Title
                </label>
                <input
                  id="inc-title"
                  type="text"
                  required
                  maxLength={200}
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g. Elevated 502 latency on MCP Tower gateway"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label
                  htmlFor="inc-service"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
                >
                  Affected Service
                </label>
                <input
                  id="inc-service"
                  type="text"
                  maxLength={80}
                  value={newService}
                  onChange={(e) => setNewService(e.target.value)}
                  placeholder="core-api, mcp-tower, supabase…"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label
                  htmlFor="inc-severity"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
                >
                  Severity
                </label>
                <select
                  id="inc-severity"
                  value={newSeverity}
                  onChange={(e) => setNewSeverity(e.target.value as IncidentSeverity)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                >
                  {SEVERITIES.map((sev) => (
                    <option key={sev} value={sev}>
                      {SEVERITY_META[sev].label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="md:col-span-2">
                <label
                  htmlFor="inc-desc"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
                >
                  Impact & Initial Triage Notes
                </label>
                <textarea
                  id="inc-desc"
                  rows={2}
                  maxLength={2000}
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  placeholder="Describe blast radius, error rates, or initial observations…"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label
                  htmlFor="inc-assignee"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
                >
                  Assignee (optional)
                </label>
                <input
                  id="inc-assignee"
                  type="text"
                  maxLength={120}
                  value={newAssignee}
                  onChange={(e) => setNewAssignee(e.target.value)}
                  placeholder="e.g. oncall-sre"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="px-4 py-2 rounded-lg border theme-admin-subtle text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || !newTitle.trim()}
                data-testid="submit-create-incident"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg theme-btn-primary text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Create Incident</span>
              </button>
            </div>
          </form>
        )}

        {/* Search & Filter Toolbar */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search
              className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search incidents by title, service, owner, or ID…"
              aria-label="Search incidents"
              data-testid="incident-search-input"
              className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Lifecycle Status Filter */}
            <div
              role="group"
              aria-label="Filter by lifecycle status"
              className="inline-flex items-center gap-1 p-1 rounded-lg border theme-admin-subtle"
            >
              <button
                type="button"
                data-testid="filter-status-all"
                aria-pressed={statusFilter === 'all'}
                onClick={() => setStatusFilter('all')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  statusFilter === 'all'
                    ? 'theme-btn-primary'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                All ({counts.total})
              </button>
              {LIFECYCLE_STAGES.map((stage) => (
                <button
                  key={stage}
                  type="button"
                  data-testid={`filter-status-${stage}`}
                  aria-pressed={statusFilter === stage}
                  onClick={() => setStatusFilter(stage)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    statusFilter === stage
                      ? 'theme-btn-primary'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {STATUS_META[stage].label}
                </button>
              ))}
            </div>

            {/* Severity Filter */}
            <div
              role="group"
              aria-label="Filter by severity"
              className="inline-flex items-center gap-1 p-1 rounded-lg border theme-admin-subtle"
            >
              <button
                type="button"
                data-testid="filter-severity-all"
                aria-pressed={severityFilter === 'all'}
                onClick={() => setSeverityFilter('all')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  severityFilter === 'all'
                    ? 'theme-btn-primary'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Any Severity
              </button>
              {SEVERITIES.map((sev) => (
                <button
                  key={sev}
                  type="button"
                  data-testid={`filter-severity-${sev}`}
                  aria-pressed={severityFilter === sev}
                  onClick={() => setSeverityFilter(sev)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    severityFilter === sev
                      ? 'theme-btn-primary'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {SEVERITY_META[sev].label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Error Alert */}
        {loadError && (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-700 dark:text-rose-300"
          >
            {loadError}
          </div>
        )}

        {/* Loading Skeleton */}
        {loading && incidents.length === 0 ? (
          <div className="rounded-xl border theme-admin-card p-6 space-y-3">
            <div className="h-10 rounded-lg bg-slate-200/60 dark:bg-slate-800/60 animate-pulse" />
            <div className="h-10 rounded-lg bg-slate-200/60 dark:bg-slate-800/60 animate-pulse" />
            <div className="h-10 rounded-lg bg-slate-200/60 dark:bg-slate-800/60 animate-pulse" />
          </div>
        ) : filteredIncidents.length === 0 ? (
          <div
            data-testid="incidents-empty-state"
            className="rounded-xl border theme-admin-card p-10 text-center space-y-3"
          >
            <ShieldCheck className="w-9 h-9 mx-auto text-emerald-500" />
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                {incidents.length === 0
                  ? 'No incidents logged'
                  : 'No incidents match your current filters'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                {incidents.length === 0
                  ? 'When a service disruption or outage occurs, open an incident to track triage, mitigation, and resolution.'
                  : 'Clear the search query or status/severity filters to inspect other incidents.'}
              </p>
            </div>
            <div className="pt-1">
              {incidents.length === 0 ? (
                <button
                  type="button"
                  onClick={() => setCreateOpen(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg theme-btn-primary text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Open First Incident</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter('all');
                    setSeverityFilter('all');
                    setSearchQuery('');
                  }}
                  className="px-4 py-2 rounded-lg border theme-admin-subtle text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  Reset Filters
                </button>
              )}
            </div>
          </div>
        ) : (
          /* 2-Column Master / Detail Workspace */
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] gap-4 items-start">
            {/* Left: Incident Queue */}
            <section className="rounded-xl border theme-admin-card overflow-hidden">
              <div className="px-4 py-3 border-b border-[var(--theme-admin-border)] flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold text-slate-900 dark:text-white">
                  Incident Queue
                </h2>
                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {filteredIncidents.length} shown
                </span>
              </div>

              <ul
                data-testid="incident-list"
                className="divide-y divide-[var(--theme-admin-border)]"
              >
                {filteredIncidents.map((inc) => {
                  const isSelected = selectedIncident?.id === inc.id;
                  const isBusy = busyId === inc.id;
                  return (
                    <li
                      key={inc.id}
                      data-testid={`incident-row-${inc.id}`}
                      className={`px-4 py-3.5 transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-[var(--theme-accent-soft)]'
                          : 'hover:bg-slate-50/70 dark:hover:bg-slate-900/50'
                      }`}
                      onClick={() => setSelectedId(inc.id)}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <SeverityBadge severity={inc.severity} />
                            <StatusBadge status={inc.status} />
                            <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                              {inc.title}
                            </span>
                          </div>

                          <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 flex-wrap">
                            <span className="font-mono">{inc.service}</span>
                            <span aria-hidden="true">·</span>
                            <span>{inc.assignee || 'Unassigned'}</span>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">
                              Updated {timeAgo(inc.updatedAt)} ago
                            </span>
                          </div>
                        </div>

                        {/* Quick Single-Click Lifecycle Advance */}
                        <div
                          className="flex items-center gap-1.5 shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {inc.status === 'open' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              data-testid={`quick-ack-${inc.id}`}
                              onClick={() => void handleTransition(inc, 'acknowledged')}
                              className="px-2.5 py-1 rounded-md border border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer hover:bg-amber-500/20 disabled:opacity-50"
                            >
                              Acknowledge
                            </button>
                          )}
                          {inc.status === 'acknowledged' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              data-testid={`quick-mitigate-${inc.id}`}
                              onClick={() => void handleTransition(inc, 'mitigated')}
                              className="px-2.5 py-1 rounded-md border border-sky-500/35 bg-sky-500/10 text-sky-700 dark:text-sky-300 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer hover:bg-sky-500/20 disabled:opacity-50"
                            >
                              Mitigate
                            </button>
                          )}
                          {inc.status === 'mitigated' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              data-testid={`quick-resolve-${inc.id}`}
                              onClick={() => void handleTransition(inc, 'resolved')}
                              className="px-2.5 py-1 rounded-md border border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer hover:bg-emerald-500/20 disabled:opacity-50"
                            >
                              Resolve
                            </button>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>

            {/* Right: Lifecycle Inspector */}
            {selectedIncident && (
              <aside
                data-testid="incident-detail-panel"
                className="rounded-xl border theme-admin-card p-5 space-y-5"
              >
                {/* Detail Header */}
                <div className="space-y-2 pb-4 border-b border-[var(--theme-admin-border)]">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <SeverityBadge severity={selectedIncident.severity} />
                      <StatusBadge status={selectedIncident.status} />
                    </div>
                    <button
                      type="button"
                      data-testid="delete-incident-btn"
                      onClick={() => handleDelete(selectedIncident)}
                      aria-label="Delete incident"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-500/10 cursor-pointer transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  <h2 className="text-base font-bold text-slate-900 dark:text-white leading-snug">
                    {selectedIncident.title}
                  </h2>

                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 flex-wrap tabular-nums">
                    <span className="font-mono">{selectedIncident.id}</span>
                    <span aria-hidden="true">·</span>
                    <span>{selectedIncident.service}</span>
                    <span aria-hidden="true">·</span>
                    <span>Opened {new Date(selectedIncident.createdAt).toLocaleString()}</span>
                  </div>

                  {selectedIncident.description && (
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed pt-1">
                      {selectedIncident.description}
                    </p>
                  )}
                </div>

                {/* 4-Stage Lifecycle Progress */}
                <div className="space-y-2.5">
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    Lifecycle Progress
                  </div>
                  <div
                    data-testid="incident-lifecycle-stepper"
                    className="grid grid-cols-4 gap-1.5"
                  >
                    {LIFECYCLE_STAGES.map((stage, idx) => {
                      const currentIdx = LIFECYCLE_STAGES.indexOf(selectedIncident.status);
                      const reached = idx <= currentIdx;
                      const isCurrent = stage === selectedIncident.status;
                      return (
                        <div
                          key={stage}
                          className={`rounded-lg border px-2.5 py-2 text-center transition-colors ${
                            isCurrent
                              ? 'border-[var(--theme-accent)] bg-[var(--theme-accent-soft)]'
                              : reached
                                ? 'border-emerald-500/30 bg-emerald-500/5'
                                : 'theme-admin-subtle opacity-70'
                          }`}
                        >
                          <div className="text-[11px] font-semibold text-slate-900 dark:text-white">
                            {STATUS_META[stage].label}
                          </div>
                          <div className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                            {stage === 'open'
                              ? timeAgo(selectedIncident.createdAt)
                              : stage === 'acknowledged'
                                ? selectedIncident.acknowledgedAt
                                  ? timeAgo(selectedIncident.acknowledgedAt)
                                  : '—'
                                : stage === 'mitigated'
                                  ? selectedIncident.mitigatedAt
                                    ? timeAgo(selectedIncident.mitigatedAt)
                                    : '—'
                                  : selectedIncident.resolvedAt
                                    ? timeAgo(selectedIncident.resolvedAt)
                                    : '—'}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Lifecycle Action Controls */}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {selectedIncident.status === 'open' && (
                      <button
                        type="button"
                        disabled={busyId === selectedIncident.id}
                        data-testid="transition-acknowledged-btn"
                        onClick={() =>
                          void handleTransition(selectedIncident, 'acknowledged', noteDraft)
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/12 text-amber-800 dark:text-amber-300 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer hover:bg-amber-500/20 disabled:opacity-50"
                      >
                        <Clock className="w-3.5 h-3.5" />
                        <span>Acknowledge</span>
                      </button>
                    )}

                    {(selectedIncident.status === 'open' ||
                      selectedIncident.status === 'acknowledged') && (
                      <button
                        type="button"
                        disabled={busyId === selectedIncident.id}
                        data-testid="transition-mitigated-btn"
                        onClick={() =>
                          void handleTransition(selectedIncident, 'mitigated', noteDraft)
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-sky-500/40 bg-sky-500/12 text-sky-800 dark:text-sky-300 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer hover:bg-sky-500/20 disabled:opacity-50"
                      >
                        <Wrench className="w-3.5 h-3.5" />
                        <span>Mitigate</span>
                      </button>
                    )}

                    {selectedIncident.status !== 'resolved' && (
                      <button
                        type="button"
                        disabled={busyId === selectedIncident.id}
                        data-testid="transition-resolved-btn"
                        onClick={() =>
                          void handleTransition(selectedIncident, 'resolved', noteDraft)
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/12 text-emerald-800 dark:text-emerald-300 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer hover:bg-emerald-500/20 disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Resolve</span>
                      </button>
                    )}

                    {selectedIncident.status === 'resolved' && (
                      <button
                        type="button"
                        disabled={busyId === selectedIncident.id}
                        data-testid="transition-open-btn"
                        onClick={() =>
                          void handleTransition(selectedIncident, 'open', noteDraft)
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-500/40 bg-rose-500/12 text-rose-800 dark:text-rose-300 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer hover:bg-rose-500/20 disabled:opacity-50"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Reopen</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Severity & Owner Controls */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[var(--theme-admin-border)]">
                  <div>
                    <label
                      htmlFor="detail-severity-select"
                      className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
                    >
                      Severity Level
                    </label>
                    <select
                      id="detail-severity-select"
                      data-testid="detail-severity-select"
                      value={selectedIncident.severity}
                      disabled={busyId === selectedIncident.id}
                      onChange={(e) =>
                        void handleSeverityChange(
                          selectedIncident,
                          e.target.value as IncidentSeverity
                        )
                      }
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                    >
                      {SEVERITIES.map((sev) => (
                        <option key={sev} value={sev}>
                          {SEVERITY_META[sev].label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="detail-assignee-input"
                      className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
                    >
                      Incident Owner
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        id="detail-assignee-input"
                        type="text"
                        value={assigneeDraft}
                        onChange={(e) => setAssigneeDraft(e.target.value)}
                        onBlur={() => void handleSaveAssignee()}
                        placeholder="Assign responder…"
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>
                </div>

                {/* Add Update / Note */}
                <form
                  onSubmit={handleAddNote}
                  className="space-y-2 pt-2 border-t border-[var(--theme-admin-border)]"
                >
                  <label
                    htmlFor="incident-note-input"
                    className="block text-xs font-semibold text-slate-900 dark:text-white"
                  >
                    Post Triage or Mitigation Update
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="incident-note-input"
                      type="text"
                      value={noteDraft}
                      onChange={(e) => setNoteDraft(e.target.value)}
                      placeholder="Add root-cause note, mitigation step, or handoff…"
                      data-testid="incident-note-input"
                      className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="submit"
                      disabled={!noteDraft.trim() || busyId === selectedIncident.id}
                      data-testid="add-incident-note-btn"
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      <MessageSquarePlus className="w-3.5 h-3.5" />
                      <span>Post Note</span>
                    </button>
                  </div>
                </form>

                {/* Timeline */}
                <div className="space-y-2 pt-2 border-t border-[var(--theme-admin-border)]">
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    Incident Timeline ({selectedIncident.timeline.length})
                  </div>
                  <ul
                    data-testid="incident-timeline"
                    className="space-y-2 max-h-60 overflow-y-auto pr-1"
                  >
                    {selectedIncident.timeline.map((entry) => (
                      <li
                        key={entry.id}
                        className="rounded-lg border theme-admin-subtle px-3 py-2 text-xs space-y-0.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900 dark:text-white">
                            {entry.action === 'created'
                              ? 'Opened incident'
                              : entry.action === 'status_changed'
                                ? `Status: ${STATUS_META[entry.fromStatus ?? 'open'].label} → ${STATUS_META[entry.toStatus ?? 'open'].label}`
                                : entry.action === 'severity_changed'
                                  ? `Severity: ${SEVERITY_META[entry.fromSeverity ?? 'medium'].label} → ${SEVERITY_META[entry.toSeverity ?? 'medium'].label}`
                                  : 'Update note'}
                          </span>
                          <span className="text-[10.5px] font-mono tabular-nums text-slate-400">
                            {timeAgo(entry.at)} ago
                          </span>
                        </div>
                        {entry.note && (
                          <p className="text-[11.5px] text-slate-600 dark:text-slate-300">
                            {entry.note}
                          </p>
                        )}
                        <div className="text-[10.5px] text-slate-400">by {entry.actor}</div>
                      </li>
                    ))}
                  </ul>
                </div>
              </aside>
            )}
          </div>
        )}

        <SystemAutoIncidentsCard
          onEscalateToWarRoom={(inc) => {
            setNewTitle(`[Auto-Healer] ${inc.incident_type || inc.id}`);
            setNewService('auto-healer');
            setNewDescription(inc.remediation_log || '');
            setCreateOpen(true);
          }}
        />
      </div>
    </div>
  );
};

export default AdminIncidentsView;
