import React from 'react';
import {
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Lock,
  Play,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldAlert,
  Sliders,
  Trash2,
} from 'lucide-react';
import type { GraphNodeItem } from '../adminGraphTypes';
import { adminAlertService } from '../../../../services/adminAlertService';
import { adminIncidentService } from '../../../../services/adminIncidentService';
import { adminSessionService } from '../../../../services/adminSessionService';
import { adminTeamService } from '../../../../services/adminTeamService';
import { creditPackageService } from '../../../../services/creditPackageService';
import type { AdminStepUpMethod, AdminStepUpSession } from '../../../../types/controlCenter';
import type { TopologyActionDefinition } from '../../../../shared/topologyActions';
import type { OnDemandDomain } from '../../../../stores/useAdminOnDemandStore';
import type { CustomerRecord } from '../../../../types';
import type { AdminIncident } from '../../../../types/incidents';

export interface GraphNodeActionsProps {
  node: GraphNodeItem;
  busyAction: string | null;
  confirmKey: string | null;
  setConfirmKey: React.Dispatch<React.SetStateAction<string | null>>;
  runAction: (key: string, fn: () => Promise<string>) => Promise<void>;
  probeCluster: () => void | Promise<unknown>;
  rebootService: (id: string) => void | Promise<unknown>;
  toggleSwarmWorker: (id: string) => void | Promise<unknown>;
  scaleWorker: (id: string, delta: number) => void | Promise<unknown>;
  retryQueueJob: (id: string) => void | Promise<unknown>;
  retryAllDlq: () => void | Promise<unknown>;
  runParitySync: () => void | Promise<unknown>;
  toggleFailover: (id: string) => void | Promise<unknown>;
  addBlockedIp: (ip: string, reason: string) => void | Promise<unknown>;
  removeBlockedIp: (ip: string) => void | Promise<unknown>;
  blockedIps: Array<{ ip: string }>;
  updateCustomer: (id: string, patch: Partial<CustomerRecord>) => void | Promise<unknown>;
  ensureDomain: (domain: OnDemandDomain, options?: { force?: boolean }) => Promise<void>;
  platformConfig: { maintenanceMode?: boolean };
  updatePlatformConfig: (patch: { maintenanceMode?: boolean }) => void;
  topologyActions: TopologyActionDefinition[];
  stepUpSession: AdminStepUpSession | null;
  stepUpOpen: boolean;
  setStepUpOpen: React.Dispatch<React.SetStateAction<boolean>>;
  stepUpMethod: AdminStepUpMethod;
  setStepUpMethod: React.Dispatch<React.SetStateAction<AdminStepUpMethod>>;
  stepUpCode: string;
  setStepUpCode: React.Dispatch<React.SetStateAction<string>>;
  stepUpBusy: boolean;
  handleVerifyStepUp: (e: React.FormEvent) => Promise<void>;
  handleExecuteTopologyAction: (action: TopologyActionDefinition) => Promise<void>;
  onNavigateTab?: (tabId: string) => void;
  onRefreshAll: () => Promise<void> | void;
}

