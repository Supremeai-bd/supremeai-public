import React, { useRef } from 'react';
import {
  CENTER,
  EDGE_COLORS,
  edgePath,
  KIND_META,
  STATUS_META,
  SUPREMEAI_MESH_EDGES,
  WORLD,
  type MeshNode,
} from '../meshGraphLayout';
import {
  NodeStatusIconOverlay,
  normalizeOverlayHealth,
} from '../graph/NodeStatusIconOverlay';
import type {
  EmergencyMaintenanceAction,
  NodeMaintenanceTarget,
} from '../graph/NodeMaintenanceConfirmModal';
import { computeNeighborTopology } from '../../../shared/topologyActions';
import type { NodeLogModalParams } from './topologyCatalog';

// বাংলা মন্তব্য: প্ল্যানেটারি অরবিটাল মেশ SVG ক্যানভাস (ড্র্যাগেবল নোড, বেজিয়ার এজ, ইনসিডেন্ট ব্যাজ ও কুইক-অ্যাকশন)।

type PlacedMeshNode = MeshNode & { x: number; y: number; r: number };

interface PlanetaryMeshSvgCanvasProps {
  placedMeshMap: Map<string, PlacedMeshNode>;
  placedMeshNodes: PlacedMeshNode[];
  zoomScale: number;
  panOffset: { x: number; y: number };
  nodeOffsets: Record<string, { dx: number; dy: number }>;
  onChangePanOffset: (next: { x: number; y: number }) => void;
  onChangeNodeOffset: (nodeId: string, offset: { dx: number; dy: number }) => void;
  onWheelZoom: (delta: number) => void;
  selectedNodeId: string | null;
  onSelectNode: (id: string) => void;
  hoveredNodeId: string | null;
  onHoverNode: (id: string | null) => void;
  selectedEdge: [string, string] | null;
  onSelectEdge: (edge: [string, string]) => void;
  tracedPath: { found: boolean; nodeIds: string[]; edgeIds: string[] };
  tracedEdgeSet: Set<string>;
  activeNeighborhood: {
    connectedNodeIds: Set<string>;
    connectedEdgeIds: Set<string>;
  } | null;
  nodeFlags: Record<string, { muted?: boolean; maintenance?: boolean }>;
  isMeshNodeHighlighted: (node: MeshNode) => boolean;
  onOpenLogs: (params: NodeLogModalParams) => void;
  onRequestMaintenance: (req: {
    action: EmergencyMaintenanceAction;
    node: NodeMaintenanceTarget;
  }) => void;
}

