// বাংলা মন্তব্য: ডার্ক টেলিমেট্রি ক্যানভাসে ৪-সুইমলেন মাল্টি-কালার ডিপেন্ডেন্সি গ্রাফ — হেলথ স্ট্যাটাস আইকন ওভারলে, লাল ব্রোকেন এজ, পাথ/ব্লাস্ট-রেডিয়াস হাইলাইট ও মিনিম্যাপ।

import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  NODE_STATUS_STYLE,
  type GraphEdgeItem,
  type GraphNodeItem,
} from './adminGraphTypes';
import {
  NodeStatusIconOverlay,
  normalizeOverlayHealth,
} from './NodeStatusIconOverlay';
import type { GraphStatusCounts, GraphStatusFilter } from './CanvasHealthFilterDock';
import {
  GraphAnimationStyle,
  GraphCanvasChrome,
  GraphInteractiveEdgeGroup,
  GraphInteractiveNodeWrapper,
  GraphMinimapDock,
  GraphNodeQuickActionsSvg,
  GraphSvgGlowFilter,
  graphNodeMatchesFilter,
  type SharedGraphCanvasProps,
  truncateGraphText,
  useEdgeKindFilter,
  useGraphPanZoom,
  useMeasuredViewport,
} from './graphCanvasShared';

export type { GraphStatusCounts, GraphStatusFilter };

interface SwimlaneGraphCanvasProps extends SharedGraphCanvasProps {
  onSelectNode: (node: GraphNodeItem) => void;
}

interface PositionedNode {
  node: GraphNodeItem;
  x: number;
  y: number;
  w: number;
  h: number;
  laneIndex: number;
}

