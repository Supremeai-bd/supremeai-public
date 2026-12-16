// বাংলা মন্তব্য: লিফ নোড ও লাল/রঙিন কানেকশন ইন্সপেক্টর — ফুল ডিটেইলস, লাইভ লগস এবং অডিটেড অ্যাডমিন অ্যাকশন বাটন।

import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Copy,
  FileText,
  Info,
  Layers,
  Terminal,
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
import { controlCenterService } from '../../../services/controlCenterService';
import {
  TOPOLOGY_ACTION_CATALOG,
  computeBlastRadiusHops,
  type TopologyActionDefinition,
  type TopologyActionId,
} from '../../../shared/topologyActions';
import type { AdminStepUpMethod, AdminStepUpSession } from '../../../types/controlCenter';
import { GraphEdgeFixActions } from './inspector/edgeFixActions';
import { GraphNodeActions } from './inspector/nodeActions';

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
  const selectionKey = selectedNode
    ? `node:${selectedNode.id}`
    : selectedEdge
      ? `edge:${selectedEdge.id}`
      : '';
  useEffect(() => {
    setFeedback(null);
    setConfirmKey(null);
    setCopiedJson(false);
  }, [selectionKey]);

  const connectedEdges = useMemo(() => {
    if (!selectedNode) return [];
    return view.edges.filter((e) => e.source === selectedNode.id || e.target === selectedNode.id);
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
      setFeedback({
        kind: 'err',
        text: 'Step-up verification required before running this action.',
      });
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

  const renderEdgeFixActions = (edge: GraphEdgeItem) => (
    <GraphEdgeFixActions
      edge={edge}
      view={view}
      busyAction={busyAction}
      runAction={runAction}
      probeCluster={probeCluster}
      retryAllDlq={retryAllDlq}
      runParitySync={runParitySync}
      onDrillDown={onDrillDown}
      onSelectNode={onSelectNode}
      onNavigateTab={onNavigateTab}
      onRefreshAll={onRefreshAll}
    />
  );

  const renderNodeActions = (node: GraphNodeItem) => (
    <GraphNodeActions
      node={node}
      busyAction={busyAction}
      confirmKey={confirmKey}
      setConfirmKey={setConfirmKey}
      runAction={runAction}
      probeCluster={probeCluster}
      rebootService={rebootService}
      toggleSwarmWorker={toggleSwarmWorker}
      scaleWorker={scaleWorker}
      retryQueueJob={retryQueueJob}
      retryAllDlq={retryAllDlq}
      runParitySync={runParitySync}
      toggleFailover={toggleFailover}
      addBlockedIp={addBlockedIp}
      removeBlockedIp={removeBlockedIp}
      blockedIps={blockedIps}
      updateCustomer={updateCustomer}
      ensureDomain={ensureDomain}
      platformConfig={platformConfig}
      updatePlatformConfig={updatePlatformConfig}
      topologyActions={topologyActions}
      stepUpSession={stepUpSession}
      stepUpOpen={stepUpOpen}
      setStepUpOpen={setStepUpOpen}
      stepUpMethod={stepUpMethod}
      setStepUpMethod={setStepUpMethod}
      stepUpCode={stepUpCode}
      setStepUpCode={setStepUpCode}
      stepUpBusy={stepUpBusy}
      handleVerifyStepUp={handleVerifyStepUp}
      handleExecuteTopologyAction={handleExecuteTopologyAction}
      onNavigateTab={onNavigateTab}
      onRefreshAll={onRefreshAll}
    />
  );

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
                    const otherId = edge.source === selectedNode!.id ? edge.target : edge.source;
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
                            backgroundColor: isErr ? '#ef4444' : EDGE_KIND_META[edge.kind].color,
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
