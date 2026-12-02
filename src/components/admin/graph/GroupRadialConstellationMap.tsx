// বাংলা মন্তব্য: ৪টি প্রাইমারি গ্রুপ ট্যাবের (System, Users, AI & Agents, Govern) জন্য রাউন্ড-অর্ব কনস্টেলেশন ম্যাপ ও অবসিডিয়ান-সায়ান মিনিম্যাপ।

import React, { useCallback, useMemo, useRef, useState } from 'react';
import type { AdminAreaStatus } from '../../../utils/adminHealthSummary';
import type { AdminInspectorEntity } from '../../../stores/useAdminInspectorStore';
import { NodeStatusIconOverlay, type NodeOverlayHealth } from './NodeStatusIconOverlay';
import {
  GraphMinimapDock,
  GraphRadialOrbDefs,
  makeGraphMonogram,
  truncateGraphText,
  useGraphPanZoom,
  useMeasuredViewport,
} from './graphCanvasShared';

export interface GroupRadialSubNode {
  tabId: string;
  label: string;
  value: string;
  caption: string;
  status: AdminAreaStatus;
}

interface GroupRadialConstellationMapProps {
  groupId: string;
  groupLabel: string;
  groupSummary: string;
  subNodes: GroupRadialSubNode[];
  entities: AdminInspectorEntity[];
  onOpenSubTab: (tabId: string) => void;
  onInspectEntity: (entity: AdminInspectorEntity) => void;
}

const WORLD_W = 1120;
const WORLD_H = 440;
const CX = WORLD_W / 2;
const CY = WORLD_H / 2;
const INNER_RX = 250;
const INNER_RY = 128;
const OUTER_RX = 445;
const OUTER_RY = 182;

const AREA_TO_OVERLAY: Record<AdminAreaStatus, NodeOverlayHealth> = {
  ok: 'healthy',
  warning: 'warning',
  critical: 'critical',
  unknown: 'unknown',
};

const AREA_COLORS: Record<
  AdminAreaStatus,
  { fill: string; stroke: string; text: string; dot: string }
> = {
  ok: {
    fill: 'url(#grp-orb-healthy)',
    stroke: '#34d399',
    text: '#d1fae5',
    dot: '#10b981',
  },
  warning: {
    fill: 'url(#grp-orb-warning)',
    stroke: '#fbbf24',
    text: '#fef3c7',
    dot: '#f59e0b',
  },
  critical: {
    fill: 'url(#grp-orb-error)',
    stroke: '#f87171',
    text: '#fee2e2',
    dot: '#ef4444',
  },
  unknown: {
    fill: 'url(#grp-orb-unknown)',
    stroke: '#64748b',
    text: '#cbd5e1',
    dot: '#64748b',
  },
};

const GROUP_ACCENT: Record<string, string> = {
  monitor: '#38bdf8',
  users: '#10b981',
  ai: '#a78bfa',
  govern: '#f59e0b',
};

const makeMonogram = (label: string) => makeGraphMonogram(label, 'ND');
const truncateText = truncateGraphText;

