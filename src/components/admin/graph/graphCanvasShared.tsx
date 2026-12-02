import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Expand,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  RotateCcw,
  Tag,
} from 'lucide-react';
import {
  EDGE_KIND_META,
  type GraphEdgeItem,
  type GraphEdgeKind,
  type GraphLevelView,
  type GraphNodeItem,
} from './adminGraphTypes';
import {
  CanvasHealthFilterDock,
  type GraphStatusCounts,
  type GraphStatusFilter,
} from './CanvasHealthFilterDock';

// বাংলা মন্তব্য: তিনটি গ্রাফ ক্যানভাসের (Radial, Swimlane ও Group Constellation) অভিন্ন প্যান/জুম, মিনিম্যাপ,
// এজ রেন্ডারিং, কুইক-অ্যাকশন বাটন ও ফ্লোটিং HUD প্রিমিটিভস — কোড ডুপ্লিকেশন শূন্যে রাখতে একীভূত।

export const GRAPH_EDGE_KINDS: GraphEdgeKind[] = [
  'control',
  'runtime',
  'data',
  'deploy',
  'auth',
  'secret',
];

export interface SharedGraphCanvasProps {
  view: GraphLevelView;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  searchQuery: string;
  issuesOnly: boolean;
  statusFilter?: GraphStatusFilter;
  statusCounts?: GraphStatusCounts;
  onStatusFilterChange?: (next: GraphStatusFilter) => void;
  onToggleIssuesOnly?: () => void;
  highlightedNodeIds?: Set<string> | null;
  highlightedEdgeIds?: Set<string> | null;
  highlightModeLabel?: string | null;
  onClearHighlight?: () => void;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
  onInspectNode: (node: GraphNodeItem) => void;
  onShowNodeLogs?: (node: GraphNodeItem) => void;
  onRestartNode?: (node: GraphNodeItem) => void;
  onDrainNode?: (node: GraphNodeItem) => void;
  onSelectEdge: (edge: GraphEdgeItem) => void;
  onClearSelection: () => void;
}

export function truncateGraphText(text: string, maxLen: number): string {
  if (!text) return '';
  if (text.length <= maxLen) return text;
  return `${text.slice(0, Math.max(0, maxLen - 1))}…`;
}

export function makeGraphMonogram(label: string, fallback = 'AI'): string {
  const words = label
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return fallback;
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

export function graphNodeMatchesFilter(
  node: GraphNodeItem,
  searchQuery: string,
  issuesOnly: boolean,
  statusFilter: GraphStatusFilter,
  allowUnknownOnIssuesOnly = false
): boolean {
  if (statusFilter !== 'all' && !node.isExternalBridge && node.status !== statusFilter) {
    return false;
  }
  if (issuesOnly && !node.isExternalBridge && node.incidentCount === 0) {
    if (allowUnknownOnIssuesOnly) {
      if (node.status === 'healthy') return false;
    } else if (node.status !== 'error' && node.status !== 'warning') {
      return false;
    }
  }
  const q = searchQuery.trim().toLowerCase();
  if (!q) return true;
  return `${node.title} ${node.subtitle} ${node.summaryLine} ${node.statusText}`
    .toLowerCase()
    .includes(q);
}

export const GraphAnimationStyle: React.FC = () => (
  <style>{`
    @keyframes adminGraphFlow {
      from { stroke-dashoffset: 24; }
      to { stroke-dashoffset: 0; }
    }
    @keyframes adminCriticalPulse {
      0%, 100% { opacity: 0.92; }
      50% { opacity: 0.26; }
    }
    .admin-edge-error-flow {
      animation: adminGraphFlow 1.1s linear infinite;
    }
    .admin-status-critical-ring {
      animation: adminCriticalPulse 1.6s ease-in-out infinite;
    }
    @media (prefers-reduced-motion: reduce) {
      .admin-edge-error-flow,
      .admin-status-critical-ring {
        animation: none;
      }
    }
  `}</style>
);

export const GraphSvgGlowFilter: React.FC<{
  id: string;
  stdDeviation: number;
  padPct?: number;
}> = ({ id, stdDeviation, padPct = 20 }) => (
  <filter
    id={id}
    x={`-${padPct}%`}
    y={`-${padPct}%`}
    width={`${100 + padPct * 2}%`}
    height={`${100 + padPct * 2}%`}
  >
    <feGaussianBlur stdDeviation={stdDeviation} result="blur" />
    <feMerge>
      <feMergeNode in="blur" />
      <feMergeNode in="SourceGraphic" />
    </feMerge>
  </filter>
);

export const GraphRadialOrbDefs: React.FC<{
  prefix: 'radial' | 'grp';
  gridId: string;
  nebulaId: string;
  hubCoreId: string;
  hubAccent?: string;
  includeBridge?: boolean;
}> = ({
  prefix,
  gridId,
  nebulaId,
  hubCoreId,
  hubAccent = '#38bdf8',
  includeBridge = false,
}) => {
  const orbPresets = [
    { key: 'healthy', stops: ['#14534a', '#082f2b', '#041918'], mid: '58%' },
    { key: 'warning', stops: ['#6b4008', '#3b2205', '#1f1103'], mid: '58%' },
    { key: 'error', stops: ['#7f1526', '#450a15', '#23040a'], mid: '58%' },
    { key: 'unknown', stops: ['#263449', '#121c2e', '#080e1c'], mid: '60%' },
    ...(includeBridge
      ? [{ key: 'bridge', stops: ['#163b5c', '#0c2038', '#061224'], mid: '60%' }]
      : []),
  ];

  return (
    <>
      <pattern id={gridId} width="24" height="24" patternUnits="userSpaceOnUse">
        <circle cx="1.5" cy="1.5" r="0.9" fill="#38bdf8" opacity="0.22" />
      </pattern>
      <radialGradient id={nebulaId} cx="50%" cy="50%" r="54%">
        <stop offset="0%" stopColor={hubAccent} stopOpacity="0.1" />
        <stop offset="58%" stopColor="#0b1b36" stopOpacity="0.035" />
        <stop offset="100%" stopColor="#050914" stopOpacity="0" />
      </radialGradient>
      <radialGradient id={hubCoreId} cx="36%" cy="31%" r="69%">
        <stop offset="0%" stopColor="#38bdf8" />
        <stop offset="44%" stopColor="#4f46e5" />
        <stop offset="100%" stopColor="#0f172a" />
      </radialGradient>
      {orbPresets.map((orb) => (
        <radialGradient key={orb.key} id={`${prefix}-orb-${orb.key}`} cx="34%" cy="28%" r="72%">
          <stop offset="0%" stopColor={orb.stops[0]} />
          <stop offset={orb.mid} stopColor={orb.stops[1]} />
          <stop offset="100%" stopColor={orb.stops[2]} />
        </radialGradient>
      ))}
    </>
  );
};

export function useMeasuredViewport(
  containerRef: React.RefObject<HTMLElement | null>,
  initial: { width: number; height: number }
) {
  const [viewportSize, setViewportSize] = useState(initial);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setViewportSize({ width: rect.width, height: rect.height });
      }
    };
    update();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }
    return undefined;
  }, [containerRef]);

  return viewportSize;
}

