// বাংলা মন্তব্য: ১-ট্যাব ৪-লেভেল হায়ারার্কিকাল সুইমলেন অ্যাডমিন ককপিট — স্ট্যাটাস আইকন ওভারলে, হেলথ ফিল্টার, পাথ ট্রেসার, ব্লাস্ট-রেডিয়াস, কুইক অ্যাকশন ও অল-মডিউল জাম্প।

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Download,
  ExternalLink,
  GitBranch,
  LayoutGrid,
  Orbit,
  Pause,
  Play,
  RefreshCw,
  Route,
  Search,
  SlidersHorizontal,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { ADMIN_PRIMARY_GROUPS } from '../../config/adminSections';
import { useAdminVisualMap } from '../../hooks/useAdminVisualMap';
import { useAdminStore } from '../../stores/useAdminStore';
import { useAdminHealthStore } from '../../stores/useAdminHealthStore';
import { useAdminOnDemandStore } from '../../stores/useAdminOnDemandStore';
import { useControlCenterStore } from '../../stores/useControlCenterStore';
import { usePlatformStore } from '../../stores/usePlatformStore';
import { adminIncidentService } from '../../services/adminIncidentService';
import { controlCenterService } from '../../services/controlCenterService';
import { DataSourceBadge, type DataSourceKind } from '../common/DataSourceBadge';
import type { AdminAreaStatus } from '../../utils/adminHealthSummary';
import {
  computeBlastRadiusHops,
  computeShortestPathBFS,
} from '../../shared/topologyActions';
import { buildAdminGraphView } from './graph/adminGraphModel';
import type { GraphEdgeItem, GraphNodeItem } from './graph/adminGraphTypes';
import {
  SwimlaneGraphCanvas,
  type GraphStatusFilter,
} from './graph/SwimlaneGraphCanvas';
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

interface AdminMissionControlViewProps {
  onNavigateTab: (tab: string) => void;
}

export function formatRelativeTime(ts: number | null, now = Date.now()): string {
  if (!ts) return 'never';
  const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
  if (diffSec < 15) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

const OVERALL_LABEL: Record<AdminAreaStatus, string> = {
  ok: 'Healthy',
  warning: 'Attention',
  critical: 'Critical',
  unknown: 'Syncing',
};

const OVERALL_TEXT: Record<AdminAreaStatus, string> = {
  ok: 'text-emerald-600 dark:text-emerald-400',
  warning: 'text-amber-600 dark:text-amber-400',
  critical: 'text-red-600 dark:text-red-400',
  unknown: 'text-slate-500 dark:text-slate-400',
};

const ISSUE_AREA_TO_GRAPH_GROUP: Record<string, string> = {
  services: 'grp-control-runtime',
  ai: 'grp-ai-vault',
  agents: 'grp-agents-queue',
  users: 'grp-users',
  security: 'grp-security',
  deploy: 'grp-edge-ci',
  logs: 'grp-data-ops',
  settings: 'grp-clients',
};

const TAB_TO_GRAPH_PATH: Record<string, string[]> = {
  'health-monitor': ['grp-control-runtime', 'l2-render-fleet'],
  'mcp-tower': ['grp-control-runtime', 'l2-mcp-tower'],
  'architecture-map': ['grp-control-runtime'],
  incidents: ['grp-data-ops', 'l2-incidents-alerts'],
  alerts: ['grp-data-ops', 'l2-incidents-alerts'],
  'admin-logs': ['grp-data-ops', 'l2-unified-logs'],
  customers: ['grp-users', 'l2-customers'],
  'team-access': ['grp-users', 'l2-team-rbac'],
  sessions: ['grp-users', 'l2-sessions'],
  packages: ['grp-users', 'l2-packages'],
  'provider-keys': ['grp-ai-vault', 'l2-provider-keys'],
  'llm-gateway': ['grp-ai-vault', 'l2-llm-routing'],
  'usage-limits': ['grp-ai-vault', 'l2-usage-limits'],
  'task-queue': ['grp-agents-queue', 'l2-task-queue'],
  'agent-swarm': ['grp-agents-queue', 'l2-swarm-workers'],
  'external-agents': ['grp-agents-queue'],
  'memory-graph': ['grp-data-ops'],
  'compute-fleet': ['grp-agents-queue'],
  security: ['grp-security', 'l2-threats-waf'],
  'hitl-policies': ['grp-security'],
  'system-audit': ['grp-security', 'l2-audit-trail'],
  'github-pipeline': ['grp-edge-ci', 'l2-github-cicd'],
  'release-gate': ['grp-edge-ci'],
  'schema-parity': ['grp-data-ops', 'l2-supabase-db'],
  backups: ['grp-data-ops', 'l2-backups'],
  'platform-settings': ['grp-security', 'l2-platform-settings'],
};

function readInitialGraphPath(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('graphPath');
    if (!raw) return [];
    return raw
      .split('/')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 2);
  } catch {
    return [];
  }
}