export const GroupRadialConstellationMap: React.FC<GroupRadialConstellationMapProps> = ({
  groupId,
  groupLabel,
  groupSummary,
  subNodes,
  entities,
  onOpenSubTab,
  onInspectEntity,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewportSize = useMeasuredViewport(containerRef, { width: 1020, height: 340 });
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const computeFit = useCallback(() => {
    const scaleX = Math.max(300, viewportSize.width - 24) / WORLD_W;
    const scaleY = Math.max(220, viewportSize.height - 24) / WORLD_H;
    const nextZoom = Math.min(1.04, Math.max(0.5, Math.min(scaleX, scaleY)));
    return {
      zoom: Number(nextZoom.toFixed(2)),
      pan: {
        x: Math.round((viewportSize.width - WORLD_W * nextZoom) / 2),
        y: Math.round((viewportSize.height - WORLD_H * nextZoom) / 2),
      },
    };
  }, [viewportSize.width, viewportSize.height]);

  const nav = useGraphPanZoom({
    viewportSize,
    computeFit,
    resetDepsKey: groupId,
    initialZoom: 0.92,
    minZoom: 0.45,
    maxZoom: 1.6,
  });

  const placedSubNodes = useMemo(() => {
    const count = Math.max(1, subNodes.length);
    return subNodes.map((node, idx) => {
      const angle = (idx / count) * Math.PI * 2 - Math.PI / 2;
      return {
        ...node,
        x: CX + Math.cos(angle) * INNER_RX,
        y: CY + Math.sin(angle) * INNER_RY,
        r: 22,
        angle,
      };
    });
  }, [subNodes]);

  const placedEntities = useMemo(() => {
    const count = entities.length;
    if (count === 0) return [];
    const subByTab = new Map(placedSubNodes.map((s) => [s.tabId, s]));
    return entities.map((entity, idx) => {
      const parent = entity.sourceTab ? subByTab.get(entity.sourceTab) : undefined;
      const baseAngle = parent
        ? parent.angle + ((idx % 3) - 1) * 0.24
        : (idx / count) * Math.PI * 2 - Math.PI / 2 + 0.35;
      return {
        entity,
        parent,
        x: CX + Math.cos(baseAngle) * OUTER_RX,
        y: CY + Math.sin(baseAngle) * OUTER_RY,
        r: 15,
      };
    });
  }, [entities, placedSubNodes]);

  const aggregateStatus: AdminAreaStatus = useMemo(() => {
    if (
      subNodes.some((n) => n.status === 'critical') ||
      entities.some((e) => e.status === 'critical')
    ) {
      return 'critical';
    }
    if (
      subNodes.some((n) => n.status === 'warning') ||
      entities.some((e) => e.status === 'warning')
    ) {
      return 'warning';
    }
    if (subNodes.some((n) => n.status === 'ok')) return 'ok';
    return 'unknown';
  }, [subNodes, entities]);

  const hubAccent =
    aggregateStatus === 'critical'
      ? '#ef4444'
      : aggregateStatus === 'warning'
        ? '#f59e0b'
        : GROUP_ACCENT[groupId] || '#38bdf8';

  const hoveredSub = hoveredId
    ? placedSubNodes.find((s) => s.tabId === hoveredId) ?? null
    : null;
  const hoveredEntity = hoveredId
    ? placedEntities.find((e) => `${e.entity.entityType}-${e.entity.id}` === hoveredId) ?? null
    : null;

  const mini = nav.getMinimapMetrics(WORLD_W, WORLD_H, 166, 82, 14);

  return (
    <section
      ref={containerRef}
      data-testid={`group-radial-map-${groupId}`}
      aria-label={`${groupLabel} radial constellation map`}
      className="relative w-full h-[335px] sm:h-[360px] rounded-xl border border-[var(--theme-admin-border)] bg-transparent overflow-hidden select-none"
    >
      <svg
        className={`w-full h-full block bg-transparent ${nav.isDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
        onWheel={nav.handleWheel}
        onPointerDown={nav.handlePointerDown}
        onPointerMove={nav.handlePointerMove}
        onPointerUp={nav.handlePointerUp}
        onPointerLeave={nav.handlePointerUp}
      >
        <defs>
          <GraphRadialOrbDefs
            prefix="grp"
            gridId={`grp-grid-${groupId}`}
            nebulaId={`grp-nebula-${groupId}`}
            hubCoreId="grp-hub-core"
            hubAccent={hubAccent}
          />
        </defs>

        <rect width="100%" height="100%" fill={`url(#grp-grid-${groupId})`} />
        <rect width="100%" height="100%" fill={`url(#grp-nebula-${groupId})`} />

        <g transform={`translate(${nav.pan.x}, ${nav.pan.y}) scale(${nav.zoom})`}>
          {/* Concentric Orbital Guides */}
          <ellipse
            cx={CX}
            cy={CY}
            rx={INNER_RX}
            ry={INNER_RY}
            fill="none"
            stroke="#1e3a5f"
            strokeWidth={1.1}
            strokeDasharray="4 6"
            opacity={0.65}
          />
          {placedEntities.length > 0 && (
            <ellipse
              cx={CX}
              cy={CY}
              rx={OUTER_RX}
              ry={OUTER_RY}
              fill="none"
              stroke="#172a46"
              strokeWidth={1}
              strokeDasharray="2 7"
              opacity={0.5}
            />
          )}

          {/* Hub -> Sub-Group Spokes */}
          {placedSubNodes.map((node) => {
            const c = AREA_COLORS[node.status];
            const isCrit = node.status === 'critical';
            const isHover = hoveredId === node.tabId;
            return (
              <line
                key={`hub-link-${node.tabId}`}
                x1={CX}
                y1={CY}
                x2={node.x}
                y2={node.y}
                stroke={isCrit ? '#ef4444' : isHover ? '#38bdf8' : c.dot}
                strokeWidth={isCrit || isHover ? 2.1 : 1.25}
                strokeDasharray={isCrit ? '5 4' : undefined}
                opacity={isCrit || isHover ? 0.95 : 0.48}
              />
            );
          })}

          {/* Sub-Group -> Live Entity Spokes */}
          {placedEntities.map(({ entity, parent, x, y }) => {
            const key = `${entity.entityType}-${entity.id}`;
            const sx = parent ? parent.x : CX;
            const sy = parent ? parent.y : CY;
            const isCrit = entity.status === 'critical';
            const isHover = hoveredId === key;
            return (
              <line
                key={`ent-link-${key}`}
                x1={sx}
                y1={sy}
                x2={x}
                y2={y}
                stroke={isCrit ? '#ef4444' : isHover ? '#38bdf8' : '#334155'}
                strokeWidth={isCrit || isHover ? 1.8 : 1}
                strokeDasharray={isCrit ? '4 3' : undefined}
                opacity={isCrit || isHover ? 0.95 : 0.6}
              />
            );
          })}

          {/* Central Group Hub Orb */}
          <g
            transform={`translate(${CX}, ${CY})`}
            data-graph-interactive="true"
            className="cursor-pointer"
            onClick={nav.fitToView}
          >
            <circle
              r={36}
              fill="rgba(56, 189, 248, 0.08)"
              stroke={hubAccent}
              strokeWidth={2.4}
              strokeDasharray="5 4"
            />
            <circle r={27} fill="url(#grp-hub-core)" stroke="#7dd3fc" strokeWidth={1.6} />
            <text
              x={0}
              y={4.5}
              textAnchor="middle"
              fill="#f8fafc"
              fontSize={12}
              fontWeight={800}
              className="font-mono"
            >
              {makeMonogram(groupLabel)}
            </text>
            <g transform="translate(0, 46)">
              <rect
                x={-76}
                y={-10.5}
                width={152}
                height={21}
                rx={6}
                fill="#091224"
                stroke={hubAccent}
                strokeWidth={1.15}
              />
              <text
                x={0}
                y={3.5}
                textAnchor="middle"
                fill="#f8fafc"
                fontSize={10.5}
                fontWeight={700}
              >
                {truncateText(groupLabel, 22)}
              </text>
            </g>
          </g>

          {/* Inner Ring: Clickable Sub-Group Round Orbs */}
          {placedSubNodes.map((node) => {
            const c = AREA_COLORS[node.status];
            const isHover = hoveredId === node.tabId;
            return (
              <g
                key={node.tabId}
                transform={`translate(${node.x}, ${node.y})`}
                data-graph-interactive="true"
                data-testid={`group-radial-subnode-${node.tabId}`}
                role="button"
                tabIndex={0}
                aria-label={`Open ${node.label} (${node.value})`}
                className="cursor-pointer outline-none"
                onClick={() => onOpenSubTab(node.tabId)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onOpenSubTab(node.tabId);
                  }
                }}
                onMouseEnter={() => setHoveredId(node.tabId)}
                onMouseLeave={() => setHoveredId((prev) => (prev === node.tabId ? null : prev))}
              >
                {isHover && (
                  <circle r={node.r + 6} fill="none" stroke="#38bdf8" strokeWidth={1.8} />
                )}
                <circle
                  r={node.r}
                  fill={c.fill}
                  stroke={isHover ? '#38bdf8' : c.stroke}
                  strokeWidth={node.status === 'critical' ? 2.2 : 1.7}
                />
                <text
                  x={0}
                  y={4}
                  textAnchor="middle"
                  fill={c.text}
                  fontSize={11}
                  fontWeight={800}
                  className="font-mono"
                >
                  {makeMonogram(node.label)}
                </text>
                <NodeStatusIconOverlay
                  cx={-node.r * 0.76}
                  cy={-node.r * 0.72}
                  radius={6.5}
                  health={AREA_TO_OVERLAY[node.status]}
                  title={`${node.label} — ${node.caption}`}
                />
                <g transform={`translate(0, ${node.r + 16})`}>
                  <rect
                    x={-64}
                    y={-10}
                    width={128}
                    height={28}
                    rx={5.5}
                    fill="#091224"
                    stroke={isHover ? '#38bdf8' : 'rgba(51, 65, 85, 0.85)'}
                    strokeWidth={0.95}
                  />
                  <text
                    x={0}
                    y={2.5}
                    textAnchor="middle"
                    fill="#f8fafc"
                    fontSize={10}
                    fontWeight={700}
                  >
                    {truncateText(node.label, 18)}
                  </text>
                  <text
                    x={0}
                    y={13.5}
                    textAnchor="middle"
                    fill={c.stroke}
                    fontSize={8.5}
                    fontWeight={600}
                    className="font-mono"
                  >
                    {truncateText(node.value, 14)}
                  </text>
                </g>
              </g>
            );
          })}

          {/* Outer Ring: Live Entity Round Orbs (Click to open slide-out Inspector Drawer) */}
          {placedEntities.map(({ entity, x, y, r }) => {
            const key = `${entity.entityType}-${entity.id}`;
            const c = AREA_COLORS[entity.status];
            const isHover = hoveredId === key;
            return (
              <g
                key={key}
                transform={`translate(${x}, ${y})`}
                data-graph-interactive="true"
                data-testid={`group-radial-entity-${entity.id}`}
                role="button"
                tabIndex={0}
                aria-label={`Inspect ${entity.title}`}
                className="cursor-pointer outline-none"
                onClick={() => onInspectEntity(entity)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onInspectEntity(entity);
                  }
                }}
                onMouseEnter={() => setHoveredId(key)}
                onMouseLeave={() => setHoveredId((prev) => (prev === key ? null : prev))}
              >
                {isHover && <circle r={r + 5} fill="none" stroke="#38bdf8" strokeWidth={1.6} />}
                <circle
                  r={r}
                  fill={c.fill}
                  stroke={isHover ? '#38bdf8' : c.stroke}
                  strokeWidth={1.5}
                />
                <text
                  x={0}
                  y={3.5}
                  textAnchor="middle"
                  fill={c.text}
                  fontSize={8.5}
                  fontWeight={800}
                  className="font-mono"
                >
                  {makeMonogram(entity.title)}
                </text>
                <g transform={`translate(0, ${r + 12})`}>
                  <rect
                    x={-52}
                    y={-8}
                    width={104}
                    height={16}
                    rx={4}
                    fill="rgba(9, 18, 36, 0.94)"
                    stroke={isHover ? '#38bdf8' : 'rgba(51, 65, 85, 0.78)'}
                    strokeWidth={0.8}
                  />
                  <text
                    x={0}
                    y={2.8}
                    textAnchor="middle"
                    fill="#cbd5e1"
                    fontSize={8.5}
                    fontWeight={600}
                  >
                    {truncateText(entity.title, 16)}
                  </text>
                </g>
              </g>
            );
          })}
        </g>
      </svg>

      {/* Top-Left Live Map Label & Hover Info */}
      <div className="absolute top-3 left-3 z-10 max-w-sm px-3 py-1.5 rounded-lg bg-transparent border border-sky-500/25 backdrop-blur-sm pointer-events-none">
        {hoveredSub ? (
          <div className="text-xs">
            <div className="font-semibold text-slate-900 dark:text-white">
              {hoveredSub.label} ·{' '}
              <span className="font-mono text-sky-600 dark:text-sky-300">{hoveredSub.value}</span>
            </div>
            <div className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
              {hoveredSub.caption} · Click to open view
            </div>
          </div>
        ) : hoveredEntity ? (
          <div className="text-xs">
            <div className="font-semibold text-slate-900 dark:text-white truncate">
              {hoveredEntity.entity.title}
            </div>
            <div className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
              {hoveredEntity.entity.subtitle || hoveredEntity.entity.statusLabel} · Click to inspect
            </div>
          </div>
        ) : (
          <div className="text-xs">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              {groupLabel} · Radial Topology
            </div>
            <div className="text-[11px] text-slate-600 dark:text-slate-400 truncate">{groupSummary}</div>
          </div>
        )}
      </div>

      {/* Bottom-Left Compact Status Legend */}
      <div className="absolute bottom-3 left-3 z-10 flex items-center gap-3 px-2.5 py-1 rounded-lg bg-transparent border border-sky-500/25 text-[10.5px] font-mono text-slate-600 dark:text-slate-300 backdrop-blur-sm">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-emerald-500" />
          Healthy
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-amber-500" />
          Warn
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-red-500" />
          Error
        </span>
      </div>

      {/* Bottom-Right Transparent Interactive Minimap with Zoom Back */}
      <GraphMinimapDock
        testId="group-radial-minimap"
        ariaLabel={`${groupLabel} minimap navigation`}
        metrics={mini}
        nav={nav}
        zoomStep={0.12}
      >
        {placedSubNodes.map((n) => (
          <line
            key={`ml-${n.tabId}`}
            x1={mini.miniOffsetX + CX * mini.miniScale}
            y1={mini.miniOffsetY + CY * mini.miniScale}
            x2={mini.miniOffsetX + n.x * mini.miniScale}
            y2={mini.miniOffsetY + n.y * mini.miniScale}
            stroke={n.status === 'critical' ? '#ef4444' : '#38bdf8'}
            strokeOpacity={n.status === 'critical' ? 0.9 : 0.35}
            strokeWidth={0.9}
          />
        ))}
        <circle
          cx={mini.miniOffsetX + CX * mini.miniScale}
          cy={mini.miniOffsetY + CY * mini.miniScale}
          r={3.2}
          fill={hubAccent}
        />
        {placedSubNodes.map((n) => (
          <circle
            key={`mn-${n.tabId}`}
            cx={mini.miniOffsetX + n.x * mini.miniScale}
            cy={mini.miniOffsetY + n.y * mini.miniScale}
            r={2.8}
            fill={AREA_COLORS[n.status].dot}
          />
        ))}
        {placedEntities.map(({ entity, x, y }) => (
          <circle
            key={`me-${entity.entityType}-${entity.id}`}
            cx={mini.miniOffsetX + x * mini.miniScale}
            cy={mini.miniOffsetY + y * mini.miniScale}
            r={2}
            fill={AREA_COLORS[entity.status].dot}
          />
        ))}
      </GraphMinimapDock>
    </section>
  );
};