export interface PanZoomSnapshot {
  zoom: number;
  pan: { x: number; y: number };
}

export function useGraphPanZoom(options: {
  viewportSize: { width: number; height: number };
  computeFit: () => PanZoomSnapshot | null;
  resetDepsKey: string;
  initialZoom?: number;
  minZoom?: number;
  maxZoom?: number;
  zoomAroundCenter?: boolean;
}) {
  const {
    viewportSize,
    computeFit,
    resetDepsKey,
    initialZoom = 0.85,
    minZoom = 0.38,
    maxZoom = 1.85,
    zoomAroundCenter = false,
  } = options;

  const [zoom, setZoom] = useState(initialZoom);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [viewHistory, setViewHistory] = useState<PanZoomSnapshot[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const dragOriginRef = useRef<{
    x: number;
    y: number;
    panX: number;
    panY: number;
    moved: boolean;
  } | null>(null);

  const fitToView = useCallback(() => {
    const next = computeFit();
    if (!next) return;
    setZoom(next.zoom);
    setPan(next.pan);
  }, [computeFit]);

  useEffect(() => {
    fitToView();
    setViewHistory([]);
  }, [fitToView, resetDepsKey]);

  const pushViewHistory = useCallback((snapshot: PanZoomSnapshot) => {
    setViewHistory((prev) => [...prev.slice(-19), snapshot]);
  }, []);

  const handleZoomBy = useCallback(
    (delta: number) => {
      const next = Math.min(maxZoom, Math.max(minZoom, Number((zoom + delta).toFixed(2))));
      if (next === zoom) return;
      pushViewHistory({ zoom, pan });
      setZoom(next);
      if (zoomAroundCenter) {
        const cx = viewportSize.width / 2;
        const cy = viewportSize.height / 2;
        setPan({
          x: Math.round(cx - ((cx - pan.x) / zoom) * next),
          y: Math.round(cy - ((cy - pan.y) / zoom) * next),
        });
      }
    },
    [zoom, pan, minZoom, maxZoom, zoomAroundCenter, viewportSize.width, viewportSize.height, pushViewHistory]
  );

  const handleZoomBack = useCallback(() => {
    setViewHistory((prev) => {
      if (prev.length === 0) {
        fitToView();
        return prev;
      }
      const last = prev[prev.length - 1];
      setZoom(last.zoom);
      setPan(last.pan);
      return prev.slice(0, -1);
    });
  }, [fitToView]);

  const handleWheel = useCallback(
    (e: React.WheelEvent<Element>) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      handleZoomBy(e.deltaY < 0 ? 0.1 : -0.1);
    },
    [handleZoomBy]
  );

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if ((e.target as Element).closest('[data-graph-interactive="true"]')) return;
      setIsDragging(true);
      dragOriginRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y, moved: false };
    },
    [pan.x, pan.y]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (!isDragging || !dragOriginRef.current) return;
      const dx = e.clientX - dragOriginRef.current.x;
      const dy = e.clientY - dragOriginRef.current.y;
      if (!dragOriginRef.current.moved && (Math.abs(dx) > 4 || Math.abs(dy) > 4)) {
        dragOriginRef.current.moved = true;
        pushViewHistory({
          zoom,
          pan: { x: dragOriginRef.current.panX, y: dragOriginRef.current.panY },
        });
      }
      setPan({
        x: Math.round(dragOriginRef.current.panX + dx),
        y: Math.round(dragOriginRef.current.panY + dy),
      });
    },
    [isDragging, zoom, pushViewHistory]
  );

  const handlePointerUp = useCallback(() => {
    setIsDragging(false);
    dragOriginRef.current = null;
  }, []);

  const getMinimapMetrics = useCallback(
    (worldW: number, worldH: number, miniW = 196, miniH = 112, pad = 16) => {
      const miniScale = Math.min(
        (miniW - pad) / Math.max(1, worldW),
        (miniH - pad) / Math.max(1, worldH)
      );
      const miniOffsetX = (miniW - worldW * miniScale) / 2;
      const miniOffsetY = (miniH - worldH * miniScale) / 2;
      const viewRectX = miniOffsetX + (-pan.x / zoom) * miniScale;
      const viewRectY = miniOffsetY + (-pan.y / zoom) * miniScale;
      const viewRectW = (viewportSize.width / zoom) * miniScale;
      const viewRectH = (viewportSize.height / zoom) * miniScale;

      const onMinimapClick = (e: React.MouseEvent<SVGSVGElement>) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const worldClickX = (e.clientX - rect.left - miniOffsetX) / miniScale;
        const worldClickY = (e.clientY - rect.top - miniOffsetY) / miniScale;
        pushViewHistory({ zoom, pan });
        setPan({
          x: Math.round(viewportSize.width / 2 - worldClickX * zoom),
          y: Math.round(viewportSize.height / 2 - worldClickY * zoom),
        });
      };

      return {
        miniW,
        miniH,
        miniScale,
        miniOffsetX,
        miniOffsetY,
        viewRectX,
        viewRectY,
        viewRectW,
        viewRectH,
        onMinimapClick,
      };
    },
    [pan, zoom, viewportSize.width, viewportSize.height, pushViewHistory]
  );

  return {
    zoom,
    setZoom,
    pan,
    setPan,
    viewHistory,
    isDragging,
    fitToView,
    pushViewHistory,
    handleZoomBy,
    handleZoomBack,
    handleWheel,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    getMinimapMetrics,
  };
}

