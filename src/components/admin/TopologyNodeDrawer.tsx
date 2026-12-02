import React, { useMemo, useState, useEffect } from 'react';
import {
  X,
  FolderGit2,
  RefreshCw,
  AlertOctagon,
  ArrowUpRight,
  Activity,
  GitBranch,
  ShieldAlert,
  Wrench,
  Clock,
  CheckCircle2,
  Lock,
  Smartphone,
  KeyRound,
  Loader2,
  Play,
  BellOff,
  Bell,
  FileText,
  RotateCw,
  Key,
  PauseCircle,
  Copy,
  Check,
} from 'lucide-react';
import {
  TOPOLOGY_ACTION_CATALOG,
  computeNeighborTopology,
  computeBlastRadiusHops,
  type TopologyActionId,
  type TopologyActionDefinition,
  type SimpleGraphEdge,
} from '../../shared/topologyActions';
import {
  controlCenterService,
  getActiveStepUpSession,
  subscribeStepUpSession,
} from '../../services/controlCenterService';
import type {
  AdminStepUpMethod,
  AdminStepUpSession,
  McpToolDescriptor,
  TopologyNodeAuditEvent,
} from '../../types/controlCenter';
import type { MeshNode } from './meshGraphLayout';
import { KIND_META, STATUS_META } from './meshGraphLayout';

export interface DrawerNodeSummary {
  id: string;
  name: string;
  platform: string;
  renderName?: string;
  role: string;
  codebasePath: string;
  port: string;
  healthPath: string;
  icon: string;
  blastRadius: string;
}

export interface DrawerNodeHealth {
  id: string;
  name: string;
  status: 'healthy' | 'warning' | 'error' | 'unknown';
  response_time_ms?: number;
  message?: string;
  lastChecked?: number;
}

export interface DrawerIncidentRecord {
  id: string;
  backendId?: string;
  nodeId: string;
  stage: 'open' | 'acknowledged' | 'mitigated' | 'resolved';
  severity: 'critical' | 'warning';
  summary: string;
  updatedAt: number;
}

type DrawerTab = 'overview' | 'connections' | 'telemetry' | 'incidents' | 'activity';

interface TopologyNodeDrawerProps {
  selectedNode: DrawerNodeSummary;
  selectedMeshNode: MeshNode | null;
  selectedHealth: DrawerNodeHealth | null;
  allMeshNodes: MeshNode[];
  edges: SimpleGraphEdge[];
  latencySamples: number[];
  activeIncident?: DrawerIncidentRecord;
  auditEvents: TopologyNodeAuditEvent[];
  nodeFlags: { muted?: boolean; maintenance?: boolean };
  isProbing: boolean;
  isSimulatedOutage: boolean;
  onClose: () => void;
  onSelectNode: (nodeId: string) => void;
  onProbeAll: () => void;
  onToggleSimulateFailure: (nodeId: string) => void;
  onTransitionIncident: (stage: 'open' | 'acknowledged' | 'mitigated' | 'resolved') => void;
  onTopologyActionCompleted: (payload: {
    nodeId: string;
    actionId: TopologyActionId;
    event: TopologyNodeAuditEvent;
    latencyMs?: number;
    probeStatus?: 'healthy' | 'degraded' | 'offline';
  }) => void;
  onNavigateTab?: (tabId: string) => void;
}

