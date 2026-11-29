// বাংলা মন্তব্য: ইউনিভার্সাল রাউন্ড-অর্ব রেডিয়াল কনস্টেলেশন ক্যানভাস (L1 ওভারভিউ + L2 সাব-গ্রুপ + L3 এনটিটি) — গভীর অবসিডিয়ান ও সায়ান মিনিম্যাপ কালার প্যালেট, মাল্টি-কালার ইন্টারকানেকশন (সমস্যায় লাল), স্ট্যাটাস আইকন ওভারলে এবং হোভার অ্যাকশন।

import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  Eye,
  GitFork,
  Layers,
  PauseCircle,
  RotateCcw,
  Terminal,
} from 'lucide-react';
import {
  EDGE_KIND_META,
  NODE_STATUS_STYLE,
  type GraphNodeItem,
} from './adminGraphTypes';
import {
  NodeStatusIconOverlay,
  normalizeOverlayHealth,
} from './NodeStatusIconOverlay';
import {
  GraphAnimationStyle,
  GraphCanvasChrome,
  GraphInteractiveEdgeGroup,
  GraphInteractiveNodeWrapper,
  GraphMinimapDock,
  GraphNodeQuickActionsSvg,
  GraphRadialOrbDefs,
  GraphSvgGlowFilter,
  graphNodeMatchesFilter,
  makeGraphMonogram,
  type SharedGraphCanvasProps,
  truncateGraphText,
  useEdgeKindFilter,
  useGraphPanZoom,
  useMeasuredViewport,
} from './graphCanvasShared';

export interface RadialSubGroupBranch {
  groupId: string;
  subNodes: GraphNodeItem[];
}

interface RadialOverviewGraphCanvasProps extends SharedGraphCanvasProps {
  /** Level-2 sub-groups for each Level-1 master group so users can see & jump directly from Overview */
  subGroupBranches?: RadialSubGroupBranch[];
  /** Clicking any primary node (drills down on L1/L2 or opens Leaf Inspector on L3) */
  onSelectGroupNode: (node: GraphNodeItem) => void;
  /** Clicking a Sub-Group on L1 jumps directly from Overview to L3 ([groupId, subGroupId]) */
  onJumpToSubGroup?: (groupId: string, subNode: GraphNodeItem) => void;
  /** Clicking 'Show Logs' on any node overlay opens the dedicated Node Logs Modal */
  onShowNodeLogs: (node: GraphNodeItem) => void;
}

const WORLD_W = 1480;
const WORLD_H = 920;
const CX = WORLD_W / 2;
const CY = WORLD_H / 2;
const GROUP_RX = 255;
const GROUP_RY = 205;
const SUB_RX = 515;
const SUB_RY = 374;

// Friendly short relation tag shown along spokes from Center → Group on L1
const GROUP_SPOKE_RELATION: Record<string, string> = {
  'grp-clients': 'surfaces',
  'grp-users': 'identity',
  'grp-edge-ci': 'edge & ci',
  'grp-security': 'governance',
  'grp-control-runtime': 'orchestrates',
  'grp-agents-queue': 'workers',
  'grp-ai-vault': 'inference',
  'grp-data-ops': 'state & ops',
};

const truncateText = truncateGraphText;
const makeMonogram = (title: string) => makeGraphMonogram(title, 'AI');
const nodeMatchesFilter = graphNodeMatchesFilter;

interface PlacedRadialNode {
  node: GraphNodeItem;
  x: number;
  y: number;
  r: number;
  angle: number;
  isSubGroup: boolean;
  parentGroupId?: string;
}

