// বাংলা মন্তব্য: ১-ট্যাব ৪-লেভেল হায়ারার্কিকাল সুইমলেন ও রেডিয়াল অ্যাডমিন ককপিট অর্কেস্ট্রেটর।

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ADMIN_PRIMARY_GROUPS } from '../../config/adminSections';
import { useAdminVisualMap } from '../../hooks/useAdminVisualMap';
import { useAdminStore } from '../../stores/useAdminStore';
import { useAdminHealthStore } from '../../stores/useAdminHealthStore';
import { useAdminOnDemandStore } from '../../stores/useAdminOnDemandStore';
import { useControlCenterStore } from '../../stores/useControlCenterStore';
import { usePlatformStore } from '../../stores/usePlatformStore';
import { adminIncidentService } from '../../services/adminIncidentService';
import { controlCenterService } from '../../services/controlCenterService';
import { logSettledRejections } from '../../utils/settledDiagnostics';
import type { DataSourceKind } from '../common/DataSourceBadge';
import { computeBlastRadiusHops, computeShortestPathBFS } from '../../shared/topologyActions';
import { buildAdminGraphView } from './graph/adminGraphModel';
import type { GraphEdgeItem, GraphNodeItem } from './graph/adminGraphTypes';
import { SwimlaneGraphCanvas, type GraphStatusFilter } from './graph/SwimlaneGraphCanvas';
import {
  RadialOverviewGraphCanvas,
  type RadialSubGroupBranch,
} from './graph/RadialOverviewGraphCanvas';
import { GraphLeafInspector } from './graph/GraphLeafInspector';
import { NodeLogsModal, type NodeLogsModalTarget } from './graph/NodeLogsModal';
import {
  NodeMaintenanceConfirmModal,
  type EmergencyMaintenanceAction,
  type NodeMaintenanceTarget,
} from './graph/NodeMaintenanceConfirmModal';
import {
  buildMissionLevelAlerts,
  computeMissionKpiMetrics,
  formatRelativeTime,
  readInitialGraphPath,
} from './mission-control/missionControlHelpers';
import { MissionLevelAlertsStrip } from './mission-control/MissionLevelAlertsStrip';
import { MissionCommandHeader } from './mission-control/MissionCommandHeader';
import { AdminControlDirectory } from './AdminControlDirectory';

export { formatRelativeTime };

interface AdminMissionControlViewProps {
  onNavigateTab: (tab: string) => void;
}

