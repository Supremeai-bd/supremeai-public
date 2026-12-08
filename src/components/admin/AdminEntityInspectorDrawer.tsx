import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Copy,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldBan,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import {
  useAdminInspectorStore,
  type AdminInspectorTone,
} from '../../stores/useAdminInspectorStore';
import { useAdminStore } from '../../stores/useAdminStore';
import { useAdminOnDemandStore } from '../../stores/useAdminOnDemandStore';
import { usePlatformStore } from '../../stores/usePlatformStore';
import { adminAlertService } from '../../services/adminAlertService';
import { adminIncidentService } from '../../services/adminIncidentService';
import { adminTeamService, type TeamRole } from '../../services/adminTeamService';
import { adminSessionService } from '../../services/adminSessionService';
import { creditPackageService } from '../../services/creditPackageService';
import { requestAdminSubView } from '../../config/adminSections';
import { DataSourceBadge } from '../common/DataSourceBadge';
import { useDialogFocusTrap } from '../../hooks/useDialogFocusTrap';
import { toast } from '../../stores/useToastStore';
import type { CustomerRecord } from '../../types';
import type { IncidentSeverity } from '../../types/incidents';

/**
 * বাংলা মন্তব্য: Topology ট্যাবের ডায়াগনস্টিক ড্রয়ারের আদলে তৈরি সর্বজনীন স্লাইড-আউট
 * ইনস্পেক্টর ও অ্যাকশন ড্রয়ার। যেকোনো গ্রুপ হাব চার্ট, টেবিল রো বা কমান্ড প্যালেট থেকে
 * সরাসরি ডিটেইলস দেখা ও নিরাপদ ২-স্টেপ কনফার্মেশনসহ লাইভ অ্যাকশন নেওয়া যায়।
 */

interface AdminEntityInspectorDrawerProps {
  onNavigateTab: (tab: string) => void;
  onImpersonateCustomer?: (customer: CustomerRecord) => void;
}

const TONE_BANNER: Record<AdminInspectorTone, string> = {
  ok: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  warning: 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  critical: 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300',
  unknown:
    'border-[var(--theme-admin-border)] theme-admin-subtle text-slate-600 dark:text-slate-300',
};

const TONE_DOT: Record<AdminInspectorTone, string> = {
  ok: 'bg-emerald-500',
  warning: 'bg-amber-500',
  critical: 'bg-rose-500',
  unknown: 'bg-slate-400',
};

const TONE_METRIC_VALUE: Record<AdminInspectorTone, string> = {
  ok: 'text-emerald-700 dark:text-emerald-400',
  warning: 'text-amber-700 dark:text-amber-400',
  critical: 'text-rose-700 dark:text-rose-400',
  unknown: 'text-slate-900 dark:text-slate-100',
};

const ENTITY_LABEL: Record<string, string> = {
  service: 'Service Telemetry',
  'mcp-node': 'MCP Tower Service',
  'mcp-model': 'AI Model Registry',
  alert: 'Incident Alert',
  log: 'Event Log',
  customer: 'Customer Account',
  'team-member': 'Team RBAC Member',
  session: 'Active Sign-in Session',
  package: 'Credit Plan / Package',
  'provider-key': 'AI Provider Key',
  'llm-route': 'LLM Gateway Route',
  'queue-job': 'Task Queue Job',
  worker: 'Agent Swarm Worker',
  'security-event': 'Security Threat Event',
  hitl: 'HITL Safety Policy',
  deployment: 'Deployment & CI Run',
  'schema-table': 'Database Schema Table',
  backup: 'Database Snapshot',
  setting: 'Platform Setting',
  issue: 'Operational Issue',
};

