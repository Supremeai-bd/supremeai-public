import React from 'react';
import {
  NodeStatusIconOverlay,
  normalizeOverlayHealth,
} from '../graph/NodeStatusIconOverlay';
import type {
  EmergencyMaintenanceAction,
  NodeMaintenanceTarget,
} from '../graph/NodeMaintenanceConfirmModal';
import {
  STATUS_COLOR,
  type NodeHealth,
  type NodeLogModalParams,
  type ServiceNodeDef,
} from './topologyCatalog';

// বাংলা মন্তব্য: ৭-রেন্ডার সার্ভিস মেশ এবং ফুল ইকোসিস্টেম ডিপেন্ডেন্সি গ্রাফ SVG ক্যানভাস।

interface EcosystemServiceSvgCanvasProps {
  isRenderMeshOnly: boolean;
  zoomScale: number;
  activeNodes: ServiceNodeDef[];
  activeEdges: [string, string][];
  healthMap: Record<string, NodeHealth>;
  selectedNodeId: string | null;
  onSelectNode: (id: string) => void;
  selectedEdge: [string, string] | null;
  onSelectEdge: (edge: [string, string]) => void;
  isNodeHighlighted: (node: ServiceNodeDef) => boolean;
  onOpenLogs: (params: NodeLogModalParams) => void;
  onRequestMaintenance: (req: {
    action: EmergencyMaintenanceAction;
    node: NodeMaintenanceTarget;
  }) => void;
}