export function useEdgeKindFilter() {
  const [activeEdgeKinds, setActiveEdgeKinds] = useState<Set<GraphEdgeKind>>(
    () => new Set(GRAPH_EDGE_KINDS)
  );
  const [brokenEdgesOnly, setBrokenEdgesOnly] = useState(false);

  const toggleEdgeKind = useCallback((kind: GraphEdgeKind) => {
    setBrokenEdgesOnly(false);
    setActiveEdgeKinds((prev) => {
      const next = new Set(prev);
      if (next.has(kind)) {
        if (next.size > 1) next.delete(kind);
      } else {
        next.add(kind);
      }
      return next;
    });
  }, []);

  return { activeEdgeKinds, brokenEdgesOnly, setBrokenEdgesOnly, toggleEdgeKind };
}

export type GraphPanZoomController = ReturnType<typeof useGraphPanZoom>;
export type GraphMinimapMetrics = ReturnType<GraphPanZoomController['getMinimapMetrics']>;
export type GraphEdgeFilterState = ReturnType<typeof useEdgeKindFilter>;

export const GraphInteractiveEdgeGroup: React.FC<{
  edge: GraphEdgeItem;
  pathD: string;
  labelX: number;
  labelY: number;
  opacity: number;
  selectedEdgeId: string | null;
  hoveredEdgeId: string | null;
  highlightedEdgeIds?: Set<string> | null;
  showAllEdgeLabels: boolean;
  errorGlowUrl?: string;
  highlightGlowUrl?: string;
  onSelectEdge: (edge: GraphEdgeItem) => void;
  setHoveredEdgeId: React.Dispatch<React.SetStateAction<string | null>>;
}> = ({
  edge,
  pathD,
  labelX,
  labelY,
  opacity,
  selectedEdgeId,
  hoveredEdgeId,
  highlightedEdgeIds,
  showAllEdgeLabels,
  errorGlowUrl,
  highlightGlowUrl,
  onSelectEdge,
  setHoveredEdgeId,
}) => {
  const isError = edge.health === 'error';
  const isWarn = edge.health === 'warning';
  const isUnknown = edge.health === 'unknown';
  const isSelected = selectedEdgeId === edge.id;
  const isHovered = hoveredEdgeId === edge.id;
  const isPathHighlighted = Boolean(highlightedEdgeIds?.has(edge.id));
  const baseColor = isError
    ? '#ef4444'
    : isPathHighlighted
      ? '#38bdf8'
      : isWarn
        ? '#f59e0b'
        : isUnknown
          ? '#64748b'
          : EDGE_KIND_META[edge.kind].color;
  const strokeWidth =
    isPathHighlighted || isSelected || isHovered
      ? 3.1
      : isError
        ? 2.4
        : isWarn
          ? 1.9
          : 1.6;
  const dashArray = isError ? '6 4' : isWarn ? '4 4' : isUnknown ? '2 4' : undefined;
  const filterUrl = isError ? errorGlowUrl : isPathHighlighted ? highlightGlowUrl : undefined;
  const showMetricPill = showAllEdgeLabels || isHovered || isSelected || isPathHighlighted;

  return (
    <g
      data-graph-interactive="true"
      data-testid={`graph-edge-${edge.id}`}
      data-edge-health={edge.health}
      data-edge-kind={edge.kind}
      data-highlighted={isPathHighlighted ? 'true' : undefined}
      className="cursor-pointer"
      onClick={(e) => {
        e.stopPropagation();
        onSelectEdge(edge);
      }}
      onMouseEnter={() => setHoveredEdgeId(edge.id)}
      onMouseLeave={() => setHoveredEdgeId((prev) => (prev === edge.id ? null : prev))}
    >
      <path d={pathD} fill="none" stroke="transparent" strokeWidth={14} />
      <path
        d={pathD}
        fill="none"
        stroke={baseColor}
        strokeWidth={strokeWidth}
        strokeDasharray={dashArray}
        strokeLinecap="round"
        opacity={opacity}
        filter={filterUrl}
        className={isError || isPathHighlighted ? 'admin-edge-error-flow' : undefined}
      />
      {isError && (
        <g transform={`translate(${labelX}, ${labelY})`}>
          <rect
            x={-29}
            y={-9.5}
            width={58}
            height={19}
            rx={9.5}
            fill="#dc2626"
            stroke="#fecaca"
            strokeWidth={0.95}
          />
          <text
            x={0}
            y={3.2}
            textAnchor="middle"
            fill="#ffffff"
            fontSize={9}
            fontWeight={700}
            className="font-mono"
          >
            {edge.problemCount > 0 ? `${edge.problemCount} ERR` : 'FAULT'}
          </text>
        </g>
      )}
      {!isError && showMetricPill && (
        <g transform={`translate(${labelX}, ${labelY})`}>
          <rect
            x={-52}
            y={-9.5}
            width={104}
            height={19}
            rx={5.5}
            fill="#0b1325"
            stroke={baseColor}
            strokeWidth={1}
          />
          <text
            x={0}
            y={3.2}
            textAnchor="middle"
            fill="#e2e8f0"
            fontSize={9.2}
            fontWeight={600}
            className="font-mono"
          >
            {truncateGraphText(edge.metricText || edge.label, 16)}
          </text>
        </g>
      )}
    </g>
  );
};

