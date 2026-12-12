import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  graphService,
  GraphNode,
  GraphEdge,
  GraphData,
  GraphPositionMap,
  loadCustomGraph,
  saveCustomGraph,
  parseMermaidFlowchartToGraph,
  computeShortestPathBFS,
} from '../../../services/graphService';
import { useWorkspaceStore } from '../../../stores/useWorkspaceStore';
import { useI18n } from '../../../utils/i18n';

type GraphMode = 'custom' | 'topology';

function computeCircularPositions(nodes: GraphNode[]): GraphPositionMap {
  const count = nodes.length;
  const positions: GraphPositionMap = {};
  if (count === 0) return positions;
  const radius = count === 1 ? 0 : Math.min(185, Math.max(120, count * 17));
  const centerX = 320;
  const centerY = 240;

  nodes.forEach((node, idx) => {
    const angle = (idx / count) * 2 * Math.PI - Math.PI / 2;
    positions[node.id] = {
      x: Math.round(centerX + radius * Math.cos(angle)),
      y: Math.round(centerY + radius * Math.sin(angle)),
    };
  });

  return positions;
}

export function useGraphTabModel() {
  const { t } = useI18n();
  const mermaidGraphSource = useWorkspaceStore((s) => s.mermaidGraphSource);

  const initialCustom = useMemo(() => loadCustomGraph(), []);
  const [graphMode, setGraphMode] = useState<GraphMode>('custom');
  const [customGraph, setCustomGraph] = useState<GraphData>(initialCustom.graph);
  const [customPositions, setCustomPositions] = useState<GraphPositionMap>(initialCustom.positions);

  const [topologyGraph, setTopologyGraph] = useState<GraphData>({ nodes: [], edges: [] });
  const [topologyPositions, setTopologyPositions] = useState<GraphPositionMap>({});
  const [isLoadingTopology, setIsLoadingTopology] = useState<boolean>(false);

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(
    initialCustom.graph.nodes[0]?.id ?? null
  );
  const [filterCategory, setFilterCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [zoomLevel, setZoomLevel] = useState<number>(1);
  const [panOffset, setPanOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);

  // Interactive Custom Graph Creation State
  const [activePanel, setActivePanel] = useState<'none' | 'node' | 'edge' | 'mermaid'>('none');
  const [newNodeLabel, setNewNodeLabel] = useState('');
  const [newNodeCategory, setNewNodeCategory] = useState('');
  const [edgeSourceId, setEdgeSourceId] = useState('');
  const [edgeTargetId, setEdgeTargetId] = useState('');
  const [edgeLabel, setEdgeLabel] = useState('');
  const [mermaidDraft, setMermaidDraft] = useState(mermaidGraphSource || '');

  // Path Solver
  const [pathFromNode, setPathFromNode] = useState<string>('');
  const [pathToNode, setPathToNode] = useState<string>('');
  const [calculatedPath, setCalculatedPath] = useState<string[] | null>(null);

  const canvasRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const panStartRef = useRef<{
    clientX: number;
    clientY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const dragNodeRef = useRef<{
    id: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);
  const suppressClickNodeRef = useRef<string | null>(null);

  const activeGraph = graphMode === 'custom' ? customGraph : topologyGraph;
  const activeCustomPositions = graphMode === 'custom' ? customPositions : topologyPositions;

  // Persist custom graph & positions to localStorage
  useEffect(() => {
    saveCustomGraph(customGraph, customPositions);
  }, [customGraph, customPositions]);

  // Sync Mermaid source sent from Chat or Code tab
  useEffect(() => {
    if (!mermaidGraphSource.trim()) return;
    setMermaidDraft(mermaidGraphSource);
    const parsed = parseMermaidFlowchartToGraph(mermaidGraphSource);
    if (parsed.nodes.length > 0 && customGraph.nodes.length === 0) {
      setCustomGraph(parsed);
      setCustomPositions(computeCircularPositions(parsed.nodes));
      setSelectedNodeId(parsed.nodes[0]?.id ?? null);
    }
  }, [mermaidGraphSource]);

  const fetchTopologyGraph = useCallback(async () => {
    setIsLoadingTopology(true);
    try {
      const data = await graphService.getSkillGraph();
      setTopologyGraph(data);
      setTopologyPositions({});
      if (data.nodes.length > 0) {
        setSelectedNodeId((prev) =>
          prev && data.nodes.some((n) => n.id === prev) ? prev : data.nodes[0].id
        );
      }
    } finally {
      setIsLoadingTopology(false);
    }
  }, []);

  useEffect(() => {
    if (graphMode === 'topology' && topologyGraph.nodes.length === 0) {
      void fetchTopologyGraph();
    }
  }, [graphMode, topologyGraph.nodes.length, fetchTopologyGraph]);

  // Mouse wheel zoom with passive: false
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.12 : -0.12;
      setZoomLevel((z) => Math.min(2.4, Math.max(0.45, Number((z + delta).toFixed(2)))));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const categories = useMemo(() => {
    const set = new Set<string>();
    activeGraph.nodes.forEach((n) => {
      if (n.data?.category) set.add(n.data.category);
    });
    return Array.from(set);
  }, [activeGraph.nodes]);

  const filteredNodes = useMemo(() => {
    return activeGraph.nodes.filter((n) => {
      const matchCat = filterCategory === 'all' || n.data?.category === filterCategory;
      const matchQuery =
        !searchQuery.trim() ||
        n.data?.label.toLowerCase().includes(searchQuery.toLowerCase()) ||
        n.id.toLowerCase().includes(searchQuery.toLowerCase());
      return matchCat && matchQuery;
    });
  }, [activeGraph.nodes, filterCategory, searchQuery]);

  const defaultPositions = useMemo(() => computeCircularPositions(filteredNodes), [filteredNodes]);

  const nodePositions = useMemo(() => {
    const merged: GraphPositionMap = {};
    filteredNodes.forEach((n) => {
      merged[n.id] = activeCustomPositions[n.id] || defaultPositions[n.id] || { x: 320, y: 240 };
    });
    return merged;
  }, [filteredNodes, activeCustomPositions, defaultPositions]);

  const nodeMap = useMemo(() => {
    const map = new Map<string, GraphNode>();
    activeGraph.nodes.forEach((n) => map.set(n.id, n));
    return map;
  }, [activeGraph.nodes]);

  const selectedNode = useMemo(
    () => (selectedNodeId ? nodeMap.get(selectedNodeId) || null : null),
    [selectedNodeId, nodeMap]
  );

  const pathNodeSet = useMemo(() => new Set(calculatedPath || []), [calculatedPath]);
  const pathEdgePairs = useMemo(() => {
    const pairs = new Set<string>();
    if (!calculatedPath || calculatedPath.length < 2) return pairs;
    for (let i = 0; i < calculatedPath.length - 1; i++) {
      const a = calculatedPath[i];
      const b = calculatedPath[i + 1];
      pairs.add(`${a}::${b}`);
      pairs.add(`${b}::${a}`);
    }
    return pairs;
  }, [calculatedPath]);

  const handleCalculatePath = async () => {
    const fromId = pathFromNode || selectedNode?.id || '';
    if (!fromId || !pathToNode) return;
    if (graphMode === 'custom') {
      setCalculatedPath(computeShortestPathBFS(activeGraph, fromId, pathToNode));
      return;
    }
    const path = await graphService.getLearningPath(fromId, pathToNode, activeGraph);
    setCalculatedPath(path);
  };

  const handleAddNode = (e: React.FormEvent) => {
    e.preventDefault();
    const label = newNodeLabel.trim();
    if (!label) return;
    const baseSlug =
      label
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'node';
    let id = baseSlug;
    let suffix = 2;
    while (customGraph.nodes.some((n) => n.id === id)) {
      id = `${baseSlug}-${suffix++}`;
    }

    const nextNode: GraphNode = {
      id,
      data: {
        label,
        ...(newNodeCategory.trim() ? { category: newNodeCategory.trim() } : { category: 'Custom' }),
      },
    };
    const nextNodes = [...customGraph.nodes, nextNode];
    const angle = (nextNodes.length * 1.1) % (2 * Math.PI);
    const r = nextNodes.length === 1 ? 0 : 120;
    setCustomGraph({ ...customGraph, nodes: nextNodes });
    setCustomPositions((prev) => ({
      ...prev,
      [id]: {
        x: Math.round(320 + r * Math.cos(angle)),
        y: Math.round(240 + r * Math.sin(angle)),
      },
    }));
    setSelectedNodeId(id);
    setNewNodeLabel('');
    setNewNodeCategory('');
    setActivePanel('none');
  };

  const handleAddEdge = (e: React.FormEvent) => {
    e.preventDefault();
    const source = edgeSourceId || customGraph.nodes[0]?.id || '';
    const target = edgeTargetId || customGraph.nodes[1]?.id || '';
    if (!source || !target || source === target) return;
    const newEdge: GraphEdge = {
      id: `ce-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      source,
      target,
      ...(edgeLabel.trim() ? { label: edgeLabel.trim() } : {}),
    };
    setCustomGraph((prev) => ({ ...prev, edges: [...prev.edges, newEdge] }));
    setEdgeLabel('');
    setActivePanel('none');
    setCalculatedPath(null);
  };

  const handleImportMermaid = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseMermaidFlowchartToGraph(mermaidDraft);
    if (parsed.nodes.length === 0) return;
    setCustomGraph(parsed);
    setCustomPositions(computeCircularPositions(parsed.nodes));
    setSelectedNodeId(parsed.nodes[0]?.id ?? null);
    setCalculatedPath(null);
    setActivePanel('none');
  };

  const handleDeleteNode = (nodeId: string) => {
    if (graphMode !== 'custom') return;
    const remainingNodes = customGraph.nodes.filter((n) => n.id !== nodeId);
    const remainingEdges = customGraph.edges.filter(
      (e) => e.source !== nodeId && e.target !== nodeId
    );
    setCustomGraph({ nodes: remainingNodes, edges: remainingEdges });
    setCustomPositions((prev) => {
      const next = { ...prev };
      delete next[nodeId];
      return next;
    });
    if (selectedNodeId === nodeId) {
      setSelectedNodeId(remainingNodes[0]?.id ?? null);
    }
    setCalculatedPath(null);
  };

  const handleDeleteEdge = (edgeId: string) => {
    if (graphMode !== 'custom') return;
    setCustomGraph((prev) => ({
      ...prev,
      edges: prev.edges.filter((e) => e.id !== edgeId),
    }));
    setCalculatedPath(null);
  };

  const handleClearCustomGraph = () => {
    setCustomGraph({ nodes: [], edges: [] });
    setCustomPositions({});
    setSelectedNodeId(null);
    setCalculatedPath(null);
  };

  const handleNodeMouseDown = (e: React.MouseEvent<SVGGElement>, nodeId: string) => {
    e.stopPropagation();
    const pos = nodePositions[nodeId] || { x: 320, y: 240 };
    dragNodeRef.current = {
      id: nodeId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: pos.x,
      origY: pos.y,
      moved: false,
    };
  };

  const handleCanvasMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('g[data-node="true"]')) return;
    setIsPanning(true);
    panStartRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      origX: panOffset.x,
      origY: panOffset.y,
    };
  };

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (dragNodeRef.current) {
      const drag = dragNodeRef.current;
      const dxClient = e.clientX - drag.startClientX;
      const dyClient = e.clientY - drag.startClientY;
      if (!drag.moved && Math.hypot(dxClient, dyClient) > 4) {
        drag.moved = true;
      }
      if (drag.moved) {
        const rect = svgRef.current?.getBoundingClientRect();
        // Convert client pixel delta to SVG 640x480 units cleanly
        const scaleX = rect && rect.width > 0 ? 640 / rect.width : 1 / zoomLevel;
        const scaleY = rect && rect.height > 0 ? 480 / rect.height : 1 / zoomLevel;
        const nextPos = {
          x: Math.max(24, Math.min(616, Math.round(drag.origX + dxClient * scaleX))),
          y: Math.max(24, Math.min(456, Math.round(drag.origY + dyClient * scaleY))),
        };
        if (graphMode === 'custom') {
          setCustomPositions((prev) => ({ ...prev, [drag.id]: nextPos }));
        } else {
          setTopologyPositions((prev) => ({ ...prev, [drag.id]: nextPos }));
        }
      }
      return;
    }

    if (!isPanning || !panStartRef.current) return;
    const dx = e.clientX - panStartRef.current.clientX;
    const dy = e.clientY - panStartRef.current.clientY;
    setPanOffset({
      x: panStartRef.current.origX + dx,
      y: panStartRef.current.origY + dy,
    });
  };

  const handleCanvasMouseUp = () => {
    if (dragNodeRef.current) {
      if (dragNodeRef.current.moved) {
        suppressClickNodeRef.current = dragNodeRef.current.id;
      }
      dragNodeRef.current = null;
    }
    setIsPanning(false);
    panStartRef.current = null;
  };

  const handleResetView = () => {
    setZoomLevel(1);
    setPanOffset({ x: 0, y: 0 });
    if (graphMode === 'topology') {
      setTopologyPositions({});
    }
  };

  const getCategoryColor = (category?: string) => {
    const lower = (category || '').toLowerCase();
    if (lower.includes('frontend') || lower.includes('language')) {
      return 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30';
    }
    if (lower.includes('gateway') || lower.includes('framework') || lower.includes('mermaid')) {
      return 'text-cyan-400 bg-cyan-500/10 border-cyan-500/30';
    }
    if (lower.includes('data') || lower.includes('database')) {
      return 'text-amber-400 bg-amber-500/10 border-amber-500/30';
    }
    if (lower.includes('ai') || lower.includes('multimodal')) {
      return 'text-purple-400 bg-purple-500/10 border-purple-500/30';
    }
    if (lower.includes('service') || lower.includes('workspace') || lower.includes('custom')) {
      return 'text-blue-400 bg-blue-500/10 border-blue-500/30';
    }
    return 'text-slate-400 bg-slate-500/10 border-slate-500/30';
  };

  return {
    t,
    mermaidGraphSource,
    initialCustom,
    graphMode,
    setGraphMode,
    customGraph,
    setCustomGraph,
    customPositions,
    setCustomPositions,
    topologyGraph,
    setTopologyGraph,
    topologyPositions,
    setTopologyPositions,
    isLoadingTopology,
    setIsLoadingTopology,
    selectedNodeId,
    setSelectedNodeId,
    filterCategory,
    setFilterCategory,
    searchQuery,
    setSearchQuery,
    zoomLevel,
    setZoomLevel,
    panOffset,
    setPanOffset,
    isPanning,
    setIsPanning,
    activePanel,
    setActivePanel,
    newNodeLabel,
    setNewNodeLabel,
    newNodeCategory,
    setNewNodeCategory,
    edgeSourceId,
    setEdgeSourceId,
    edgeTargetId,
    setEdgeTargetId,
    edgeLabel,
    setEdgeLabel,
    mermaidDraft,
    setMermaidDraft,
    pathFromNode,
    setPathFromNode,
    pathToNode,
    setPathToNode,
    calculatedPath,
    setCalculatedPath,
    canvasRef,
    svgRef,
    panStartRef,
    dragNodeRef,
    suppressClickNodeRef,
    activeGraph,
    activeCustomPositions,
    fetchTopologyGraph,
    categories,
    filteredNodes,
    defaultPositions,
    nodePositions,
    nodeMap,
    selectedNode,
    pathNodeSet,
    pathEdgePairs,
    handleCalculatePath,
    handleAddNode,
    handleAddEdge,
    handleImportMermaid,
    handleDeleteNode,
    handleDeleteEdge,
    handleClearCustomGraph,
    handleNodeMouseDown,
    handleCanvasMouseDown,
    handleCanvasMouseMove,
    handleCanvasMouseUp,
    handleResetView,
    getCategoryColor,
  };
}