export const AdminMissionControlView: React.FC<AdminMissionControlViewProps> = ({
  onNavigateTab,
}) => {
  const { summary, unifiedLogs } = useAdminVisualMap();

  // Live core store slices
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

  // Live health & provider probes
  const providers = useAdminHealthStore((s) => s.providers);
  const vault = useAdminHealthStore((s) => s.vault);
  const deployments = useAdminHealthStore((s) => s.deployments);
  const connections = useAdminHealthStore((s) => s.connections);
  const lastRefreshedAt = useAdminHealthStore((s) => s.lastRefreshedAt);
  const isRefreshing = useAdminHealthStore((s) => s.isRefreshing);

  // Control plane snapshots
  const healthSnapshot = useControlCenterStore((s) => s.healthSnapshot);
  const pendingHitlCount = useControlCenterStore((s) => s.pendingHitlCount);
  const latestDiagnose = useControlCenterStore((s) => s.latestDiagnose);

  // On-demand SWR domains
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

  // বাংলা মন্তব্য: সব সেকেন্ডারি টুল (Modules, Path Trace, Quick Ops & KPIs) একটি ইউনিফাইড ট্যাবড ড্রয়ারে সংগঠিত।
  const [toolsOpen, setToolsOpen] = useState(false);
  const [toolsTab, setToolsTab] = useState<'modules' | 'path' | 'ops'>('modules');
  const [alertSeverityFilter, setAlertSeverityFilter] = useState<'all' | 'critical' | 'warning'>('all');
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

  // Sync drill-down path with URL `?graphPath=`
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

  // Clear path trace, blast radius & expanded alert list when switching hierarchy levels
  const pathKey = graphPath.join('/');
  useEffect(() => {
    setPathStartId('');
    setPathEndId('');
    setBlastOriginNodeId(null);
    setAlertSeverityFilter('all');
    setShowAllAlerts(false);
  }, [pathKey]);

  const handleRefreshAll = useCallback(async () => {
    await Promise.allSettled([
      useAdminHealthStore.getState().refreshAll({ force: true }),
      adminIncidentService.list().then((res) => {
        setIncidents((prev) =>
          prev.length === 0 && res.incidents.length === 0 ? prev : res.incidents
        );
      }),
    ]);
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

  // বাংলা মন্তব্য: ওভারভিউ রেডিয়াল হাবে প্রতিটি মাস্টার গ্রুপের নিচে তার রিয়েল সাব-গ্রুপ শাখাগুলো তৈরি করা হচ্ছে,
  // যাতে ওভারভিউ থেকেই সরাসরি যেকোনো গ্রুপ বা সাব-গ্রুপে যাওয়া যায়।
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

  // Shortest-path & blast-radius highlighting computation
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

  // Health status breakdown counts for current graph level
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

  // Live headline KPI strip metrics
  const kpiMetrics = useMemo(() => {
    const healthySvcs = mcpServices.filter((s) => s.status === 'healthy').length;
    const totalMrr = customers.reduce((sum, c) => sum + (c.mrr || 0), 0);
    const healthyKeys = (providers ?? []).filter((p) => p.status === 'healthy').length;
    const failedDlq = queueJobs.filter((j) => j.status === 'failed' || j.status === 'dlq').length;
    const activeWorkers = swarmWorkers.filter((w) => w.status === 'active').length;
    const openInc = incidents.filter((i) => i.status !== 'resolved').length;
    return {
      services: `${healthySvcs}/${mcpServices.length}`,
      mrr: `$${totalMrr.toLocaleString()}`,
      customers: customers.length,
      keys: providers ? `${healthyKeys}/${providers.length}` : '—',
      keysBad: (providers ?? []).some((p) => p.status === 'unhealthy'),
      workers: `${activeWorkers}/${swarmWorkers.length}`,
      failedDlq,
      openInc,
    };
  }, [mcpServices, customers, providers, queueJobs, swarmWorkers, incidents]);

  // Keyboard shortcuts: `/` focuses search, `Escape` closes menus/inspector or steps up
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

  // Direct 1-click jump from Overview Radial Hub straight into a Level-2 Sub-Group (L3 entities)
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

  // Open dedicated Node Logs Modal for a specific node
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

  // Request confirmation dialog before executing emergency Restart Node or Drain Traffic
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

  // Execute audited control-plane emergency action only after explicit modal confirmation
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
        useAdminStore.getState().rebootService?.(node.serviceId);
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
    if (role === 'start') {
      setPathStartId(nodeId);
    } else {
      setPathEndId(nodeId);
    }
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
    () => (selectedNodeId ? graphView.nodes.find((n) => n.id === selectedNodeId) ?? null : null),
    [graphView.nodes, selectedNodeId]
  );

  const selectedEdge = useMemo(
    () => (selectedEdgeId ? graphView.edges.find((e) => e.id === selectedEdgeId) ?? null : null),
    [graphView.edges, selectedEdgeId]
  );

  // বাংলা মন্তব্য: বর্তমান গ্রাফ লেভেল (L1/L2/L3) অনুযায়ী Error (Critical) ও Warning — দুটোই একসাথে দেখানোর জন্য ইউনিফাইড অ্যালার্ট তালিকা তৈরি।
  const levelAlerts = useMemo(() => {
    interface LevelAlertItem {
      id: string;
      severity: 'critical' | 'warning';
      sourceLabel: string;
      title: string;
      detail: string;
      actionLabel: string;
      onPrimaryClick: () => void;
      onActionClick: () => void;
    }

    const items: LevelAlertItem[] = [];
    const coveredGroupKeys = new Set<string>();

    if (graphView.level === 1) {
      for (const issue of summary.issues) {
        if (issue.severity !== 'critical' && issue.severity !== 'warning') continue;
        const targetGroupId = ISSUE_AREA_TO_GRAPH_GROUP[issue.area];
        if (targetGroupId) {
          coveredGroupKeys.add(`${targetGroupId}:${issue.severity}`);
        }
        items.push({
          id: `issue-${issue.id}`,
          severity: issue.severity,
          sourceLabel: issue.area,
          title: issue.title,
          detail: issue.detail,
          actionLabel: issue.actionLabel || 'Fix',
          onPrimaryClick: () => {
            if (targetGroupId) {
              setGraphPath([targetGroupId]);
              setSelectedNodeId(null);
              setSelectedEdgeId(null);
            }
          },
          onActionClick: () => onNavigateTab(issue.targetTab),
        });
      }
    }

    // Current-level Error & Warning nodes (surfaces L1 warnings/errors not in summary.issues AND all L2/L3 node alerts)
    for (const node of graphView.nodes) {
      if (node.isExternalBridge) continue;
      if (node.status !== 'error' && node.status !== 'warning') continue;
      const severity: 'critical' | 'warning' = node.status === 'error' ? 'critical' : 'warning';
      if (graphView.level === 1 && coveredGroupKeys.has(`${node.id}:${severity}`)) continue;
      items.push({
        id: `node-${node.id}`,
        severity,
        sourceLabel: `L${graphView.level} node`,
        title: node.title,
        detail: `${node.statusText} · ${node.summaryLine}`,
        actionLabel: node.canDrillDown ? 'Drill In' : 'Show Logs',
        onPrimaryClick: () => handleSelectNodeOnCanvas(node),
        onActionClick: () => {
          if (node.canDrillDown) {
            handleDrillIntoNode(node);
          } else {
            handleShowNodeLogs(node);
          }
        },
      });
    }

    // Current-level Broken (Red) or Degraded (Amber) interconnections
    for (const edge of graphView.edges) {
      if (edge.health !== 'error' && edge.health !== 'warning') continue;
      const severity: 'critical' | 'warning' = edge.health === 'error' ? 'critical' : 'warning';
      items.push({
        id: `edge-${edge.id}`,
        severity,
        sourceLabel: 'link',
        title: `${edge.label} (${edge.kind})`,
        detail: edge.problemReason || edge.metricText || 'Degraded interconnection',
        actionLabel: 'Inspect Link',
        onPrimaryClick: () => handleSelectEdge(edge),
        onActionClick: () => handleSelectEdge(edge),
      });
    }

    return items.sort(
      (a, b) => Number(b.severity === 'critical') - Number(a.severity === 'critical')
    );
  }, [
    graphView.level,
    graphView.nodes,
    graphView.edges,
    summary.issues,
    onNavigateTab,
    handleSelectNodeOnCanvas,
    handleDrillIntoNode,
    handleShowNodeLogs,
    handleSelectEdge,
  ]);

  const alertCounts = useMemo(
    () => ({
      all: levelAlerts.length,
      critical: levelAlerts.filter((a) => a.severity === 'critical').length,
      warning: levelAlerts.filter((a) => a.severity === 'warning').length,
    }),
    [levelAlerts]
  );

  const visibleAlerts = useMemo(() => {
    const filtered =
      alertSeverityFilter === 'all'
        ? levelAlerts
        : levelAlerts.filter((a) => a.severity === alertSeverityFilter);
    return showAllAlerts ? filtered : filtered.slice(0, 4);
  }, [levelAlerts, alertSeverityFilter, showAllAlerts]);

  const filteredAlertTotal =
    alertSeverityFilter === 'all'
      ? alertCounts.all
      : alertSeverityFilter === 'critical'
        ? alertCounts.critical
        : alertCounts.warning;

  const brokenEdgesCount = graphView.stats.brokenEdges;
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

  const hasActiveToolIndicator = Boolean(autoPoll || (pathStartId && pathEndId));

  return (
    <div
      data-testid="admin-mission-control"
      className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-5 py-2.5"
    >
      <div className="max-w-[1680px] mx-auto space-y-2">
        {/* Level-Wise Errors & Warnings Strip — shows BOTH Critical Errors (Red) and Warnings (Amber) for current level */}
        {!isCanvasExpanded && levelAlerts.length > 0 && (
          <section
            data-testid="top-alerts-strip"
            aria-label="Level errors and warnings"
            className={`rounded-xl border px-3 py-1.5 transition-colors ${
              alertCounts.critical > 0
                ? 'border-red-500/35 bg-red-500/[0.04]'
                : 'border-amber-500/35 bg-amber-500/[0.04]'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span
                  className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap shrink-0 mr-1 ${
                    alertCounts.critical > 0
                      ? 'text-red-700 dark:text-red-300'
                      : 'text-amber-700 dark:text-amber-300'
                  }`}
                >
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>L{graphView.level} Alerts</span>
                </span>

                <button
                  type="button"
                  data-testid="alert-filter-all"
                  aria-pressed={alertSeverityFilter === 'all'}
                  onClick={() => setAlertSeverityFilter('all')}
                  className={`px-2 py-0.5 rounded-md text-[11px] font-mono tabular-nums whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    alertSeverityFilter === 'all'
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800/70'
                  }`}
                >
                  All ({alertCounts.all})
                </button>

                <button
                  type="button"
                  data-testid="alert-filter-critical"
                  aria-pressed={alertSeverityFilter === 'critical'}
                  onClick={() => setAlertSeverityFilter('critical')}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-mono tabular-nums whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    alertSeverityFilter === 'critical'
                      ? 'bg-red-600 text-white font-semibold'
                      : alertCounts.critical > 0
                        ? 'text-red-700 dark:text-red-300 hover:bg-red-500/15'
                        : 'text-slate-400 hover:bg-slate-800/50'
                  }`}
                >
                  <XCircle className="w-3 h-3 shrink-0" />
                  <span>Errors ({alertCounts.critical})</span>
                </button>

                <button
                  type="button"
                  data-testid="alert-filter-warning"
                  aria-pressed={alertSeverityFilter === 'warning'}
                  onClick={() => setAlertSeverityFilter('warning')}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-mono tabular-nums whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    alertSeverityFilter === 'warning'
                      ? 'bg-amber-500 text-slate-950 font-semibold'
                      : alertCounts.warning > 0
                        ? 'text-amber-700 dark:text-amber-300 hover:bg-amber-500/15'
                        : 'text-slate-400 hover:bg-slate-800/50'
                  }`}
                >
                  <AlertCircle className="w-3 h-3 shrink-0" />
                  <span>Warnings ({alertCounts.warning})</span>
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                {brokenEdgesCount > 0 && (
                  <button
                    type="button"
                    data-testid="broken-edges-pill"
                    onClick={handleJumpToBrokenEdge}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold bg-red-500/15 border border-red-500/45 text-red-700 dark:text-red-300 hover:bg-red-500/25 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <GitBranch className="w-3 h-3 text-red-500" />
                    <span>
                      {brokenEdgesCount} Red Link{brokenEdgesCount > 1 ? 's' : ''}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  data-testid="toggle-alerts-strip"
                  aria-expanded={!alertsCollapsed}
                  onClick={() => setAlertsCollapsed((c) => !c)}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-mono text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                  title={alertsCollapsed ? 'Expand alerts list' : 'Collapse alerts list'}
                >
                  {alertsCollapsed ? (
                    <>
                      <span>Show</span>
                      <ChevronDown className="w-3.5 h-3.5" />
                    </>
                  ) : (
                    <>
                      <span>Hide</span>
                      <ChevronUp className="w-3.5 h-3.5" />
                    </>
                  )}
                </button>
              </div>
            </div>

            {!alertsCollapsed && (
              <>
                {visibleAlerts.length === 0 ? (
                  <div className="py-1.5 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    No {alertSeverityFilter === 'critical' ? 'critical errors' : 'warnings'} at L{graphView.level}.
                  </div>
                ) : (
                  <ul
                    data-testid="admin-issue-list"
                    className="mt-1 divide-y divide-slate-200/60 dark:divide-slate-800/70"
                  >
                    {visibleAlerts.map((item) => {
                      const isCrit = item.severity === 'critical';
                      return (
                        <li
                          key={item.id}
                          data-alert-severity={item.severity}
                          className="py-1 flex items-center justify-between gap-3 text-xs"
                        >
                          <button
                            type="button"
                            onClick={item.onPrimaryClick}
                            className="min-w-0 flex-1 text-left flex items-center gap-2 hover:underline cursor-pointer"
                          >
                            <span
                              className={`px-1.5 py-0.2 rounded text-[10px] font-mono font-bold uppercase tracking-wide shrink-0 ${
                                isCrit
                                  ? 'bg-red-500/15 text-red-700 dark:text-red-300'
                                  : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                              }`}
                            >
                              {isCrit ? 'ERROR' : 'WARN'}
                            </span>
                            <span className="font-semibold text-slate-900 dark:text-white truncate">
                              {item.title}
                            </span>
                            <span className="hidden md:inline text-slate-500 dark:text-slate-400 truncate">
                              · {item.detail}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={item.onActionClick}
                            className={`px-2.5 py-0.5 rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                              isCrit
                                ? 'bg-red-600 hover:bg-red-500 text-white'
                                : 'bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/45 text-amber-800 dark:text-amber-200'
                            }`}
                          >
                            {item.actionLabel}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}

                {filteredAlertTotal > 4 && (
                  <div className="pt-1 flex justify-end">
                    <button
                      type="button"
                      onClick={() => setShowAllAlerts((v) => !v)}
                      className="text-[11px] font-mono text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
                    >
                      {showAllAlerts ? 'Show fewer' : `Show all ${filteredAlertTotal} alerts`}
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        )}

        {/* Slim Single-Row Graph Command Bar — Clean & Focused */}
        <header className="relative rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0b1222] px-3 py-2 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Left: Back + Breadcrumbs + Level + Overall Health */}
            <div className="flex items-center gap-2 min-w-0 flex-wrap">
              {graphPath.length > 0 && (
                <button
                  type="button"
                  data-testid="graph-back-btn"
                  onClick={() => {
                    setGraphPath((prev) => prev.slice(0, -1));
                    setSelectedNodeId(null);
                    setSelectedEdgeId(null);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Back
                </button>
              )}

              <nav
                aria-label="Graph hierarchy breadcrumb"
                data-testid="graph-breadcrumbs"
                className="flex items-center gap-1 text-xs min-w-0 flex-wrap"
              >
                {graphView.breadcrumbs.map((crumb, idx) => {
                  const isLast = idx === graphView.breadcrumbs.length - 1;
                  return (
                    <React.Fragment key={crumb.id}>
                      {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
                      <button
                        type="button"
                        data-testid={`breadcrumb-${crumb.id}`}
                        onClick={() => {
                          setGraphPath(crumb.path);
                          setSelectedNodeId(null);
                          setSelectedEdgeId(null);
                        }}
                        className={`px-1.5 py-0.5 rounded whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                          isLast
                            ? 'font-bold text-slate-900 dark:text-white bg-slate-100 dark:bg-slate-800'
                            : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {crumb.label}
                      </button>
                    </React.Fragment>
                  );
                })}
              </nav>

              <span
                data-testid="graph-level-badge"
                className="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold uppercase tracking-wider bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30 whitespace-nowrap shrink-0"
              >
                L{graphView.level}/3
              </span>

              <div
                data-testid="admin-overall-status"
                data-status={summary.overall}
                className="flex items-center gap-1.5 text-xs whitespace-nowrap shrink-0"
              >
                <span className={`font-semibold ${OVERALL_TEXT[summary.overall]}`}>
                  {OVERALL_LABEL[summary.overall]}
                </span>
                <DataSourceBadge
                  source={dataSourceKind}
                  ageMs={lastRefreshedAt ? Date.now() - lastRefreshedAt : undefined}
                  reason="Live admin store telemetry"
                />
                <span className="hidden xl:inline text-[11px] font-mono tabular-nums text-slate-400">
                  · {graphView.stats.totalNodes} nodes · {graphView.edges.length} links ·{' '}
                  {formatRelativeTime(lastRefreshedAt)}
                </span>
              </div>
            </div>

            {/* Right: Only 4 Clean Controls — Search, Layout Toggle (L1), Unified Tools Drawer, Refresh */}
            <div className="flex items-center gap-1.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search (/)…"
                  data-testid="graph-search-input"
                  className="w-36 sm:w-48 pl-8 pr-6 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-sky-500"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>

              <div
                data-testid="overview-layout-switcher"
                role="group"
                aria-label="Graph layout mode"
                className="inline-flex items-center p-0.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900"
              >
                <button
                  type="button"
                  data-testid="layout-mode-radial"
                  aria-pressed={overviewLayout === 'radial'}
                  onClick={() => setOverviewLayout('radial')}
                  className={`px-2 py-0.5 rounded-md text-[11px] font-mono whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    overviewLayout === 'radial'
                      ? 'bg-sky-600 text-white font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Radial Hub
                </button>
                <button
                  type="button"
                  data-testid="layout-mode-swimlane"
                  aria-pressed={overviewLayout === 'swimlane'}
                  onClick={() => setOverviewLayout('swimlane')}
                  className={`px-2 py-0.5 rounded-md text-[11px] font-mono whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    overviewLayout === 'swimlane'
                      ? 'bg-sky-600 text-white font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Swimlane
                </button>
              </div>

              <button
                type="button"
                data-testid="open-tools-menu-btn"
                aria-expanded={toolsOpen}
                onClick={() => setToolsOpen((v) => !v)}
                className={`relative inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  toolsOpen
                    ? 'bg-sky-500/15 border-sky-500/50 text-sky-700 dark:text-sky-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Tools</span>
                {hasActiveToolIndicator && (
                  <span
                    className="w-1.5 h-1.5 rounded-full bg-sky-400"
                    title="Auto-poll or Path Trace active"
                  />
                )}
              </button>

              <button
                type="button"
                data-testid="mission-refresh-btn"
                onClick={() => void handleRefreshAll()}
                disabled={isRefreshing}
                aria-label="Refresh live telemetry"
                title="Refresh live telemetry"
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {/* Unified Organized Tools Drawer (Modules | Path Trace | Ops & Telemetry) */}
          {toolsOpen && (
            <div
              data-testid="graph-tools-drawer"
              className="mt-2 pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div role="tablist" aria-label="Graph tools" className="flex items-center gap-1">
                  <button
                    type="button"
                    role="tab"
                    data-testid="tools-tab-modules"
                    aria-selected={toolsTab === 'modules'}
                    onClick={() => setToolsTab('modules')}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      toolsTab === 'modules'
                        ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/40'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 border border-transparent'
                    }`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                    <span>All Modules ({totalModuleCount})</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    data-testid="tools-tab-path"
                    aria-selected={toolsTab === 'path'}
                    onClick={() => setToolsTab('path')}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      toolsTab === 'path'
                        ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/40'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 border border-transparent'
                    }`}
                  >
                    <Route className="w-3.5 h-3.5" />
                    <span>Path Trace</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    data-testid="tools-tab-ops"
                    aria-selected={toolsTab === 'ops'}
                    onClick={() => setToolsTab('ops')}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      toolsTab === 'ops'
                        ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/40'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 border border-transparent'
                    }`}
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    <span>Ops &amp; Telemetry</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setToolsOpen(false)}
                  aria-label="Close tools drawer"
                  className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Tab 1: All Modules Quick-Jump Directory */}
              {toolsTab === 'modules' && (
                <div
                  data-testid="all-modules-panel"
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080f1e] space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      Click any module to focus it in the topology graph, or click the external icon for its full editor view.
                    </span>
                    <input
                      type="search"
                      value={moduleSearch}
                      onChange={(e) => setModuleSearch(e.target.value)}
                      placeholder="Filter modules…"
                      className="w-44 px-2.5 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2.5 max-h-[300px] overflow-y-auto pr-1">
                    {ADMIN_PRIMARY_GROUPS.map((group) => {
                      const q = moduleSearch.trim().toLowerCase();
                      const tabs = group.childTabs.filter(
                        (t) =>
                          !q || `${t.label} ${t.subtitle} ${t.tabId}`.toLowerCase().includes(q)
                      );
                      if (tabs.length === 0) return null;
                      return (
                        <div
                          key={group.id}
                          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1629] p-2.5 space-y-1.5"
                        >
                          <div className="text-[11px] font-mono font-bold uppercase tracking-wider text-sky-600 dark:text-sky-400">
                            {group.shortLabel}
                          </div>
                          <div className="space-y-0.5">
                            {tabs.map((tab) => {
                              const targetPath = TAB_TO_GRAPH_PATH[tab.tabId];
                              return (
                                <div
                                  key={tab.tabId}
                                  className="flex items-center justify-between gap-1.5 py-1 px-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800/70"
                                >
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (targetPath) {
                                        setGraphPath(targetPath);
                                        setSelectedNodeId(null);
                                        setSelectedEdgeId(null);
                                      } else {
                                        onNavigateTab(tab.tabId);
                                      }
                                      setToolsOpen(false);
                                    }}
                                    className="min-w-0 flex-1 text-left cursor-pointer"
                                  >
                                    <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                                      {tab.label}
                                    </div>
                                    <div className="text-[10px] text-slate-500 truncate">
                                      {tab.subtitle}
                                    </div>
                                  </button>
                                  <button
                                    type="button"
                                    title={`Open full ${tab.label} view`}
                                    onClick={() => {
                                      onNavigateTab(tab.tabId);
                                      setToolsOpen(false);
                                    }}
                                    className="p-1 rounded text-slate-400 hover:text-sky-500 hover:bg-sky-500/10 shrink-0 cursor-pointer"
                                  >
                                    <ExternalLink className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Tab 2: Shortest Dependency Path Tracer */}
              {toolsTab === 'path' && (
                <div
                  data-testid="path-tracer-panel"
                  className="p-3 rounded-xl border border-sky-500/35 bg-slate-50 dark:bg-[#080f1e] flex flex-wrap items-center gap-2 text-xs"
                >
                  <span className="font-mono font-semibold text-sky-600 dark:text-sky-400 uppercase text-[11px]">
                    Shortest Dependency Path:
                  </span>
                  <select
                    aria-label="Path start node"
                    data-testid="path-start-select"
                    value={pathStartId}
                    onChange={(e) => {
                      setBlastOriginNodeId(null);
                      setPathStartId(e.target.value);
                    }}
                    className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  >
                    <option value="">From node…</option>
                    {graphView.nodes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.title}
                      </option>
                    ))}
                  </select>
                  <span className="text-slate-400">→</span>
                  <select
                    aria-label="Path end node"
                    data-testid="path-end-select"
                    value={pathEndId}
                    onChange={(e) => {
                      setBlastOriginNodeId(null);
                      setPathEndId(e.target.value);
                    }}
                    className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  >
                    <option value="">To node…</option>
                    {graphView.nodes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.title}
                      </option>
                    ))}
                  </select>
                  {(pathStartId || pathEndId) && (
                    <button
                      type="button"
                      onClick={() => {
                        setPathStartId('');
                        setPathEndId('');
                      }}
                      className="px-2 py-1 rounded text-[11px] font-mono border border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Clear Path
                    </button>
                  )}
                </div>
              )}

              {/* Tab 3: Live KPI Telemetry + Global Quick Ops + Auto-Poll */}
              {toolsTab === 'ops' && (
                <div
                  data-testid="quick-ops-panel"
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080f1e] space-y-3"
                >
                  {/* Live KPI Summary Tiles (Click any tile to jump into that group) */}
                  <div
                    data-testid="graph-kpi-ribbon"
                    className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setGraphPath(['grp-control-runtime']);
                        setToolsOpen(false);
                      }}
                      className="text-left px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1629] hover:border-sky-500/60 transition-colors cursor-pointer"
                    >
                      <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
                        Services
                      </div>
                      <div className="mt-0.5 text-sm font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                        {kpiMetrics.services}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setGraphPath(['grp-users']);
                        setToolsOpen(false);
                      }}
                      className="text-left px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1629] hover:border-sky-500/60 transition-colors cursor-pointer"
                    >
                      <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
                        Users · MRR
                      </div>
                      <div className="mt-0.5 text-sm font-mono font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                        {kpiMetrics.customers} · {kpiMetrics.mrr}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setGraphPath(['grp-ai-vault']);
                        setToolsOpen(false);
                      }}
                      className="text-left px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1629] hover:border-sky-500/60 transition-colors cursor-pointer"
                    >
                      <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
                        AI Keys
                      </div>
                      <div
                        className={`mt-0.5 text-sm font-mono font-bold tabular-nums ${
                          kpiMetrics.keysBad
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {kpiMetrics.keys}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setGraphPath(['grp-agents-queue']);
                        setToolsOpen(false);
                      }}
                      className="text-left px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1629] hover:border-sky-500/60 transition-colors cursor-pointer"
                    >
                      <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
                        Workers · DLQ
                      </div>
                      <div
                        className={`mt-0.5 text-sm font-mono font-bold tabular-nums ${
                          kpiMetrics.failedDlq > 0
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {kpiMetrics.workers} · {kpiMetrics.failedDlq} DLQ
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setGraphPath(['grp-data-ops']);
                        setToolsOpen(false);
                      }}
                      className="text-left px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1629] hover:border-sky-500/60 transition-colors cursor-pointer"
                    >
                      <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
                        Incidents
                      </div>
                      <div
                        className={`mt-0.5 text-sm font-mono font-bold tabular-nums ${
                          kpiMetrics.openInc > 0
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {kpiMetrics.openInc} open
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (brokenEdgesCount > 0) handleJumpToBrokenEdge();
                        setToolsOpen(false);
                      }}
                      className={`text-left px-2.5 py-2 rounded-lg border transition-colors cursor-pointer ${
                        brokenEdgesCount > 0
                          ? 'border-red-500/50 bg-red-500/10 hover:bg-red-500/15'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1629]'
                      }`}
                    >
                      <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        Links
                      </div>
                      <div
                        className={`mt-0.5 text-sm font-mono font-bold tabular-nums ${
                          brokenEdgesCount > 0
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {brokenEdgesCount > 0 ? `${brokenEdgesCount} Red Faults` : 'All Clear'}
                      </div>
                    </button>
                  </div>

                  {/* Quick Ops Action Bar */}
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <button
                      type="button"
                      data-testid="mission-autopoll-toggle"
                      aria-pressed={autoPoll}
                      onClick={() => setAutoPoll((v) => !v)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg font-medium border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                        autoPoll
                          ? 'bg-sky-500/15 border-sky-500/50 text-sky-700 dark:text-sky-300'
                          : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
                      }`}
                    >
                      {autoPoll ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                      <span>Auto-Poll 30s</span>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        setToolsOpen(false);
                        await probeCluster();
                        await handleRefreshAll();
                        setOpsToast({ kind: 'ok', text: 'Cluster health probe finished' });
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-medium whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Probe All Services
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        retryAllDlq();
                        setToolsOpen(false);
                        setOpsToast({ kind: 'ok', text: 'Re-queued all failed DLQ jobs' });
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-amber-500/50 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 font-medium whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Wrench className="w-3.5 h-3.5" />
                      Retry All DLQ ({kpiMetrics.failedDlq})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        runParitySync();
                        setToolsOpen(false);
                        setOpsToast({ kind: 'ok', text: 'Schema parity sync triggered' });
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-emerald-500/50 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 font-medium whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Sync Schema Parity
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onNavigateTab('architecture-map');
                        setToolsOpen(false);
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800 font-medium whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Orbit className="w-3.5 h-3.5" />
                      Planetary Map
                    </button>
                    <button
                      type="button"
                      onClick={handleExportGraphJson}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800 font-medium whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Export JSON
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {opsToast && (
            <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg text-xs bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300">
              <span>{opsToast.text}</span>
              <button type="button" onClick={() => setOpsToast(null)} aria-label="Dismiss notice">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </header>

        {/* Main Split Viewport: Universal Round-Orb Radial Hub (L1/L2/L3) or Swimlane Canvas + Inspector */}
        <div className="flex flex-col lg:flex-row gap-3 items-stretch">
          {(() => {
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
            return overviewLayout === 'radial' ? (
              <RadialOverviewGraphCanvas
                {...commonCanvasProps}
                subGroupBranches={graphView.level === 1 ? radialSubGroupBranches : []}
                onSelectGroupNode={handleSelectNodeOnCanvas}
                onJumpToSubGroup={handleJumpToSubGroupFromOverview}
              />
            ) : (
              <SwimlaneGraphCanvas {...commonCanvasProps} onSelectNode={handleSelectNodeOnCanvas} />
            );
          })()}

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

        {/* Dedicated Node System & Health Logs Modal */}
        <NodeLogsModal
          node={logModalNode}
          onClose={() => setLogModalNode(null)}
          onRefresh={handleRefreshAll}
          onOpenFullView={onNavigateTab}
        />

        {/* Emergency Maintenance Confirmation Dialog (Restart Node / Drain Traffic) */}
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