export const GraphNodeActions: React.FC<GraphNodeActionsProps> = ({
  node,
  busyAction,
  confirmKey,
  setConfirmKey,
  runAction,
  probeCluster,
  rebootService,
  toggleSwarmWorker,
  scaleWorker,
  retryQueueJob,
  retryAllDlq,
  runParitySync,
  toggleFailover,
  addBlockedIp,
  removeBlockedIp,
  blockedIps,
  updateCustomer,
  ensureDomain,
  platformConfig,
  updatePlatformConfig,
  topologyActions,
  stepUpSession,
  stepUpOpen,
  setStepUpOpen,
  stepUpMethod,
  setStepUpMethod,
  stepUpCode,
  setStepUpCode,
  stepUpBusy,
  handleVerifyStepUp,
  handleExecuteTopologyAction,
  onNavigateTab,
  onRefreshAll,
}) => {
  const payload = node.payload ?? {};
  const buttons: React.ReactNode[] = [];

  // 1. Service / MCP Node actions
  if (node.entityType === 'mcp-node' || node.entityType === 'service') {
    const svcId = typeof payload.serviceId === 'string' ? payload.serviceId : null;
    buttons.push(
      <button
        key="probe-cluster"
        type="button"
        disabled={busyAction !== null}
        onClick={() =>
          void runAction('probe', async () => {
            await probeCluster();
            await onRefreshAll();
            return 'Live health probe finished';
          })
        }
        className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold bg-sky-600 hover:bg-sky-500 text-white disabled:opacity-50"
      >
        <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'probe' ? 'animate-spin' : ''}`} />
        Run Live Health Probe
      </button>
    );
    if (svcId) {
      buttons.push(
        confirmKey === 'reboot' ? (
          <div
            key="reboot-confirm"
            className="p-2.5 rounded-lg border border-red-500/40 bg-red-500/10 space-y-2"
          >
            <p className="text-[11px] text-red-700 dark:text-red-300 font-medium">
              Confirm reboot of <span className="font-mono">{node.title}</span>?
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() =>
                  void runAction('reboot', async () => {
                    await rebootService(svcId);
                    return `Reboot triggered for ${node.title}`;
                  })
                }
                className="flex-1 px-2.5 py-1.5 rounded bg-red-600 hover:bg-red-500 text-white text-xs font-semibold"
              >
                Confirm Reboot
              </button>
              <button
                type="button"
                onClick={() => setConfirmKey(null)}
                className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 text-xs"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button
            key="reboot"
            type="button"
            onClick={() => setConfirmKey('reboot')}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-medium border border-red-500/40 text-red-700 dark:text-red-300 hover:bg-red-500/10"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reboot Service
          </button>
        )
      );
    }
  }

  // 2. Swarm Worker actions
  if (node.entityType === 'worker' && typeof payload.workerId === 'string') {
    const workerId = payload.workerId;
    const isPaused = payload.status === 'paused';
    buttons.push(
      <div key="worker-controls" className="grid grid-cols-3 gap-2">
        <button
          type="button"
          disabled={busyAction !== null}
          onClick={() =>
            void runAction('toggle-worker', async () => {
              await toggleSwarmWorker(workerId);
              return isPaused ? `Resumed ${node.title}` : `Paused ${node.title}`;
            })
          }
          className="col-span-3 inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold bg-violet-600 hover:bg-violet-500 text-white"
        >
          <Play className="w-3.5 h-3.5" />
          {isPaused ? 'Resume Worker' : 'Pause Worker'}
        </button>
        <button
          type="button"
          disabled={busyAction !== null}
          onClick={() =>
            void runAction('scale-up', async () => {
              await scaleWorker(workerId, 1);
              return `Scaled ${node.title} +1 slot`;
            })
          }
          className="col-span-1 px-2 py-1.5 rounded-lg text-xs font-mono border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          +1 Slot
        </button>
        <button
          type="button"
          disabled={busyAction !== null}
          onClick={() =>
            void runAction('scale-down', async () => {
              await scaleWorker(workerId, -1);
              return `Scaled ${node.title} -1 slot`;
            })
          }
          className="col-span-2 px-2 py-1.5 rounded-lg text-xs font-mono border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          -1 Slot
        </button>
      </div>
    );
  }

  // 3. Task Queue / DLQ actions
  if (node.entityType === 'queue-job') {
    const jobId = typeof payload.jobId === 'string' ? payload.jobId : null;
    if (jobId) {
      buttons.push(
        <button
          key="retry-job"
          type="button"
          disabled={busyAction !== null}
          onClick={() =>
            void runAction('retry-job', async () => {
              await retryQueueJob(jobId);
              return `Re-queued job ${jobId}`;
            })
          }
          className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Retry This Job
        </button>
      );
    }
    buttons.push(
      <button
        key="retry-all-dlq"
        type="button"
        disabled={busyAction !== null}
        onClick={() =>
          void runAction('retry-dlq', async () => {
            await retryAllDlq();
            return 'Re-queued all DLQ failed jobs';
          })
        }
        className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-medium border border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10"
      >
        <RefreshCw className="w-3.5 h-3.5" />
        Retry All Failed DLQ Jobs
      </button>
    );
  }

  // 4. LLM Route actions
  if (node.entityType === 'llm-route' && typeof payload.routeId === 'string') {
    const routeId = payload.routeId;
    const failoverOn = Boolean(payload.autoFailoverActive);
    buttons.push(
      <button
        key="toggle-failover"
        type="button"
        disabled={busyAction !== null}
        onClick={() =>
          void runAction('failover', async () => {
            await toggleFailover(routeId);
            return failoverOn ? 'Auto-failover disabled' : 'Auto-failover enabled';
          })
        }
        className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold bg-teal-600 hover:bg-teal-500 text-white"
      >
        <Sliders className="w-3.5 h-3.5" />
        {failoverOn ? 'Disable Auto-Failover' : 'Enable Auto-Failover'}
      </button>
    );
  }

  // 5. Security / WAF IP Block / Unblock
  if (node.entityType === 'security-event' && typeof payload.sourceIp === 'string') {
    const ip = payload.sourceIp;
    const isBlocked = blockedIps.some((b) => b.ip === ip);
    buttons.push(
      confirmKey === 'waf-ip' ? (
        <div
          key="waf-confirm"
          className="p-2.5 rounded-lg border border-red-500/40 bg-red-500/10 space-y-2"
        >
          <p className="text-[11px] text-red-700 dark:text-red-300">
            {isBlocked ? `Remove ${ip} from WAF blocklist?` : `Block IP ${ip} across WAF?`}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() =>
                void runAction('waf-ip', async () => {
                  if (isBlocked) {
                    await removeBlockedIp(ip);
                    return `Unblocked ${ip}`;
                  }
                  await addBlockedIp(ip, `Blocked from Graph Inspector (${node.title})`);
                  return `Blocked ${ip}`;
                })
              }
              className="flex-1 px-2.5 py-1.5 rounded bg-red-600 text-white text-xs font-semibold"
            >
              Confirm
            </button>
            <button
              type="button"
              onClick={() => setConfirmKey(null)}
              className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 text-xs"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button
          key="waf-ip-btn"
          type="button"
          onClick={() => setConfirmKey('waf-ip')}
          className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold bg-red-600 hover:bg-red-500 text-white"
        >
          <Shield className="w-3.5 h-3.5" />
          {isBlocked ? `Unblock IP ${ip}` : `Block IP ${ip}`}
        </button>
      )
    );
  }

  // 6. Schema Table Parity Sync
  if (node.entityType === 'schema-table') {
    buttons.push(
      <button
        key="parity-sync"
        type="button"
        disabled={busyAction !== null}
        onClick={() =>
          void runAction('parity', async () => {
            await runParitySync();
            return 'Schema parity sync triggered';
          })
        }
        className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white"
      >
        <RefreshCw className="w-3.5 h-3.5" />
        Run Schema Parity Sync
      </button>
    );
  }

  const renderAmberConfirmBox = (
    keyId: string,
    promptText: string,
    onConfirm: () => Promise<string>
  ) => (
    <div
      key={`${keyId}-confirm`}
      className="p-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 space-y-2"
    >
      <p className="text-[11px] text-amber-800 dark:text-amber-200">{promptText}</p>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={busyAction !== null}
          onClick={() => void runAction(keyId, onConfirm)}
          className="flex-1 px-2.5 py-1.5 rounded bg-amber-600 text-white text-xs font-semibold"
        >
          Confirm
        </button>
        <button
          type="button"
          onClick={() => setConfirmKey(null)}
          className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 text-xs"
        >
          Cancel
        </button>
      </div>
    </div>
  );

  // 7. Customer actions
  if (node.entityType === 'customer' && payload.customer) {
    const cust = payload.customer as CustomerRecord;
    const isSuspended = cust.status === 'suspended';
    buttons.push(
      confirmKey === 'cust-toggle' ? (
        renderAmberConfirmBox(
          'cust-toggle',
          isSuspended ? `Reactivate ${cust.email}?` : `Suspend ${cust.email}?`,
          async () => {
            await updateCustomer(cust.id, { status: isSuspended ? 'active' : 'suspended' });
            return isSuspended ? 'Customer reactivated' : 'Customer suspended';
          }
        )
      ) : (
        <button
          key="cust-btn"
          type="button"
          onClick={() => setConfirmKey('cust-toggle')}
          className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-medium border border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10"
        >
          <ShieldAlert className="w-3.5 h-3.5" />
          {isSuspended ? 'Reactivate Account' : 'Suspend Account'}
        </button>
      )
    );
  }

  // 8. Team RBAC actions
  if (node.entityType === 'team-member' && typeof payload.memberId === 'string') {
    const memberId = payload.memberId;
    const isOwner = Boolean(payload.isOwner);
    const isSelf = Boolean(payload.isSelf);
    const isAdmin = payload.role === 'admin';
    const isSuspended = payload.status === 'suspended';
    if (!isOwner && !isSelf) {
      buttons.push(
        <div key="team-btns" className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() =>
              void runAction('team-role', async () => {
                await adminTeamService.setRole(memberId, isAdmin ? 'user' : 'admin');
                await ensureDomain('team', { force: true });
                return isAdmin ? 'Demoted to user' : 'Promoted to admin';
              })
            }
            className="px-2.5 py-2 rounded-lg text-xs font-medium border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            {isAdmin ? 'Demote → User' : 'Promote → Admin'}
          </button>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() =>
              void runAction('team-susp', async () => {
                await adminTeamService.setSuspended(memberId, !isSuspended);
                await ensureDomain('team', { force: true });
                return isSuspended ? 'Member unsuspended' : 'Member suspended';
              })
            }
            className="px-2.5 py-2 rounded-lg text-xs font-medium border border-red-500/40 text-red-700 dark:text-red-300 hover:bg-red-500/10"
          >
            {isSuspended ? 'Unsuspend' : 'Suspend'}
          </button>
        </div>
      );
    }
  }

  // 9. Session revoke
  if (node.entityType === 'session' && typeof payload.userId === 'string' && !payload.isSelf) {
    const userId = payload.userId;
    const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId : undefined;
    buttons.push(
      confirmKey === 'revoke-sess' ? (
        <div
          key="sess-confirm"
          className="p-2.5 rounded-lg border border-red-500/40 bg-red-500/10 space-y-2"
        >
          <p className="text-[11px] text-red-700 dark:text-red-300">
            Sign out this active session immediately?
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() =>
                void runAction('revoke-sess', async () => {
                  await adminSessionService.revoke(userId, sessionId);
                  await ensureDomain('sessions', { force: true });
                  return 'Session revoked';
                })
              }
              className="flex-1 px-2.5 py-1.5 rounded bg-red-600 text-white text-xs font-semibold"
            >
              Revoke Session
            </button>
            <button
              type="button"
              onClick={() => setConfirmKey(null)}
              className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 text-xs"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button
          key="sess-btn"
          type="button"
          onClick={() => setConfirmKey('revoke-sess')}
          className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold bg-red-600 hover:bg-red-500 text-white"
        >
          <Trash2 className="w-3.5 h-3.5" />
          Revoke Active Session
        </button>
      )
    );
  }

  // 10. Package visibility toggle
  if (node.entityType === 'package' && typeof payload.packageId === 'string') {
    const pkgId = payload.packageId;
    const active = Boolean(payload.active);
    buttons.push(
      <button
        key="pkg-toggle"
        type="button"
        disabled={busyAction !== null}
        onClick={() =>
          void runAction('pkg-toggle', async () => {
            await creditPackageService.update(pkgId, { active: !active });
            await ensureDomain('packages', { force: true });
            return active ? 'Package hidden from checkout' : 'Package activated';
          })
        }
        className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold bg-sky-600 hover:bg-sky-500 text-white"
      >
        <Sliders className="w-3.5 h-3.5" />
        {active ? 'Hide From Checkout' : 'Activate Package'}
      </button>
    );
  }

  // 11. Alert acknowledge & promote
  if (node.entityType === 'alert' && typeof payload.alertId === 'string') {
    const alertId = payload.alertId;
    const acked = Boolean(payload.acknowledgedAt);
    if (!acked) {
      buttons.push(
        <button
          key="ack-alert"
          type="button"
          disabled={busyAction !== null}
          onClick={() =>
            void runAction('ack-alert', async () => {
              await adminAlertService.acknowledge(alertId);
              await ensureDomain('alerts', { force: true });
              return 'Alert acknowledged';
            })
          }
          className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white"
        >
          <CheckCircle2 className="w-3.5 h-3.5" />
          Acknowledge Alert
        </button>
      );
    }
    buttons.push(
      <button
        key="promote-alert"
        type="button"
        disabled={busyAction !== null}
        onClick={() =>
          void runAction('promote-alert', async () => {
            await adminIncidentService.create({
              title: node.title,
              description: node.summaryLine,
              severity: node.status === 'error' ? 'critical' : 'high',
              service: 'platform',
              sourceAlertId: alertId,
            });
            await onRefreshAll();
            return 'Promoted to tracked Incident';
          })
        }
        className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-medium border border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10"
      >
        <ShieldAlert className="w-3.5 h-3.5" />
        Promote to Incident
      </button>
    );
  }

  // 12. Incident lifecycle progression
  if (node.entityType === 'issue' && payload.incident) {
    const inc = payload.incident as AdminIncident;
    const nextStage =
      inc.status === 'open'
        ? 'acknowledged'
        : inc.status === 'acknowledged'
          ? 'mitigated'
          : 'resolved';
    buttons.push(
      <button
        key="inc-advance"
        type="button"
        disabled={busyAction !== null}
        onClick={() =>
          void runAction('inc-advance', async () => {
            await adminIncidentService.update(inc.id, { status: nextStage });
            await onRefreshAll();
            return `Incident marked ${nextStage}`;
          })
        }
        className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white"
      >
        <CheckCircle2 className="w-3.5 h-3.5" />
        Mark Incident {nextStage}
      </button>
    );
  }

  // 13. Platform Maintenance Lock toggle
  if (node.entityType === 'setting' && node.id === 'maintenanceMode') {
    const locked = Boolean(platformConfig.maintenanceMode);
    buttons.push(
      confirmKey === 'maint' ? (
        renderAmberConfirmBox(
          'maint',
          locked
            ? 'Disable Maintenance Lock and re-open public access?'
            : 'Enable Maintenance Lock? Non-admin users will see maintenance notice.',
          async () => {
            await updatePlatformConfig({ maintenanceMode: !locked });
            return locked ? 'Maintenance lock disabled' : 'Maintenance lock enabled';
          }
        )
      ) : (
        <button
          key="maint-btn"
          type="button"
          onClick={() => setConfirmKey('maint')}
          className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold bg-amber-600 hover:bg-amber-500 text-white"
        >
          <Lock className="w-3.5 h-3.5" />
          {locked ? 'Disable Maintenance Lock' : 'Enable Maintenance Lock'}
        </button>
      )
    );
  }

  // 14. Audited Control-Plane Topology Actions (with TOTP/Passkey Step-Up)
  if (topologyActions.length > 0) {
    buttons.push(
      <div
        key="topology-actions"
        className="pt-2 mt-2 border-t border-slate-200 dark:border-slate-800 space-y-2"
      >
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Control-Plane Topology Actions
          </span>
          {stepUpSession ? (
            <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400">
              Step-Up OK
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setStepUpOpen((v) => !v)}
              className="text-[10px] font-mono text-sky-600 dark:text-sky-400 hover:underline inline-flex items-center gap-1"
            >
              <KeyRound className="w-3 h-3" />
              Verify Step-Up
            </button>
          )}
        </div>

        {stepUpOpen && !stepUpSession && (
          <form
            onSubmit={handleVerifyStepUp}
            className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2"
          >
            <div className="flex gap-1.5">
              {(['totp', 'passkey'] as AdminStepUpMethod[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setStepUpMethod(m)}
                  className={`flex-1 py-1 rounded text-[10px] font-mono uppercase border ${
                    stepUpMethod === m
                      ? 'bg-sky-500/15 border-sky-500 text-sky-600 dark:text-sky-300'
                      : 'border-slate-300 dark:border-slate-700 text-slate-500'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
            <div className="flex gap-1.5">
              <input
                type="password"
                value={stepUpCode}
                onChange={(e) => setStepUpCode(e.target.value)}
                placeholder="Enter verification code"
                className="flex-1 px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <button
                type="submit"
                disabled={stepUpBusy || !stepUpCode.trim()}
                className="px-2.5 py-1 rounded text-xs font-semibold bg-sky-600 text-white disabled:opacity-50"
              >
                {stepUpBusy ? '…' : 'Verify'}
              </button>
            </div>
          </form>
        )}

        <div className="space-y-1.5">
          {topologyActions.slice(0, 4).map((act) => (
            <button
              key={act.id}
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleExecuteTopologyAction(act)}
              className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/80 text-left transition-colors disabled:opacity-50"
            >
              <span className="font-medium text-slate-800 dark:text-slate-200">{act.label}</span>
              <span className="text-[10px] font-mono uppercase text-slate-500">
                {act.requiresStepUp && !stepUpSession ? 'Step-Up' : act.risk}
              </span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  // 15. Universal Refresh + Open Full Legacy Editor escape hatch
  buttons.push(
    <div
      key="universal-actions"
      className="pt-2 mt-2 border-t border-slate-200 dark:border-slate-800 flex flex-col gap-2"
    >
      <button
        type="button"
        disabled={busyAction !== null}
        onClick={() =>
          void runAction('refresh-all', async () => {
            await onRefreshAll();
            return 'Live telemetry refreshed';
          })
        }
        className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
      >
        <RefreshCw
          className={`w-3.5 h-3.5 ${busyAction === 'refresh-all' ? 'animate-spin' : ''}`}
        />
        Refresh Live Telemetry
      </button>

      <button
        type="button"
        disabled={busyAction !== null}
        onClick={() =>
          void runAction('node-incident', async () => {
            await adminIncidentService.create({
              title: `Issue on ${node.title}`,
              description: node.summaryLine,
              severity: node.status === 'error' ? 'critical' : 'medium',
              service: node.title,
            });
            await onRefreshAll();
            return `Incident logged for ${node.title}`;
          })
        }
        data-testid="inspector-open-incident"
        className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-medium border border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10"
      >
        <ShieldAlert className="w-3.5 h-3.5" />
        Open Incident for This Node
      </button>

      {node.legacyTabId && onNavigateTab && (
        <button
          type="button"
          onClick={() => onNavigateTab(node.legacyTabId!)}
          data-testid="inspector-open-full-view"
          className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-medium bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          Open Full View ({node.legacyTabId})
        </button>
      )}
    </div>
  );

  return <div className="space-y-2.5">{buttons}</div>;
};