export const AdminMissionControlView: React.FC<AdminMissionControlViewProps> = ({
  onNavigateTab,
}) => {
  const { summary, unifiedLogs } = useAdminVisualMap();

  const mcpServices = useAdminStore((s) => s.mcpServices);
  const customers = useAdminStore((s) => s.customers);
  const gatewayRoutes = useAdminStore((s) => s.gatewayRoutes);
  const swarmWorkers = useAdminStore((s) => s.swarmWorkers);
  const queueJobs = useAdminStore((s) => s.queueJobs);
  const securityEvents = useAdminStore((s) => s.securityEvents);
  const blockedIps = useAdminStore((s) => s.blockedIps);
  const auditRecords = useAdminStore((s) => s.auditRecords);
  const schemaTables = useAdminStore((s) => s.schemaTables);
  const probeCluster = useAdminStore((s) => s.probeCluster);
  const retryAllDlq = useAdminStore((s) => s.retryAllDlq);
  const runParitySync = useAdminStore((s) => s.runParitySync);

  const providers = useAdminHealthStore((s) => s.providers);
  const vault = useAdminHealthStore((s) => s.vault);
  const deployments = useAdminHealthStore((s) => s.deployments);
  const connections = useAdminHealthStore((s) => s.connections);
  const lastRefreshedAt = useAdminHealthStore((s) => s.lastRefreshedAt);
  const isRefreshing = useAdminHealthStore((s) => s.isRefreshing);

  const healthSnapshot = useControlCenterStore((s) => s.healthSnapshot);
  const pendingHitlCount = useControlCenterStore((s) => s.pendingHitlCount);
  const latestDiagnose = useControlCenterStore((s) => s.latestDiagnose);

  const teamData = useAdminOnDemandStore((s) => s.team);
  const sessionsData = useAdminOnDemandStore((s) => s.sessions);
  const packagesData = useAdminOnDemandStore((s) => s.packages);
  const backupsData = useAdminOnDemandStore((s) => s.backups);
  const alertsData = useAdminOnDemandStore((s) => s.alerts);

  const platformConfig = usePlatformStore((s) => s.config);

  const [graphPath, setGraphPath] = useState<string[]>(readInitialGraphPath);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [statusFilter, setStatusFilter] = useState<GraphStatusFilter>('all');
  const [autoPoll, setAutoPoll] = useState(false);
  const [isCanvasExpanded, setIsCanvasExpanded] = useState(false);
  const [overviewLayout, setOverviewLayout] = useState<'radial' | 'swimlane'>('radial');
  const [logModalNode, setLogModalNode] = useState<NodeLogsModalTarget | null>(null);
  const [pendingMaintenance, setPendingMaintenance] = useState<{
    node: NodeMaintenanceTarget;
    action: EmergencyMaintenanceAction;
  } | null>(null);

  const [toolsOpen, setToolsOpen] = useState(false);
  const [toolsTab, setToolsTab] = useState<'modules' | 'path' | 'ops'>('modules');
  const [alertSeverityFilter, setAlertSeverityFilter] = useState<'all' | 'critical' | 'warning'>(
    'all'
  );
  const [alertsCollapsed, setAlertsCollapsed] = useState(false);
  const [showAllAlerts, setShowAllAlerts] = useState(false);
  const [moduleSearch, setModuleSearch] = useState('');
  const [pathStartId, setPathStartId] = useState('');
  const [pathEndId, setPathEndId] = useState('');
  const [blastOriginNodeId, setBlastOriginNodeId] = useState<string | null>(null);
  const [opsToast, setOpsToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [incidents, setIncidents] = useState(() => adminIncidentService.getCached());
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const dataSourceKind: DataSourceKind = lastRefreshedAt
    ? 'live'
    : healthSnapshot || mcpServices.length > 0 || customers.length > 0
      ? 'degraded'
      : 'unknown';

  useEffect(() => {
    if (typeof window === 'undefined' || !window.history?.replaceState) return;
    try {
      const url = new URL(window.location.href);
      if (graphPath.length > 0) {
        url.searchParams.set('graphPath', graphPath.join('/'));
      } else {
        url.searchParams.delete('graphPath');
      }
      window.history.replaceState({}, '', url.toString());
    } catch {
      // ignore in restricted environments
    }
  }, [graphPath]);

  const pathKey = graphPath.join('/');
  useEffect(() => {
    setPathStartId('');
    setPathEndId('');
    setBlastOriginNodeId(null);
    setAlertSeverityFilter('all');
    setShowAllAlerts(false);
  }, [pathKey]);

  const handleRefreshAll = useCallback(async () => {
    const settled = await Promise.allSettled([
      useAdminHealthStore.getState().refreshAll({ force: true }),
      adminIncidentService.list().then((res) => {
        setIncidents((prev) =>
          prev.length === 0 && res.incidents.length === 0 ? prev : res.incidents
        );
      }),
    ]);
    logSettledRejections('AdminMissionControlView.refreshAll', settled);
  }, []);

  useEffect(() => {
    if (!autoPoll) return;
    const id = setInterval(() => {
      void handleRefreshAll();
    }, 30000);
    return () => clearInterval(id);
  }, [autoPoll, handleRefreshAll]);

  const graphDataInput = useMemo(
    () => ({
      summary,
      unifiedLogs,
      mcpServices,
      customers,
      gatewayRoutes,
      swarmWorkers,
      queueJobs,
      securityEvents,
      blockedIps,
      auditRecords,
      schemaTables,
      providers,
      vault,
      deployments,
      connections,
      healthSnapshot,
      pendingHitlCount,
      releaseGate: latestDiagnose?.releaseGate ?? null,
      incidents,
      teamData,
      sessionsData,
      packagesData,
      backupsData,
      alertsData,
      platformConfig,
      lastRefreshedAt,
      dataSourceKind,
    }),
    [
      summary,
      unifiedLogs,
      mcpServices,
      customers,
      gatewayRoutes,
      swarmWorkers,
      queueJobs,
      securityEvents,
      blockedIps,
      auditRecords,
      schemaTables,
      providers,
      vault,
      deployments,
      connections,
      healthSnapshot,
      pendingHitlCount,
      latestDiagnose,
      incidents,
      teamData,
      sessionsData,
      packagesData,
      backupsData,
      alertsData,
      platformConfig,
      lastRefreshedAt,
      dataSourceKind,
    ]
  );

  const graphView = useMemo(
    () => buildAdminGraphView(graphPath, graphDataInput),
    [graphPath, graphDataInput]
  );

  const radialSubGroupBranches = useMemo<RadialSubGroupBranch[]>(() => {
    if (graphView.level !== 1 || overviewLayout !== 'radial') return [];
    return graphView.nodes.map((groupNode) => {
      const l2 = buildAdminGraphView([groupNode.id], graphDataInput);
      return {
        groupId: groupNode.id,
        subNodes: l2.nodes.filter((n) => !n.isExternalBridge),
      };
    });
  }, [graphView.level, graphView.nodes, overviewLayout, graphDataInput]);

  const highlightState = useMemo(() => {
    const simpleEdges = graphView.edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
    }));

    if (pathStartId && pathEndId && pathStartId !== pathEndId) {
      const res = computeShortestPathBFS(pathStartId, pathEndId, simpleEdges);
      if (res.found) {
        const hasFault = res.edgeIds.some(
          (eid) => graphView.edges.find((e) => e.id === eid)?.health === 'error'
        );
        return {
          nodeIds: new Set(res.nodeIds),
          edgeIds: new Set(res.edgeIds),
          label: `Path: ${res.edgeIds.length} hop${res.edgeIds.length > 1 ? 's' : ''}${hasFault ? ' · RED FAULT ON PATH' : ' · Clear'}`,
        };
      }
      return {
        nodeIds: new Set([pathStartId, pathEndId]),
        edgeIds: new Set<string>(),
        label: 'No direct path found between selected nodes at this level',
      };
    }

    if (blastOriginNodeId) {
      const hops = computeBlastRadiusHops(blastOriginNodeId, simpleEdges, 3);
      const nodeIds = new Set<string>([blastOriginNodeId, ...hops.map((h) => h.nodeId)]);
      const edgeIds = new Set<string>(
        graphView.edges
          .filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target))
          .map((e) => e.id)
      );
      const originNode = graphView.nodes.find((n) => n.id === blastOriginNodeId);
      return {
        nodeIds,
        edgeIds,
        label: `Blast Radius (${originNode?.title || blastOriginNodeId}): ${hops.length} impacted node${hops.length === 1 ? '' : 's'}`,
      };
    }

    return { nodeIds: null, edgeIds: null, label: null };
  }, [graphView.edges, graphView.nodes, pathStartId, pathEndId, blastOriginNodeId]);

  const statusCounts = useMemo(() => {
    const internal = graphView.nodes.filter((n) => !n.isExternalBridge);
    return {
      all: internal.length,
      healthy: internal.filter((n) => n.status === 'healthy').length,
      warning: internal.filter((n) => n.status === 'warning').length,
      error: internal.filter((n) => n.status === 'error').length,
      unknown: internal.filter((n) => n.status === 'unknown').length,
    };
  }, [graphView.nodes]);

  const kpiMetrics = useMemo(
    () =>
      computeMissionKpiMetrics({
        mcpServices,
        customers,
        providers,
        queueJobs,
        swarmWorkers,
        incidents,
      }),
    [mcpServices, customers, providers, queueJobs, swarmWorkers, incidents]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === '/' && !inInput) {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'Escape') {
        if (toolsOpen) {
          setToolsOpen(false);
        } else if (selectedNodeId || selectedEdgeId) {
          setSelectedNodeId(null);
          setSelectedEdgeId(null);
        } else if (graphPath.length > 0 && !inInput) {
          setGraphPath((prev) => prev.slice(0, -1));
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toolsOpen, selectedNodeId, selectedEdgeId, graphPath.length]);

  const hydrateForNode = useCallback((node: GraphNodeItem) => {
    if (node.hydrateGroup) {
      void useAdminStore.getState().fetchGroupCollections?.(node.hydrateGroup);
    }
    if (node.hydrateDomains && node.hydrateDomains.length > 0) {
      void useAdminOnDemandStore.getState().ensureGroupDomains(node.hydrateDomains);
    }
  }, []);

  const handleDrillIntoNode = useCallback(
    (node: GraphNodeItem) => {
      hydrateForNode(node);
      if (node.isExternalBridge && node.externalTargetPath) {
        setGraphPath(node.externalTargetPath);
        setSelectedNodeId(null);
        setSelectedEdgeId(null);
        return;
      }
      if (node.level === 1 && node.canDrillDown) {
        setGraphPath([node.id]);
        setSelectedNodeId(null);
        setSelectedEdgeId(null);
        return;
      }
      if (node.level === 2 && node.canDrillDown && node.parentId) {
        setGraphPath([node.parentId, node.id]);
        setSelectedNodeId(null);
        setSelectedEdgeId(null);
        return;
      }
      setSelectedEdgeId(null);
      setSelectedNodeId(node.id);
    },
    [hydrateForNode]
  );

  const handleSelectNodeOnCanvas = useCallback(
    (node: GraphNodeItem) => {
      if (node.canDrillDown) {
        handleDrillIntoNode(node);
      } else {
        hydrateForNode(node);
        setSelectedEdgeId(null);
        setSelectedNodeId(node.id);
      }
    },
    [handleDrillIntoNode, hydrateForNode]
  );

  const handleInspectNode = useCallback(
    (node: GraphNodeItem) => {
      hydrateForNode(node);
      setSelectedEdgeId(null);
      setSelectedNodeId(node.id);
    },
    [hydrateForNode]
  );

  const handleJumpToSubGroupFromOverview = useCallback(
    (groupId: string, subNode: GraphNodeItem) => {
      const parentGroup = graphView.nodes.find((n) => n.id === groupId);
      if (parentGroup) hydrateForNode(parentGroup);
      hydrateForNode(subNode);
      setSelectedNodeId(null);
      setSelectedEdgeId(null);
      if (subNode.canDrillDown) {
        setGraphPath([groupId, subNode.id]);
      } else {
        setGraphPath([groupId]);
        setSelectedNodeId(subNode.id);
      }
    },
    [graphView.nodes, hydrateForNode]
  );

  const handleShowNodeLogs = useCallback(
    (node: GraphNodeItem) => {
      hydrateForNode(node);
      setLogModalNode({
        id: node.id,
        title: node.title,
        subtitle: node.subtitle,
        status: node.status,
        statusText: node.statusText,
        latencyMs: node.latencyMs,
        metrics: node.metrics,
        logs: node.logs,
        legacyTabId: node.legacyTabId,
      });
    },
    [hydrateForNode]
  );

  const handleRequestNodeMaintenance = useCallback(
    (node: GraphNodeItem, action: EmergencyMaintenanceAction) => {
      const payloadSvcId =
        typeof node.payload?.serviceId === 'string' ? node.payload.serviceId : undefined;
      setPendingMaintenance({
        action,
        node: {
          id: node.id,
          topologyNodeId: node.topologyNodeId || node.id,
          title: node.title,
          subtitle: node.subtitle,
          status: node.status,
          statusText: node.statusText,
          blastRadius: node.blastRadius,
          entityType: node.entityType,
          serviceId: payloadSvcId,
        },
      });
    },
    []
  );

  const handleRestartNode = useCallback(
    (node: GraphNodeItem) => handleRequestNodeMaintenance(node, 'restart'),
    [handleRequestNodeMaintenance]
  );

  const handleDrainNode = useCallback(
    (node: GraphNodeItem) => handleRequestNodeMaintenance(node, 'drain'),
    [handleRequestNodeMaintenance]
  );

  const handleConfirmNodeMaintenance = useCallback(
    async ({
      node,
      action,
      reason,
    }: {
      node: NodeMaintenanceTarget;
      action: EmergencyMaintenanceAction;
      reason: string;
    }) => {
      const actionId = action === 'restart' ? 'restart_request' : 'maintenance_on';
      if (action === 'restart' && node.entityType === 'service' && node.serviceId) {
        void useAdminStore.getState().rebootService?.(node.serviceId);
      }
      const res = await controlCenterService.executeTopologyAction({
        nodeId: node.topologyNodeId || node.id,
        nodeLabel: node.title,
        actionId,
        reason,
      });
      setPendingMaintenance(null);
      setOpsToast({
        kind: res.success ? 'ok' : 'err',
        text:
          res.message ||
          `${action === 'restart' ? 'Restart Node' : 'Drain Traffic'} ${res.outcome} for ${node.title}`,
      });
    },
    []
  );

  const handleSelectEdge = useCallback((edge: GraphEdgeItem) => {
    setSelectedNodeId(null);
    setSelectedEdgeId(edge.id);
  }, []);

  const handleClearSelection = useCallback(() => {
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
  }, []);

  const handleJumpToBrokenEdge = useCallback(() => {
    const firstBroken = graphView.edges.find((e) => e.health === 'error');
    if (firstBroken) {
      setSelectedNodeId(null);
      setSelectedEdgeId(firstBroken.id);
    }
  }, [graphView.edges]);

  const handleToggleBlastRadius = useCallback((nodeId: string) => {
    setPathStartId('');
    setPathEndId('');
    setBlastOriginNodeId((prev) => (prev === nodeId ? null : nodeId));
  }, []);

  const handleSetPathEndpoint = useCallback((role: 'start' | 'end', nodeId: string) => {
    setBlastOriginNodeId(null);
    if (role === 'start') setPathStartId(nodeId);
    else setPathEndId(nodeId);
    setToolsTab('path');
    setToolsOpen(true);
  }, []);

  const handleExportGraphJson = useCallback(() => {
    try {
      const blob = new Blob([JSON.stringify(graphView, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `supremeai-graph-l${graphView.level}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setOpsToast({ kind: 'ok', text: 'Graph telemetry JSON exported' });
    } catch {
      setOpsToast({ kind: 'err', text: 'Unable to export JSON in this environment' });
    }
    setToolsOpen(false);
  }, [graphView]);

  const selectedNode = useMemo(
    () => (selectedNodeId ? (graphView.nodes.find((n) => n.id === selectedNodeId) ?? null) : null),
    [graphView.nodes, selectedNodeId]
  );

  const selectedEdge = useMemo(
    () => (selectedEdgeId ? (graphView.edges.find((e) => e.id === selectedEdgeId) ?? null) : null),
    [graphView.edges, selectedEdgeId]
  );

  const levelAlerts = useMemo(
    () =>
      buildMissionLevelAlerts({
        graphView,
        summaryIssues: summary.issues,
        onNavigateTab,
        onSelectGroupPath: (groupId) => {
          setGraphPath([groupId]);
          setSelectedNodeId(null);
          setSelectedEdgeId(null);
        },
        onSelectNodeOnCanvas: handleSelectNodeOnCanvas,
        onDrillIntoNode: handleDrillIntoNode,
        onShowNodeLogs: handleShowNodeLogs,
        onSelectEdge: handleSelectEdge,
      }),
    [
      graphView,
      summary.issues,
      onNavigateTab,
      handleSelectNodeOnCanvas,
      handleDrillIntoNode,
      handleShowNodeLogs,
      handleSelectEdge,
    ]
  );

  const alertCounts = useMemo(
    () => ({
      all: levelAlerts.length,
      critical: levelAlerts.filter((a) => a.severity === 'critical').length,
      warning: levelAlerts.filter((a) => a.severity === 'warning').length,
    }),
    [levelAlerts]
  );

  const totalModuleCount = useMemo(
    () => ADMIN_PRIMARY_GROUPS.reduce((sum, g) => sum + g.childTabs.length, 0),
    []
  );

  const handleStatusFilterChange = useCallback((next: GraphStatusFilter) => {
    setStatusFilter(next);
    if (next !== 'all') setIssuesOnly(false);
  }, []);

  const handleToggleIssuesOnly = useCallback(() => {
    setIssuesOnly((v) => !v);
    setStatusFilter('all');
  }, []);

  const commonCanvasProps = {
    view: graphView,
    selectedNodeId,
    selectedEdgeId,
    searchQuery,
    issuesOnly,
    statusFilter,
    statusCounts,
    onStatusFilterChange: handleStatusFilterChange,
    onToggleIssuesOnly: handleToggleIssuesOnly,
    highlightedNodeIds: highlightState.nodeIds,
    highlightedEdgeIds: highlightState.edgeIds,
    highlightModeLabel: highlightState.label,
    onClearHighlight: () => {
      setPathStartId('');
      setPathEndId('');
      setBlastOriginNodeId(null);
    },
    isExpanded: isCanvasExpanded,
    onToggleExpand: () => setIsCanvasExpanded((v) => !v),
    onInspectNode: handleInspectNode,
    onShowNodeLogs: handleShowNodeLogs,
    onRestartNode: handleRestartNode,
    onDrainNode: handleDrainNode,
    onSelectEdge: handleSelectEdge,
    onClearSelection: handleClearSelection,
  };

  return (
    <div
      data-testid="admin-mission-control"
      className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-5 py-2.5"
    >
      <div className="max-w-[1680px] mx-auto space-y-2">
        {!isCanvasExpanded && levelAlerts.length > 0 && (
          <MissionLevelAlertsStrip
            level={graphView.level}
            levelAlerts={levelAlerts}
            alertCounts={alertCounts}
            alertSeverityFilter={alertSeverityFilter}
            onChangeSeverityFilter={setAlertSeverityFilter}
            brokenEdgesCount={graphView.stats.brokenEdges}
            onJumpToBrokenEdge={handleJumpToBrokenEdge}
            alertsCollapsed={alertsCollapsed}
            onToggleCollapsed={() => setAlertsCollapsed((c) => !c)}
            showAllAlerts={showAllAlerts}
            onToggleShowAll={() => setShowAllAlerts((v) => !v)}
          />
        )}

        {!isCanvasExpanded && <AdminControlDirectory onNavigateTab={onNavigateTab} />}

        <MissionCommandHeader
          graphPath={graphPath}
          graphView={graphView}
          overallStatus={summary.overall}
          dataSourceKind={dataSourceKind}
          lastRefreshedAt={lastRefreshedAt}
          isRefreshing={isRefreshing}
          onBack={() => {
            setGraphPath((prev) => prev.slice(0, -1));
            setSelectedNodeId(null);
            setSelectedEdgeId(null);
          }}
          onSelectGraphPath={(nextPath) => {
            setGraphPath(nextPath);
            setSelectedNodeId(null);
            setSelectedEdgeId(null);
          }}
          searchInputRef={searchInputRef}
          searchQuery={searchQuery}
          onChangeSearchQuery={setSearchQuery}
          overviewLayout={overviewLayout}
          onChangeOverviewLayout={setOverviewLayout}
          toolsOpen={toolsOpen}
          onToggleToolsOpen={() => setToolsOpen((v) => !v)}
          onCloseTools={() => setToolsOpen(false)}
          hasActiveToolIndicator={Boolean(autoPoll || (pathStartId && pathEndId))}
          onRefreshAll={() => void handleRefreshAll()}
          toolsTab={toolsTab}
          onChangeToolsTab={setToolsTab}
          totalModuleCount={totalModuleCount}
          moduleSearch={moduleSearch}
          onChangeModuleSearch={setModuleSearch}
          onNavigateTab={onNavigateTab}
          pathStartId={pathStartId}
          pathEndId={pathEndId}
          onChangePathStart={(id) => {
            setBlastOriginNodeId(null);
            setPathStartId(id);
          }}
          onChangePathEnd={(id) => {
            setBlastOriginNodeId(null);
            setPathEndId(id);
          }}
          onClearPath={() => {
            setPathStartId('');
            setPathEndId('');
          }}
          kpiMetrics={kpiMetrics}
          brokenEdgesCount={graphView.stats.brokenEdges}
          onJumpToBrokenEdge={handleJumpToBrokenEdge}
          autoPoll={autoPoll}
          onToggleAutoPoll={() => setAutoPoll((v) => !v)}
          onProbeAllCluster={async () => {
            setToolsOpen(false);
            await probeCluster();
            await handleRefreshAll();
            setOpsToast({ kind: 'ok', text: 'Cluster health probe finished' });
          }}
          onRetryAllDlq={() => {
            retryAllDlq();
            setToolsOpen(false);
            setOpsToast({ kind: 'ok', text: 'Re-queued all failed DLQ jobs' });
          }}
          onSyncSchemaParity={() => {
            runParitySync();
            setToolsOpen(false);
            setOpsToast({ kind: 'ok', text: 'Schema parity sync triggered' });
          }}
          onExportGraphJson={handleExportGraphJson}
          opsToast={opsToast}
          onDismissOpsToast={() => setOpsToast(null)}
        />

        <div className="flex flex-col lg:flex-row gap-3 items-stretch">
          {overviewLayout === 'radial' ? (
            <RadialOverviewGraphCanvas
              {...commonCanvasProps}
              subGroupBranches={graphView.level === 1 ? radialSubGroupBranches : []}
              onSelectGroupNode={handleSelectNodeOnCanvas}
              onJumpToSubGroup={handleJumpToSubGroupFromOverview}
            />
          ) : (
            <SwimlaneGraphCanvas {...commonCanvasProps} onSelectNode={handleSelectNodeOnCanvas} />
          )}

          {(selectedNode || selectedEdge) && (
            <GraphLeafInspector
              view={graphView}
              selectedNode={selectedNode}
              selectedEdge={selectedEdge}
              dataSourceKind={dataSourceKind}
              onClose={handleClearSelection}
              onDrillDown={handleDrillIntoNode}
              onSelectNode={handleInspectNode}
              onSelectEdge={handleSelectEdge}
              onNavigateTab={onNavigateTab}
              onRefreshAll={handleRefreshAll}
              blastRadiusActive={Boolean(selectedNode && blastOriginNodeId === selectedNode.id)}
              onToggleBlastRadius={handleToggleBlastRadius}
              onSetPathEndpoint={handleSetPathEndpoint}
            />
          )}
        </div>

        <NodeLogsModal
          node={logModalNode}
          onClose={() => setLogModalNode(null)}
          onRefresh={handleRefreshAll}
          onOpenFullView={onNavigateTab}
        />

        <NodeMaintenanceConfirmModal
          pending={pendingMaintenance}
          onCancel={() => setPendingMaintenance(null)}
          onConfirm={handleConfirmNodeMaintenance}
        />
      </div>
    </div>
  );
};

export default AdminMissionControlView;
