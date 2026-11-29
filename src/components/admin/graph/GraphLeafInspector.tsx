// বাংলা মন্তব্য: লিফ নোড ও লাল/রঙিন কানেকশন ইন্সপেক্টর — ফুল ডিটেইলস, লাইভ লগস এবং অডিটেড অ্যাডমিন অ্যাকশন বাটন।

import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileText,
  Info,
  KeyRound,
  Layers,
  Lock,
  Play,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldAlert,
  Sliders,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import {
  EDGE_KIND_META,
  NODE_STATUS_STYLE,
  type GraphEdgeItem,
  type GraphLevelView,
  type GraphNodeItem,
} from './adminGraphTypes';
import { DataSourceBadge, type DataSourceKind } from '../../common/DataSourceBadge';
import { useAdminStore } from '../../../stores/useAdminStore';
import { useAdminOnDemandStore } from '../../../stores/useAdminOnDemandStore';
import { usePlatformStore } from '../../../stores/usePlatformStore';
import { adminAlertService } from '../../../services/adminAlertService';
import { adminIncidentService } from '../../../services/adminIncidentService';
import { adminSessionService } from '../../../services/adminSessionService';
import { adminTeamService } from '../../../services/adminTeamService';
import { creditPackageService } from '../../../services/creditPackageService';
import { controlCenterService } from '../../../services/controlCenterService';
import {
  TOPOLOGY_ACTION_CATALOG,
  computeBlastRadiusHops,
  type TopologyActionDefinition,
  type TopologyActionId,
} from '../../../shared/topologyActions';
import type { AdminStepUpMethod, AdminStepUpSession } from '../../../types/controlCenter';
import type { CustomerRecord } from '../../../types';
import type { AdminIncident } from '../../../types/incidents';

interface GraphLeafInspectorProps {
  view: GraphLevelView;
  selectedNode: GraphNodeItem | null;
  selectedEdge: GraphEdgeItem | null;
  dataSourceKind: DataSourceKind;
  onClose: () => void;
  onDrillDown: (node: GraphNodeItem) => void;
  onSelectNode: (node: GraphNodeItem) => void;
  onSelectEdge: (edge: GraphEdgeItem) => void;
  onNavigateTab?: (tabId: string) => void;
  onRefreshAll: () => Promise<void> | void;
  blastRadiusActive?: boolean;
  onToggleBlastRadius?: (nodeId: string) => void;
  onSetPathEndpoint?: (role: 'start' | 'end', nodeId: string) => void;
}

type InspectorTab = 'details' | 'logs' | 'actions';