interface QuickActionSlotGeom {
  label: string;
  tx: number;
  x: number;
  y: number;
  w: number;
  h: number;
  textX: number;
  textY: number;
  fontSize: number;
}

const QUICK_ACTION_GEOM: Record<
  'orb' | 'suborb' | 'card',
  Record<'logs' | 'restart' | 'drain', QuickActionSlotGeom>
> = {
  suborb: {
    logs: { label: 'Logs', tx: -38, x: -20, y: -7, w: 40, h: 14, textX: 0, textY: 2.5, fontSize: 7.4 },
    restart: { label: 'Restart', tx: 4, x: -19, y: -7, w: 38, h: 14, textX: 0, textY: 2.5, fontSize: 7.4 },
    drain: { label: 'Drain', tx: 42, x: -16, y: -7, w: 32, h: 14, textX: 0, textY: 2.5, fontSize: 7.4 },
  },
  orb: {
    logs: { label: 'Show Logs', tx: -44, x: -28, y: -8.5, w: 56, h: 17, textX: 0, textY: 3, fontSize: 8 },
    restart: { label: 'Restart', tx: 10, x: -22, y: -8.5, w: 44, h: 17, textX: 0, textY: 3, fontSize: 8 },
    drain: { label: 'Drain', tx: 54, x: -18, y: -8.5, w: 36, h: 17, textX: 0, textY: 3, fontSize: 8 },
  },
  card: {
    logs: { label: 'Show Logs', tx: 0, x: 0, y: 0, w: 64, h: 16, textX: 32, textY: 11, fontSize: 8.5 },
    restart: { label: 'Restart Node', tx: 70, x: 0, y: 0, w: 74, h: 16, textX: 37, textY: 11, fontSize: 8.5 },
    drain: { label: 'Drain Traffic', tx: 150, x: 0, y: 0, w: 74, h: 16, textX: 37, textY: 11, fontSize: 8.5 },
  },
};