interface LaneBox {
  id: string;
  label: string;
  accent: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

const NODE_W = 248;
const NODE_H = 108;
const LANE_PAD_X = 20;
const LANE_HEADER_H = 38;
const LANE_PAD_BOTTOM = 22;
const LANE_W = NODE_W + LANE_PAD_X * 2;
const LANE_GAP = 88;
const NODE_GAP_Y = 18;
const CANVAS_PAD_X = 36;
const CANVAS_PAD_Y = 30;

const truncateText = truncateGraphText;

export const SwimlaneGraphCanvas: React.FC<SwimlaneGraphCanvasProps> = (props) => {
  const {
    view,
    selectedNodeId,
    selectedEdgeId,
    searchQuery,
    issuesOnly,
    statusFilter = 'all',
    highlightedNodeIds = null,
    highlightedEdgeIds = null,
    isExpanded = false,
    onSelectNode,
    onInspectNode,
    onShowNodeLogs,
    onRestartNode,
    onDrainNode,
    onSelectEdge,
    onClearSelection,
  } = props;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewportSize = useMeasuredViewport(containerRef, { width: 1080, height: 600 });

  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [showAllEdgeLabels, setShowAllEdgeLabels] = useState(false);
  const edgeFilter = useEdgeKindFilter();
  const { activeEdgeKinds, brokenEdgesOnly } = edgeFilter;

  // Deterministic swimlane column layout matching the architecture map
  const layout = useMemo(() => {
    const filteredNodes = view.nodes.filter((n) =>
      graphNodeMatchesFilter(n, searchQuery, issuesOnly, statusFilter, true)
    );

    const visibleNodeIds = new Set(filteredNodes.map((n) => n.id));
    const lanesToRender = view.lanes.filter((lane) =>
      filteredNodes.some((n) => n.lane === lane.id)
    );
    const effectiveLanes = lanesToRender.length > 0 ? lanesToRender : view.lanes;

    const laneCounts = effectiveLanes.map(
      (lane) => filteredNodes.filter((n) => n.lane === lane.id).length
    );
    const maxNodesInLane = Math.max(1, ...laneCounts);
    const contentHeight =
      LANE_HEADER_H +
      maxNodesInLane * NODE_H +
      Math.max(0, maxNodesInLane - 1) * NODE_GAP_Y +
      LANE_PAD_BOTTOM;
    const laneHeight = Math.max(410, contentHeight);

    const laneBoxes: LaneBox[] = [];
    const positionedNodes: PositionedNode[] = [];
    const nodeMap = new Map<string, PositionedNode>();

    effectiveLanes.forEach((lane, laneIdx) => {
      const laneX = CANVAS_PAD_X + laneIdx * (LANE_W + LANE_GAP);
      const laneY = CANVAS_PAD_Y;
      laneBoxes.push({
        id: lane.id,
        label: lane.label,
        accent: lane.accent,
        x: laneX,
        y: laneY,
        w: LANE_W,
        h: laneHeight,
      });

      const laneNodes = filteredNodes.filter((n) => n.lane === lane.id);
      const stackH =
        laneNodes.length * NODE_H + Math.max(0, laneNodes.length - 1) * NODE_GAP_Y;
      const availableH = laneHeight - LANE_HEADER_H - LANE_PAD_BOTTOM;
      const startY = laneY + LANE_HEADER_H + Math.max(0, (availableH - stackH) / 2);

      laneNodes.forEach((node, idx) => {
        const pos: PositionedNode = {
          node,
          x: laneX + LANE_PAD_X,
          y: startY + idx * (NODE_H + NODE_GAP_Y),
          w: NODE_W,
          h: NODE_H,
          laneIndex: laneIdx,
        };
        positionedNodes.push(pos);
        nodeMap.set(node.id, pos);
      });
    });

    const visibleEdges = view.edges.filter((edge) => {
      if (!visibleNodeIds.has(edge.source) || !visibleNodeIds.has(edge.target)) return false;
      if (brokenEdgesOnly) return edge.health === 'error' || edge.health === 'warning';
      return activeEdgeKinds.has(edge.kind) || edge.health === 'error';
    });

    // Separate parallel curves between the same pair
    const pairIndexMap = new Map<string, GraphEdgeItem[]>();
    for (const edge of visibleEdges) {
      const key = `${edge.source}->${edge.target}`;
      const arr = pairIndexMap.get(key) ?? [];
      arr.push(edge);
      pairIndexMap.set(key, arr);
    }

    const routedEdges = visibleEdges
      .map((edge) => {
        const src = nodeMap.get(edge.source);
        const dst = nodeMap.get(edge.target);
        if (!src || !dst) return null;

        const key = `${edge.source}->${edge.target}`;
        const siblings = pairIndexMap.get(key) ?? [edge];
        const sibIdx = siblings.findIndex((s) => s.id === edge.id);
        const offsetIdx = sibIdx - (siblings.length - 1) / 2;
        const portOffsetY = offsetIdx * 18;

        const sameLane = src.laneIndex === dst.laneIndex;
        const forward = dst.x >= src.x;

        let pathD: string;
        let midX: number;
        let midY: number;

        if (sameLane) {
          const x1 = src.x + src.w;
          const y1 = src.y + src.h / 2 + portOffsetY;
          const x2 = dst.x + dst.w;
          const y2 = dst.y + dst.h / 2 + portOffsetY;
          const bulge = 52 + Math.abs(offsetIdx) * 18;
          pathD = `M ${x1} ${y1} C ${x1 + bulge} ${y1}, ${x2 + bulge} ${y2}, ${x2} ${y2}`;
          midX = x1 + bulge * 0.75;
          midY = (y1 + y2) / 2;
        } else if (forward) {
          const x1 = src.x + src.w;
          const y1 = src.y + src.h / 2 + portOffsetY;
          const x2 = dst.x;
          const y2 = dst.y + dst.h / 2 + portOffsetY;
          const dx = Math.max(54, (x2 - x1) * 0.48);
          const curveBend = offsetIdx * 24;
          pathD = `M ${x1} ${y1} C ${x1 + dx} ${y1 + curveBend}, ${x2 - dx} ${y2 + curveBend}, ${x2} ${y2}`;
          midX = (x1 + x2) / 2;
          midY = (y1 + y2) / 2 + curveBend * 0.65;
        } else {
          const x1 = src.x;
          const y1 = src.y + src.h / 2 + portOffsetY;
          const x2 = dst.x + dst.w;
          const y2 = dst.y + dst.h / 2 + portOffsetY;
          const dx = Math.max(54, (x1 - x2) * 0.48);
          pathD = `M ${x1} ${y1} C ${x1 - dx} ${y1}, ${x2 + dx} ${y2}, ${x2} ${y2}`;
          midX = (x1 + x2) / 2;
          midY = (y1 + y2) / 2;
        }

        return { edge, pathD, midX, midY };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null);

    const worldW =
      CANVAS_PAD_X * 2 +
      effectiveLanes.length * LANE_W +
      Math.max(0, effectiveLanes.length - 1) * LANE_GAP;
    const worldH = CANVAS_PAD_Y * 2 + laneHeight;

    return { laneBoxes, positionedNodes, routedEdges, worldW, worldH };
  }, [view, searchQuery, issuesOnly, statusFilter, activeEdgeKinds, brokenEdgesOnly]);

  const computeFit = useCallback(() => {
    const padX = 28;
    const topReserve = 46;
    const bottomReserve = 46;
    const usableW = Math.max(320, viewportSize.width - padX * 2);
    const usableH = Math.max(240, viewportSize.height - topReserve - bottomReserve);
    const scaleX = usableW / Math.max(1, layout.worldW);
    const scaleY = usableH / Math.max(1, layout.worldH);
    const nextZoom = Math.min(1.08, Math.max(0.45, Math.min(scaleX, scaleY)));
    const nextPanX = (viewportSize.width - layout.worldW * nextZoom) / 2;
    const nextPanY = Math.max(
      topReserve,
      topReserve + (usableH - layout.worldH * nextZoom) / 2
    );
    return {
      zoom: Number(nextZoom.toFixed(3)),
      pan: { x: Math.round(nextPanX), y: Math.round(nextPanY) },
    };
  }, [layout.worldW, layout.worldH, viewportSize.width, viewportSize.height]);

  const pathKey = view.path.join('/');
  const nav = useGraphPanZoom({
    viewportSize,
    computeFit,
    resetDepsKey: `${pathKey}:${isExpanded}`,
    initialZoom: 1,
    minZoom: 0.4,
    maxZoom: 1.85,
    zoomAroundCenter: true,
  });

  const hoveredEdge = useMemo(
    () => view.edges.find((e) => e.id === hoveredEdgeId) ?? null,
    [view.edges, hoveredEdgeId]
  );

  const focusedNodeId = hoveredNodeId || selectedNodeId;
  const focusedEdgeId = hoveredEdgeId || selectedEdgeId;
  const hasExplicitHighlight = Boolean(highlightedNodeIds && highlightedNodeIds.size > 0);
  const mini = nav.getMinimapMetrics(layout.worldW, layout.worldH);

  return (
    <div
      ref={containerRef}
      onWheel={nav.handleWheel}
      data-testid="swimlane-graph-canvas"
      className={`relative flex-1 rounded-xl overflow-hidden border border-[var(--theme-admin-border)] bg-transparent select-none ${
        isExpanded
          ? 'min-h-[740px] h-[calc(100vh-118px)]'
          : 'min-h-[580px] h-[calc(100vh-185px)] max-h-[860px]'
      }`}
      style={{
        backgroundImage:
          'radial-gradient(rgba(56, 189, 248, 0.14) 1px, transparent 1px)',
        backgroundSize: '20px 20px',
      }}
    >
      {/* Respect prefers-reduced-motion for all graph SVG animations */}
      <GraphAnimationStyle />

      {/* Main Interactive SVG Telemetry Map */}
      <svg
        width="100%"
        height="100%"
        className={`block w-full h-full ${nav.isDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
        onPointerDown={nav.handlePointerDown}
        onPointerMove={nav.handlePointerMove}
        onPointerUp={nav.handlePointerUp}
        onPointerLeave={nav.handlePointerUp}
        onClick={(e) => {
          if (e.target === e.currentTarget) onClearSelection();
        }}
        role="img"
        aria-label={`${view.title} interactive dependency graph`}
      >
        <defs>
          <GraphSvgGlowFilter id="admin-red-glow" stdDeviation={2.2} padPct={20} />
          <GraphSvgGlowFilter id="admin-cyan-glow" stdDeviation={2.4} padPct={20} />
        </defs>

        <g transform={`translate(${nav.pan.x}, ${nav.pan.y}) scale(${nav.zoom})`}>
          {/* 1. Swimlane Columns */}
          {layout.laneBoxes.map((lane) => (
            <g key={lane.id}>
              <rect
                x={lane.x}
                y={lane.y}
                width={lane.w}
                height={lane.h}
                rx={14}
                fill="rgba(9, 18, 36, 0.28)"
                stroke="rgba(56, 189, 248, 0.2)"
                strokeWidth={1}
              />
              <text
                x={lane.x + lane.w / 2}
                y={lane.y + 23}
                textAnchor="middle"
                fill={lane.accent}
                fontSize={10.5}
                fontWeight={700}
                letterSpacing="0.14em"
                className="font-mono uppercase"
              >
                {truncateText(lane.label.toUpperCase(), 28)}
              </text>
            </g>
          ))}

          {/* 2. Multi-Color Real-Data Interconnections (Auto-RED on Problem) */}
          {layout.routedEdges.map(({ edge, pathD, midX, midY }) => {
            const isError = edge.health === 'error';
            const isPathHighlighted = Boolean(highlightedEdgeIds?.has(edge.id));
            const isSelected = selectedEdgeId === edge.id;
            const isHovered = hoveredEdgeId === edge.id;
            const isConnectedToFocusedNode =
              focusedNodeId !== null &&
              (edge.source === focusedNodeId || edge.target === focusedNodeId);
            const dimOther =
              (hasExplicitHighlight && !isPathHighlighted) ||
              (!hasExplicitHighlight &&
                ((focusedNodeId !== null && !isConnectedToFocusedNode) ||
                  (focusedEdgeId !== null && focusedEdgeId !== edge.id)));

            const opacity =
              isPathHighlighted || isSelected || isHovered || isError
                ? 1
                : dimOther
                  ? 0.16
                  : 0.78;

            return (
              <GraphInteractiveEdgeGroup
                key={edge.id}
                edge={edge}
                pathD={pathD}
                labelX={midX}
                labelY={midY}
                opacity={opacity}
                selectedEdgeId={selectedEdgeId}
                hoveredEdgeId={hoveredEdgeId}
                highlightedEdgeIds={highlightedEdgeIds}
                showAllEdgeLabels={showAllEdgeLabels}
                errorGlowUrl="url(#admin-red-glow)"
                highlightGlowUrl="url(#admin-cyan-glow)"
                onSelectEdge={onSelectEdge}
                setHoveredEdgeId={setHoveredEdgeId}
              />
            );
          })}

          {/* 3. Node Cards with Status Icon Overlay (Green/Yellow/Red/Slate) */}
          {layout.positionedNodes.map(({ node, x, y, w, h }) => {
            const st = NODE_STATUS_STYLE[node.status];
            const overlayHealth = normalizeOverlayHealth(node.status);
            const isSelected = selectedNodeId === node.id;
            const isHovered = hoveredNodeId === node.id;
            const isBridge = Boolean(node.isExternalBridge);
            const isPathNode = Boolean(highlightedNodeIds?.has(node.id));
            const dimmedByHighlight = hasExplicitHighlight && !isPathNode;

            return (
              <GraphInteractiveNodeWrapper
                key={node.id}
                node={node}
                transform={`translate(${x}, ${y})`}
                isHighlighted={isPathNode}
                opacity={dimmedByHighlight ? 0.25 : 1}
                onSelect={onSelectNode}
                onInspect={onInspectNode}
                onHover={(id) =>
                  setHoveredNodeId((prev) => (id ? id : prev === node.id ? null : prev))
                }
              >
                {/* Selection / Path / Hover Outer Ring */}
                {(isSelected || isHovered || isPathNode) && (
                  <rect
                    x={-3.5}
                    y={-3.5}
                    width={w + 7}
                    height={h + 7}
                    rx={12.5}
                    fill="none"
                    stroke={isSelected || isPathNode ? '#38bdf8' : st.color}
                    strokeWidth={isSelected || isPathNode ? 2 : 1.4}
                    opacity={isSelected || isPathNode ? 0.95 : 0.45}
                  />
                )}

                {/* Card Surface */}
                <rect
                  x={0}
                  y={0}
                  width={w}
                  height={h}
                  rx={10}
                  fill={isBridge ? '#0a1222' : '#0d1629'}
                  stroke={st.border}
                  strokeWidth={node.status === 'error' ? 1.85 : 1.25}
                  strokeDasharray={isBridge ? '4 3' : undefined}
                />

                {/* Subtle Top Status Accent Bar */}
                <rect
                  x={10}
                  y={0.8}
                  width={w - 20}
                  height={2}
                  rx={1}
                  fill={st.dot}
                  opacity={node.status === 'unknown' ? 0.35 : 0.75}
                />

                {/* Left & Right Connection Port Anchors */}
                <circle cx={0} cy={h / 2} r={2.8} fill="#1e293b" stroke={st.color} strokeWidth={1} />
                <circle cx={w} cy={h / 2} r={2.8} fill="#1e293b" stroke={st.color} strokeWidth={1} />

                {/* 2-Letter Monogram Box */}
                <rect
                  x={12}
                  y={13}
                  width={32}
                  height={32}
                  rx={7.5}
                  fill={st.badgeBg}
                  stroke={st.border}
                  strokeWidth={1}
                />
                <text
                  x={28}
                  y={33}
                  textAnchor="middle"
                  fill={st.color}
                  fontSize={12}
                  fontWeight={700}
                  className="font-mono"
                >
                  {node.monogram}
                </text>

                {/* Status Icon Overlay Badge on Monogram Corner (Green=Healthy, Yellow=Warning, Red=Critical, Slate=Unknown) */}
                <NodeStatusIconOverlay
                  cx={43}
                  cy={44}
                  radius={7.5}
                  health={overlayHealth}
                  title={`${node.title} — ${node.statusText}`}
                  testId={`node-status-overlay-${node.id}`}
                />

                {/* Title & Subtitle */}
                <text x={54} y={25} fill="#f8fafc" fontSize={12.5} fontWeight={700}>
                  {truncateText(node.title, 22)}
                </text>
                <text x={54} y={40} fill="#94a3b8" fontSize={10} className="font-mono">
                  {truncateText(node.subtitle, 27)}
                </text>

                {/* Short Live Summary Line */}
                <text
                  x={13}
                  y={61}
                  fill={node.status === 'error' ? '#fca5a5' : '#cbd5e1'}
                  fontSize={10}
                >
                  {truncateText(node.summaryLine, 36)}
                </text>

                {/* Bottom Row: Status Label (Left) + Latency/Metric + Drill/Inspect Hint (Right) */}
                <text
                  x={13}
                  y={79}
                  fill={st.color}
                  fontSize={10}
                  fontWeight={700}
                  className="font-mono"
                >
                  {truncateText(node.statusText, 14)}
                </text>

                <text
                  x={w - (node.canDrillDown ? 56 : 13)}
                  y={77}
                  textAnchor="end"
                  fill="#94a3b8"
                  fontSize={9.5}
                  className="font-mono"
                >
                  {typeof node.latencyMs === 'number'
                    ? `${node.latencyMs}ms`
                    : truncateText(node.metricBadge || '', 13)}
                </text>

                {/* Drill Level Pill + Quick Inspect Button */}
                {node.canDrillDown && (
                  <>
                    <rect
                      x={w - 50}
                      y={65}
                      width={22}
                      height={16}
                      rx={4}
                      fill="rgba(148, 163, 184, 0.12)"
                      stroke="rgba(148, 163, 184, 0.25)"
                      strokeWidth={0.75}
                    />
                    <text
                      x={w - 39}
                      y={76}
                      textAnchor="middle"
                      fill="#cbd5e1"
                      fontSize={9}
                      fontWeight={700}
                      className="font-mono"
                    >
                      {node.isExternalBridge ? '↗' : `L${node.level + 1}`}
                    </text>

                    <g
                      data-testid={`node-inspect-${node.id}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onInspectNode(node);
                      }}
                    >
                      <title>Inspect {node.title} details, logs & actions without drilling down</title>
                      <rect
                        x={w - 25}
                        y={65}
                        width={16}
                        height={16}
                        rx={4}
                        fill="rgba(56, 189, 248, 0.14)"
                        stroke="rgba(56, 189, 248, 0.42)"
                        strokeWidth={0.8}
                      />
                      <text
                        x={w - 17}
                        y={76.5}
                        textAnchor="middle"
                        fill="#7dd3fc"
                        fontSize={10}
                        fontWeight={700}
                        className="font-mono"
                      >
                        i
                      </text>
                    </g>
                  </>
                )}

