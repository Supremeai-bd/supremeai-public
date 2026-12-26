import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { env } from '../../config/env';
import { useI18n } from '../../utils/i18n';
import { useDataSource } from '../../hooks/useDataSource';
import { adminIncidentService } from '../../services/adminIncidentService';
import { controlCenterService } from '../../services/controlCenterService';
import { toast } from '../../stores/useToastStore';
import { VisualQueueConveyor } from './VisualQueueConveyor';
import { ProviderRadar } from './ProviderRadar';
import {
  buildPlanetaryLayout,
  mapOverviewToMeshNodes,
  STATUS_META,
  SUPREMEAI_MESH_EDGES,
  type MeshNode,
  type MeshNodeKind,
  type OverviewMeshPayload,
} from './meshGraphLayout';
import { TopologyNodeDrawer } from './TopologyNodeDrawer';
import { TopologyConstellationView } from './TopologyConstellationView';
import { NodeLogsModal, type NodeLogsModalTarget } from './graph/NodeLogsModal';
import {
  NodeMaintenanceConfirmModal,
  type EmergencyMaintenanceAction,
  type NodeMaintenanceTarget,
} from './graph/NodeMaintenanceConfirmModal';
import {
  computeNeighborTopology,
  computeShortestPathBFS,
  type TopologyActionId,
} from '../../shared/topologyActions';
import type { TopologyNodeAuditEvent } from '../../types/controlCenter';
import {
  buildNodeLogsModalTarget,
  ECOSYSTEM_EDGES,
  ECOSYSTEM_NODES,
  meshNodeToDrawerDef,
  RENDER_7_SERVICES,
  RENDER_EDGES,
  type IncidentStage,
  type NodeHealth,
  type NodeIncident,
  type NodeLogModalParams,
  type OverviewTelemetryMeta,
  type ServiceNodeDef,
  type TopologyViewMode,
} from './topology/topologyCatalog';
import { runTopologyLiveProbes } from './topology/runTopologyLiveProbes';
import {
  TopologyCodebaseMatrix,
  TopologyHeaderAndStrips,
} from './topology/TopologyHeaderAndStrips';
import { TopologyGraphToolbar } from './topology/TopologyGraphToolbar';
import { PlanetaryMeshSvgCanvas } from './topology/PlanetaryMeshSvgCanvas';
import { EcosystemServiceSvgCanvas } from './topology/EcosystemServiceSvgCanvas';

export {
  ECOSYSTEM_EDGES,
  ECOSYSTEM_NODES,
  RENDER_7_SERVICES,
  RENDER_EDGES,
  type NodeHealth,
  type ServiceNodeDef,
  type TopologyViewMode,
};

interface AdminArchitectureTopologyViewProps {
  onNavigateTab?: (tab: string) => void;
}