export const RadialOverviewGraphCanvas: React.FC<RadialOverviewGraphCanvasProps> = (props) => {
  const {
    view,
    subGroupBranches = [],
    selectedNodeId,
    selectedEdgeId,
    searchQuery,
    issuesOnly,
    statusFilter = 'all',
    highlightedNodeIds = null,
    highlightedEdgeIds = null,
    isExpanded = false,
    onSelectGroupNode,
    onJumpToSubGroup,
    onInspectNode,
    onShowNodeLogs,
    onRestartNode,
    onDrainNode,
    onSelectEdge,
    onClearSelection,
  } = props;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewportSize = useMeasuredViewport(containerRef, { width: 1120, height: 640 });

  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const edgeFilter = useEdgeKindFilter();
  const { activeEdgeKinds, brokenEdgesOnly } = edgeFilter;
  const [showAllEdgeLabels, setShowAllEdgeLabels] = useState(false);
  const [showSubGroups, setShowSubGroups] = useState(true);
  const [collapsedGroupIds, setCollapsedGroupIds] = useState<Set<string>>(() => new Set());

  const isL1Overview = view.level === 1 && subGroupBranches.length > 0;

  // Map groupId -> subNodes (L1 Overview only)
  const subByGroup = useMemo(() => {
    const map = new Map<string, GraphNodeItem[]>();
    for (const branch of subGroupBranches) {
      map.set(branch.groupId, branch.subNodes);
    }
    return map;
  }, [subGroupBranches]);

  const toggleGroupCollapse = useCallback((groupId: string) => {
    setCollapsedGroupIds((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  }, []);

  // Compute radial coordinates cleanly for L1 (Groups + Sub-Groups) AND L2/L3 (Current-level Entities + Bridges)
  const layout = useMemo(() => {
    const groupNodes: PlacedRadialNode[] = [];
    const subNodes: PlacedRadialNode[] = [];
    const nodePosMap = new Map<string, PlacedRadialNode>();

    if (isL1Overview) {
      const allGroups = view.nodes;
      const totalGroups = Math.max(1, allGroups.length);

      allGroups.forEach((group, idx) => {
        const matchesGroup = nodeMatchesFilter(group, searchQuery, issuesOnly, statusFilter);
        const rawSubs = subByGroup.get(group.id) ?? [];
        const matchingSubs = rawSubs.filter((sn) =>
          nodeMatchesFilter(sn, searchQuery, issuesOnly, statusFilter)
        );

        const visible = matchesGroup || (searchQuery.trim().length > 0 && matchingSubs.length > 0);
        if (!visible) return;

        const angle = (idx / totalGroups) * Math.PI * 2 - Math.PI / 2 - Math.PI / 8;
        const gx = CX + Math.cos(angle) * GROUP_RX;
        const gy = CY + Math.sin(angle) * GROUP_RY;

        const placedGroup: PlacedRadialNode = {
          node: group,
          x: gx,
          y: gy,
          r: 26,
          angle,
          isSubGroup: false,
        };
        groupNodes.push(placedGroup);
        nodePosMap.set(group.id, placedGroup);

        if (showSubGroups && !collapsedGroupIds.has(group.id)) {
          const subsToRender =
            statusFilter === 'all' && !issuesOnly && !searchQuery.trim()
              ? rawSubs
              : matchingSubs.length > 0
                ? matchingSubs
                : matchesGroup
                  ? rawSubs
                  : [];

          const sectorSpan = ((Math.PI * 2) / totalGroups) * 0.86;
          const count = subsToRender.length;
          subsToRender.forEach((sub, sIdx) => {
            const offsetFrac = count === 1 ? 0 : sIdx / (count - 1) - 0.5;
            const subAngle = angle + offsetFrac * sectorSpan;
            const radialStagger = count >= 4 && sIdx % 2 === 1 ? 42 : 0;
            const sx = CX + Math.cos(subAngle) * (SUB_RX + radialStagger);
            const sy = CY + Math.sin(subAngle) * (SUB_RY + radialStagger * 0.72);

            const placedSub: PlacedRadialNode = {
              node: sub,
              x: sx,
              y: sy,
              r: 18,
              angle: subAngle,
              isSubGroup: true,
              parentGroupId: group.id,
            };
            subNodes.push(placedSub);
            nodePosMap.set(sub.id, placedSub);
          });
        }
      });
    } else {
      // বাংলা মন্তব্য: L2 ও L3 লেভেলে প্রতিটি নোডকে সুন্দর কনসেন্ট্রিক রাউন্ড রিং-এ বসানো হচ্ছে (ইন্টারনাল নোড + এক্সটার্নাল ব্রিজ)।
      const filtered = view.nodes.filter((n) =>
        nodeMatchesFilter(n, searchQuery, issuesOnly, statusFilter)
      );
      const internal = filtered.filter((n) => !n.isExternalBridge);
      const bridges = filtered.filter((n) => n.isExternalBridge);

      const useDoubleRing = internal.length > 9;
      const innerList = useDoubleRing ? internal.slice(0, 8) : internal;
      const outerList = useDoubleRing ? internal.slice(8) : [];

      const innerRx = innerList.length <= 4 ? 265 : 310;
      const innerRy = innerList.length <= 4 ? 210 : 235;
      innerList.forEach((node, idx) => {
        const angle = (idx / Math.max(1, innerList.length)) * Math.PI * 2 - Math.PI / 2;
        const placed: PlacedRadialNode = {
          node,
          x: CX + Math.cos(angle) * innerRx,
          y: CY + Math.sin(angle) * innerRy,
          r: 25,
          angle,
          isSubGroup: false,
        };
        groupNodes.push(placed);
        nodePosMap.set(node.id, placed);
      });

      const outerCombined = [...outerList, ...bridges];
      outerCombined.forEach((node, idx) => {
        const angle =
          (idx / Math.max(1, outerCombined.length)) * Math.PI * 2 - Math.PI / 2 + Math.PI / 10;
        const placed: PlacedRadialNode = {
          node,
          x: CX + Math.cos(angle) * 505,
          y: CY + Math.sin(angle) * 355,
          r: node.isExternalBridge ? 20 : 22,
          angle,
          isSubGroup: false,
        };
        groupNodes.push(placed);
        nodePosMap.set(node.id, placed);
      });
    }

    const visibleEdges = view.edges.filter((edge) => {
      if (!nodePosMap.has(edge.source) || !nodePosMap.has(edge.target)) return false;
      if (brokenEdgesOnly) return edge.health === 'error' || edge.health === 'warning';
      return activeEdgeKinds.has(edge.kind) || edge.health === 'error';
    });

    return { groupNodes, subNodes, nodePosMap, visibleEdges };
  }, [
    isL1Overview,
    view.nodes,
    view.edges,
    subByGroup,
    searchQuery,
    issuesOnly,
    statusFilter,
    showSubGroups,
    collapsedGroupIds,
    brokenEdgesOnly,
    activeEdgeKinds,
  ]);

  const computeFit = useCallback(() => {
    const el = containerRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width < 100 || rect.height < 100) return null;
    const scaleX = (rect.width - 28) / WORLD_W;
    const scaleY = (rect.height - 76) / WORLD_H;
    const nextZoom = Math.min(1.06, Math.max(0.45, Math.min(scaleX, scaleY)));
    return {
      zoom: nextZoom,
      pan: {
        x: (rect.width - WORLD_W * nextZoom) / 2,
        y: (rect.height - WORLD_H * nextZoom) / 2 + 10,
      },
    };
  }, []);

  const pathKey = view.path.join('/');
  const nav = useGraphPanZoom({
    viewportSize,
    computeFit,
    resetDepsKey: `${pathKey}:${isExpanded}:${showSubGroups}`,
    initialZoom: 0.84,
    minZoom: 0.38,
    maxZoom: 1.75,
  });

  const hoveredEdge = useMemo(
    () => (hoveredEdgeId ? view.edges.find((e) => e.id === hoveredEdgeId) ?? null : null),
    [hoveredEdgeId, view.edges]
  );

  // Determine overall hub health from current level stats
  const hubStatus =
    view.stats.errorNodes > 0 || view.stats.brokenEdges > 0
      ? 'error'
      : view.stats.warningNodes > 0
        ? 'warning'
        : 'healthy';
  const hubRingColor =
    hubStatus === 'error' ? '#ef4444' : hubStatus === 'warning' ? '#f59e0b' : '#38bdf8';
  const hubMonogram = isL1Overview ? 'SAI' : makeMonogram(view.title);
  const hubLabel = isL1Overview ? 'SupremeAI Core' : truncateText(view.title, 20);

  // বাংলা মন্তব্য: মিনিম্যাপের ডার্ক-অবসিডিয়ান ও গ্লোয়িং সায়ান/এমেরাল্ড/অ্যাম্বার/ক্রিমসন প্যালেটের সাথে মিল রেখে রাউন্ড অর্ব কালার।
  const getNodeOrbColors = (node: GraphNodeItem) => {
    if (node.isExternalBridge) {
      return {
        fill: 'url(#radial-orb-bridge)',
        stroke: '#38bdf8',
        text: '#bae6fd',
        glow: '#38bdf8',
      };
    }
    if (node.status === 'error') {
      return {
        fill: 'url(#radial-orb-error)',
        stroke: '#f87171',
        text: '#fee2e2',
        glow: '#ef4444',
      };
    }
    if (node.status === 'warning') {
      return {
        fill: 'url(#radial-orb-warning)',
        stroke: '#fbbf24',
        text: '#fef3c7',
        glow: '#f59e0b',
      };
    }
    if (node.status === 'unknown') {
      return {
        fill: 'url(#radial-orb-unknown)',
        stroke: '#64748b',
        text: '#cbd5e1',
        glow: '#64748b',
      };
    }
    return {
      fill: 'url(#radial-orb-healthy)',
      stroke: '#34d399',
      text: '#d1fae5',
      glow: '#10b981',
    };
  };

  const hasExplicitHighlight = Boolean(highlightedNodeIds && highlightedNodeIds.size > 0);
  const allPlacedNodes = [...layout.groupNodes, ...layout.subNodes];
  const focusedNode = hoveredNodeId
    ? allPlacedNodes.find((p) => p.node.id === hoveredNodeId) ?? null
    : selectedNodeId
      ? allPlacedNodes.find((p) => p.node.id === selectedNodeId) ?? null
      : null;

  const mini = nav.getMinimapMetrics(WORLD_W, WORLD_H);

  return (
    <div
      ref={containerRef}
      data-testid="swimlane-graph-canvas"
      data-layout-mode="radial"
      className={`relative flex-1 w-full rounded-xl border border-[var(--theme-admin-border)] bg-transparent overflow-hidden select-none ${
        isExpanded ? 'min-h-[760px] h-[calc(100vh-118px)]' : 'min-h-[600px] h-[calc(100vh-185px)]'
      }`}
    >
      <GraphAnimationStyle />

      <svg
        className={`w-full h-full block ${nav.isDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
        onWheel={nav.handleWheel}
        onPointerDown={nav.handlePointerDown}
        onPointerMove={nav.handlePointerMove}
        onPointerUp={nav.handlePointerUp}
        onPointerLeave={nav.handlePointerUp}
        onClick={() => onClearSelection()}
        role="region"
        aria-label={`${view.title} radial constellation topology`}
      >
        <defs>
          <GraphRadialOrbDefs
            prefix="radial"
            gridId="radial-dot-grid"
            nebulaId="radial-ambient-nebula"
            hubCoreId="central-hub-core"
            includeBridge
          />
          <GraphSvgGlowFilter id="radial-red-glow" stdDeviation={3} padPct={28} />
          <GraphSvgGlowFilter id="radial-hub-glow" stdDeviation={7} padPct={40} />
        </defs>

        <rect x={0} y={0} width="100%" height="100%" fill="url(#radial-dot-grid)" />
        <rect x={0} y={0} width="100%" height="100%" fill="url(#radial-ambient-nebula)" />

        <g transform={`translate(${nav.pan.x}, ${nav.pan.y}) scale(${nav.zoom})`}>
          {/* Concentric Cyan/Obsidian Orbital Guide Rings */}
          <ellipse
            cx={CX}
            cy={CY}
            rx={isL1Overview ? GROUP_RX : 300}
            ry={isL1Overview ? GROUP_RY : 228}
            fill="none"
            stroke="#1e3a5f"
            strokeWidth={1.1}
            strokeDasharray="4 6"
            opacity={0.62}
          />
          {(showSubGroups || !isL1Overview) && (
            <ellipse
              cx={CX}
              cy={CY}
              rx={SUB_RX}
              ry={SUB_RY}
              fill="none"
              stroke="#172a46"
              strokeWidth={1}
              strokeDasharray="2 8"
              opacity={0.5}
            />
          )}

          {/* 1. Central Hub -> Primary Ring Radial Spokes */}
          {layout.groupNodes.map((gNode) => {
            const isErr = gNode.node.status === 'error';
            const isWarn = gNode.node.status === 'warning';
            const isBridge = Boolean(gNode.node.isExternalBridge);
            const isHighlighted = !hasExplicitHighlight || highlightedNodeIds?.has(gNode.node.id);
            const spokeColor = isErr
              ? '#ef4444'
              : isWarn
                ? '#f59e0b'
                : isBridge
                  ? 'rgba(56, 189, 248, 0.35)'
                  : 'rgba(56, 189, 248, 0.28)';
            const midX = CX + (gNode.x - CX) * 0.52;
            const midY = CY + (gNode.y - CY) * 0.52;
            const relLabel = isL1Overview
              ? GROUP_SPOKE_RELATION[gNode.node.id] || 'group'
              : truncateText(gNode.node.statusText || 'node', 12);

            return (
              <g key={`hub-spoke-${gNode.node.id}`} opacity={isHighlighted ? 1 : 0.14}>
                <line
                  x1={CX}
                  y1={CY}
                  x2={gNode.x}
                  y2={gNode.y}
                  stroke={spokeColor}
                  strokeWidth={isErr ? 2 : 1.1}
                  strokeDasharray={isErr ? '5 4' : isBridge ? '3 4' : undefined}
                  className={isErr ? 'admin-edge-error-flow' : undefined}
                />
                {(showAllEdgeLabels || (isL1Overview && hoveredNodeId === gNode.node.id)) && (
                  <g transform={`translate(${midX}, ${midY})`}>
                    <rect
                      x={-33}
                      y={-8.5}
                      width={66}
                      height={17}
                      rx={4}
                      fill="#091224"
                      stroke={isErr ? 'rgba(239,68,68,0.65)' : 'rgba(56,189,248,0.35)'}
                      strokeWidth={0.8}
                    />
                    <text
                      x={0}
                      y={3}
                      textAnchor="middle"
                      fill={isErr ? '#fca5a5' : '#bae6fd'}
                      fontSize={8.5}
                      fontWeight={600}
                      className="font-mono"
                    >
                      {relLabel}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* 2. Master Group -> Level-2 Sub-Group Spokes (L1 Overview) */}
          {layout.subNodes.map((sNode) => {
            const parent = sNode.parentGroupId ? layout.nodePosMap.get(sNode.parentGroupId) : null;
            if (!parent) return null;
            const isErr = sNode.node.status === 'error';
            const isWarn = sNode.node.status === 'warning';
            const spokeColor = isErr
              ? '#ef4444'
              : isWarn
                ? '#f59e0b'
                : 'rgba(148, 163, 184, 0.34)';
            const dimmed =
              hasExplicitHighlight &&
              !highlightedNodeIds?.has(sNode.node.id) &&
              !highlightedNodeIds?.has(parent.node.id);
            const midX = parent.x + (sNode.x - parent.x) * 0.54;
            const midY = parent.y + (sNode.y - parent.y) * 0.54;

            return (
              <g key={`sub-spoke-${sNode.node.id}`} opacity={dimmed ? 0.12 : 0.9}>
                <line
                  x1={parent.x}
                  y1={parent.y}
                  x2={sNode.x}
                  y2={sNode.y}
                  stroke={spokeColor}
                  strokeWidth={isErr ? 1.85 : 1}
                  strokeDasharray={isErr ? '5 3' : undefined}
                  className={isErr ? 'admin-edge-error-flow' : undefined}
                />
                {(showAllEdgeLabels || hoveredNodeId === sNode.node.id || isErr) && (
                  <g transform={`translate(${midX}, ${midY})`}>
                    <rect
                      x={-28}
                      y={-7.5}
                      width={56}
                      height={15}
                      rx={3.5}
                      fill="#091224"
                      stroke={isErr ? '#ef4444' : '#334155'}
                      strokeWidth={0.75}
                    />
                    <text
                      x={0}
                      y={2.8}
                      textAnchor="middle"
                      fill={isErr ? '#fca5a5' : '#94a3b8'}
                      fontSize={8}
                      className="font-mono"
                    >
                      {truncateText(sNode.node.statusText || 'sub-group', 10)}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* 3. Multi-Color Real-Data Interconnections (Auto-RED on Fault) */}
          {layout.visibleEdges.map((edge, idx) => {
            const src = layout.nodePosMap.get(edge.source);
            const tgt = layout.nodePosMap.get(edge.target);
            if (!src || !tgt) return null;

            const isError = edge.health === 'error';
            const isSelected = selectedEdgeId === edge.id;
            const isHovered = hoveredEdgeId === edge.id;
            const isPathHighlighted = Boolean(highlightedEdgeIds?.has(edge.id));

            const mx = (src.x + tgt.x) / 2;
            const my = (src.y + tgt.y) / 2;
            const vx = mx - CX;
            const vy = my - CY;
            const vLen = Math.hypot(vx, vy) || 1;
            const curvePush = 52 + (idx % 3) * 18;
            const ctrlX = mx + (vx / vLen) * curvePush;
            const ctrlY = my + (vy / vLen) * curvePush;
            const pathD = `M ${src.x} ${src.y} Q ${ctrlX} ${ctrlY} ${tgt.x} ${tgt.y}`;
            const labelX = 0.25 * src.x + 0.5 * ctrlX + 0.25 * tgt.x;
            const labelY = 0.25 * src.y + 0.5 * ctrlY + 0.25 * tgt.y;

            const focusId = hoveredNodeId || selectedNodeId;
            const connectedToFocus =
              !focusId || edge.source === focusId || edge.target === focusId;

            const opacity = hasExplicitHighlight
              ? isPathHighlighted
                ? 1
                : 0.1
              : isSelected || isHovered || isError
                ? 0.98
                : connectedToFocus
                  ? 0.78
                  : 0.18;

            return (
              <GraphInteractiveEdgeGroup
                key={edge.id}
                edge={edge}
                pathD={pathD}
                labelX={labelX}
                labelY={labelY}
                opacity={opacity}
                selectedEdgeId={selectedEdgeId}
                hoveredEdgeId={hoveredEdgeId}
                highlightedEdgeIds={highlightedEdgeIds}
                showAllEdgeLabels={showAllEdgeLabels}
                errorGlowUrl="url(#radial-red-glow)"
                onSelectEdge={onSelectEdge}
                setHoveredEdgeId={setHoveredEdgeId}
              />
            );
          })}

          {/* 4. Central Hub Sunburst Orb (Adapts dynamically to L1 Core / L2 Group / L3 Sub-Group) */}
          <g
            transform={`translate(${CX}, ${CY})`}
            data-graph-interactive="true"
            data-testid="radial-central-hub"
            className="cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              if (isL1Overview) {
                setShowSubGroups((v) => !v);
              } else {
                nav.fitToView();
              }
            }}
          >
            <title>
              {isL1Overview
                ? 'SupremeAI Control Plane — Click to toggle outer sub-group branches'
                : `${view.title} — Click to recenter constellation`}
            </title>
            <circle
              r={46}
              fill="none"
              stroke={hubRingColor}
              strokeWidth={1.6}
              opacity={0.42}
              filter="url(#radial-hub-glow)"
            />
            <circle
              r={36}
              fill="rgba(56, 189, 248, 0.1)"
              stroke={hubRingColor}
              strokeWidth={2.6}
              strokeDasharray="5 4"
            />
            <circle
              r={28}
              fill="url(#central-hub-core)"
              stroke="#7dd3fc"
              strokeWidth={1.6}
            />
            <text
              x={0}
              y={4.5}
              textAnchor="middle"
              fill="#f8fafc"
              fontSize={12}
              fontWeight={800}
              className="font-mono"
            >
              {hubMonogram}
            </text>

            {isL1Overview && (
              <g transform="translate(24, -22)">
                <circle r={9.5} fill="#091224" stroke="#38bdf8" strokeWidth={1.4} />
                <text
                  x={0}
                  y={3.5}
                  textAnchor="middle"
                  fill="#bae6fd"
                  fontSize={11}
                  fontWeight={800}
                  className="font-mono"
                >
                  {showSubGroups ? '−' : '+'}
                </text>
              </g>
            )}

            <g transform="translate(0, 48)">
              <rect
                x={-72}
                y={-11}
                width={144}
                height={22}
                rx={6}
                fill="#091224"
                stroke={hubRingColor}
                strokeWidth={1.2}
              />
              <text
                x={0}
                y={3.5}
                textAnchor="middle"
                fill="#f8fafc"
                fontSize={11}
                fontWeight={700}
              >
                {hubLabel}
              </text>
            </g>
          </g>

          {/* 5. Primary Ring Nodes (L1 Master Groups OR L2 Sub-Groups OR L3 Entities) */}
          {layout.groupNodes.map((gItem) => {
            const { node, x, y, r } = gItem;
            const orb = getNodeOrbColors(node);
            const overlayHealth = normalizeOverlayHealth(node.status);
            const isSelected = selectedNodeId === node.id;
            const isHovered = hoveredNodeId === node.id;
            const isPathNode = Boolean(highlightedNodeIds?.has(node.id));
            const dimmed = hasExplicitHighlight && !isPathNode;
            const subCount = isL1Overview ? (subByGroup.get(node.id) ?? []).length : node.childCount;
            const isCollapsed = collapsedGroupIds.has(node.id);
            const metricPillText =
              typeof node.latencyMs === 'number'
                ? `${node.latencyMs}ms`
                : node.metricBadge
                  ? truncateText(node.metricBadge, 12)
                  : '';

            return (
              <GraphInteractiveNodeWrapper
                key={node.id}
                node={node}
                transform={`translate(${x}, ${y})`}
                isHighlighted={isPathNode}
                opacity={dimmed ? 0.22 : 1}
                onSelect={onSelectGroupNode}
                onInspect={onInspectNode}
                onHover={(id) =>
                  setHoveredNodeId((prev) => (id ? id : prev === node.id ? null : prev))
                }
              >
                {/* Selection / Hover / Error Halo */}
                {(isSelected || isHovered || isPathNode || node.status === 'error') && (
                  <circle
                    r={r + 7}
                    fill="none"
                    stroke={isSelected || isPathNode ? '#38bdf8' : orb.stroke}
                    strokeWidth={isSelected || isPathNode ? 2.1 : 1.5}
                    strokeDasharray={isSelected || isPathNode ? undefined : '4 3'}
                    opacity={isSelected || isPathNode || isHovered ? 0.95 : 0.55}
                    className={node.status === 'error' && !isSelected ? 'admin-status-critical-ring' : undefined}
                  />
                )}

                {/* Deep Obsidian Luminous Glass Orb */}
                <circle
                  r={r}
                  fill={orb.fill}
                  stroke={isSelected ? '#38bdf8' : orb.stroke}
                  strokeWidth={node.status === 'error' ? 2.4 : 1.8}
                  strokeDasharray={node.isExternalBridge ? '4 2.5' : undefined}
                />

                {/* Subtle inner highlight ring */}
                <circle
                  r={r - 3.5}
                  fill="none"
                  stroke={orb.stroke}
                  strokeWidth={0.65}
                  opacity={0.35}
                />

                {/* 2-Letter Monogram Inside Orb */}
                <text
                  x={0}
                  y={4.5}
                  textAnchor="middle"
                  fill={orb.text}
                  fontSize={12}
                  fontWeight={800}
                  className="font-mono"
                >
                  {node.monogram}
                </text>

                {/* Status Icon Overlay (Top-Left of Orb) */}
                <NodeStatusIconOverlay
                  cx={-r * 0.76}
                  cy={-r * 0.72}
                  radius={7.5}
                  health={overlayHealth}
                  title={`${node.title} — ${node.statusText}`}
                  testId={`node-status-overlay-${node.id}`}
                />

                {/* Top-Right Counter / Incident / Collapse Toggle Badge */}
                {(isL1Overview || node.incidentCount > 0 || subCount > 0) && (
                  <g
                    transform={`translate(${r * 0.78}, ${-r * 0.72})`}
                    data-testid={isL1Overview ? `toggle-group-branch-${node.id}` : undefined}
                    onClick={(e) => {
                      if (!isL1Overview) return;
                      e.stopPropagation();
                      toggleGroupCollapse(node.id);
                    }}
                  >
                    <title>
                      {isL1Overview
                        ? isCollapsed
                          ? `Expand ${subCount} sub-groups`
                          : `Collapse ${subCount} sub-groups`
                        : node.incidentCount > 0
                          ? `${node.incidentCount} active incidents`
                          : `${subCount} items`}
                    </title>
                    <circle
                      r={9}
                      fill={node.incidentCount > 0 ? '#ef4444' : '#0b1529'}
                      stroke={node.incidentCount > 0 ? '#fecaca' : '#38bdf8'}
                      strokeWidth={1.25}
                    />
                    <text
                      x={0}
                      y={3.2}
                      textAnchor="middle"
                      fill="#f8fafc"
                      fontSize={9}
                      fontWeight={800}
                      className="font-mono"
                    >
                      {node.incidentCount > 0
                        ? node.incidentCount > 99
                          ? '99'
                          : node.incidentCount
                        : isL1Overview && isCollapsed
                          ? '+'
                          : subCount}
                    </text>
                  </g>
                )}

                {/* Title & Live Metric Capsule Underneath Orb */}
                <g transform={`translate(0, ${r + 17})`}>
                  <rect
                    x={-72}
                    y={-10}
                    width={144}
                    height={metricPillText && !isL1Overview ? 30 : 20}
                    rx={6}
                    fill="#091224"
                    stroke={isSelected || isHovered ? '#38bdf8' : 'rgba(51, 65, 85, 0.88)'}
                    strokeWidth={1}
                  />
                  <text
                    x={0}
                    y={3.2}
                    textAnchor="middle"
                    fill="#f8fafc"
                    fontSize={10.5}
                    fontWeight={700}
                  >
                    {truncateText(node.title, 20)}
                  </text>
                  {metricPillText && !isL1Overview && (
                    <text
                      x={0}
                      y={15}
                      textAnchor="middle"
                      fill={orb.stroke}
                      fontSize={8.5}
                      fontWeight={600}
                      className="font-mono"
                    >
                      {metricPillText}
                    </text>
                  )}
                </g>

                {/* বাংলা মন্তব্য: রেস্ট অবস্থায় ক্যানভাস ক্লিন রাখতে কুইক-অ্যাকশন কেবল হোভার/সিলেক্ট/ফোকাস হলেই স্পষ্টভাবে দেখানো হচ্ছে */}
                <GraphNodeQuickActionsSvg
                  node={node}
                  variant="orb"
                  transform={`translate(0, ${r + (metricPillText && !isL1Overview ? 46 : 36)})`}
                  visible={isHovered || isSelected}
                  onShowNodeLogs={onShowNodeLogs}
                  onRestartNode={onRestartNode}
                  onDrainNode={onDrainNode}
                />
              </GraphInteractiveNodeWrapper>
            );
          })}

          {/* 6. Outer Ring: Direct-Jump Level-2 Sub-Group Nodes (L1 Overview only) */}
          {layout.subNodes.map((sItem) => {
            const { node, x, y, r, parentGroupId } = sItem;
            const orb = getNodeOrbColors(node);
            const overlayHealth = normalizeOverlayHealth(node.status);
            const isSelected = selectedNodeId === node.id;
            const isHovered = hoveredNodeId === node.id;
            const isPathNode = Boolean(
              highlightedNodeIds?.has(node.id) ||
                (parentGroupId && highlightedNodeIds?.has(parentGroupId))
            );
            const dimmed = hasExplicitHighlight && !isPathNode;

            return (
              <GraphInteractiveNodeWrapper
                key={node.id}
                node={node}
                transform={`translate(${x}, ${y})`}
                testId={`radial-subgroup-${node.id}`}
                ariaLabel={`Jump directly to sub-group ${node.title}, ${node.statusText}`}
                opacity={dimmed ? 0.18 : 1}
                onSelect={(selected) => {
                  if (parentGroupId && onJumpToSubGroup) {
                    onJumpToSubGroup(parentGroupId, selected);
                  }
                }}
                onInspect={onInspectNode}
                onHover={(id) =>
                  setHoveredNodeId((prev) => (id ? id : prev === node.id ? null : prev))
                }
              >
                {(isSelected || isHovered) && (
                  <circle
                    r={r + 5.5}
                    fill="none"
                    stroke="#38bdf8"
                    strokeWidth={1.8}
                    opacity={0.95}
                  />
                )}

                <circle
                  r={r}
                  fill={orb.fill}
                  stroke={isSelected || isHovered ? '#38bdf8' : orb.stroke}
                  strokeWidth={node.status === 'error' ? 2.1 : 1.5}
                />
                <text
                  x={0}
                  y={3.8}
                  textAnchor="middle"
                  fill={orb.text}
                  fontSize={9.5}
                  fontWeight={800}
                  className="font-mono"
                >
                  {node.monogram}
                </text>

                <NodeStatusIconOverlay
                  cx={-r * 0.78}
                  cy={-r * 0.72}
                  radius={6}
                  health={overlayHealth}
                  title={`${node.title} — ${node.statusText}`}
                  testId={`node-status-overlay-${node.id}`}
                />

                <g transform={`translate(0, ${r + 14})`}>
                  <rect
                    x={-56}
                    y={-8.5}
                    width={112}
                    height={17}
                    rx={4.5}
                    fill="rgba(9, 18, 36, 0.94)"
                    stroke={isHovered ? '#38bdf8' : 'rgba(51, 65, 85, 0.8)'}
                    strokeWidth={0.85}
                  />
                  <text
                    x={0}
                    y={3}
                    textAnchor="middle"
                    fill="#e2e8f0"
                    fontSize={9.5}
                    fontWeight={600}
                  >
                    {truncateText(node.title, 17)}
                  </text>
                </g>

                <GraphNodeQuickActionsSvg
                  node={node}
                  variant="suborb"
                  transform={`translate(0, ${r + 30})`}
                  visible={isHovered || isSelected}
                  onShowNodeLogs={onShowNodeLogs}
                  onRestartNode={onRestartNode}
                  onDrainNode={onDrainNode}
                />
              </GraphInteractiveNodeWrapper>
            );
          })}
        </g>
      </svg>

      <GraphCanvasChrome
        canvasProps={props}
        edgeFilter={edgeFilter}
        nav={nav}
        hoveredEdge={hoveredEdge}
        isEmpty={layout.groupNodes.length === 0}
        showAllEdgeLabels={showAllEdgeLabels}
        onToggleEdgeLabels={() => setShowAllEdgeLabels((v) => !v)}
        extraTopRightControl={
          isL1Overview ? (
            <button
              type="button"
              data-testid="toggle-radial-subgroups-btn"
              aria-pressed={showSubGroups}
              onClick={() => setShowSubGroups((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-mono border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                showSubGroups
                  ? 'bg-sky-500/20 border-sky-500/55 text-sky-200'
                  : 'bg-[#091224]/90 border-slate-700/80 text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Sub-Groups
            </button>
          ) : undefined
        }
      />

      {/* Focused Node Quick-Action Bar (Top-Left contextual HUD below filter dock) */}
      {focusedNode && !hoveredEdge && (
        <div
          data-testid="radial-node-hud"
          className="absolute top-14 left-3 z-10 max-w-md px-3 py-2 rounded-lg bg-[#081021]/95 border border-sky-500/30 shadow-xl space-y-1.5 backdrop-blur-md"
        >
          <div className="flex items-center gap-2 text-xs">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: NODE_STATUS_STYLE[focusedNode.node.status].dot }}
            />
            <span className="font-bold text-white truncate">{focusedNode.node.title}</span>
            <span className="font-mono text-[10px] text-sky-300/80">
              {focusedNode.isSubGroup
                ? 'Sub-Group · Direct L3'
                : focusedNode.node.canDrillDown
                  ? `Level ${focusedNode.node.level} · Click to drill`
                  : 'Entity · Inspector'}
            </span>
          </div>
          <p className="text-[11px] text-slate-300 truncate">{focusedNode.node.summaryLine}</p>
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={() => onShowNodeLogs(focusedNode.node)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono font-semibold bg-sky-500/20 border border-sky-500/50 text-sky-200 hover:bg-sky-500/30 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Terminal className="w-3 h-3" />
              Show Logs
            </button>
            {onRestartNode && (
              <button
                type="button"
                data-testid="hud-restart-node-btn"
                onClick={() => onRestartNode(focusedNode.node)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono font-semibold bg-red-500/15 border border-red-500/50 text-red-200 hover:bg-red-500/25 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                Restart Node
              </button>
            )}
            {onDrainNode && (
              <button
                type="button"
                data-testid="hud-drain-node-btn"
                onClick={() => onDrainNode(focusedNode.node)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono font-semibold bg-amber-500/15 border border-amber-500/50 text-amber-200 hover:bg-amber-500/25 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <PauseCircle className="w-3 h-3" />
                Drain Traffic
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                focusedNode.isSubGroup && focusedNode.parentGroupId && onJumpToSubGroup
                  ? onJumpToSubGroup(focusedNode.parentGroupId, focusedNode.node)
                  : onSelectGroupNode(focusedNode.node)
              }
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono font-semibold bg-slate-800 border border-slate-700 text-slate-200 hover:bg-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <GitFork className="w-3 h-3" />
              {focusedNode.isSubGroup
                ? 'Open Sub-Group'
                : focusedNode.node.canDrillDown
                  ? 'Drill In'
                  : 'Open Details'}
            </button>
            <button
              type="button"
              onClick={() => onInspectNode(focusedNode.node)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono font-semibold bg-slate-800 border border-slate-700 text-slate-300 hover:bg-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Eye className="w-3 h-3" />
              Inspect
            </button>
          </div>
        </div>
      )}

      <GraphMinimapDock
        ariaLabel="Constellation minimap navigation"
        metrics={mini}
        nav={nav}
        zoomStep={0.12}
      >
        <ellipse
          cx={mini.miniOffsetX + CX * mini.miniScale}
          cy={mini.miniOffsetY + CY * mini.miniScale}
          rx={(isL1Overview ? GROUP_RX : 300) * mini.miniScale}
          ry={(isL1Overview ? GROUP_RY : 228) * mini.miniScale}
          fill="none"
          stroke="#38bdf8"
          strokeOpacity={0.28}
          strokeWidth={0.75}
        />

        {layout.groupNodes.map((g) => (
          <line
            key={`m-hub-${g.node.id}`}
            x1={mini.miniOffsetX + CX * mini.miniScale}
            y1={mini.miniOffsetY + CY * mini.miniScale}
            x2={mini.miniOffsetX + g.x * mini.miniScale}
            y2={mini.miniOffsetY + g.y * mini.miniScale}
            stroke="#38bdf8"
            strokeOpacity={0.35}
            strokeWidth={0.85}
          />
        ))}

        {layout.visibleEdges.map((e) => {
          const s = layout.nodePosMap.get(e.source);
          const t = layout.nodePosMap.get(e.target);
          if (!s || !t) return null;
          return (
            <line
              key={`m-edge-${e.id}`}
              x1={mini.miniOffsetX + s.x * mini.miniScale}
              y1={mini.miniOffsetY + s.y * mini.miniScale}
              x2={mini.miniOffsetX + t.x * mini.miniScale}
              y2={mini.miniOffsetY + t.y * mini.miniScale}
              stroke={e.health === 'error' ? '#ef4444' : EDGE_KIND_META[e.kind].color}
              strokeWidth={e.health === 'error' ? 1.25 : 0.7}
              opacity={e.health === 'error' ? 0.95 : 0.55}
            />
          );
        })}

        <circle
          cx={mini.miniOffsetX + CX * mini.miniScale}
          cy={mini.miniOffsetY + CY * mini.miniScale}
          r={3.5}
          fill={hubRingColor}
        />

        {allPlacedNodes.map((p) => (
          <circle
            key={`m-node-${p.node.id}`}
            cx={mini.miniOffsetX + p.x * mini.miniScale}
            cy={mini.miniOffsetY + p.y * mini.miniScale}
            r={p.isSubGroup ? 2 : 3}
            fill={
              p.node.isExternalBridge ? '#38bdf8' : NODE_STATUS_STYLE[p.node.status].dot
            }
            opacity={selectedNodeId === p.node.id ? 1 : 0.9}
          />
        ))}
      </GraphMinimapDock>
    </div>
  );
};