                {/* Emergency Node Overlay Quick-Actions Row — calm at rest, sharp on hover/select */}
                {(onShowNodeLogs || onRestartNode || onDrainNode) && (
                  <GraphNodeQuickActionsSvg
                    node={node}
                    variant="card"
                    transform="translate(12, 85)"
                    visible={isHovered || isSelected || node.status === 'error'}
                    onShowNodeLogs={onShowNodeLogs}
                    onRestartNode={onRestartNode}
                    onDrainNode={onDrainNode}
                  />
                )}

                {/* Top-Right Red Incident Counter Badge */}
                {node.incidentCount > 0 && (
                  <g transform={`translate(${w - 4}, 2)`}>
                    <circle
                      cx={0}
                      cy={0}
                      r={10}
                      fill="#ef4444"
                      stroke="#060b16"
                      strokeWidth={2}
                    />
                    <text
                      x={0}
                      y={3.5}
                      textAnchor="middle"
                      fill="#ffffff"
                      fontSize={9.5}
                      fontWeight={800}
                      className="font-mono"
                    >
                      {node.incidentCount > 99 ? '99' : node.incidentCount}
                    </text>
                  </g>
                )}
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
        isEmpty={layout.positionedNodes.length === 0}
        showAllEdgeLabels={showAllEdgeLabels}
        onToggleEdgeLabels={() => setShowAllEdgeLabels((v) => !v)}
        showZoomButtonsInTopRight
        topRightZoomStep={0.15}
      />