export const GraphNodeQuickActionsSvg: React.FC<{
  node: GraphNodeItem;
  variant: 'orb' | 'suborb' | 'card';
  transform: string;
  visible: boolean;
  onShowNodeLogs?: (node: GraphNodeItem) => void;
  onRestartNode?: (node: GraphNodeItem) => void;
  onDrainNode?: (node: GraphNodeItem) => void;
}> = ({
  node,
  variant,
  transform,
  visible,
  onShowNodeLogs,
  onRestartNode,
  onDrainNode,
}) => {
  const geomMap = QUICK_ACTION_GEOM[variant];
  const isOrbErr = variant === 'orb' && node.status === 'error';
  const defs = [
    onShowNodeLogs && {
      key: 'logs' as const,
      testId: `node-show-logs-${node.id}`,
      aria: `Show Logs for ${node.title}`,
      title: `Show latest system & health logs for ${node.title}`,
      fill: isOrbErr
        ? 'rgba(239, 68, 68, 0.24)'
        : variant === 'card'
          ? 'rgba(14, 165, 233, 0.14)'
          : 'rgba(9, 18, 36, 0.95)',
      stroke: isOrbErr ? 'rgba(248, 113, 113, 0.72)' : 'rgba(56, 189, 248, 0.52)',
      textFill: isOrbErr ? '#fecaca' : '#7dd3fc',
      onTrigger: () => onShowNodeLogs(node),
    },
    onRestartNode && {
      key: 'restart' as const,
      testId: `node-restart-${node.id}`,
      aria: `Restart Node for ${node.title}`,
      title: `Restart Node (${node.title}) — requires confirmation`,
      fill: 'rgba(239, 68, 68, 0.16)',
      stroke: 'rgba(248, 113, 113, 0.6)',
      textFill: '#fca5a5',
      onTrigger: () => onRestartNode(node),
    },
    onDrainNode && {
      key: 'drain' as const,
      testId: `node-drain-${node.id}`,
      aria: `Drain Traffic for ${node.title}`,
      title: `Drain Traffic (${node.title}) — requires confirmation`,
      fill: 'rgba(245, 158, 11, 0.16)',
      stroke: 'rgba(251, 191, 36, 0.6)',
      textFill: '#fde68a',
      onTrigger: () => onDrainNode(node),
    },
  ].filter((d): d is NonNullable<typeof d> => Boolean(d));

  if (defs.length === 0) return null;

  return (
    <g
      transform={transform}
      className={`transition-opacity duration-150 ${
        visible
          ? 'opacity-100'
          : variant === 'card'
            ? 'opacity-70 group-hover:opacity-100 group-focus-within:opacity-100'
            : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
      }`}
    >
      {defs.map((d) => {
        const g = geomMap[d.key];
        return (
          <g
            key={d.key}
            transform={g.tx ? `translate(${g.tx}, 0)` : undefined}
            data-testid={d.testId}
            role="button"
            tabIndex={0}
            aria-label={d.aria}
            onClick={(e) => {
              e.stopPropagation();
              d.onTrigger();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                d.onTrigger();
              }
            }}
          >
            <title>{d.title}</title>
            <rect
              x={g.x}
              y={g.y}
              width={g.w}
              height={g.h}
              rx={4}
              fill={d.fill}
              stroke={d.stroke}
              strokeWidth={0.85}
            />
            <text
              x={g.textX}
              y={g.textY}
              textAnchor="middle"
              fill={d.textFill}
              fontSize={g.fontSize}
              fontWeight={700}
              className="font-mono"
            >
              {g.label}
            </text>
          </g>
        );
      })}
    </g>
  );
};

export const GraphInteractiveNodeWrapper: React.FC<{
  node: GraphNodeItem;
  transform: string;
  testId?: string;
  ariaLabel?: string;
  isHighlighted?: boolean;
  opacity?: number;
  onSelect: (node: GraphNodeItem) => void;
  onInspect: (node: GraphNodeItem) => void;
  onHover: (nodeId: string | null) => void;
  children: React.ReactNode;
}> = ({
  node,
  transform,
  testId,
  ariaLabel,
  isHighlighted,
  opacity = 1,
  onSelect,
  onInspect,
  onHover,
  children,
}) => (
  <g
    transform={transform}
    data-graph-interactive="true"
    data-testid={testId || `graph-node-${node.id}`}
    data-node-status={node.status}
    data-highlighted={isHighlighted ? 'true' : undefined}
    role="button"
    tabIndex={0}
    opacity={opacity}
    aria-label={ariaLabel || `${node.title}, ${node.statusText}, ${node.summaryLine}`}
    className="group cursor-pointer outline-none transition-opacity"
    onClick={(e) => {
      e.stopPropagation();
      onSelect(node);
    }}
    onContextMenu={(e) => {
      e.preventDefault();
      e.stopPropagation();
      onInspect(node);
    }}
    onKeyDown={(e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onSelect(node);
      }
    }}
    onMouseEnter={() => onHover(node.id)}
    onMouseLeave={() => onHover(null)}
  >
    {children}
  </g>
);