export const GraphLeafInspector: React.FC<GraphLeafInspectorProps> = ({
  view,
  selectedNode,
  selectedEdge,
  dataSourceKind,
  onClose,
  onDrillDown,
  onSelectNode,
  onSelectEdge,
  onNavigateTab,
  onRefreshAll,
  blastRadiusActive = false,
  onToggleBlastRadius,
  onSetPathEndpoint,
}) => {
  const [activeTab, setActiveTab] = useState<InspectorTab>('details');
  const [logSearch, setLogSearch] = useState('');
  const [logLevelFilter, setLogLevelFilter] = useState<'all' | 'error' | 'warning'>('all');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [confirmKey, setConfirmKey] = useState<string | null>(null);
  const [copiedJson, setCopiedJson] = useState(false);

  // Step-up verification state for topology medium/high-risk mutations
  const [stepUpSession, setStepUpSession] = useState<AdminStepUpSession | null>(() =>
    controlCenterService.getActiveStepUpSession()
  );
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [stepUpMethod, setStepUpMethod] = useState<AdminStepUpMethod>('totp');
  const [stepUpCode, setStepUpCode] = useState('');
  const [stepUpBusy, setStepUpBusy] = useState(false);

  // Stores
  const probeCluster = useAdminStore((s) => s.probeCluster);
  const rebootService = useAdminStore((s) => s.rebootService);
  const toggleSwarmWorker = useAdminStore((s) => s.toggleSwarmWorker);
  const scaleWorker = useAdminStore((s) => s.scaleWorker);
  const retryQueueJob = useAdminStore((s) => s.retryQueueJob);
  const retryAllDlq = useAdminStore((s) => s.retryAllDlq);
  const runParitySync = useAdminStore((s) => s.runParitySync);
  const toggleFailover = useAdminStore((s) => s.toggleFailover);
  const addBlockedIp = useAdminStore((s) => s.addBlockedIp);
  const removeBlockedIp = useAdminStore((s) => s.removeBlockedIp);
  const blockedIps = useAdminStore((s) => s.blockedIps);
  const updateCustomer = useAdminStore((s) => s.updateCustomer);

  const ensureDomain = useAdminOnDemandStore((s) => s.ensureDomain);
  const platformConfig = usePlatformStore((s) => s.config);
  const updatePlatformConfig = usePlatformStore((s) => s.updateConfig);

  useEffect(() => {
    return controlCenterService.subscribeStepUpSession(() => {
      setStepUpSession(controlCenterService.getActiveStepUpSession());
    });
  }, []);

  // Reset confirmation/feedback when selection switches
  const selectionKey = selectedNode ? `node:${selectedNode.id}` : selectedEdge ? `edge:${selectedEdge.id}` : '';
  useEffect(() => {
    setFeedback(null);
    setConfirmKey(null);
    setCopiedJson(false);
  }, [selectionKey]);

  const connectedEdges = useMemo(() => {
    if (!selectedNode) return [];
    return view.edges.filter(
      (e) => e.source === selectedNode.id || e.target === selectedNode.id
    );
  }, [view.edges, selectedNode]);

  const activeLogs = useMemo(() => {
    const raw = selectedNode ? selectedNode.logs : selectedEdge ? selectedEdge.logs : [];
    const q = logSearch.trim().toLowerCase();
    return raw.filter((l) => {
      if (logLevelFilter !== 'all' && l.level !== logLevelFilter) return false;
      if (!q) return true;
      return `${l.source} ${l.message} ${l.detail ?? ''}`.toLowerCase().includes(q);
    });
  }, [selectedNode, selectedEdge, logSearch, logLevelFilter]);

  const blastRadiusHops = useMemo(() => {
    if (!selectedNode) return [];
    return computeBlastRadiusHops(
      selectedNode.id,
      view.edges.map((e) => ({ id: e.id, source: e.source, target: e.target })),
      3
    );
  }, [selectedNode, view.edges]);

  const topologyActions: TopologyActionDefinition[] = useMemo(() => {
    if (!selectedNode?.topologyNodeId) return [];
    const ids: TopologyActionId[] =
      selectedNode.topologyNodeId === 'prov-infisical'
        ? ['probe', 'rotate_secret', 'mute', 'maintenance_on']
        : ['probe', 'mute', 'maintenance_on', 'restart_request'];
    return ids.map((id) => TOPOLOGY_ACTION_CATALOG[id]);
  }, [selectedNode?.topologyNodeId]);

  if (!selectedNode && !selectedEdge) return null;

  const runAction = async (key: string, fn: () => Promise<string>) => {
    setBusyAction(key);
    setFeedback(null);
    try {
      const msg = await fn();
      setFeedback({ kind: 'ok', text: msg });
      setConfirmKey(null);
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Action failed',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyJson = async () => {
    const data = selectedNode ?? selectedEdge;
    try {
      await navigator.clipboard?.writeText(JSON.stringify(data, null, 2));
      setCopiedJson(true);
      setTimeout(() => setCopiedJson(false), 1800);
    } catch {
      setFeedback({ kind: 'err', text: 'Clipboard unavailable in this browser context.' });
    }
  };

  const handleVerifyStepUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stepUpCode.trim()) return;
    setStepUpBusy(true);
    setFeedback(null);
    try {
      const sess = await controlCenterService.verifyAdminStepUp(stepUpMethod, stepUpCode.trim());
      setStepUpSession(sess);
      setStepUpCode('');
      setStepUpOpen(false);
      setFeedback({ kind: 'ok', text: `Step-up verified (${sess.method.toUpperCase()})` });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Step-up verification failed',
      });
    } finally {
      setStepUpBusy(false);
    }
  };

  const handleExecuteTopologyAction = async (action: TopologyActionDefinition) => {
    if (!selectedNode?.topologyNodeId) return;
    if (action.requiresStepUp && !stepUpSession) {
      setStepUpOpen(true);
      setFeedback({ kind: 'err', text: 'Step-up verification required before running this action.' });
      return;
    }
    await runAction(`topo:${action.id}`, async () => {
      const res = await controlCenterService.executeTopologyAction({
        nodeId: selectedNode.topologyNodeId!,
        nodeLabel: selectedNode.title,
        actionId: action.id,
      });
      await onRefreshAll();
      return res.message || `${action.label} completed`;
    });
  };

  // Determine header styling
  const isNode = Boolean(selectedNode);
  const statusKey = selectedNode
    ? selectedNode.status
    : selectedEdge?.health === 'error'
      ? 'error'
      : selectedEdge?.health === 'warning'
        ? 'warning'
        : selectedEdge?.health === 'healthy'
          ? 'healthy'
          : 'unknown';
  const statusStyle = NODE_STATUS_STYLE[statusKey];

  const renderEdgeFixActions = (edge: GraphEdgeItem) => {
    const srcNode = view.nodes.find((n) => n.id === edge.source) ?? null;
    const tgtNode = view.nodes.find((n) => n.id === edge.target) ?? null;
    return (
      <div className="space-y-2.5">
        {edge.fixAction && (
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => {
              const fa = edge.fixAction!;
              if (fa.kind === 'probe-cluster') {
                void runAction('edge-probe', async () => {
                  await probeCluster();
                  await onRefreshAll();
                  return 'Cluster probe completed';
                });
              } else if (fa.kind === 'retry-dlq') {
                void runAction('edge-dlq', async () => {
                  await retryAllDlq();
                  await onRefreshAll();
                  return 'Re-queued all failed DLQ jobs';
                });
              } else if (fa.kind === 'sync-schema') {
                void runAction('edge-schema', async () => {
                  await runParitySync();
                  await onRefreshAll();
                  return 'Schema parity sync executed';
                });
              } else if (fa.kind === 'drill-node' && fa.targetId) {
                const target = view.nodes.find((n) => n.id === fa.targetId);
                if (target) onDrillDown(target);
              } else if (fa.kind === 'open-tab' && fa.targetId && onNavigateTab) {
                onNavigateTab(fa.targetId);
              } else {
                void runAction('edge-refresh', async () => {
                  await onRefreshAll();
                  return 'Telemetry refreshed';
                });
              }
            }}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold bg-red-600 hover:bg-red-500 text-white transition-colors disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" />
            {busyAction ? 'Executing…' : edge.fixAction.label}
          </button>
        )}

        <div className="grid grid-cols-1 gap-2">
          {srcNode && (
            <button
              type="button"
              onClick={() => (srcNode.canDrillDown ? onDrillDown(srcNode) : onSelectNode(srcNode))}
              className="flex items-center justify-between px-3 py-2 rounded-lg text-xs border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/70 text-slate-700 dark:text-slate-200"
            >
              <span>Source: {srcNode.title}</span>
              <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
            </button>
          )}
          {tgtNode && (
            <button
              type="button"
              onClick={() => (tgtNode.canDrillDown ? onDrillDown(tgtNode) : onSelectNode(tgtNode))}
              className="flex items-center justify-between px-3 py-2 rounded-lg text-xs border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/70 text-slate-700 dark:text-slate-200"
            >
              <span>Target: {tgtNode.title}</span>
              <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
            </button>
          )}
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() =>
              void runAction('edge-incident', async () => {
                await adminIncidentService.create({
                  title: `Connection fault: ${edge.label}`,
                  description: edge.problemReason || edge.metricText,
                  severity: edge.health === 'error' ? 'critical' : 'medium',
                  service: tgtNode?.title || edge.target,
                });
                await onRefreshAll();
                return 'Incident opened and linked to ops queue';
              })
            }
            className="flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-medium border border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10"
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            Open Incident for This Connection
          </button>
        </div>
      </div>
    );
  };

  const renderNodeActions = (node: GraphNodeItem) => {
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
              updateCustomer(cust.id, { status: isSuspended ? 'active' : 'suspended' });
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
    if (
      node.entityType === 'session' &&
      typeof payload.userId === 'string' &&
      !payload.isSelf
    ) {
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
                <span className="font-medium text-slate-800 dark:text-slate-200">
                  {act.label}
                </span>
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
          <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'refresh-all' ? 'animate-spin' : ''}`} />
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

  return (
    <aside
      data-testid="graph-leaf-inspector"
      className="w-full lg:w-[400px] xl:w-[420px] shrink-0 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0b1222] flex flex-col max-h-[820px] lg:h-[calc(100vh-225px)] overflow-hidden"
    >
      {/* Inspector Header */}
      <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2.5 min-w-0">
            <div
              className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0 font-mono text-xs font-bold border"
              style={{
                backgroundColor: statusStyle.badgeBg,
                borderColor: statusStyle.border,
                color: statusStyle.color,
              }}
            >
              {selectedNode ? selectedNode.monogram : '↔'}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {selectedNode ? selectedNode.title : selectedEdge?.label}
                </h3>
              </div>
              <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                {selectedNode
                  ? selectedNode.subtitle
                  : selectedEdge
                    ? `${EDGE_KIND_META[selectedEdge.kind].label} · ${selectedEdge.metricText}`
                    : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close inspector"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <span
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-mono font-semibold border"
              style={{
                backgroundColor: statusStyle.badgeBg,
                borderColor: statusStyle.border,
                color: statusStyle.color,
              }}
            >
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{ backgroundColor: statusStyle.dot }}
              />
              {selectedNode ? selectedNode.statusText : statusStyle.label}
            </span>
            <DataSourceBadge source={dataSourceKind} reason="Live graph node telemetry" />
          </div>

          {selectedNode?.canDrillDown && (
            <button
              type="button"
              onClick={() => onDrillDown(selectedNode)}
              data-testid="inspector-drill-btn"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-sky-600 hover:bg-sky-500 text-white whitespace-nowrap shrink-0"
            >
              <Layers className="w-3.5 h-3.5" />
              Drill Down
            </button>
          )}
        </div>

        {/* 3 Single-Line Inspector Tabs: Details | Logs | Actions */}
        <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900/80">
          {(
            [
              { id: 'details', label: 'Details', icon: Info },
              { id: 'logs', label: `Logs (${activeLogs.length})`, icon: Terminal },
              { id: 'actions', label: 'Actions', icon: Activity },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              data-testid={`inspector-tab-${id}`}
              className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                activeTab === id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Action Feedback Banner */}
      {feedback && (
        <div
          className={`mx-3.5 mt-3 px-3 py-2 rounded-lg text-xs flex items-center gap-2 border ${
            feedback.kind === 'ok'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
          }`}
        >
          {feedback.kind === 'ok' ? (
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          )}
          <span className="truncate">{feedback.text}</span>
        </div>
      )}

      {/* Tab Body */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-3.5">
        {activeTab === 'details' && (
          <>
            {/* Problem / Summary Callout */}
            {selectedEdge?.problemReason && (
              <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/40 text-xs text-red-700 dark:text-red-300 space-y-1">
                <div className="font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-red-500" />
                  Connection Problem Detected
                </div>
                <p>{selectedEdge.problemReason}</p>
              </div>
            )}

            {selectedNode && (
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300">
                {selectedNode.summaryLine}
              </div>
            )}

            {/* Key Metrics Grid */}
            {selectedNode && selectedNode.metrics.length > 0 && (
              <div>
                <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                  Live Metrics
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {selectedNode.metrics.map((m) => (
                    <div
                      key={m.label}
                      className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50"
                    >
                      <div className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        {m.label}
                      </div>
                      <div
                        className="mt-0.5 text-xs font-mono font-semibold tabular-nums truncate"
                        style={{
                          color: m.tone ? NODE_STATUS_STYLE[m.tone].color : undefined,
                        }}
                      >
                        {m.value}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Selected Edge Details */}
            {selectedEdge && (
              <div className="grid grid-cols-2 gap-2">
                <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
                  <div className="text-[10px] uppercase text-slate-500">Flow Type</div>
                  <div
                    className="mt-0.5 text-xs font-mono font-semibold"
                    style={{ color: EDGE_KIND_META[selectedEdge.kind].color }}
                  >
                    {EDGE_KIND_META[selectedEdge.kind].label}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
                  <div className="text-[10px] uppercase text-slate-500">Live Telemetry</div>
                  <div className="mt-0.5 text-xs font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {selectedEdge.metricText}
                  </div>
                </div>
              </div>
            )}

            {/* Connected Interconnections for Node */}
            {isNode && connectedEdges.length > 0 && (
              <div>
                <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                  Interconnections ({connectedEdges.length})
                </div>
                <div className="space-y-1.5">
                  {connectedEdges.map((edge) => {
                    const isErr = edge.health === 'error';
                    const otherId =
                      edge.source === selectedNode!.id ? edge.target : edge.source;
                    const otherNode = view.nodes.find((n) => n.id === otherId);
                    const dir = edge.source === selectedNode!.id ? '→' : '←';
                    return (
                      <button
                        key={edge.id}
                        type="button"
                        onClick={() => onSelectEdge(edge)}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs border text-left transition-colors ${
                          isErr
                            ? 'bg-red-500/10 border-red-500/40 text-red-700 dark:text-red-300'
                            : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/70 text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-medium truncate">
                            {dir} {otherNode?.title || otherId}
                          </div>
                          <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                            {edge.label} · {edge.metricText}
                          </div>
                        </div>
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{
                            backgroundColor: isErr
                              ? '#ef4444'
                              : EDGE_KIND_META[edge.kind].color,
                          }}
                        />
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Blast Radius & Path Tracer Quick Controls */}
            {isNode && selectedNode && (
              <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Blast Radius · {blastRadiusHops.length} impacted
                  </span>
                  {onToggleBlastRadius && blastRadiusHops.length > 0 && (
                    <button
                      type="button"
                      data-testid="inspector-blast-radius-btn"
                      onClick={() => onToggleBlastRadius(selectedNode.id)}
                      className={`px-2 py-0.5 rounded text-[10px] font-mono font-semibold border transition-colors ${
                        blastRadiusActive
                          ? 'bg-sky-500/20 border-sky-500 text-sky-600 dark:text-sky-300'
                          : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {blastRadiusActive ? 'Highlighting' : 'Highlight Impact'}
                    </button>
                  )}
                </div>

                {onSetPathEndpoint && (
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      data-testid="inspector-set-path-start"
                      onClick={() => onSetPathEndpoint('start', selectedNode.id)}
                      className="px-2 py-1 rounded text-[11px] font-mono border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300"
                    >
                      Trace From Here
                    </button>
                    <button
                      type="button"
                      data-testid="inspector-set-path-end"
                      onClick={() => onSetPathEndpoint('end', selectedNode.id)}
                      className="px-2 py-1 rounded text-[11px] font-mono border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300"
                    >
                      Trace To Here
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Copy Diagnostics JSON */}
            <button
              type="button"
              onClick={() => void handleCopyJson()}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
            >
              <Copy className="w-3.5 h-3.5" />
              {copiedJson ? 'Copied Diagnostics JSON' : 'Copy Diagnostics JSON'}
            </button>
          </>
        )}

        {activeTab === 'logs' && (
          <div className="space-y-2.5">
            <div className="flex items-center gap-1.5">
              <input
                type="search"
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
                placeholder="Filter logs…"
                className="flex-1 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
              {(['all', 'error', 'warning'] as const).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setLogLevelFilter(lvl)}
                  className={`px-2 py-1.5 rounded-lg text-[11px] font-mono capitalize whitespace-nowrap shrink-0 border ${
                    logLevelFilter === lvl
                      ? 'bg-sky-500/15 border-sky-500/50 text-sky-600 dark:text-sky-300'
                      : 'border-slate-200 dark:border-slate-800 text-slate-500'
                  }`}
                >
                  {lvl}
                </button>
              ))}
            </div>

            {activeLogs.length === 0 ? (
              <div className="p-4 rounded-lg border border-dashed border-slate-300 dark:border-slate-800 text-center text-xs text-slate-500 dark:text-slate-400">
                <FileText className="w-5 h-5 mx-auto mb-1.5 opacity-60" />
                No matching live log entries for this item.
              </div>
            ) : (
              <div className="space-y-1.5" data-testid="inspector-log-list">
                {activeLogs.map((log) => (
                  <div
                    key={log.id}
                    className={`p-2.5 rounded-lg border text-xs font-mono space-y-1 ${
                      log.level === 'error'
                        ? 'bg-red-500/5 border-red-500/30'
                        : log.level === 'warning'
                          ? 'bg-amber-500/5 border-amber-500/30'
                          : 'bg-slate-50 dark:bg-slate-900/60 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[10px]">
                      <span
                        className={
                          log.level === 'error'
                            ? 'text-red-500 font-bold uppercase'
                            : log.level === 'warning'
                              ? 'text-amber-500 font-bold uppercase'
                              : 'text-sky-500 font-semibold uppercase'
                        }
                      >
                        {log.source}
                      </span>
                      <span className="text-slate-400 truncate">{log.timestamp}</span>
                    </div>
                    <div className="text-[11px] text-slate-800 dark:text-slate-200 break-words">
                      {log.message}
                    </div>
                    {log.detail && (
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 break-words">
                        {log.detail}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === 'actions' && (
          <div data-testid="inspector-actions-panel">
            {selectedEdge
              ? renderEdgeFixActions(selectedEdge)
              : selectedNode
                ? renderNodeActions(selectedNode)
                : null}
          </div>
        )}
      </div>
    </aside>
  );
};