export const PlanetaryMeshSvgCanvas: React.FC<PlanetaryMeshSvgCanvasProps> = ({
  placedMeshMap,
  placedMeshNodes,
  zoomScale,
  panOffset,
  nodeOffsets,
  onChangePanOffset,
  onChangeNodeOffset,
  onWheelZoom,
  selectedNodeId,
  onSelectNode,
  hoveredNodeId,
  onHoverNode,
  selectedEdge,
  onSelectEdge,
  tracedPath,
  tracedEdgeSet,
  activeNeighborhood,
  nodeFlags,
  isMeshNodeHighlighted,
  onOpenLogs,
  onRequestMaintenance,
}) => {
  const dragStateRef = useRef<{
    type: 'pan' | 'node';
    nodeId?: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragStateRef.current;
    if (!drag) return;
    const dxScreen = e.clientX - drag.startClientX;
    const dyScreen = e.clientY - drag.startClientY;
    if (!drag.moved && Math.hypot(dxScreen, dyScreen) < 4) return;
    drag.moved = true;

    const svgRect = e.currentTarget.getBoundingClientRect();
    const scaleX = svgRect.width > 0 ? WORLD.width / (svgRect.width * zoomScale) : 1;
    const scaleY = svgRect.height > 0 ? WORLD.height / (svgRect.height * zoomScale) : 1;

    if (drag.type === 'pan') {
      onChangePanOffset({
        x: drag.origX + dxScreen * scaleX,
        y: drag.origY + dyScreen * scaleY,
      });
    } else if (drag.type === 'node' && drag.nodeId) {
      onChangeNodeOffset(drag.nodeId, {
        dx: drag.origX + dxScreen * scaleX,
        dy: drag.origY + dyScreen * scaleY,
      });
    }
  };

  const handlePointerUp = () => {
    dragStateRef.current = null;
  };

  const hovered = hoveredNodeId ? placedMeshMap.get(hoveredNodeId) : undefined;

  return (
    <>
      <svg
        data-testid="planetary-mesh-svg"
        viewBox={`${(-panOffset.x).toFixed(1)} ${(-panOffset.y).toFixed(1)} ${(WORLD.width / zoomScale).toFixed(1)} ${(WORLD.height / zoomScale).toFixed(1)}`}
        className="w-full h-auto max-h-[640px] select-none block bg-transparent cursor-grab active:cursor-grabbing"
        onPointerDown={(e) => {
          if ((e.target as Element).closest('[data-mesh-node="true"]')) return;
          dragStateRef.current = {
            type: 'pan',
            startClientX: e.clientX,
            startClientY: e.clientY,
            origX: panOffset.x,
            origY: panOffset.y,
            moved: false,
          };
        }}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          handlePointerUp();
          onHoverNode(null);
        }}
        onWheel={(e) => {
          if (!e.ctrlKey && !e.metaKey) return;
          e.preventDefault();
          onWheelZoom(e.deltaY > 0 ? -0.1 : 0.1);
        }}
      >
        <defs>
          <pattern id="planetary-grid" width="32" height="32" patternUnits="userSpaceOnUse">
            <path d="M 32 0 L 0 0 0 32" fill="none" stroke="#1e293b" strokeWidth="0.5" />
          </pattern>
        </defs>
        <rect
          x={-WORLD.width}
          y={-WORLD.height}
          width={WORLD.width * 3}
          height={WORLD.height * 3}
          fill="url(#planetary-grid)"
          opacity="0.45"
        />

        {[145, 245, 345, 395].map((ring) => (
          <ellipse
            key={`orbit-${ring}`}
            cx={CENTER.x}
            cy={CENTER.y}
            rx={ring * 1.18}
            ry={ring * 0.92}
            fill="none"
            stroke="#1e293b"
            strokeWidth="1"
            strokeDasharray="4 6"
            opacity="0.85"
          />
        ))}

        {SUPREMEAI_MESH_EDGES.map((edge) => {
          const src = placedMeshMap.get(edge.source);
          const tgt = placedMeshMap.get(edge.target);
          if (!src || !tgt) return null;

          const isOfflineEdge = src.status === 'offline' || tgt.status === 'offline';
          const isSelected =
            selectedEdge?.[0] === edge.source && selectedEdge?.[1] === edge.target;
          const isTraced = tracedPath.found && tracedEdgeSet.has(edge.id);
          const isBlamePath = Boolean(
            !tracedPath.found && activeNeighborhood?.connectedEdgeIds.has(edge.id)
          );
          const isDimmed = Boolean(
            (tracedPath.found && !isTraced) ||
              (!tracedPath.found && activeNeighborhood && !isBlamePath && !isSelected)
          );
          const showLabel = isTraced || isSelected || isBlamePath;
          const d = edgePath(src, tgt);
          const stroke = isTraced
            ? '#22d3ee'
            : isSelected || isBlamePath
              ? '#38bdf8'
              : isOfflineEdge
                ? 'rgba(239,68,68,0.75)'
                : EDGE_COLORS[edge.kind];
          const midX = (src.x + tgt.x) / 2;
          const midY = (src.y + tgt.y) / 2;
          const labelText = edge.label || edge.kind;

          return (
            <g
              key={edge.id}
              onClick={() => onSelectEdge([edge.source, edge.target])}
              opacity={isDimmed ? 0.14 : 1}
              className="cursor-pointer transition-opacity"
            >
              <path d={d} fill="none" stroke="transparent" strokeWidth={12} />
              <path
                d={d}
                fill="none"
                stroke={stroke}
                strokeWidth={
                  isTraced ? 3 : isSelected || isBlamePath ? 2.6 : isOfflineEdge ? 2.1 : 1.4
                }
                strokeDasharray={isOfflineEdge && !isTraced ? '5 4' : undefined}
              />
              {showLabel && (
                <g transform={`translate(${midX}, ${midY})`}>
                  <rect
                    x={-(labelText.length * 3.2 + 8)}
                    y={-8}
                    width={labelText.length * 6.4 + 16}
                    height={15}
                    rx={4}
                    fill="#0b1220"
                    stroke={stroke}
                    strokeWidth="0.9"
                    opacity="0.94"
                  />
                  <text
                    textAnchor="middle"
                    dy="2.8"
                    fontSize="8.5"
                    fontFamily="monospace"
                    fill="#e2e8f0"
                  >
                    {labelText}
                  </text>
                </g>
              )}
            </g>
          );
        })}

        {placedMeshNodes.map((node) => {
          const statusMeta = STATUS_META[node.status];
          const kindMeta = KIND_META[node.kind];
          const isSelected = selectedNodeId === node.id;
          const highlighted = isMeshNodeHighlighted(node);
          const activeInc = Number(node.metadata.activeIncidents || 0);
          const criticalInc = Number(node.metadata.criticalIncidents || 0);
          const globalInc = Number(node.metadata.globalActiveIncidents || 0);
          const flags = nodeFlags[node.id];

          const triggerMaint = (action: EmergencyMaintenanceAction) =>
            onRequestMaintenance({
              action,
              node: {
                id: node.id,
                topologyNodeId: node.id,
                title: node.label,
                subtitle: `${KIND_META[node.kind].label} · ${node.subtitle}`,
                status: node.status,
                statusText: statusMeta.label,
              },
            });

          return (
            <g
              key={node.id}
              data-mesh-node="true"
              data-testid={`mesh-node-${node.id}`}
              transform={`translate(${node.x}, ${node.y})`}
              onPointerDown={(e) => {
                e.stopPropagation();
                const existing = nodeOffsets[node.id] ?? { dx: 0, dy: 0 };
                dragStateRef.current = {
                  type: 'node',
                  nodeId: node.id,
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  origX: existing.dx,
                  origY: existing.dy,
                  moved: false,
                };
              }}
              onClick={() => {
                if (dragStateRef.current?.moved) return;
                onSelectNode(node.id);
              }}
              onMouseEnter={() => onHoverNode(node.id)}
              onMouseLeave={() => {
                if (hoveredNodeId === node.id) onHoverNode(null);
              }}
              opacity={highlighted ? 1 : 0.22}
              className="cursor-pointer transition-opacity hover:opacity-100"
            >
              <circle
                r={node.r + 5}
                fill="none"
                stroke={isSelected ? '#38bdf8' : statusMeta.color}
                strokeWidth={isSelected ? 2.5 : node.status === 'offline' ? 2.2 : 1.4}
                strokeDasharray={
                  flags?.maintenance || node.status === 'drift' ? '4 3' : undefined
                }
                opacity={isSelected || node.status !== 'healthy' ? 0.95 : 0.65}
              />

              <circle
                r={node.r}
                fill="#0f172a"
                stroke={kindMeta.accent}
                strokeWidth={1.6}
              />
              <circle r={4.5} fill={statusMeta.color} />

              <NodeStatusIconOverlay
                cx={-node.r * 0.72}
                cy={-node.r * 0.72}
                radius={7.5}
                health={normalizeOverlayHealth(node.status)}
                title={`${node.label} — ${statusMeta.label}`}
                testId={`mesh-status-overlay-${node.id}`}
              />

              {activeInc > 0 && (
                <g
                  data-testid={`mesh-incident-badge-${node.id}`}
                  transform={`translate(${node.r * 0.72}, ${-node.r * 0.72})`}
                >
                  <circle
                    r={10}
                    fill={criticalInc > 0 ? '#dc2626' : '#d97706'}
                    stroke="#0f172a"
                    strokeWidth={1.5}
                  />
                  <text
                    textAnchor="middle"
                    dy="3.5"
                    fontSize="9.5"
                    fontWeight="700"
                    fontFamily="monospace"
                    fill="#ffffff"
                  >
                    {activeInc}
                  </text>
                </g>
              )}

              <text
                y={node.r + 16}
                textAnchor="middle"
                fontSize="11"
                fontWeight="600"
                fill="#f8fafc"
                fontFamily="system-ui, sans-serif"
              >
                {node.label}
              </text>

              <text
                y={node.r + 29}
                textAnchor="middle"
                fontSize="9.5"
                fontFamily="monospace"
                fill={node.status === 'offline' ? '#fca5a5' : '#94a3b8'}
              >
                {[
                  flags?.maintenance ? 'Maint' : statusMeta.label,
                  typeof node.latencyMs === 'number' ? `${node.latencyMs}ms` : '—',
                  node.sha ? node.sha : null,
                  node.id === 'tower-mcp' && globalInc > 0 ? `${globalInc} inc` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </text>

              <g transform={`translate(0, ${node.r + 44})`}>
                <g
                  transform="translate(-44, 0)"
                  data-testid={`mesh-show-logs-${node.id}`}
                  role="button"
                  tabIndex={0}
                  aria-label={`Show Logs for ${node.label}`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenLogs({
                      id: node.id,
                      title: node.label,
                      subtitle: `${KIND_META[node.kind].label} · ${node.subtitle}`,
                      status: node.status,
                      statusText: flags?.maintenance ? 'Maint' : statusMeta.label,
                      latencyMs: node.latencyMs,
                      sha: node.sha,
                      healthMsg: `Live status: ${statusMeta.label}${typeof node.latencyMs === 'number' ? ` · ${node.latencyMs}ms` : ''}${node.sha ? ` · SHA ${node.sha}` : ''}`,
                    });
                  }}
                >
                  <title>Show latest system &amp; health events for {node.label}</title>
                  <rect
                    x={-28}
                    y={-8}
                    width={56}
                    height={16}
                    rx={4}
                    fill="rgba(14, 165, 233, 0.16)"
                    stroke="rgba(56, 189, 248, 0.55)"
                    strokeWidth={0.9}
                  />
                  <text
                    x={0}
                    y={3}
                    textAnchor="middle"
                    fontSize="8"
                    fontWeight="700"
                    fontFamily="monospace"
                    fill="#7dd3fc"
                  >
                    Show Logs
                  </text>
                </g>

                <g
                  transform="translate(10, 0)"
                  data-testid={`mesh-restart-${node.id}`}
                  role="button"
                  tabIndex={0}
                  aria-label={`Restart Node for ${node.label}`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    triggerMaint('restart');
                  }}
                >
                  <title>Restart Node ({node.label}) — requires confirmation</title>
                  <rect
                    x={-22}
                    y={-8}
                    width={44}
                    height={16}
                    rx={4}
                    fill="rgba(239, 68, 68, 0.16)"
                    stroke="rgba(248, 113, 113, 0.6)"
                    strokeWidth={0.9}
                  />
                  <text
                    x={0}
                    y={3}
                    textAnchor="middle"
                    fontSize="8"
                    fontWeight="700"
                    fontFamily="monospace"
                    fill="#fca5a5"
                  >
                    Restart
                  </text>
                </g>

                <g
                  transform="translate(54, 0)"
                  data-testid={`mesh-drain-${node.id}`}
                  role="button"
                  tabIndex={0}
                  aria-label={`Drain Traffic for ${node.label}`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    triggerMaint('drain');
                  }}
                >
                  <title>Drain Traffic ({node.label}) — requires confirmation</title>
                  <rect
                    x={-18}
                    y={-8}
                    width={36}
                    height={16}
                    rx={4}
                    fill="rgba(245, 158, 11, 0.16)"
                    stroke="rgba(251, 191, 36, 0.6)"
                    strokeWidth={0.9}
                  />
                  <text
                    x={0}
                    y={3}
                    textAnchor="middle"
                    fontSize="8"
                    fontWeight="700"
                    fontFamily="monospace"
                    fill="#fde68a"
                  >
                    Drain
                  </text>
                </g>
              </g>
            </g>
          );
        })}
      </svg>

      {hovered &&
        (() => {
          const st = STATUS_META[hovered.status];
          const nb = computeNeighborTopology(hovered.id, SUPREMEAI_MESH_EDGES);
          return (
            <div className="pointer-events-none absolute top-3 right-3 max-w-xs rounded-xl border border-slate-700/90 bg-slate-950/92 px-3 py-2 text-[11px] shadow-xl">
              <div className="flex items-center justify-between gap-3">
                <span className="font-semibold text-white">{hovered.label}</span>
                <span className="font-mono text-[10px]" style={{ color: st.color }}>
                  {st.label}
                </span>
              </div>
              <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                {KIND_META[hovered.kind].label} · {hovered.subtitle}
              </div>
              <div className="text-[10px] font-mono tabular-nums text-cyan-300 mt-1">
                {typeof hovered.latencyMs === 'number'
                  ? `${hovered.latencyMs}ms`
                  : 'Latency unmeasured'}{' '}
                · {nb.upstream.length} upstream · {nb.downstream.length} downstream
              </div>
            </div>
          );
        })()}
    </>
  );
};