export const GraphHudOverlays: React.FC<{
  statusFilter: GraphStatusFilter;
  statusCounts?: GraphStatusCounts;
  issuesOnly: boolean;
  onStatusFilterChange?: (next: GraphStatusFilter) => void;
  onToggleIssuesOnly?: () => void;
  highlightModeLabel?: string | null;
  onClearHighlight?: () => void;
  hoveredEdge: GraphEdgeItem | null;
  isEmpty: boolean;
  showAllEdgeLabels: boolean;
  onToggleEdgeLabels: () => void;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
  showZoomButtonsInTopRight?: boolean;
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onZoomBack?: () => void;
  hasViewHistory?: boolean;
  onFitToView?: () => void;
  extraTopRightControl?: React.ReactNode;
}> = ({
  statusFilter,
  statusCounts,
  issuesOnly,
  onStatusFilterChange,
  onToggleIssuesOnly,
  highlightModeLabel,
  onClearHighlight,
  hoveredEdge,
  isEmpty,
  showAllEdgeLabels,
  onToggleEdgeLabels,
  isExpanded,
  onToggleExpand,
  showZoomButtonsInTopRight = false,
  onZoomIn,
  onZoomOut,
  onZoomBack,
  hasViewHistory = false,
  onFitToView,
  extraTopRightControl,
}) => (
  <>
    {statusCounts && onStatusFilterChange && onToggleIssuesOnly && (
      <CanvasHealthFilterDock
        statusFilter={statusFilter}
        statusCounts={statusCounts}
        issuesOnly={issuesOnly}
        onStatusFilterChange={onStatusFilterChange}
        onToggleIssuesOnly={onToggleIssuesOnly}
      />
    )}

    {highlightModeLabel && (
      <div
        data-testid="graph-highlight-banner"
        className="absolute top-14 left-1/2 -translate-x-1/2 z-10 flex items-center gap-2 px-3 py-1.5 rounded-lg bg-sky-950/95 border border-sky-500/60 text-xs text-sky-100 shadow-lg"
      >
        <span className="font-mono">{highlightModeLabel}</span>
        {onClearHighlight && (
          <button
            type="button"
            onClick={onClearHighlight}
            className="px-1.5 py-0.5 rounded bg-sky-500/20 hover:bg-sky-500/35 text-[10px] font-mono text-sky-200 cursor-pointer"
          >
            Clear
          </button>
        )}
      </div>
    )}

    {hoveredEdge && (
      <div className="absolute top-14 left-3 z-10 max-w-md px-3 py-2 rounded-lg bg-slate-950/95 border border-slate-700/90 shadow-xl pointer-events-none">
        <div className="flex items-center gap-2 text-xs">
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0"
            style={{
              backgroundColor:
                hoveredEdge.health === 'error'
                  ? '#ef4444'
                  : hoveredEdge.health === 'warning'
                    ? '#f59e0b'
                    : EDGE_KIND_META[hoveredEdge.kind].color,
            }}
          />
          <span className="font-semibold text-slate-100">{hoveredEdge.label}</span>
          <span className="font-mono text-[11px] text-slate-400">{hoveredEdge.metricText}</span>
        </div>
        {hoveredEdge.problemReason && (
          <p className="mt-1 text-[11px] text-red-300 flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-red-400" />
            <span>{hoveredEdge.problemReason}</span>
          </p>
        )}
      </div>
    )}

    {isEmpty && (
      <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
        <div className="px-4 py-3 rounded-lg bg-slate-900/95 border border-slate-700 text-xs text-slate-300">
          No nodes match the current filter. Clear search or reset status filters.
        </div>
      </div>
    )}

    <div
      className={`absolute top-3 right-3 flex ${
        showZoomButtonsInTopRight ? 'flex-col' : 'flex-row'
      } items-center gap-1.5 z-10`}
    >
      {extraTopRightControl}
      {showZoomButtonsInTopRight && onZoomIn && onZoomOut && onZoomBack && onFitToView && (
        <>
          <button
            type="button"
            onClick={onZoomIn}
            aria-label="Zoom in"
            title="Zoom in"
            className="w-8 h-8 rounded-lg bg-slate-900/90 hover:bg-slate-800 border border-slate-700/80 text-slate-200 flex items-center justify-center transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onZoomOut}
            aria-label="Zoom out"
            title="Zoom out"
            className="w-8 h-8 rounded-lg bg-slate-900/90 hover:bg-slate-800 border border-slate-700/80 text-slate-200 flex items-center justify-center transition-colors cursor-pointer"
          >
            <Minus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onZoomBack}
            aria-label="Zoom back"
            title={
              hasViewHistory ? 'Zoom back to previous view' : 'Zoom back (reset to fit view)'
            }
            className="w-8 h-8 rounded-lg bg-slate-900/75 hover:bg-slate-800 border border-sky-500/40 text-sky-300 flex items-center justify-center transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onFitToView}
            aria-label="Fit graph to view"
            title="Fit graph to view"
            className="w-8 h-8 rounded-lg bg-slate-900/90 hover:bg-slate-800 border border-slate-700/80 text-slate-200 flex items-center justify-center transition-colors cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </>
      )}
      <button
        type="button"
        data-testid="toggle-edge-labels-btn"
        aria-pressed={showAllEdgeLabels}
        onClick={onToggleEdgeLabels}
        aria-label="Toggle edge labels"
        title={showAllEdgeLabels ? 'Hide inline labels' : 'Show all inline labels'}
        className={`w-8 h-8 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
          showAllEdgeLabels
            ? 'bg-sky-500/20 border-sky-500/60 text-sky-300'
            : 'bg-slate-900/90 hover:bg-slate-800 border-slate-700/80 text-slate-300'
        }`}
      >
        <Tag className="w-3.5 h-3.5" />
      </button>
      {onToggleExpand && (
        <button
          type="button"
          data-testid="toggle-canvas-expand-btn"
          aria-pressed={Boolean(isExpanded)}
          onClick={onToggleExpand}
          aria-label={isExpanded ? 'Exit expanded canvas' : 'Expand canvas'}
          title={isExpanded ? 'Collapse canvas' : 'Expand canvas'}
          className={`w-8 h-8 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
            isExpanded
              ? 'bg-sky-500/20 border-sky-500/60 text-sky-300'
              : 'bg-slate-900/90 hover:bg-slate-800 border-slate-700/80 text-slate-300'
          }`}
        >
          {isExpanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Expand className="w-3.5 h-3.5" />}
        </button>
      )}
    </div>
  </>
);