      <GraphMinimapDock
        ariaLabel="Graph minimap navigation"
        metrics={mini}
        nav={nav}
        zoomStep={0.15}
      >
        {layout.routedEdges
          .filter((r) => r.edge.health === 'error')
          .map(({ edge }) => {
            const s = layout.positionedNodes.find((p) => p.node.id === edge.source);
            const t = layout.positionedNodes.find((p) => p.node.id === edge.target);
            if (!s || !t) return null;
            return (
              <line
                key={`mini-${edge.id}`}
                x1={mini.miniOffsetX + (s.x + s.w / 2) * mini.miniScale}
                y1={mini.miniOffsetY + (s.y + s.h / 2) * mini.miniScale}
                x2={mini.miniOffsetX + (t.x + t.w / 2) * mini.miniScale}
                y2={mini.miniOffsetY + (t.y + t.h / 2) * mini.miniScale}
                stroke="#ef4444"
                strokeWidth={1.2}
                opacity={0.85}
              />
            );
          })}

        {layout.positionedNodes.map(({ node, x, y, w, h }) => (
          <rect
            key={`mini-node-${node.id}`}
            x={mini.miniOffsetX + x * mini.miniScale}
            y={mini.miniOffsetY + y * mini.miniScale}
            width={Math.max(5, w * mini.miniScale)}
            height={Math.max(3, h * mini.miniScale)}
            rx={1.5}
            fill={NODE_STATUS_STYLE[node.status].dot}
            opacity={selectedNodeId === node.id ? 1 : 0.85}
          />
        ))}
      </GraphMinimapDock>
    </div>
  );
};