// বাংলা মন্তব্য: ui.tsx থেকে সংগৃহীত কম্প্যাক্ট SVG ল্যাটেন্সি স্পার্কলাইন (কোনো চার্ট লাইব্রেরি নির্ভরতা ছাড়াই)।
const LatencySparkline: React.FC<{ values: number[] }> = ({ values }) => {
  if (values.length < 2) {
    return (
      <div className="h-14 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center justify-center text-[11px] font-mono text-slate-500">
        {values.length === 1
          ? `1 live sample recorded (${values[0]}ms) · run another probe for trend`
          : 'No probe latency samples recorded yet'}
      </div>
    );
  }
  const w = 320;
  const h = 56;
  const pad = 6;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(1, max - min);
  const pts = values.map((v, i) => {
    const x = pad + (i / (values.length - 1)) * (w - pad * 2);
    const y = h - pad - ((v - min) / span) * (h - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const area = `${pad},${h - pad} ${pts.join(' ')} ${w - pad},${h - pad}`;

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="w-full h-14 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
      role="img"
      aria-label={`Latency sparkline from ${min}ms to ${max}ms`}
    >
      <polygon points={area} fill="rgba(6, 182, 212, 0.14)" />
      <polyline
        points={pts.join(' ')}
        fill="none"
        stroke="#06b6d4"
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
};

function actionIcon(actionId: TopologyActionId) {
  switch (actionId) {
    case 'probe':
      return <RefreshCw className="w-3.5 h-3.5" />;
    case 'mute':
      return <BellOff className="w-3.5 h-3.5" />;
    case 'unmute':
      return <Bell className="w-3.5 h-3.5" />;
    case 'maintenance_on':
    case 'maintenance_off':
      return <PauseCircle className="w-3.5 h-3.5" />;
    case 'note':
      return <FileText className="w-3.5 h-3.5" />;
    case 'restart_request':
      return <RotateCw className="w-3.5 h-3.5" />;
    case 'rotate_secret':
      return <Key className="w-3.5 h-3.5" />;
  }
}

export const TopologyNodeDrawer: React.FC<TopologyNodeDrawerProps> = ({
  selectedNode,
  selectedMeshNode,
  selectedHealth,
  allMeshNodes,
  edges,
  latencySamples,
  activeIncident,
  auditEvents,
  nodeFlags,
  isProbing,
  isSimulatedOutage,
  onClose,
  onSelectNode,
  onProbeAll,
  onToggleSimulateFailure,
  onTransitionIncident,
  onTopologyActionCompleted,
  onNavigateTab,
}) => {
  const [activeTab, setActiveTab] = useState<DrawerTab>('overview');
  const [pendingAction, setPendingAction] = useState<TopologyActionDefinition | null>(null);
  const [actionReason, setActionReason] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<{
    tone: 'ok' | 'queued' | 'err';
    text: string;
  } | null>(null);

  // Step-up inline verification state (strictly in memory via controlCenterService)
  const [stepUpSession, setStepUpSession] = useState<AdminStepUpSession | null>(() =>
    getActiveStepUpSession()
  );
  const [stepUpMethod, setStepUpMethod] = useState<AdminStepUpMethod>('totp');
  const [stepUpCode, setStepUpCode] = useState('');
  const [stepUpBusy, setStepUpBusy] = useState(false);
  const [stepUpError, setStepUpError] = useState<string | null>(null);

  // Node-scoped MCP tools (loaded lazily when opening Activity/MCP tab)
  const [mcpTools, setMcpTools] = useState<McpToolDescriptor[] | null>(null);
  const [mcpBusyTool, setMcpBusyTool] = useState<string | null>(null);
  const [mcpResult, setMcpResult] = useState<{ tool: string; text: string; isError?: boolean } | null>(
    null
  );

  const [copiedDiag, setCopiedDiag] = useState(false);

  useEffect(() => {
    return subscribeStepUpSession(() => setStepUpSession(getActiveStepUpSession()));
  }, []);

  useEffect(() => {
    setPendingAction(null);
    setActionReason('');
    setActionFeedback(null);
    setMcpResult(null);
    setCopiedDiag(false);
  }, [selectedNode.id]);

  useEffect(() => {
    if (activeTab !== 'activity' || mcpTools !== null) return;
    let cancelled = false;
    controlCenterService
      .fetchMcpTools(false)
      .then((res) => {
        if (!cancelled) setMcpTools(Array.isArray(res.tools) ? res.tools : []);
      })
      .catch(() => {
        if (!cancelled) setMcpTools([]);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, mcpTools]);

  const meshById = useMemo(() => new Map(allMeshNodes.map((n) => [n.id, n])), [allMeshNodes]);
  const neighbors = useMemo(
    () => computeNeighborTopology(selectedNode.id, edges),
    [selectedNode.id, edges]
  );
  const blastHops = useMemo(
    () => computeBlastRadiusHops(selectedNode.id, edges, 3),
    [selectedNode.id, edges]
  );

  const visibleActions = useMemo<TopologyActionDefinition[]>(() => {
    const ids: TopologyActionId[] = [
      'probe',
      nodeFlags.muted ? 'unmute' : 'mute',
      nodeFlags.maintenance ? 'maintenance_off' : 'maintenance_on',
      'note',
      'restart_request',
      'rotate_secret',
    ];
    return ids.map((id) => TOPOLOGY_ACTION_CATALOG[id]);
  }, [nodeFlags.muted, nodeFlags.maintenance]);

  const filteredMcpTools = useMemo(() => {
    if (!mcpTools) return [];
    const kind = selectedMeshNode?.kind;
    const matchers: string[] =
      kind === 'tower'
        ? ['status', 'system_', 'parity', 'health']
        : kind === 'repo' || kind === 'agent'
          ? ['github', 'bridge', 'work', 'status']
          : kind === 'provider'
            ? ['supabase', 'qdrant', 'status', 'health', 'system_']
            : ['status', 'diagnose', 'health', 'render'];
    const scoped = mcpTools.filter((t) =>
      matchers.some((m) => t.name.toLowerCase().includes(m))
    );
    return (scoped.length > 0 ? scoped : mcpTools).slice(0, 6);
  }, [mcpTools, selectedMeshNode?.kind]);

  const latencyStats = useMemo(() => {
    if (latencySamples.length === 0) return null;
    const sorted = [...latencySamples].sort((a, b) => a - b);
    const sum = sorted.reduce((acc, v) => acc + v, 0);
    const p95Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
    return {
      min: sorted[0],
      avg: Math.round(sum / sorted.length),
      p95: sorted[p95Idx],
      latest: latencySamples[latencySamples.length - 1],
    };
  }, [latencySamples]);

  const runTopologyAction = async (def: TopologyActionDefinition, reasonText: string) => {
    setActionBusy(true);
    setActionFeedback(null);
    try {
      const res = await controlCenterService.executeTopologyAction({
        nodeId: selectedNode.id,
        nodeLabel: selectedNode.name,
        actionId: def.id,
        reason: reasonText.trim() || undefined,
        targetUrl: selectedMeshNode?.url,
      });
      onTopologyActionCompleted({
        nodeId: selectedNode.id,
        actionId: def.id,
        event: res.event,
        latencyMs: res.latencyMs,
        probeStatus: res.probeStatus,
      });
      setActionFeedback({
        tone: res.outcome === 'queued' ? 'queued' : res.success ? 'ok' : 'err',
        text: res.message,
      });
      setPendingAction(null);
      setActionReason('');
    } catch (err: unknown) {
      setActionFeedback({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Action failed.',
      });
      setStepUpSession(getActiveStepUpSession());
    } finally {
      setActionBusy(false);
    }
  };

  const handleActionClick = (def: TopologyActionDefinition) => {
    setActionFeedback(null);
    if (!def.requiresReason && !def.requiresStepUp && def.mode === 'execute') {
      void runTopologyAction(def, '');
      return;
    }
    setPendingAction(def);
    setActionReason('');
    setStepUpError(null);
  };

  const handleInlineStepUpVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stepUpCode.trim()) return;
    setStepUpBusy(true);
    setStepUpError(null);
    try {
      const session = await controlCenterService.verifyAdminStepUp(stepUpMethod, stepUpCode.trim());
      setStepUpSession(session);
      setStepUpCode('');
    } catch (err: unknown) {
      setStepUpError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setStepUpBusy(false);
    }
  };

  const handleInvokeReadOnlyMcp = async (tool: McpToolDescriptor) => {
    setMcpBusyTool(tool.name);
    setMcpResult(null);
    try {
      const res = await controlCenterService.executeMcpTool(
        tool.name,
        {},
        { dryRun: !tool.readOnlyHint }
      );
      const out = res?.result?.output;
      const preview =
        typeof out === 'string' ? out : JSON.stringify(out ?? res?.result, null, 2);
      setMcpResult({
        tool: tool.name,
        text: preview.slice(0, 600),
        isError: Boolean(res?.result?.error),
      });
    } catch (err: unknown) {
      setMcpResult({
        tool: tool.name,
        text: err instanceof Error ? err.message : 'MCP invocation failed.',
        isError: true,
      });
    } finally {
      setMcpBusyTool(null);
    }
  };

  // বাংলা মন্তব্য: লাইভ নোড ডায়াগনস্টিকস JSON ক্লিপবোর্ডে কপি করার হ্যান্ডলার (কোনো ফেক ফিল্ড নয়)।
  const handleCopyDiagnostics = async () => {
    const bundle = {
      capturedAt: new Date().toISOString(),
      node: {
        id: selectedNode.id,
        name: selectedNode.name,
        platform: selectedNode.platform,
        role: selectedNode.role,
        codebasePath: selectedNode.codebasePath,
        healthPath: selectedNode.healthPath,
        sha: selectedMeshNode?.sha ?? null,
        kind: selectedMeshNode?.kind ?? null,
      },
      health: selectedHealth,
      flags: nodeFlags,
      latencySamples,
      topology: {
        upstream: neighbors.upstream,
        downstream: neighbors.downstream,
        blastRadiusHops: blastHops,
      },
      activeIncident: activeIncident ?? null,
      recentAuditEvents: auditEvents.slice(0, 10),
    };
    const serialized = JSON.stringify(bundle, null, 2);
    try {
      await navigator.clipboard?.writeText(serialized);
      setCopiedDiag(true);
      setTimeout(() => setCopiedDiag(false), 1800);
    } catch {
      setActionFeedback({ tone: 'err', text: 'Clipboard write blocked by browser permissions.' });
    }
  };

  const needsStepUpForPending = Boolean(
    pendingAction?.requiresStepUp && !getActiveStepUpSession()
  );
  const canConfirmPending =
    Boolean(pendingAction) &&
    !actionBusy &&
    !needsStepUpForPending &&
    (!pendingAction?.requiresReason || actionReason.trim().length >= 4);

  const healthTone =
    selectedHealth?.status === 'error'
      ? 'bg-rose-50 dark:bg-rose-950/60 border-rose-300 dark:border-rose-500/50 text-rose-800 dark:text-rose-200'
      : selectedHealth?.status === 'warning'
        ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-300 dark:border-amber-500/50 text-amber-800 dark:text-amber-200'
        : selectedHealth?.status === 'healthy'
          ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-500/50 text-emerald-800 dark:text-emerald-200'
          : 'bg-slate-100 dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300';

  const tabs: Array<{ id: DrawerTab; label: string; count?: number }> = [
    { id: 'overview', label: 'Overview' },
    {
      id: 'connections',
      label: 'Connections',
      count: neighbors.upstream.length + neighbors.downstream.length,
    },
    { id: 'telemetry', label: 'Telemetry', count: latencySamples.length || undefined },
    { id: 'incidents', label: 'Incidents', count: activeIncident && activeIncident.stage !== 'resolved' ? 1 : undefined },
    { id: 'activity', label: 'MCP & Log', count: auditEvents.length || undefined },
  ];

  return (
    <aside
      data-testid="topology-diagnostic-drawer"
      aria-label={`Diagnostics for ${selectedNode.name}`}
      className="fixed inset-y-0 right-0 w-full max-w-md bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl z-50 flex flex-col text-slate-800 dark:text-slate-100"
    >
      {/* Header */}
      <div className="px-5 pt-4 pb-3 border-b border-slate-200 dark:border-slate-800 shrink-0">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="text-xl shrink-0" aria-hidden="true">
              {selectedNode.icon}
            </span>
            <div className="min-w-0">
              <h3 className="font-bold text-base text-slate-900 dark:text-white truncate">
                {selectedNode.name}
              </h3>
              <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                <span className="text-cyan-700 dark:text-cyan-300 font-semibold">
                  {selectedNode.platform}
                </span>
                <span aria-hidden="true">·</span>
                <span>{selectedNode.renderName || selectedNode.id}</span>
                {selectedMeshNode && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{KIND_META[selectedMeshNode.kind].label}</span>
                  </>
                )}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              data-testid="drawer-copy-diagnostics"
              onClick={() => void handleCopyDiagnostics()}
              title="Copy live JSON diagnostics bundle"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-cyan-500 text-[11px] font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedDiag ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>JSON</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close node inspector"
              className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-800 dark:hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {(nodeFlags.muted || nodeFlags.maintenance) && (
          <div className="mt-2 flex items-center gap-2 text-[11px] font-mono">
            {nodeFlags.muted && (
              <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                Alerts muted
              </span>
            )}
            {nodeFlags.maintenance && (
              <span className="px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border border-cyan-500/30">
                Maintenance window active
              </span>
            )}
          </div>
        )}

        {/* Drawer Tabs */}
        <div
          role="tablist"
          aria-label="Node inspector sections"
          className="mt-3 flex items-center gap-1 overflow-x-auto pb-0.5"
        >
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`drawer-tab-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-cyan-500/20 dark:text-cyan-200 dark:border dark:border-cyan-500/40'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <span>{tab.label}</span>
                {typeof tab.count === 'number' && tab.count > 0 && (
                  <span className="ml-1 font-mono tabular-nums opacity-75">({tab.count})</span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4 text-xs">
        {activeTab === 'overview' && (
          <>
            {/* Live Health Status Banner */}
            <div className={`p-3 rounded-xl border flex items-center justify-between ${healthTone}`}>
              <div>
                <span className="text-[10px] font-mono uppercase tracking-wider block opacity-75">
                  Live Probe State
                </span>
                <span className="text-sm font-bold capitalize flex items-center gap-1.5 mt-0.5">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      selectedHealth?.status === 'error'
                        ? 'bg-rose-500'
                        : selectedHealth?.status === 'warning'
                          ? 'bg-amber-500'
                          : selectedHealth?.status === 'healthy'
                            ? 'bg-emerald-500'
                            : 'bg-slate-400'
                    }`}
                  />
                  {selectedHealth?.status || 'unknown'}
                </span>
              </div>
              <span className="font-mono tabular-nums text-xs font-semibold px-2 py-1 rounded bg-black/10 dark:bg-black/40">
                {selectedHealth?.response_time_ms !== undefined
                  ? `${selectedHealth.response_time_ms}ms`
                  : '—'}
              </span>
            </div>

            {/* Key Metadata */}
            <div className="space-y-3">
              <div>
                <span className="text-slate-500 font-mono uppercase text-[10px] block">
                  Service Role
                </span>
                <p className="text-slate-700 dark:text-slate-300 mt-0.5 leading-relaxed">
                  {selectedNode.role}
                </p>
              </div>

              <div>
                <span className="text-slate-500 font-mono uppercase text-[10px] block">
                  Owning Codebase Domain
                </span>
                <p className="text-cyan-700 dark:text-cyan-400 font-mono mt-0.5 flex items-center gap-1.5 break-all">
                  <FolderGit2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{selectedNode.codebasePath}</span>
                </p>
              </div>

              <div>
                <span className="text-slate-500 font-mono uppercase text-[10px] block">
                  Failure Blast Radius
                </span>
                <p className="text-amber-800 dark:text-amber-300/90 mt-0.5 text-[11px] bg-slate-50 dark:bg-slate-950 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                  {selectedNode.blastRadius}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="bg-slate-50 dark:bg-slate-950 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                  <span className="text-slate-500 text-[10px] block">Latency / Protocol</span>
                  <span className="font-mono tabular-nums text-slate-900 dark:text-white font-semibold">
                    {selectedNode.port}
                  </span>
                </div>
                <div className="bg-slate-50 dark:bg-slate-950 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                  <span className="text-slate-500 text-[10px] block">Health Path</span>
                  <span className="font-mono text-slate-900 dark:text-white font-semibold truncate block">
                    {selectedNode.healthPath}
                  </span>
                </div>
              </div>

              <div>
                <span className="text-slate-500 font-mono uppercase text-[10px] block">
                  Last Diagnostic Message
                </span>
                <p className="font-mono text-[11px] p-2.5 rounded-lg border mt-1 break-all bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300">
                  {selectedHealth?.message || 'Awaiting live telemetry probe.'}
                </p>
              </div>
            </div>

            {/* Risk-Tiered Audited Operator Actions */}
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
                  Operator Actions (Audited)
                </span>
                <span className="text-[10px] font-mono text-slate-400">
                  {stepUpSession ? 'Step-up active' : 'Step-up on med/high'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {visibleActions.map((act) => {
                  const riskStyle =
                    act.risk === 'high'
                      ? 'border-rose-300 dark:border-rose-900/70 hover:border-rose-500 text-rose-700 dark:text-rose-300'
                      : act.risk === 'medium'
                        ? 'border-amber-300 dark:border-amber-900/70 hover:border-amber-500 text-amber-700 dark:text-amber-300'
                        : 'border-slate-200 dark:border-slate-800 hover:border-cyan-500 text-slate-700 dark:text-slate-200';
                  return (
                    <button
                      key={act.id}
                      type="button"
                      data-testid={`topology-action-${act.id}`}
                      disabled={actionBusy}
                      onClick={() => handleActionClick(act)}
                      className={`flex flex-col items-start gap-0.5 p-2.5 rounded-lg border bg-slate-50/70 dark:bg-slate-950/70 text-left transition-colors cursor-pointer disabled:opacity-50 ${riskStyle}`}
                    >
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[11px] whitespace-nowrap">
                        {actionIcon(act.id)}
                        <span>{act.label}</span>
                      </span>
                      <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                        {act.risk} · {act.mode === 'queue' ? 'queued only' : 'live'}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Inline Confirmation + Honest Execute/Queue + Step-Up Gate */}
              {pendingAction && (
                <div
                  data-testid="topology-action-confirm"
                  className="p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {pendingAction.label}
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                        {pendingAction.summary}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPendingAction(null)}
                      aria-label="Cancel action"
                      className="text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-mono border ${
                      pendingAction.mode === 'queue'
                        ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                        : 'bg-cyan-50 dark:bg-cyan-950/40 border-cyan-300 dark:border-cyan-800 text-cyan-800 dark:text-cyan-300'
                    }`}
                  >
                    {pendingAction.mode === 'queue'
                      ? 'Queued · logged to audit trail for manual/CI approval (not auto-executed)'
                      : 'Executes against live control-plane audit & monitoring state'}
                  </div>

                  {pendingAction.requiresReason && (
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Operator Reason (required, min 4 chars)
                      </label>
                      <input
                        data-testid="topology-action-reason-input"
                        type="text"
                        value={actionReason}
                        onChange={(e) => setActionReason(e.target.value)}
                        placeholder="e.g. Investigating 502 spike on Singapore edge"
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs focus:outline-none focus:border-cyan-500"
                      />
                    </div>
                  )}

                  {needsStepUpForPending && (
                    <form
                      onSubmit={handleInlineStepUpVerify}
                      className="p-2.5 rounded-lg border border-amber-300 dark:border-amber-800/70 bg-white dark:bg-slate-900 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                          <Lock className="w-3 h-3" />
                          Step-Up Required
                        </span>
                        <div className="inline-flex rounded border border-slate-200 dark:border-slate-700 p-0.5">
                          <button
                            type="button"
                            onClick={() => setStepUpMethod('totp')}
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] cursor-pointer ${
                              stepUpMethod === 'totp'
                                ? 'bg-slate-900 text-white dark:bg-cyan-500 dark:text-slate-950'
                                : 'text-slate-500'
                            }`}
                          >
                            <Smartphone className="w-2.5 h-2.5" /> TOTP
                          </button>
                          <button
                            type="button"
                            onClick={() => setStepUpMethod('passkey')}
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] cursor-pointer ${
                              stepUpMethod === 'passkey'
                                ? 'bg-slate-900 text-white dark:bg-cyan-500 dark:text-slate-950'
                                : 'text-slate-500'
                            }`}
                          >
                            <KeyRound className="w-2.5 h-2.5" /> Passkey
                          </button>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <input
                          type={stepUpMethod === 'passkey' ? 'password' : 'text'}
                          value={stepUpCode}
                          onChange={(e) => setStepUpCode(e.target.value)}
                          placeholder={stepUpMethod === 'totp' ? '6-digit code' : 'Admin passkey'}
                          className="flex-1 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-[11px]"
                        />
                        <button
                          type="submit"
                          disabled={stepUpBusy || !stepUpCode.trim()}
                          className="px-2.5 py-1 rounded bg-slate-900 dark:bg-cyan-600 text-white text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45"
                        >
                          {stepUpBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : 'Verify'}
                        </button>
                      </div>
                      {stepUpError && (
                        <p className="text-[10px] text-rose-600 dark:text-rose-400">{stepUpError}</p>
                      )}
                    </form>
                  )}

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setPendingAction(null)}
                      className="px-2.5 py-1 rounded-lg text-[11px] text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      data-testid="topology-action-confirm-submit"
                      disabled={!canConfirmPending}
                      onClick={() => void runTopologyAction(pendingAction, actionReason)}
                      className={`px-3 py-1 rounded-lg text-[11px] font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45 ${
                        pendingAction.risk === 'high'
                          ? 'bg-rose-600 hover:bg-rose-700'
                          : 'bg-cyan-600 hover:bg-cyan-700'
                      }`}
                    >
                      {actionBusy
                        ? 'Submitting…'
                        : pendingAction.mode === 'queue'
                          ? 'Queue Request'
                          : 'Confirm Action'}
                    </button>
                  </div>
                </div>
              )}

              {actionFeedback && (
                <div
                  data-testid="topology-action-feedback"
                  className={`p-2.5 rounded-lg border text-[11px] ${
                    actionFeedback.tone === 'err'
                      ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                      : actionFeedback.tone === 'queued'
                        ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                        : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                  }`}
                >
                  {actionFeedback.text}
                </div>
              )}
            </div>
          </>
        )}

        {activeTab === 'connections' && (
          <div className="space-y-4">
            {[
              {
                key: 'upstream',
                heading: `Upstream Callers (${neighbors.upstream.length})`,
                empty: 'No upstream callers mapped.',
                ids: neighbors.upstream,
                showIcon: true,
              },
              {
                key: 'downstream',
                heading: `Downstream Dependencies (${neighbors.downstream.length})`,
                empty: 'No downstream dependencies mapped.',
                ids: neighbors.downstream,
                showIcon: false,
              },
            ].map((dir) => (
              <div key={dir.key}>
                <h4 className="text-[10px] font-mono uppercase tracking-wider text-slate-500 mb-2 flex items-center gap-1.5">
                  {dir.showIcon ? <GitBranch className="w-3.5 h-3.5" /> : null}
                  {dir.heading}
                </h4>
                {dir.ids.length === 0 ? (
                  <p className="text-[11px] text-slate-500">{dir.empty}</p>
                ) : (
                  <div className="space-y-1.5">
                    {dir.ids.map((id) => {
                      const n = meshById.get(id);
                      const st = n ? STATUS_META[n.status] : STATUS_META.unknown;
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => onSelectNode(id)}
                          className="w-full flex items-center justify-between px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 hover:border-cyan-500/60 text-left cursor-pointer"
                        >
                          <span className="font-medium text-slate-900 dark:text-slate-100">
                            {n?.label || id}
                          </span>
                          <span className="font-mono text-[10px]" style={{ color: st.color }}>
                            {st.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}

            <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
              <h4 className="text-[10px] font-mono uppercase tracking-wider text-slate-500 mb-2 flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5 text-amber-500" />
                BFS Blast Radius ({blastHops.length} reachable nodes within 3 hops)
              </h4>
              {blastHops.length === 0 ? (
                <p className="text-[11px] text-slate-500">Isolated node — no graph edges.</p>
              ) : (
                <div className="space-y-1">
                  {blastHops.slice(0, 10).map((hop) => {
                    const target = meshById.get(hop.nodeId);
                    return (
                      <button
                        key={hop.nodeId}
                        type="button"
                        onClick={() => onSelectNode(hop.nodeId)}
                        className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-amber-500/50 text-left cursor-pointer"
                      >
                        <span className="text-[11px] text-slate-800 dark:text-slate-200 truncate">
                          {target?.label || hop.nodeId}
                        </span>
                        <span className="font-mono tabular-nums text-[10px] text-amber-600 dark:text-amber-400 shrink-0 ml-2">
                          hop {hop.depth}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'telemetry' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-cyan-500" />
                Live Probe Latency Trend
              </span>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void runTopologyAction(TOPOLOGY_ACTION_CATALOG.probe, '')}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-300 dark:border-slate-700 text-[11px] font-medium hover:border-cyan-500 cursor-pointer"
              >
                <RefreshCw className={`w-3 h-3 ${actionBusy ? 'animate-spin' : ''}`} />
                <span>Probe now</span>
              </button>
            </div>

            <LatencySparkline values={latencySamples} />

            {latencyStats && (
              <div className="grid grid-cols-4 gap-2 text-center">
                {[
                  { label: 'Latest', val: `${latencyStats.latest}ms` },
                  { label: 'Min', val: `${latencyStats.min}ms` },
                  { label: 'Avg', val: `${latencyStats.avg}ms` },
                  { label: 'P95', val: `${latencyStats.p95}ms` },
                ].map((m) => (
                  <div
                    key={m.label}
                    className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                  >
                    <div className="text-[10px] text-slate-500">{m.label}</div>
                    <div className="font-mono tabular-nums text-xs font-semibold text-slate-900 dark:text-white mt-0.5">
                      {m.val}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {latencySamples.length > 0 && (
              <div>
                <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 block mb-1.5">
                  Recent Samples (Oldest → Latest)
                </span>
                <div className="flex flex-wrap gap-1.5 font-mono text-[10px] tabular-nums">
                  {latencySamples.map((ms, idx) => (
                    <span
                      key={idx}
                      className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-cyan-700 dark:text-cyan-300"
                    >
                      {ms}ms
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'incidents' && (
          <div className="space-y-3">
            <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-slate-500 font-mono uppercase text-[10px]">
                  Incident Lifecycle
                </span>
                {activeIncident && (
                  <span
                    data-testid="topology-incident-stage"
                    className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded ${
                      activeIncident.stage === 'resolved'
                        ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                        : activeIncident.stage === 'mitigated'
                          ? 'bg-cyan-500/20 text-cyan-700 dark:text-cyan-300'
                          : activeIncident.stage === 'acknowledged'
                            ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
                            : 'bg-rose-500/20 text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    {activeIncident.stage}
                  </span>
                )}
              </div>

              {activeIncident ? (
                <p className="text-[11px] text-slate-700 dark:text-slate-300 leading-relaxed">
                  {activeIncident.summary}
                </p>
              ) : (
                <p className="text-[11px] text-slate-500">
                  No active local incident tracked for {selectedNode.name}.
                </p>
              )}

              <div className="flex flex-wrap gap-1.5 pt-1">
                {(!activeIncident || activeIncident.stage === 'resolved') && (
                  <button
                    type="button"
                    onClick={() => onTransitionIncident('open')}
                    className="px-2.5 py-1 rounded bg-rose-500/15 border border-rose-500/40 text-rose-700 dark:text-rose-200 text-[11px] font-semibold cursor-pointer"
                  >
                    Open Incident
                  </button>
                )}
                {activeIncident?.stage === 'open' && (
                  <button
                    type="button"
                    onClick={() => onTransitionIncident('acknowledged')}
                    className="px-2.5 py-1 rounded bg-amber-500/15 border border-amber-500/40 text-amber-700 dark:text-amber-200 text-[11px] font-semibold cursor-pointer"
                  >
                    Acknowledge
                  </button>
                )}
                {(activeIncident?.stage === 'open' || activeIncident?.stage === 'acknowledged') && (
                  <button
                    type="button"
                    onClick={() => onTransitionIncident('mitigated')}
                    className="px-2.5 py-1 rounded bg-cyan-500/15 border border-cyan-500/40 text-cyan-700 dark:text-cyan-200 text-[11px] font-semibold cursor-pointer"
                  >
                    Mitigate
                  </button>
                )}
                {activeIncident && activeIncident.stage !== 'resolved' && (
                  <button
                    type="button"
                    onClick={() => onTransitionIncident('resolved')}
                    className="px-2.5 py-1 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-200 text-[11px] font-semibold cursor-pointer"
                  >
                    Resolve
                  </button>
                )}
                {onNavigateTab && (
                  <button
                    type="button"
                    onClick={() => onNavigateTab('incidents')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-cyan-400 text-[11px] font-medium cursor-pointer"
                  >
                    <span>Incident Manager</span>
                    <ArrowUpRight className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'activity' && (
          <div className="space-y-4">
            {/* Node-Scoped MCP Capabilities */}
            <div>
              <h4 className="text-[10px] font-mono uppercase tracking-wider text-slate-500 mb-2 flex items-center gap-1.5">
                <Wrench className="w-3.5 h-3.5 text-cyan-500" />
                MCP Capabilities ({filteredMcpTools.length})
              </h4>
              {mcpTools === null ? (
                <p className="text-[11px] text-slate-500">Loading MCP registry…</p>
              ) : filteredMcpTools.length === 0 ? (
                <p className="text-[11px] text-slate-500">No MCP tools registered.</p>
              ) : (
                <div className="space-y-1.5">
                  {filteredMcpTools.map((tool) => (
                    <div
                      key={tool.name}
                      className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-mono text-[11px] font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {tool.name}
                        </div>
                        <div className="text-[10px] text-slate-500 truncate">
                          {tool.readOnlyHint ? 'read-only' : 'mutating (dry-run)'} · {tool.description}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={mcpBusyTool === tool.name}
                        onClick={() => void handleInvokeReadOnlyMcp(tool)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 hover:border-cyan-500 text-[10px] font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        {mcpBusyTool === tool.name ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Play className="w-3 h-3" />
                        )}
                        <span>{tool.readOnlyHint ? 'Invoke' : 'Dry-Run'}</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {mcpResult && (
                <pre
                  className={`mt-2 p-2.5 rounded-lg border font-mono text-[10px] overflow-x-auto max-h-40 whitespace-pre-wrap ${
                    mcpResult.isError
                      ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                      : 'bg-slate-950 border-slate-800 text-cyan-200'
                  }`}
                >
                  {`# ${mcpResult.tool}\n${mcpResult.text}`}
                </pre>
              )}
            </div>

            {/* Audited Activity Log */}
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
              <h4 className="text-[10px] font-mono uppercase tracking-wider text-slate-500 mb-2 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" />
                Node Audit Activity ({auditEvents.length})
              </h4>
              {auditEvents.length === 0 ? (
                <p className="text-[11px] text-slate-500">
                  No operator actions recorded for this node in the current session.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {auditEvents.map((ev) => (
                    <div
                      key={ev.id}
                      className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-0.5"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {ev.actionId}
                        </span>
                        <span
                          className={`font-mono text-[10px] uppercase ${
                            ev.outcome === 'queued'
                              ? 'text-amber-600 dark:text-amber-400'
                              : ev.outcome === 'failed'
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {ev.outcome}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300">{ev.message}</p>
                      {ev.reason && (
                        <p className="text-[10px] text-slate-500 italic">Reason: {ev.reason}</p>
                      )}
                      <div className="text-[10px] font-mono text-slate-400 flex items-center gap-1.5">
                        <CheckCircle2 className="w-3 h-3 shrink-0" />
                        <span>{ev.actor}</span>
                        <span>·</span>
                        <span>{new Date(ev.createdAt).toLocaleTimeString()}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Footer Actions */}
      <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 space-y-2 shrink-0 bg-slate-50/70 dark:bg-slate-950/60">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onProbeAll}
            disabled={isProbing}
            className="py-2 px-3 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-semibold text-xs transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isProbing ? 'animate-spin' : ''}`} />
            <span>Probe Fleet</span>
          </button>

          <button
            type="button"
            onClick={() => onToggleSimulateFailure(selectedNode.id)}
            className={`py-2 px-3 rounded-lg border text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer ${
              isSimulatedOutage
                ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-400 dark:border-emerald-500/50 text-emerald-700 dark:text-emerald-300'
                : 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-500/30 text-rose-700 dark:text-rose-300'
            }`}
          >
            <AlertOctagon className="w-3.5 h-3.5" />
            <span>{isSimulatedOutage ? 'Restore Node' : 'Simulate Outage'}</span>
          </button>
        </div>
      </div>
    </aside>
  );
};