export const GraphEdgeLegendBar: React.FC<{
  activeEdgeKinds: Set<GraphEdgeKind>;
  brokenEdgesOnly: boolean;
  brokenEdgesCount: number;
  onToggleEdgeKind: (kind: GraphEdgeKind) => void;
  onToggleBrokenOnly: () => void;
}> = ({
  activeEdgeKinds,
  brokenEdgesOnly,
  brokenEdgesCount,
  onToggleEdgeKind,
  onToggleBrokenOnly,
}) => (
  <div
    data-testid="graph-edge-legend"
    className="absolute bottom-3 left-3 z-10 flex flex-wrap items-center gap-2 px-3 py-1.5 rounded-lg bg-transparent border border-sky-500/25 backdrop-blur-sm max-w-[calc(100%-255px)]"
  >
    <span className="text-[10px] font-mono font-bold tracking-widest text-slate-500 dark:text-slate-400 uppercase mr-1">
      EDGES
    </span>
    {GRAPH_EDGE_KINDS.map((kind) => {
      const meta = EDGE_KIND_META[kind];
      const active = !brokenEdgesOnly && activeEdgeKinds.has(kind);
      return (
        <button
          key={kind}
          type="button"
          onClick={() => onToggleEdgeKind(kind)}
          title={meta.description}
          className={`inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded text-[11px] font-mono whitespace-nowrap shrink-0 transition-opacity cursor-pointer ${
            active
              ? 'text-slate-800 dark:text-slate-200 opacity-100'
              : 'text-slate-500 opacity-45 hover:opacity-80'
          }`}
        >
          <span className="w-3 h-[2px] rounded-full" style={{ backgroundColor: meta.color }} />
          {meta.label}
        </button>
      );
    })}
    <span className="h-3 w-px bg-slate-800 mx-0.5" />
    <button
      type="button"
      onClick={onToggleBrokenOnly}
      data-testid="toggle-broken-edges"
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-mono whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
        brokenEdgesOnly
          ? 'bg-red-500/20 border-red-500/60 text-red-300'
          : 'border-transparent text-red-400 hover:bg-red-500/10'
      }`}
    >
      <span className="w-3 h-[2px] rounded-full bg-red-500" />
      broken ({brokenEdgesCount})
    </button>
  </div>
);

export const GraphCanvasChrome: React.FC<{
  canvasProps: Pick<
    SharedGraphCanvasProps,
    | 'view'
    | 'statusFilter'
    | 'statusCounts'
    | 'issuesOnly'
    | 'onStatusFilterChange'
    | 'onToggleIssuesOnly'
    | 'highlightModeLabel'
    | 'onClearHighlight'
    | 'isExpanded'
    | 'onToggleExpand'
  >;
  edgeFilter: GraphEdgeFilterState;
  nav: GraphPanZoomController;
  hoveredEdge: GraphEdgeItem | null;
  isEmpty: boolean;
  showAllEdgeLabels: boolean;
  onToggleEdgeLabels: () => void;
  showZoomButtonsInTopRight?: boolean;
  topRightZoomStep?: number;
  extraTopRightControl?: React.ReactNode;
}> = ({
  canvasProps,
  edgeFilter,
  nav,
  hoveredEdge,
  isEmpty,
  showAllEdgeLabels,
  onToggleEdgeLabels,
  showZoomButtonsInTopRight = false,
  topRightZoomStep = 0.15,
  extraTopRightControl,
}) => (
  <>
    <GraphHudOverlays
      statusFilter={canvasProps.statusFilter || 'all'}
      statusCounts={canvasProps.statusCounts}
      issuesOnly={canvasProps.issuesOnly}
      onStatusFilterChange={canvasProps.onStatusFilterChange}
      onToggleIssuesOnly={canvasProps.onToggleIssuesOnly}
      highlightModeLabel={canvasProps.highlightModeLabel}
      onClearHighlight={canvasProps.onClearHighlight}
      hoveredEdge={hoveredEdge}
      isEmpty={isEmpty}
      showAllEdgeLabels={showAllEdgeLabels}
      onToggleEdgeLabels={onToggleEdgeLabels}
      isExpanded={canvasProps.isExpanded}
      onToggleExpand={canvasProps.onToggleExpand}
      showZoomButtonsInTopRight={showZoomButtonsInTopRight}
      onZoomIn={() => nav.handleZoomBy(topRightZoomStep)}
      onZoomOut={() => nav.handleZoomBy(-topRightZoomStep)}
      onZoomBack={nav.handleZoomBack}
      hasViewHistory={nav.viewHistory.length > 0}
      onFitToView={nav.fitToView}
      extraTopRightControl={extraTopRightControl}
    />
    <GraphEdgeLegendBar
      activeEdgeKinds={edgeFilter.activeEdgeKinds}
      brokenEdgesOnly={edgeFilter.brokenEdgesOnly}
      brokenEdgesCount={canvasProps.view.stats.brokenEdges}
      onToggleEdgeKind={edgeFilter.toggleEdgeKind}
      onToggleBrokenOnly={() => edgeFilter.setBrokenEdgesOnly((prev) => !prev)}
    />
  </>
);

export const GraphMinimapDock: React.FC<{
  testId?: string;
  ariaLabel: string;
  metrics: GraphMinimapMetrics;
  nav: GraphPanZoomController;
  zoomStep?: number;
  children: React.ReactNode;
}> = ({
  testId = 'graph-minimap',
  ariaLabel,
  metrics,
  nav,
  zoomStep = 0.12,
  children,
}) => (
  <div
    data-testid={testId}
    className="hidden sm:flex flex-col absolute bottom-3 right-3 z-10 rounded-xl bg-transparent border border-sky-500/35 shadow-sm overflow-hidden backdrop-blur-[2px]"
  >
    <svg
      width={metrics.miniW}
      height={metrics.miniH}
      onClick={metrics.onMinimapClick}
      className="block cursor-pointer bg-transparent"
      aria-label={ariaLabel}
    >
      {children}
      <rect
        x={Math.max(2, metrics.viewRectX)}
        y={Math.max(2, metrics.viewRectY)}
        width={Math.min(metrics.miniW - 4, Math.max(22, metrics.viewRectW))}
        height={Math.min(metrics.miniH - 4, Math.max(16, metrics.viewRectH))}
        rx={3}
        fill="rgba(56, 189, 248, 0.1)"
        stroke="#38bdf8"
        strokeWidth={1.15}
      />
    </svg>
    <div className="flex items-center justify-between gap-1 px-2 py-1 border-t border-sky-500/25 bg-transparent text-slate-700 dark:text-slate-200">
      <button
        type="button"
        onClick={() => nav.handleZoomBy(-zoomStep)}
        aria-label="Zoom out"
        title="Zoom out"
        className="p-0.5 rounded hover:bg-sky-500/15 cursor-pointer transition-colors"
      >
        <Minus className="w-3 h-3" />
      </button>
      <span className="text-[10px] font-mono tabular-nums text-sky-600 dark:text-sky-300">
        {Math.round(nav.zoom * 100)}%
      </span>
      <button
        type="button"
        onClick={() => nav.handleZoomBy(zoomStep)}
        aria-label="Zoom in"
        title="Zoom in"
        className="p-0.5 rounded hover:bg-sky-500/15 cursor-pointer transition-colors"
      >
        <Plus className="w-3 h-3" />
      </button>
      <button
        type="button"
        data-testid="minimap-zoom-back-btn"
        onClick={nav.handleZoomBack}
        aria-label="Zoom back"
        title={
          nav.viewHistory.length > 0
            ? 'Zoom back to previous view'
            : 'Zoom back (reset to fit view)'
        }
        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-mono text-sky-600 dark:text-sky-300 hover:bg-sky-500/15 cursor-pointer transition-colors"
      >
        <RotateCcw className="w-3 h-3" />
        <span>Back</span>
      </button>
      <button
        type="button"
        onClick={nav.fitToView}
        aria-label="Fit graph to view"
        title="Fit to view"
        className="p-0.5 rounded hover:bg-sky-500/15 cursor-pointer transition-colors"
      >
        <Maximize2 className="w-3 h-3" />
      </button>
    </div>
  </div>
);