const MiniSparkline: React.FC<{ values: number[]; tone: AdminInspectorTone }> = ({
  values,
  tone,
}) => {
  if (values.length < 2) return null;
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const span = Math.max(max - min, 1);
  const width = 320;
  const height = 40;
  const points = values
    .map((v, idx) => {
      const x = (idx / (values.length - 1)) * width;
      const y = height - 4 - ((v - min) / span) * (height - 8);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const stroke =
    tone === 'critical'
      ? '#f43f5e'
      : tone === 'warning'
        ? '#f59e0b'
        : tone === 'ok'
          ? '#10b981'
          : '#3b82f6';

  return (
    <div className="rounded-lg border theme-admin-subtle p-2.5">
      <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
        <span>Recent Trend</span>
        <span className="tabular-nums">
          min {min} · max {max}
        </span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-10 overflow-visible">
        <polyline
          fill="none"
          stroke={stroke}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={points}
        />
      </svg>
    </div>
  );
};

export const AdminEntityInspectorDrawer: React.FC<AdminEntityInspectorDrawerProps> = ({
  onNavigateTab,
  onImpersonateCustomer,
}) => {
  const entity = useAdminInspectorStore((s) => s.entity);
  const closeInspector = useAdminInspectorStore((s) => s.closeInspector);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{
    id: string;
    label: string;
    run: () => Promise<void> | void;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  // বাংলা মন্তব্য: ড্রয়ার পাল্টালে বা Esc চাপলে ইনলাইন কনফার্মেশন পরিষ্কার হয়ে ড্রয়ার বন্ধ হবে।
  useEffect(() => {
    setPendingConfirm(null);
    setBusyAction(null);
    setCopied(false);
  }, [entity?.id, entity?.entityType]);

  // #512 P1-37 phase 2 — window Escape listener বাদে shared focus trap:
  // Escape → closeInspector, backdrop Close-এ initial focus, Tab containment।
  const backdropCloseRef = React.useRef<HTMLButtonElement>(null);
  const dialogRef = useDialogFocusTrap<HTMLDivElement>({
    active: !!entity,
    onEscape: closeInspector,
    initialFocusRef: backdropCloseRef,
  });

  if (!entity) return null;

  const adminStore = useAdminStore.getState();
  const onDemandStore = useAdminOnDemandStore.getState();
  const platformStore = usePlatformStore.getState();
  const payload = entity.payload ?? {};

  const runAction = async (actionId: string, fn: () => Promise<void> | void) => {
    setBusyAction(actionId);
    try {
      await fn();
      setPendingConfirm(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusyAction(null);
    }
  };

  const askConfirm = (id: string, label: string, run: () => Promise<void> | void) => {
    setPendingConfirm({ id, label, run });
  };

  const handleOpenSource = (tabId?: string, subViewId?: string) => {
    const target = tabId || entity.sourceTab;
    if (!target) return;
    if (subViewId) requestAdminSubView(target, subViewId);
    onNavigateTab(target);
    closeInspector();
  };

  const handleCopyDiagnostic = () => {
    const text = [
      `${entity.title} (${entity.entityType}:${entity.id})`,
      `Status: ${entity.statusLabel}${entity.latencyLabel ? ` · ${entity.latencyLabel}` : ''}`,
      ...(entity.metrics ?? []).map((m) => `${m.label}: ${m.value}`),
      ...(entity.logs ?? []),
    ].join('\n');
    void navigator.clipboard?.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handlePromoteToIncident = async (
    service: string,
    severity: IncidentSeverity,
    sourceAlertId?: string
  ) => {
    await runAction('open-incident', async () => {
      const res = await adminIncidentService.create({
        title: entity.title,
        service,
        severity,
        description: entity.summary || entity.statusLabel,
        sourceAlertId: sourceAlertId ?? null,
      });
      toast.success('Incident opened', res.incident.title);
      onNavigateTab('incidents');
      closeInspector();
    });
  };

  const renderActions = () => {
    switch (entity.entityType) {
      case 'mcp-node':
      case 'service': {
        const serviceId = String(payload.serviceId || entity.id);
        return (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() =>
                  void runAction('probe', async () => {
                    await adminStore.probeCluster();
                    toast.success(`Probed ${entity.title}`);
                  })
                }
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold theme-btn-primary whitespace-nowrap cursor-pointer disabled:opacity-60"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${busyAction === 'probe' ? 'animate-spin' : ''}`}
                />
                <span>Probe Now</span>
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() =>
                  askConfirm('reboot', `Confirm reboot of ${entity.title}?`, async () => {
                    await adminStore.rebootService(serviceId);
                    toast.success(`Reboot signal sent to ${entity.title}`);
                  })
                }
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-rose-500/40 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 whitespace-nowrap cursor-pointer disabled:opacity-60"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reboot</span>
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() =>
                  void handlePromoteToIncident(
                    serviceId,
                    entity.status === 'critical'
                      ? 'critical'
                      : entity.status === 'warning'
                        ? 'high'
                        : 'medium',
                    `svc-${serviceId}`
                  )
                }
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-amber-500/40 text-xs font-semibold text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 whitespace-nowrap cursor-pointer disabled:opacity-60"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>Open Incident</span>
              </button>
              <button
                type="button"
                onClick={() => handleOpenSource(entity.sourceTab || 'mcp-tower')}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] text-xs font-medium whitespace-nowrap cursor-pointer"
              >
                <span>Service Console</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        );
      }

      case 'mcp-model':
        return (
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => handleOpenSource('mcp-tower', 'models')}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold theme-btn-primary cursor-pointer"
            >
              <span>Edit in AI Model Registry</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        );

      case 'alert': {
        const alertId = String(payload.alertId || entity.id);
        const alreadyAck = Boolean(payload.acknowledgedAt);
        return (
          <div className="space-y-2">
            {!alreadyAck && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() =>
                  void runAction('ack', async () => {
                    await adminAlertService.acknowledge(alertId);
                    await onDemandStore.ensureDomain('alerts', { force: true });
                    toast.success('Incident acknowledged');
                    closeInspector();
                  })
                }
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold theme-btn-primary cursor-pointer disabled:opacity-60"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Acknowledge Incident</span>
              </button>
            )}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() =>
                  void handlePromoteToIncident(
                    String(payload.area || 'alerts'),
                    entity.status === 'critical' ? 'critical' : 'high',
                    alertId
                  )
                }
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-amber-500/40 text-xs font-semibold text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 whitespace-nowrap cursor-pointer disabled:opacity-60"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>Track Incident</span>
              </button>
              <button
                type="button"
                onClick={() => handleOpenSource('alerts')}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] text-xs font-medium whitespace-nowrap cursor-pointer"
              >
                <span>Alerts Ops</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        );
      }

      case 'customer': {
        const customer = payload.customer as CustomerRecord | undefined;
        const isSuspended = customer?.status === 'suspended';
        return (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2">
              {customer && onImpersonateCustomer && (
                <button
                  type="button"
                  onClick={() => {
                    onImpersonateCustomer(customer);
                    closeInspector();
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold theme-btn-primary whitespace-nowrap cursor-pointer"
                >
                  <UserCheck className="w-3.5 h-3.5" />
                  <span>Impersonate</span>
                </button>
              )}
              {customer && (
                <button
                  type="button"
                  onClick={() =>
                    askConfirm(
                      'cust-status',
                      isSuspended
                        ? `Reactivate ${customer.name}?`
                        : `Suspend ${customer.name} immediately?`,
                      () => {
                        adminStore.updateCustomer(customer.id, {
                          status: isSuspended ? 'active' : 'suspended',
                        });
                        toast.success(
                          isSuspended
                            ? `Reactivated ${customer.name}`
                            : `Suspended ${customer.name}`
                        );
                        closeInspector();
                      }
                    )
                  }
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-rose-500/40 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 whitespace-nowrap cursor-pointer"
                >
                  <ShieldBan className="w-3.5 h-3.5" />
                  <span>{isSuspended ? 'Reactivate' : 'Suspend'}</span>
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => handleOpenSource('customers')}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] text-xs font-medium cursor-pointer"
            >
              <span>Open Customer Ledger</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      }

      case 'team-member': {
        const memberId = String(payload.memberId || entity.id);
        const currentRole = (payload.role as TeamRole) || 'user';
        const isSuspended = payload.status === 'suspended';
        const isLocked = Boolean(payload.isOwner || payload.isSelf);
        const nextRole: TeamRole = currentRole === 'admin' ? 'user' : 'admin';
        return (
          <div className="space-y-2">
            {!isLocked && (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() =>
                    askConfirm(
                      'role',
                      `Change role of ${entity.title} to ${nextRole}?`,
                      async () => {
                        await adminTeamService.setRole(memberId, nextRole);
                        await onDemandStore.ensureDomain('team', { force: true });
                        toast.success(`Role updated to ${nextRole}`);
                        closeInspector();
                      }
                    )
                  }
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold theme-btn-primary whitespace-nowrap cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Make {nextRole}</span>
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() =>
                    askConfirm(
                      'suspend-member',
                      isSuspended ? `Unsuspend ${entity.title}?` : `Suspend ${entity.title}?`,
                      async () => {
                        await adminTeamService.setSuspended(memberId, !isSuspended);
                        await onDemandStore.ensureDomain('team', { force: true });
                        toast.success(isSuspended ? 'Member unsuspended' : 'Member suspended');
                        closeInspector();
                      }
                    )
                  }
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-rose-500/40 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 whitespace-nowrap cursor-pointer"
                >
                  <ShieldBan className="w-3.5 h-3.5" />
                  <span>{isSuspended ? 'Unsuspend' : 'Suspend'}</span>
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={() => handleOpenSource('team-access')}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] text-xs font-medium cursor-pointer"
            >
              <span>Open Team & RBAC</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      }

      case 'session': {
        const userId = String(payload.userId || '');
        const sessionId = payload.sessionId ? String(payload.sessionId) : undefined;
        return (
          <div className="space-y-2">
            {userId && !payload.isSelf && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() =>
                  askConfirm(
                    'revoke-session',
                    `Revoke active session for ${entity.title}?`,
                    async () => {
                      await adminSessionService.revoke(userId, sessionId);
                      await onDemandStore.ensureDomain('sessions', { force: true });
                      toast.success('Session revoked');
                      closeInspector();
                    }
                  )
                }
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-rose-500/40 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
              >
                <ShieldBan className="w-3.5 h-3.5" />
                <span>Revoke Session</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => handleOpenSource('sessions')}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] text-xs font-medium cursor-pointer"
            >
              <span>Open Active Sessions</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      }

      case 'package': {
        const pkgId = String(payload.packageId || entity.id);
        const active = Boolean(payload.active);
        return (
          <div className="space-y-2">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() =>
                void runAction('pkg-toggle', async () => {
                  await creditPackageService.update(pkgId, { active: !active });
                  await onDemandStore.ensureDomain('packages', { force: true });
                  toast.success(active ? 'Package hidden from checkout' : 'Package activated');
                  closeInspector();
                })
              }
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold theme-btn-primary cursor-pointer"
            >
              <span>{active ? 'Hide Package' : 'Activate Package'}</span>
            </button>
            <button
              type="button"
              onClick={() => handleOpenSource('packages')}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] text-xs font-medium cursor-pointer"
            >
              <span>Open Plans & Packages</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      }

      case 'llm-route': {
        const routeId = String(payload.routeId || entity.id);
        const autoFailover = Boolean(payload.autoFailoverActive);
        return (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  adminStore.toggleFailover(routeId);
                  toast.success(autoFailover ? 'Failover disabled' : 'Auto-failover enabled');
                  closeInspector();
                }}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold theme-btn-primary whitespace-nowrap cursor-pointer"
              >
                <span>{autoFailover ? 'Disable Failover' : 'Enable Failover'}</span>
              </button>
              <button
                type="button"
                onClick={() => handleOpenSource('llm-gateway', 'matrix')}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] text-xs font-medium whitespace-nowrap cursor-pointer"
              >
                <span>Model Matrix</span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => handleOpenSource('llm-gateway', 'routes')}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] text-xs font-medium cursor-pointer"
            >
              <span>Open Routing & Pricing</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      }

      case 'queue-job': {
        const jobId = String(payload.jobId || entity.id);
        return (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  adminStore.retryQueueJob(jobId);
                  toast.success(`Retried job ${jobId}`);
                  closeInspector();
                }}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold theme-btn-primary whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Retry Job</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  adminStore.retryAllDlq();
                  toast.success('Requeued failed DLQ jobs');
                  closeInspector();
                }}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] text-xs font-medium whitespace-nowrap cursor-pointer"
              >
                <span>Retry All DLQ</span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => handleOpenSource('task-queue')}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] text-xs font-medium cursor-pointer"
            >
              <span>Open Task Queue</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      }

      case 'worker': {
        const workerId = String(payload.workerId || entity.id);
        const isPaused = payload.status === 'paused';
        return (
          <div className="space-y-2">
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => {
                  adminStore.toggleSwarmWorker(workerId);
                  toast.success(isPaused ? 'Worker resumed' : 'Worker paused');
                  closeInspector();
                }}
                className="inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-lg text-xs font-semibold theme-btn-primary whitespace-nowrap cursor-pointer"
              >
                {isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                <span>{isPaused ? 'Resume' : 'Pause'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  adminStore.scaleWorker(workerId, 1);
                  toast.success('Concurrency increased (+1)');
                }}
                className="inline-flex items-center justify-center px-2.5 py-2 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] text-xs font-mono font-semibold whitespace-nowrap cursor-pointer"
              >
                +1 Slot
              </button>
              <button
                type="button"
                onClick={() => {
                  adminStore.scaleWorker(workerId, -1);
                  toast.success('Concurrency decreased (-1)');
                }}
                className="inline-flex items-center justify-center px-2.5 py-2 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] text-xs font-mono font-semibold whitespace-nowrap cursor-pointer"
              >
                -1 Slot
              </button>
            </div>
            <button
              type="button"
              onClick={() => handleOpenSource('agent-swarm')}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] text-xs font-medium cursor-pointer"
            >
              <span>Open Agent Workers</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      }

      case 'security-event': {
        const sourceIp = String(payload.sourceIp || '');
        const alreadyBlocked = adminStore.blockedIps.some((b) => b.ip === sourceIp);
        return (
          <div className="space-y-2">
            {sourceIp && (
              <button
                type="button"
                onClick={() =>
                  askConfirm(
                    'ip-action',
                    alreadyBlocked
                      ? `Unblock IP ${sourceIp}?`
                      : `Block IP ${sourceIp} in firewall?`,
                    () => {
                      if (alreadyBlocked) {
                        adminStore.removeBlockedIp(sourceIp);
                        toast.success(`Unblocked ${sourceIp}`);
                      } else {
                        adminStore.addBlockedIp(
                          sourceIp,
                          `Blocked from inspector: ${entity.title}`
                        );
                        toast.success(`Blocked ${sourceIp}`);
                      }
                      closeInspector();
                    }
                  )
                }
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-rose-500/40 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
              >
                <ShieldBan className="w-3.5 h-3.5" />
                <span>{alreadyBlocked ? `Unblock ${sourceIp}` : `Block IP ${sourceIp}`}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => handleOpenSource('security')}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] text-xs font-medium cursor-pointer"
            >
              <span>Open Security & Firewall</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      }

      case 'schema-table':
        return (
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => {
                adminStore.runParitySync();
                toast.success('Schema parity sync requested');
                closeInspector();
              }}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold theme-btn-primary cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Run Parity Sync</span>
            </button>
            <button
              type="button"
              onClick={() => handleOpenSource('schema-parity')}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] text-xs font-medium cursor-pointer"
            >
              <span>Open Schema Parity Matrix</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        );

      case 'backup':
        return (
          <div className="space-y-2">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() =>
                void runAction('backup-refresh', async () => {
                  await onDemandStore.ensureDomain('backups', { force: true });
                  toast.success('Backup status refreshed');
                })
              }
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold theme-btn-primary cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${busyAction === 'backup-refresh' ? 'animate-spin' : ''}`}
              />
              <span>Refresh Backup Status</span>
            </button>
            <button
              type="button"
              onClick={() => handleOpenSource('backups')}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] text-xs font-medium cursor-pointer"
            >
              <span>Open Backups Console</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        );

      case 'setting': {
        const isMaint = entity.id === 'maintenanceMode';
        const currentVal = Boolean(platformStore.config.maintenanceMode);
        return (
          <div className="space-y-2">
            {isMaint && (
              <button
                type="button"
                onClick={() =>
                  askConfirm(
                    'maint',
                    currentVal
                      ? 'Turn OFF platform maintenance lock?'
                      : 'Enable maintenance lock for non-admin users?',
                    async () => {
                      await platformStore.updateConfig({ maintenanceMode: !currentVal });
                      toast.success(
                        currentVal ? 'Maintenance lock disabled' : 'Maintenance lock enabled'
                      );
                      closeInspector();
                    }
                  )
                }
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-amber-500/40 text-xs font-semibold text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 cursor-pointer"
              >
                <span>{currentVal ? 'Disable Maintenance Lock' : 'Enable Maintenance Lock'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => handleOpenSource('platform-settings')}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] text-xs font-medium cursor-pointer"
            >
              <span>Open Platform Settings</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      }

      case 'issue': {
        const area = String(entity.subtitle?.split(' · ')[0] || 'platform');
        return (
          <div className="space-y-2">
            <button
              type="button"
              disabled={busyAction !== null}
              data-testid="inspector-open-incident-btn"
              onClick={() =>
                void handlePromoteToIncident(
                  area,
                  entity.status === 'critical' ? 'critical' : 'high',
                  entity.id
                )
              }
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold theme-btn-primary cursor-pointer disabled:opacity-60"
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>Track as Incident</span>
            </button>
            {entity.sourceTab && (
              <button
                type="button"
                onClick={() => handleOpenSource(entity.sourceTab)}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] text-xs font-medium cursor-pointer"
              >
                <span>Open Target View</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        );
      }

      default:
        return (
          <div className="space-y-2">
            {entity.sourceTab && (
              <button
                type="button"
                onClick={() => handleOpenSource(entity.sourceTab)}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold theme-btn-primary cursor-pointer"
              >
                <span>Open Full View</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        );
    }
  };

  return (
    <div
      ref={dialogRef}
      data-testid="admin-entity-inspector-drawer"
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label={`${entity.title} details and actions`}
    >
      {/* Subtle backdrop */}
      <button
        ref={backdropCloseRef}
        type="button"
        aria-label="Close details drawer"
        onClick={closeInspector}
        className="flex-1 bg-slate-950/35 dark:bg-slate-950/55 backdrop-blur-[1px] cursor-default"
      />

      {/* Slide-out panel modeled after Topology drawer with full 11-theme token parity */}
      <aside className="w-full max-w-[400px] sm:w-[400px] h-full theme-ink-scope theme-admin-card border-l border-[var(--theme-admin-border)] flex flex-col justify-between shadow-2xl">
        {/* Top Scrollable Detail Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
          {/* Header */}
          <div className="flex items-start justify-between gap-3 pb-3 border-b border-[var(--theme-admin-border)]">
            <div className="min-w-0">
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {ENTITY_LABEL[entity.entityType] || 'Entity Inspector'}
              </div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white truncate mt-0.5">
                {entity.title}
              </h2>
              {entity.subtitle && (
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate mt-0.5">
                  {entity.subtitle}
                </p>
              )}
            </div>
            <button
              type="button"
              data-testid="inspector-close-btn"
              onClick={closeInspector}
              aria-label="Close inspector"
              className="p-1.5 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Live Status & Latency Banner + DataSourceBadge */}
          <div
            className={`p-3 rounded-xl border flex items-center justify-between gap-3 ${TONE_BANNER[entity.status]}`}
          >
            <div className="min-w-0">
              <span className="text-[10px] font-mono uppercase tracking-wider block opacity-75">
                Live State
              </span>
              <span className="text-sm font-bold inline-flex items-center gap-2 mt-0.5">
                <span className={`w-2 h-2 rounded-full shrink-0 ${TONE_DOT[entity.status]}`} />
                <span className="truncate">{entity.statusLabel}</span>
              </span>
            </div>
            <div className="flex flex-col items-end gap-1 shrink-0">
              {entity.latencyLabel && (
                <span className="font-mono text-xs font-semibold tabular-nums">
                  {entity.latencyLabel}
                </span>
              )}
              {entity.sourceKind && (
                <DataSourceBadge
                  source={entity.sourceKind}
                  reason={entity.sourceReason || 'Live admin store telemetry'}
                  ageMs={entity.sourceAgeMs ?? undefined}
                />
              )}
            </div>
          </div>

          {/* Summary / Role Description */}
          {entity.summary && (
            <div className="space-y-1">
              <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Summary
              </span>
              <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                {entity.summary}
              </p>
            </div>
          )}

          {/* 2-Column Tabular Metrics Grid */}
          {entity.metrics && entity.metrics.length > 0 && (
            <div className="grid grid-cols-2 gap-2">
              {entity.metrics.map((m) => (
                <div key={m.label} className="p-2.5 rounded-lg border theme-admin-subtle min-w-0">
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 block truncate">
                    {m.label}
                  </span>
                  <span
                    className={`font-mono text-xs font-semibold tabular-nums block truncate mt-0.5 ${
                      m.tone ? TONE_METRIC_VALUE[m.tone] : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {m.value}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Sparkline if provided */}
          {entity.sparkline && entity.sparkline.length > 1 && (
            <MiniSparkline values={entity.sparkline} tone={entity.status} />
          )}

          {/* Blast Radius / Risk Note */}
          {entity.blastRadius && (
            <div className="space-y-1">
              <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Impact / Blast Radius
              </span>
              <p className="text-[11px] text-amber-700 dark:text-amber-300 p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/5 leading-relaxed">
                {entity.blastRadius}
              </p>
            </div>
          )}

          {/* Diagnostics & Recent Logs */}
          {entity.logs && entity.logs.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Recent Diagnostics
                </span>
                <button
                  type="button"
                  onClick={handleCopyDiagnostic}
                  className="inline-flex items-center gap-1 text-[10px] font-mono text-slate-500 hover:text-[var(--theme-accent)] cursor-pointer"
                >
                  {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <div className="rounded-lg border theme-admin-subtle p-2.5 font-mono text-[11px] text-slate-700 dark:text-slate-300 space-y-1 max-h-40 overflow-y-auto">
                {entity.logs.slice(0, 8).map((line, i) => (
                  <div key={`${i}-${line.slice(0, 16)}`} className="break-all leading-snug">
                    {line}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Pinned Bottom Action Footer */}
        <div className="shrink-0 p-4 border-t border-[var(--theme-admin-border)] space-y-2.5">
          {pendingConfirm ? (
            <div
              data-testid="inspector-confirm-box"
              className="p-3 rounded-xl border border-amber-500/45 bg-amber-500/10 space-y-2.5"
            >
              <div className="flex items-start gap-2 text-xs text-amber-800 dark:text-amber-200">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="font-medium leading-snug">{pendingConfirm.label}</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setPendingConfirm(null)}
                  className="px-3 py-1.5 rounded-lg border theme-admin-subtle text-xs font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void runAction(pendingConfirm.id, pendingConfirm.run)}
                  className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  {busyAction ? 'Running…' : 'Confirm'}
                </button>
              </div>
            </div>
          ) : (
            renderActions()
          )}
          <div className="text-[10px] text-slate-500 dark:text-slate-400 text-center font-mono">
            Esc to close · Live Control Plane Action Drawer
          </div>
        </div>
      </aside>
    </div>
  );
};

export default AdminEntityInspectorDrawer;