export const EcosystemServiceSvgCanvas: React.FC<EcosystemServiceSvgCanvasProps> = ({
  isRenderMeshOnly,
  zoomScale,
  activeNodes,
  activeEdges,
  healthMap,
  selectedNodeId,
  onSelectNode,
  selectedEdge,
  onSelectEdge,
  isNodeHighlighted,
  onOpenLogs,
  onRequestMaintenance,
}) => {
  const xOffset = isRenderMeshOnly ? 65 : 70;
  const yOffset = isRenderMeshOnly ? 30 : 31;
  const cardWidth = isRenderMeshOnly ? 130 : 140;
  const cardHeight = isRenderMeshOnly ? 60 : 62;

  return (
    <svg
      viewBox={isRenderMeshOnly ? '0 0 760 520' : '0 0 980 620'}
      className="w-full h-auto max-h-[620px] select-none block origin-top-left transition-transform"
      style={{
        background: 'radial-gradient(ellipse at center, #0d1527 0%, #080d1a 100%)',
        transform: `scale(${zoomScale})`,
      }}
    >
      <defs>
        <pattern id="grid" width="30" height="30" patternUnits="userSpaceOnUse">
          <path d="M 30 0 L 0 0 0 30" fill="none" stroke="#1e293b" strokeWidth="0.5" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#grid)" opacity="0.6" />

      {activeEdges.map(([sourceId, targetId], idx) => {
        const srcNode = activeNodes.find((n) => n.id === sourceId);
        const tgtNode = activeNodes.find((n) => n.id === targetId);
        if (!srcNode || !tgtNode) return null;

        const srcHealth = healthMap[sourceId];
        const tgtHealth = healthMap[targetId];
        const isBrokenEdge = srcHealth?.status === 'error' || tgtHealth?.status === 'error';
        const isEdgeSelected =
          selectedEdge?.[0] === sourceId && selectedEdge?.[1] === targetId;

        const edgeColor = isEdgeSelected ? '#38bdf8' : isBrokenEdge ? '#ef4444' : '#334155';
        const strokeWidth = isEdgeSelected ? 3 : isBrokenEdge ? 2.5 : 1.5;

        return (
          <g
            key={`edge-${idx}`}
            onClick={() => onSelectEdge([sourceId, targetId])}
            className="cursor-pointer"
          >
            <line
              x1={srcNode.x + xOffset}
              y1={srcNode.y + yOffset}
              x2={tgtNode.x + xOffset}
              y2={tgtNode.y + yOffset}
              stroke="transparent"
              strokeWidth={12}
            />
            <line
              x1={srcNode.x + xOffset}
              y1={srcNode.y + yOffset}
              x2={tgtNode.x + xOffset}
              y2={tgtNode.y + yOffset}
              stroke={edgeColor}
              strokeWidth={strokeWidth}
              strokeDasharray={isBrokenEdge ? '4 3' : '6 4'}
              opacity={isEdgeSelected || isBrokenEdge ? 0.95 : 0.6}
            >
              <animate
                attributeName="stroke-dashoffset"
                from="0"
                to={isBrokenEdge ? '-14' : '-20'}
                dur={isBrokenEdge ? '0.7s' : '1.8s'}
                repeatCount="indefinite"
              />
            </line>
          </g>
        );
      })}

      {activeNodes.map((node) => {
        const h = healthMap[node.id];
        const status = h?.status || 'unknown';
        const isError = status === 'error';
        const isSelected = selectedNodeId === node.id;
        const highlighted = isNodeHighlighted(node);
        const color = STATUS_COLOR[status];

        const triggerCardMaint = (action: EmergencyMaintenanceAction) =>
          onRequestMaintenance({
            action,
            node: {
              id: node.id,
              topologyNodeId: node.id,
              title: node.name,
              subtitle: `${node.platform} · ${node.codebasePath}`,
              status,
              statusText: status,
              blastRadius: node.blastRadius,
            },
          });

        return (
          <g
            key={node.id}
            transform={`translate(${node.x}, ${node.y})`}
            onClick={() => onSelectNode(node.id)}
            opacity={highlighted ? 1 : 0.25}
            className="cursor-pointer transition-opacity hover:opacity-100"
          >
            {isError && (
              <rect
                x="-6"
                y="-6"
                width={cardWidth + 12}
                height={cardHeight + 12}
                rx="14"
                fill="none"
                stroke="#ef4444"
                strokeWidth="2.5"
                opacity="0.6"
                className="animate-ping"
              />
            )}

            <rect
              width={cardWidth}
              height={cardHeight}
              rx="10"
              fill="#0f172a"
              stroke={isSelected ? '#38bdf8' : color}
              strokeWidth={isSelected ? 2.5 : isError ? 2.5 : 1.5}
              style={{
                filter: isError
                  ? 'drop-shadow(0 0 14px rgba(239, 68, 68, 0.8))'
                  : isSelected
                    ? 'drop-shadow(0 0 12px rgba(56, 189, 248, 0.5))'
                    : 'drop-shadow(0 2px 4px rgba(0, 0, 0, 0.5))',
              }}
            />

            <text x="14" y="24" fontSize="16">
              {node.icon}
            </text>

            <NodeStatusIconOverlay
              cx={cardWidth - 13}
              cy={13}
              radius={7.5}
              health={normalizeOverlayHealth(status)}
              title={`${node.name} — ${status}`}
              testId={`svc-status-overlay-${node.id}`}
            />

            <text
              x="36"
              y="24"
              fontSize="11"
              fontWeight="700"
              fill="#f8fafc"
              fontFamily="system-ui, sans-serif"
            >
              {node.name.length > 14 ? node.name.slice(0, 13) + '..' : node.name}
            </text>

            <text
              x="14"
              y="42"
              fontSize="8.5"
              fontFamily="monospace"
              fill="#38bdf8"
              fontWeight="600"
            >
              [{node.platform}]
            </text>

            <text
              x="14"
              y="54"
              fontSize="9"
              fontFamily="monospace"
              fill={isError ? '#fca5a5' : '#94a3b8'}
            >
              {node.codebasePath.length > 13
                ? node.codebasePath.slice(0, 11) + '..'
                : node.codebasePath}
            </text>

            <g transform={`translate(10, ${cardHeight - 17})`}>
              <g
                data-testid={`svc-show-logs-${node.id}`}
                role="button"
                tabIndex={0}
                aria-label={`Show Logs for ${node.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenLogs({
                    id: node.id,
                    title: node.name,
                    subtitle: `${node.platform} · ${node.codebasePath}`,
                    status,
                    statusText: status,
                    latencyMs: h?.response_time_ms ?? null,
                    healthMsg: h?.message || `${node.name} health: ${status}`,
                    blastRadius: node.blastRadius,
                  });
                }}
              >
                <title>Show latest system &amp; health events for {node.name}</title>
                <rect
                  width={36}
                  height={13}
                  rx={3}
                  fill="rgba(14, 165, 233, 0.16)"
                  stroke="rgba(56, 189, 248, 0.55)"
                  strokeWidth={0.75}
                />
                <text
                  x={18}
                  y={9}
                  textAnchor="middle"
                  fontSize="7"
                  fontWeight="700"
                  fontFamily="monospace"
                  fill="#7dd3fc"
                >
                  Logs
                </text>
              </g>

              <g
                transform="translate(40, 0)"
                data-testid={`svc-restart-${node.id}`}
                role="button"
                tabIndex={0}
                aria-label={`Restart Node for ${node.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  triggerCardMaint('restart');
                }}
              >
                <title>Restart Node ({node.name}) — requires confirmation</title>
                <rect
                  width={38}
                  height={13}
                  rx={3}
                  fill="rgba(239, 68, 68, 0.16)"
                  stroke="rgba(248, 113, 113, 0.55)"
                  strokeWidth={0.75}
                />
                <text
                  x={19}
                  y={9}
                  textAnchor="middle"
                  fontSize="7"
                  fontWeight="700"
                  fontFamily="monospace"
                  fill="#fca5a5"
                >
                  Restart
                </text>
              </g>

              <g
                transform="translate(82, 0)"
                data-testid={`svc-drain-${node.id}`}
                role="button"
                tabIndex={0}
                aria-label={`Drain Traffic for ${node.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  triggerCardMaint('drain');
                }}
              >
                <title>Drain Traffic ({node.name}) — requires confirmation</title>
                <rect
                  width={34}
                  height={13}
                  rx={3}
                  fill="rgba(245, 158, 11, 0.16)"
                  stroke="rgba(251, 191, 36, 0.55)"
                  strokeWidth={0.75}
                />
                <text
                  x={17}
                  y={9}
                  textAnchor="middle"
                  fontSize="7"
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
  );
};