// বাংলা মন্তব্য: আর্কিটেকচার টপোলজি প্রধান অর্কেস্ট্রেটর — প্রোবিং, ফিল্টারিং, ড্রয়ার ও সাব-ক্যানভাস সমন্বয় করে।
export const AdminArchitectureTopologyView: React.FC<AdminArchitectureTopologyViewProps> = ({
  onNavigateTab,
}) => {
  const { t } = useI18n();
  const [viewMode, setViewMode] = useState<TopologyViewMode>('planetary-mesh');
  const [healthMap, setHealthMap] = useState<Record<string, NodeHealth>>({});
  const [latencyHistory, setLatencyHistory] = useState<Record<string, number[]>>({});
  const [probeMeta, setProbeMeta] = useState<{ at?: number; error?: string; okCount?: number }>({});
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<[string, string] | null>(null);
  const [graphSearch, setGraphSearch] = useState('');
  const [kindFilter, setKindFilter] = useState<MeshNodeKind | 'all'>('all');
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [pathStartId, setPathStartId] = useState('');
  const [pathEndId, setPathEndId] = useState('');
  const [zoomScale, setZoomScale] = useState(1);
  const [zoomHistory, setZoomHistory] = useState<
    Array<{ zoom: number; pan: { x: number; y: number } }>
  >([]);
  const [panOffset, setPanOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [nodeOffsets, setNodeOffsets] = useState<Record<string, { dx: number; dy: number }>>({});
  const [auditByNode, setAuditByNode] = useState<Record<string, TopologyNodeAuditEvent[]>>({});
  const [nodeFlags, setNodeFlags] = useState<
    Record<string, { muted?: boolean; maintenance?: boolean }>
  >({});
  const [incidentsByNode, setIncidentsByNode] = useState<Record<string, NodeIncident>>({});
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [isProbing, setIsProbing] = useState(false);
  const [autoProbeEnabled, setAutoProbeEnabled] = useState(true);
  const [lastProbeTime, setLastProbeTime] = useState<number>(Date.now());
  const [simulatedFailureIds, setSimulatedFailureIds] = useState<Set<string>>(new Set());
  const [logModalTarget, setLogModalTarget] = useState<NodeLogsModalTarget | null>(null);
  const [pendingMaintenance, setPendingMaintenance] = useState<{
    node: NodeMaintenanceTarget;
    action: EmergencyMaintenanceAction;
  } | null>(null);
  const [overviewPayload, setOverviewPayload] = useState<OverviewMeshPayload | null>(null);
  const [overviewMeta, setOverviewMeta] = useState<OverviewTelemetryMeta | null>(null);

  const dataSource = useDataSource({
    loaded: Boolean(probeMeta.at),
    lastUpdatedMs: probeMeta.at,
    error: probeMeta.error ?? null,
    demoReason: 'টপোলজি প্রোব এখনো চলেনি।',
  });

  const probeAllServices = useCallback(async () => {
    setIsProbing(true);
    try {
      const res = await runTopologyLiveProbes({
        apiBaseUrl: env.apiBaseUrl || '',
        simulatedFailureIds,
      });
      setLastProbeTime(res.now);
      setHealthMap(res.healthMap);
      if (res.overviewPayload) setOverviewPayload(res.overviewPayload);
      if (res.overviewMeta) setOverviewMeta(res.overviewMeta);
      setLatencyHistory((prev) => {
        const updated = { ...prev };
        for (const [id, h] of Object.entries(res.healthMap)) {
          if (typeof h.response_time_ms === 'number') {
            updated[id] = [...(updated[id] || []), h.response_time_ms].slice(-8);
          }
        }
        return updated;
      });
      setProbeMeta({ at: res.now, okCount: res.okCount, error: res.probeError });
    } finally {
      setIsProbing(false);
    }
  }, [simulatedFailureIds]);

  useEffect(() => {
    void probeAllServices();
    if (!autoProbeEnabled) return;
    const interval = setInterval(() => void probeAllServices(), 30000);
    return () => clearInterval(interval);
  }, [probeAllServices, autoProbeEnabled]);

  useEffect(() => {
    let active = true;
    adminIncidentService
      .list()
      .then((res) => {
        if (!active || res.incidents.length === 0) return;
        const mapped: Record<string, NodeIncident> = {};
        const allNodes = [...RENDER_7_SERVICES, ...ECOSYSTEM_NODES];
        for (const inc of res.incidents) {
          if (inc.status === 'resolved') continue;
          const node = allNodes.find(
            (n) =>
              inc.sourceAlertId === `topo-${n.id}` ||
              inc.service === n.id ||
              inc.service === n.name
          );
          if (node && !mapped[node.id]) {
            mapped[node.id] = {
              id: inc.id,
              backendId: inc.id,
              nodeId: node.id,
              stage: inc.status,
              severity: inc.severity === 'critical' ? 'critical' : 'warning',
              summary: inc.description || inc.title,
              updatedAt: new Date(inc.updatedAt).getTime() || Date.now(),
            };
          }
        }
        if (Object.keys(mapped).length > 0) {
          setIncidentsByNode((prev) => ({ ...mapped, ...prev }));
        }
      })
      .catch(() => {
        // Offline / unauthenticated tests gracefully skip hydration
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      e.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const toggleSimulateFailure = (nodeId: string) => {
    setSimulatedFailureIds((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  };

  const activeNodes = useMemo(
    () => (viewMode === 'render-mesh' ? RENDER_7_SERVICES : ECOSYSTEM_NODES),
    [viewMode]
  );
  const activeEdges = useMemo(
    () => (viewMode === 'render-mesh' ? RENDER_EDGES : ECOSYSTEM_EDGES),
    [viewMode]
  );

  const meshNodes = useMemo(
    () =>
      mapOverviewToMeshNodes(overviewPayload, healthMap, incidentsByNode, simulatedFailureIds),
    [overviewPayload, healthMap, incidentsByNode, simulatedFailureIds]
  );

  const placedMeshMap = useMemo(() => {
    const base = buildPlanetaryLayout(meshNodes);
    const adjusted = new Map(base);
    for (const [id, node] of adjusted.entries()) {
      const off = nodeOffsets[id];
      if (off) adjusted.set(id, { ...node, x: node.x + off.dx, y: node.y + off.dy });
    }
    return adjusted;
  }, [meshNodes, nodeOffsets]);

  const placedMeshNodes = useMemo(() => Array.from(placedMeshMap.values()), [placedMeshMap]);

  const focusNodeId = hoveredNodeId || selectedNodeId;
  const activeNeighborhood = useMemo(() => {
    if (!focusNodeId || viewMode !== 'planetary-mesh' || !placedMeshMap.has(focusNodeId)) {
      return null;
    }
    return computeNeighborTopology(focusNodeId, SUPREMEAI_MESH_EDGES);
  }, [focusNodeId, viewMode, placedMeshMap]);

  const tracedPath = useMemo(() => {
    if (!pathStartId || !pathEndId) {
      return { found: false, nodeIds: [] as string[], edgeIds: [] as string[] };
    }
    return computeShortestPathBFS(pathStartId, pathEndId, SUPREMEAI_MESH_EDGES);
  }, [pathStartId, pathEndId]);

  const tracedNodeSet = useMemo(() => new Set(tracedPath.nodeIds), [tracedPath]);
  const tracedEdgeSet = useMemo(() => new Set(tracedPath.edgeIds), [tracedPath]);

  const attentionNodes = useMemo(() => {
    const rank: Record<string, number> = { offline: 0, degraded: 1, drift: 2 };
    return meshNodes
      .filter((n) => n.status === 'offline' || n.status === 'degraded' || n.status === 'drift')
      .sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9));
  }, [meshNodes]);

  const brokenCount = useMemo(() => {
    if (viewMode === 'planetary-mesh' || viewMode === 'constellation') {
      return meshNodes.filter((n) => n.status === 'offline').length;
    }
    return Object.values(healthMap).filter(
      (h) => h.status === 'error' || (h.statusCode && h.statusCode >= 400)
    ).length;
  }, [viewMode, meshNodes, healthMap]);

  const warningCount = useMemo(() => {
    if (viewMode === 'planetary-mesh' || viewMode === 'constellation') {
      return meshNodes.filter((n) => n.status === 'degraded' || n.status === 'drift').length;
    }
    return Object.values(healthMap).filter((h) => h.status === 'warning').length;
  }, [viewMode, meshNodes, healthMap]);

  const selectedMeshNode = useMemo(
    () => (selectedNodeId ? meshNodes.find((n) => n.id === selectedNodeId) || null : null),
    [selectedNodeId, meshNodes]
  );

  const selectedNode = useMemo(() => {
    if (!selectedNodeId) return null;
    const direct =
      RENDER_7_SERVICES.find((n) => n.id === selectedNodeId) ||
      ECOSYSTEM_NODES.find((n) => n.id === selectedNodeId);
    if (direct) return direct;
    return selectedMeshNode ? meshNodeToDrawerDef(selectedMeshNode) : null;
  }, [selectedNodeId, selectedMeshNode]);

  const selectedHealth: NodeHealth | null = useMemo(() => {
    if (!selectedNodeId) return null;
    if (healthMap[selectedNodeId]) return healthMap[selectedNodeId];
    if (!selectedMeshNode) return null;
    const st: NodeHealth['status'] =
      selectedMeshNode.status === 'healthy'
        ? 'healthy'
        : selectedMeshNode.status === 'degraded' || selectedMeshNode.status === 'drift'
          ? 'warning'
          : selectedMeshNode.status === 'unknown'
            ? 'unknown'
            : 'error';
    const activeInc = Number(selectedMeshNode.metadata.activeIncidents || 0);
    return {
      id: selectedMeshNode.id,
      name: selectedMeshNode.label,
      status: st,
      response_time_ms: selectedMeshNode.latencyMs,
      message: `${STATUS_META[selectedMeshNode.status].label}${selectedMeshNode.sha ? ` · SHA ${selectedMeshNode.sha}` : ''}${activeInc > 0 ? ` · ${activeInc} active incident(s)` : ''}`,
      lastChecked: lastProbeTime,
    };
  }, [selectedNodeId, healthMap, selectedMeshNode, lastProbeTime]);

  const isMeshNodeHighlighted = (node: MeshNode): boolean => {
    if (kindFilter !== 'all' && node.kind !== kindFilter) return false;
    const q = graphSearch.trim().toLowerCase();
    const matchesSearch =
      !q ||
      node.label.toLowerCase().includes(q) ||
      node.subtitle.toLowerCase().includes(q) ||
      (node.provider || '').toLowerCase().includes(q) ||
      node.kind.toLowerCase().includes(q);
    if (!matchesSearch) return false;
    if (issuesOnly) {
      const activeInc = Number(node.metadata.activeIncidents || 0);
      if (
        !(
          node.status === 'offline' ||
          node.status === 'degraded' ||
          node.status === 'drift' ||
          activeInc > 0
        )
      ) {
        return false;
      }
    }
    if (tracedPath.found && !tracedNodeSet.has(node.id)) return false;
    if (
      !tracedPath.found &&
      activeNeighborhood &&
      !activeNeighborhood.connectedNodeIds.has(node.id)
    ) {
      return false;
    }
    return true;
  };

  const isNodeHighlighted = (node: ServiceNodeDef): boolean => {
    const q = graphSearch.trim().toLowerCase();
    const matchesSearch =
      !q ||
      node.name.toLowerCase().includes(q) ||
      node.platform.toLowerCase().includes(q) ||
      node.role.toLowerCase().includes(q);
    if (!issuesOnly) return matchesSearch;
    const st = healthMap[node.id]?.status;
    return matchesSearch && (st === 'error' || st === 'warning');
  };

  const handleTopologyActionCompleted = (payload: {
    nodeId: string;
    actionId: TopologyActionId;
    event: TopologyNodeAuditEvent;
    latencyMs?: number;
    probeStatus?: 'healthy' | 'degraded' | 'offline';
  }) => {
    setAuditByNode((prev) => ({
      ...prev,
      [payload.nodeId]: [payload.event, ...(prev[payload.nodeId] ?? [])].slice(0, 25),
    }));

    if (payload.actionId === 'mute' || payload.actionId === 'unmute') {
      setNodeFlags((prev) => ({
        ...prev,
        [payload.nodeId]: { ...prev[payload.nodeId], muted: payload.actionId === 'mute' },
      }));
    } else if (payload.actionId === 'maintenance_on' || payload.actionId === 'maintenance_off') {
      setNodeFlags((prev) => ({
        ...prev,
        [payload.nodeId]: {
          ...prev[payload.nodeId],
          maintenance: payload.actionId === 'maintenance_on',
        },
      }));
    } else if (payload.actionId === 'probe' && typeof payload.latencyMs === 'number') {
      setLatencyHistory((prev) => ({
        ...prev,
        [payload.nodeId]: [...(prev[payload.nodeId] ?? []), payload.latencyMs!].slice(-12),
      }));
      if (payload.probeStatus) {
        const mapped: NodeHealth['status'] =
          payload.probeStatus === 'healthy'
            ? 'healthy'
            : payload.probeStatus === 'degraded'
              ? 'warning'
              : 'error';
        setHealthMap((prev) => ({
          ...prev,
          [payload.nodeId]: {
            id: payload.nodeId,
            name: prev[payload.nodeId]?.name || payload.nodeId,
            status: mapped,
            response_time_ms: payload.latencyMs,
            message: payload.event.message,
            lastChecked: Date.now(),
          },
        }));
      }
    }
    toast.success(
      payload.event.outcome === 'queued' ? 'Action queued' : 'Action recorded',
      payload.event.message
    );
  };

  const openNodeLogsModal = (params: NodeLogModalParams) => {
    setLogModalTarget(
      buildNodeLogsModalTarget(params, healthMap, incidentsByNode, auditByNode, lastProbeTime)
    );
  };

  const handleConfirmMaintenance = async ({
    node,
    action,
    reason,
  }: {
    node: NodeMaintenanceTarget;
    action: EmergencyMaintenanceAction;
    reason: string;
  }) => {
    const actionId = action === 'restart' ? 'restart_request' : 'maintenance_on';
    const res = await controlCenterService.executeTopologyAction({
      nodeId: node.topologyNodeId || node.id,
      nodeLabel: node.title,
      actionId,
      reason,
    });
    setPendingMaintenance(null);
    if (res.event) {
      handleTopologyActionCompleted({
        nodeId: node.id,
        actionId,
        event: res.event,
        latencyMs: res.latencyMs,
        probeStatus: res.probeStatus,
      });
    } else {
      toast.success(
        action === 'restart' ? 'Restart requested' : 'Traffic drain active',
        res.message || `${node.title} updated`
      );
    }
  };

  const transitionIncident = async (node: ServiceNodeDef, stage: IncidentStage) => {
    const h = healthMap[node.id];
    const existing = incidentsByNode[node.id];
    const localId = existing?.id || `inc_${node.id}_${Date.now()}`;
    const summary = h?.message || node.blastRadius;

    setIncidentsByNode((prev) => ({
      ...prev,
      [node.id]: {
        id: localId,
        backendId: existing?.backendId,
        nodeId: node.id,
        stage,
        severity: h?.status === 'error' ? 'critical' : 'warning',
        summary,
        updatedAt: Date.now(),
      },
    }));

    try {
      if (stage === 'open' && (!existing?.backendId || existing.stage === 'resolved')) {
        const res = await adminIncidentService.create({
          title: `${node.name} disruption (${node.platform})`,
          service: node.id,
          severity: h?.status === 'error' ? 'critical' : 'high',
          description: summary,
          sourceAlertId: `topo-${node.id}`,
        });
        setIncidentsByNode((prev) => ({
          ...prev,
          [node.id]: {
            id: res.incident.id,
            backendId: res.incident.id,
            nodeId: node.id,
            stage: res.incident.status,
            severity: res.incident.severity === 'critical' ? 'critical' : 'warning',
            summary: res.incident.description || summary,
            updatedAt: Date.now(),
          },
        }));
        toast.success('Incident tracked', `${node.name} synced to Incident Manager`);
      } else if (existing?.backendId) {
        const res = await adminIncidentService.update(existing.backendId, {
          status: stage,
          note: `Transitioned to ${stage} from Architecture Topology (${node.name})`,
        });
        setIncidentsByNode((prev) => ({
          ...prev,
          [node.id]: {
            ...prev[node.id],
            backendId: res.incident.id,
            stage: res.incident.status,
            updatedAt: Date.now(),
          },
        }));
        toast.success(`Incident ${stage}`, node.name);
      }
    } catch {
      // Keep optimistic node state even if API write fails
    }
  };

  return (
    <div className="flex-1 overflow-y-auto w-full bg-slate-950/80 backdrop-blur-md border border-slate-800/80 rounded-2xl p-5 text-slate-100 shadow-2xl space-y-4">
      <TopologyHeaderAndStrips
        title={t.topologyTitle}
        liveProbeTitle={t.liveProbeBtn}
        viewMode={viewMode}
        onChangeViewMode={setViewMode}
        okCount={probeMeta.okCount}
        dataSource={dataSource}
        brokenCount={brokenCount}
        warningCount={warningCount}
        isProbing={isProbing}
        onProbeAll={() => void probeAllServices()}
        overviewMeta={overviewMeta}
        attentionNodes={attentionNodes}
        onSelectNode={setSelectedNodeId}
        onNavigateTab={onNavigateTab}
      />

      {viewMode === 'constellation' ? (
        <TopologyConstellationView
          meshNodes={meshNodes}
          selectedNodeId={selectedNodeId}
          onSelectNode={setSelectedNodeId}
          onNavigateTab={onNavigateTab}
        />
      ) : viewMode === 'codebase-matrix' ? (
        <TopologyCodebaseMatrix healthMap={healthMap} onSelectNode={setSelectedNodeId} />
      ) : (
        <div className="space-y-2.5">
          <TopologyGraphToolbar
            viewMode={viewMode}
            searchInputRef={searchInputRef}
            graphSearch={graphSearch}
            onChangeGraphSearch={setGraphSearch}
            issuesOnly={issuesOnly}
            onToggleIssuesOnly={() => setIssuesOnly((v) => !v)}
            autoProbeEnabled={autoProbeEnabled}
            onToggleAutoProbe={() => setAutoProbeEnabled((v) => !v)}
            onNavigateTab={onNavigateTab}
            zoomScale={zoomScale}
            hasZoomHistory={zoomHistory.length > 0}
            onZoomStep={(delta) => {
              const next = Math.max(0.75, Math.min(1.6, +(zoomScale + delta).toFixed(2)));
              if (next !== zoomScale) {
                setZoomHistory((prev) => [...prev.slice(-19), { zoom: zoomScale, pan: panOffset }]);
                setZoomScale(next);
              }
            }}
            onZoomBack={() => {
              setZoomHistory((prev) => {
                if (prev.length === 0) {
                  setZoomScale(1);
                  setPanOffset({ x: 0, y: 0 });
                  return prev;
                }
                const last = prev[prev.length - 1];
                setZoomScale(last.zoom);
                setPanOffset(last.pan);
                return prev.slice(0, -1);
              });
            }}
            onResetView={() => {
              setZoomScale(1);
              setPanOffset({ x: 0, y: 0 });
              setZoomHistory([]);
              setNodeOffsets({});
              setKindFilter('all');
              setPathStartId('');
              setPathEndId('');
              setSelectedNodeId(null);
              setSelectedEdge(null);
            }}
            meshNodes={meshNodes}
            placedMeshMap={placedMeshMap}
            activeNodes={activeNodes}
            kindFilter={kindFilter}
            onChangeKindFilter={setKindFilter}
            pathStartId={pathStartId}
            pathEndId={pathEndId}
            onChangePathStart={setPathStartId}
            onChangePathEnd={setPathEndId}
            tracedPath={tracedPath}
            selectedEdge={selectedEdge}
            onClearSelectedEdge={() => setSelectedEdge(null)}
            onSelectNode={setSelectedNodeId}
          />

          <div className="relative rounded-xl border border-[var(--theme-admin-border)] bg-transparent overflow-hidden">
            {viewMode === 'planetary-mesh' ? (
              <PlanetaryMeshSvgCanvas
                placedMeshMap={placedMeshMap}
                placedMeshNodes={placedMeshNodes}
                zoomScale={zoomScale}
                panOffset={panOffset}
                nodeOffsets={nodeOffsets}
                onChangePanOffset={setPanOffset}
                onChangeNodeOffset={(nodeId, off) =>
                  setNodeOffsets((prev) => ({ ...prev, [nodeId]: off }))
                }
                onWheelZoom={(delta) =>
                  setZoomScale((z) => Math.max(0.65, Math.min(2.0, +(z + delta).toFixed(2))))
                }
                selectedNodeId={selectedNodeId}
                onSelectNode={setSelectedNodeId}
                hoveredNodeId={hoveredNodeId}
                onHoverNode={setHoveredNodeId}
                selectedEdge={selectedEdge}
                onSelectEdge={setSelectedEdge}
                tracedPath={tracedPath}
                tracedEdgeSet={tracedEdgeSet}
                activeNeighborhood={activeNeighborhood}
                nodeFlags={nodeFlags}
                isMeshNodeHighlighted={isMeshNodeHighlighted}
                onOpenLogs={openNodeLogsModal}
                onRequestMaintenance={setPendingMaintenance}
              />
            ) : (
              <EcosystemServiceSvgCanvas
                isRenderMeshOnly={viewMode === 'render-mesh'}
                zoomScale={zoomScale}
                activeNodes={activeNodes}
                activeEdges={activeEdges}
                healthMap={healthMap}
                selectedNodeId={selectedNodeId}
                onSelectNode={setSelectedNodeId}
                selectedEdge={selectedEdge}
                onSelectEdge={setSelectedEdge}
                isNodeHighlighted={isNodeHighlighted}
                onOpenLogs={openNodeLogsModal}
                onRequestMaintenance={setPendingMaintenance}
              />
            )}

            <div className="absolute bottom-2 left-3 flex flex-wrap items-center gap-4 text-[10px] text-slate-400 font-mono bg-slate-950/85 px-2.5 py-1 rounded-lg border border-slate-800/80">
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-400" /> Healthy
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-amber-400" /> Degraded
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-rose-500" /> Offline / Drift
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-slate-400" /> Unverified
              </span>
              <span className="text-slate-600 hidden sm:inline">|</span>
              <span className="text-cyan-400">
                Drag canvas to pan · drag nodes to arrange · click any node or edge to inspect
              </span>
            </div>
          </div>
        </div>
      )}

      {selectedNode && (
        <TopologyNodeDrawer
          selectedNode={{
            id: selectedNode.id,
            name: selectedNode.name,
            platform: selectedNode.platform,
            renderName: selectedNode.renderName,
            role: selectedNode.role,
            codebasePath: selectedNode.codebasePath,
            port: String(selectedNode.port),
            healthPath: selectedNode.healthPath,
            icon: selectedNode.icon,
            blastRadius: selectedNode.blastRadius,
          }}
          selectedMeshNode={selectedMeshNode}
          selectedHealth={selectedHealth}
          allMeshNodes={meshNodes}
          edges={SUPREMEAI_MESH_EDGES}
          latencySamples={latencyHistory[selectedNode.id] ?? []}
          activeIncident={selectedNodeId ? incidentsByNode[selectedNodeId] : undefined}
          auditEvents={auditByNode[selectedNode.id] ?? []}
          nodeFlags={nodeFlags[selectedNode.id] ?? {}}
          isProbing={isProbing}
          isSimulatedOutage={simulatedFailureIds.has(selectedNode.id)}
          onClose={() => setSelectedNodeId(null)}
          onSelectNode={setSelectedNodeId}
          onProbeAll={() => void probeAllServices()}
          onToggleSimulateFailure={toggleSimulateFailure}
          onTransitionIncident={(stage) => void transitionIncident(selectedNode, stage)}
          onTopologyActionCompleted={handleTopologyActionCompleted}
          onNavigateTab={onNavigateTab}
        />
      )}

      <div className="flex flex-wrap items-center justify-between text-[11px] text-slate-500 font-mono pt-1 gap-2">
        <span>Last probe: {new Date(lastProbeTime).toLocaleTimeString()}</span>
        <span>
          7 Render Services + Supabase, Upstash, Kaggle, Infisical, AI Squad, Telegram &amp; GitHub
        </span>
      </div>

      <NodeLogsModal
        node={logModalTarget}
        onClose={() => setLogModalTarget(null)}
        onRefresh={() => void probeAllServices()}
        onOpenFullView={onNavigateTab}
      />

      <NodeMaintenanceConfirmModal
        pending={pendingMaintenance}
        onCancel={() => setPendingMaintenance(null)}
        onConfirm={handleConfirmMaintenance}
      />

      <VisualQueueConveyor />
      <ProviderRadar />
    </div>
  );
};

export default AdminArchitectureTopologyView;
