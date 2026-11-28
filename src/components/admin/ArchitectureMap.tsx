import React, { useState } from 'react';
import { AdminVizTooltipCard } from './AdminChartTooltip';

interface MeshNodeTooltip {
  label: string;
  sub?: string;
  plane: string;
  toneLabel: string;
  color: string;
}

const TONE_META: Record<
  'emerald' | 'amber' | 'sky' | 'violet' | 'rose',
  { stroke: string; fill: string; dot: string; label: string }
> = {
  emerald: {
    stroke: 'rgba(16, 185, 129, 0.48)',
    fill: 'rgba(16, 185, 129, 0.1)',
    dot: '#10b981',
    label: 'Healthy / Live',
  },
  amber: {
    stroke: 'rgba(245, 158, 11, 0.52)',
    fill: 'rgba(245, 158, 11, 0.12)',
    dot: '#f59e0b',
    label: 'Telemetry / Watch',
  },
  sky: {
    stroke: 'rgba(14, 165, 233, 0.48)',
    fill: 'rgba(14, 165, 233, 0.1)',
    dot: '#0ea5e9',
    label: 'Edge Gateway',
  },
  violet: {
    stroke: 'rgba(139, 92, 246, 0.48)',
    fill: 'rgba(139, 92, 246, 0.1)',
    dot: '#8b5cf6',
    label: 'Control Plane',
  },
  rose: {
    stroke: 'rgba(244, 63, 94, 0.5)',
    fill: 'rgba(244, 63, 94, 0.1)',
    dot: '#f43f5e',
    label: 'Alerting',
  },
};

// বাংলা মন্তব্য: ভেক্টর টপোলজি মেশ ম্যাপ — ট্রান্সপারেন্ট গ্লাস ও theme-ink-scope
// হোভার/ফোকাস টুলটিপসহ ক্লায়েন্ট, এজ-গেটওয়ে, রানটাইম ও স্টেট প্লেন দেখায়।
export const ArchitectureMap: React.FC = () => {
  const [activeNode, setActiveNode] = useState<MeshNodeTooltip | null>(null);

  const Node = ({
    x,
    y,
    w,
    h,
    label,
    sub,
    plane,
    tone = 'emerald',
    dashed = false,
  }: {
    x: number;
    y: number;
    w: number;
    h: number;
    label: string;
    sub?: string;
    plane: string;
    tone?: 'emerald' | 'amber' | 'sky' | 'violet' | 'rose';
    dashed?: boolean;
  }) => {
    const meta = TONE_META[tone];
    const isActive = activeNode?.label === label;

    const activate = () =>
      setActiveNode({
        label,
        sub,
        plane,
        toneLabel: meta.label,
        color: meta.dot,
      });

    return (
      <g
        tabIndex={0}
        role="button"
        aria-label={`${label}${sub ? ` — ${sub}` : ''}`}
        onMouseEnter={activate}
        onMouseLeave={() => setActiveNode(null)}
        onFocus={activate}
        onBlur={() => setActiveNode(null)}
        className="cursor-pointer focus:outline-none"
      >
        <rect
          x={x}
          y={y}
          width={w}
          height={h}
          rx="7"
          fill={isActive ? 'var(--theme-accent-soft)' : meta.fill}
          stroke={isActive ? 'var(--theme-accent)' : meta.stroke}
          strokeWidth={isActive ? 1.8 : 1.1}
          strokeDasharray={dashed ? '4 4' : undefined}
        />
        <circle cx={x + 12} cy={y + h / 2} r="3" fill={meta.dot} />
        <text
          x={x + 22}
          y={y + (sub ? h / 2 - 3 : h / 2 + 3)}
          fill="var(--theme-ui-text)"
          fontSize="9.6"
          fontFamily="system-ui, sans-serif"
          fontWeight="600"
        >
          {label}
        </text>
        {sub && (
          <text
            x={x + 22}
            y={y + h / 2 + 9}
            fill="var(--theme-ui-text-muted)"
            fontSize="7.4"
            fontFamily="monospace"
          >
            {sub}
          </text>
        )}
      </g>
    );
  };

  return (
    <div className="relative w-full max-w-full overflow-x-auto thin-scroll p-4 rounded-2xl border theme-admin-card">
      <div className="flex items-center justify-between mb-2 px-1">
        <span className="font-mono text-[10px] tracking-widest text-slate-500 dark:text-slate-400 uppercase">
          Live Mesh Architecture & Runtime Topology
        </span>
        <span className="font-mono text-[9px] theme-accent-text border border-[var(--theme-admin-border)] theme-admin-subtle px-2 py-0.5 rounded-full">
          Vector Graph v3.0 · Hover nodes
        </span>
      </div>

      {activeNode && (
        <div className="hidden sm:block absolute top-12 right-5 z-30">
          <AdminVizTooltipCard
            title={activeNode.label}
            subtitle={activeNode.sub}
            rows={[
              { label: 'Plane', value: activeNode.plane, color: activeNode.color },
              { label: 'Status', value: activeNode.toneLabel, color: activeNode.color },
            ]}
          />
        </div>
      )}

      <svg
        viewBox="0 0 880 400"
        className="h-auto w-full min-w-[720px]"
        role="img"
        aria-label="SupremeAI live mesh architecture map"
      >
        <defs>
          <marker id="mesh-arrow" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
            <path d="M0,0 L6,3 L0,6 Z" fill="var(--theme-ui-text-muted)" />
          </marker>
        </defs>

        <text
          x="20"
          y="20"
          fill="var(--theme-ui-text-muted)"
          fontSize="7.6"
          letterSpacing="1.6"
          fontFamily="monospace"
        >
          CLIENTS
        </text>
        <text
          x="252"
          y="20"
          fill="var(--theme-ui-text-muted)"
          fontSize="7.6"
          letterSpacing="1.6"
          fontFamily="monospace"
        >
          EDGE + GATEWAY
        </text>
        <text
          x="540"
          y="20"
          fill="var(--theme-ui-text-muted)"
          fontSize="7.6"
          letterSpacing="1.6"
          fontFamily="monospace"
        >
          RUNTIME SERVICES
        </text>

        {/* Clients */}
        <Node x={20} y={40} w={160} h={42} plane="Clients" label="Studio Web" sub="React 19 · Pages" />
        <Node x={20} y={94} w={160} h={42} plane="Clients" label="Desktop" sub="Tauri v2 · Windows" />
        <Node x={20} y={148} w={160} h={42} plane="Clients" label="Android" sub="Tauri mobile · APK" />
        <Node x={20} y={202} w={160} h={42} plane="Clients" label="VS Code" sub="Realtime channel" tone="violet" />

        {/* Gateway */}
        <Node
          x={252}
          y={64}
          w={196}
          h={46}
          plane="Edge + Gateway"
          label="Gateway Entry"
          sub="FastAPI · OpenAI-compatible"
          tone="sky"
        />
        <Node
          x={252}
          y={122}
          w={196}
          h={46}
          plane="Edge + Gateway"
          label="Gateway Arbiter"
          sub="routing · policy · auth"
          tone="sky"
        />
        <Node
          x={252}
          y={190}
          w={196}
          h={42}
          plane="Edge + Gateway"
          label="Cloudflare Edge"
          sub="Pages · Functions · CSP"
        />

        {/* Runtime */}
        <Node x={540} y={40} w={170} h={40} plane="Runtime Services" label="Core API" sub="primary node" />
        <Node x={540} y={90} w={170} h={40} plane="Runtime Services" label="Worker" sub="async worker node" />
        <Node x={540} y={140} w={170} h={40} plane="Runtime Services" label="Scraper" sub="browser relay node" />
        <Node x={540} y={190} w={170} h={40} plane="Runtime Services" label="Tiny Brain" sub="micro-AI brain node" />
        <Node
          x={540}
          y={252}
          w={170}
          h={42}
          plane="Control Plane"
          label="MCP Control Tower"
          sub="live telemetry & tools"
          tone="amber"
        />
        <Node
          x={540}
          y={306}
          w={170}
          h={40}
          plane="Control Plane"
          label="Federation Bridge"
          sub="claims · patches · feedback"
          tone="violet"
        />
        <Node x={754} y={252} w={106} h={42} plane="Control Plane" label="28 tools" sub="MCP surface" tone="amber" />
        <Node x={754} y={306} w={106} h={40} plane="Control Plane" label="Agents" sub="heartbeats" tone="violet" />

        {/* Connecting Edges */}
        <path
          d="M180 61 C215 61 218 83 252 86"
          fill="none"
          stroke="var(--theme-admin-border)"
          markerEnd="url(#mesh-arrow)"
        />
        <path
          d="M180 115 C215 115 218 110 252 108"
          fill="none"
          stroke="var(--theme-admin-border)"
          markerEnd="url(#mesh-arrow)"
        />
        <path
          d="M180 169 C217 169 216 137 252 139"
          fill="none"
          stroke="var(--theme-admin-border)"
          markerEnd="url(#mesh-arrow)"
        />
        <path
          d="M180 223 C218 223 217 146 252 145"
          fill="none"
          stroke="var(--theme-admin-border)"
          strokeDasharray="3 3"
          markerEnd="url(#mesh-arrow)"
        />
        <path
          d="M350 110 L350 122"
          fill="none"
          stroke="var(--theme-admin-border)"
          markerEnd="url(#mesh-arrow)"
        />
        <path
          d="M448 145 C480 145 490 60 540 60"
          fill="none"
          stroke="rgba(16,185,129,0.45)"
          markerEnd="url(#mesh-arrow)"
        />
        <path
          d="M448 145 C480 145 492 110 540 110"
          fill="none"
          stroke="rgba(16,185,129,0.45)"
          markerEnd="url(#mesh-arrow)"
        />
        <path
          d="M448 150 C490 155 500 160 540 160"
          fill="none"
          stroke="rgba(16,185,129,0.45)"
          markerEnd="url(#mesh-arrow)"
        />
        <path
          d="M448 152 C486 170 500 200 540 208"
          fill="none"
          stroke="rgba(16,185,129,0.4)"
          markerEnd="url(#mesh-arrow)"
        />
        <path
          d="M350 168 L350 190"
          fill="none"
          stroke="var(--theme-admin-border)"
          markerEnd="url(#mesh-arrow)"
        />
        <path
          d="M448 210 C486 210 500 268 540 272"
          fill="none"
          stroke="rgba(245,158,11,0.5)"
          strokeDasharray="4 4"
          markerEnd="url(#mesh-arrow)"
        />
        <path d="M625 294 L625 306" fill="none" stroke="var(--theme-admin-border)" />
        <path
          d="M710 273 L754 273"
          fill="none"
          stroke="rgba(245,158,11,0.5)"
          strokeDasharray="4 4"
        />
        <path
          d="M710 326 L754 326"
          fill="none"
          stroke="rgba(139,92,246,0.5)"
          strokeDasharray="4 4"
        />

        {/* State Plane */}
        <text
          x="20"
          y="270"
          fill="var(--theme-ui-text-muted)"
          fontSize="7.6"
          letterSpacing="1.6"
          fontFamily="monospace"
        >
          STATE + EXTERNAL PLANE
        </text>
        <Node x={20} y={282} w={140} h={38} plane="State Plane" label="Supabase" sub="154 tables · postgres" />
        <Node x={172} y={282} w={140} h={38} plane="State Plane" label="Upstash Redis" sub="Active: secondary" tone="sky" />
        <Node x={324} y={282} w={140} h={38} plane="State Plane" label="Infisical" sub="4/4 core secrets" tone="violet" />

        {/* Legend */}
        <g transform="translate(20,352)">
          <circle cx="3" cy="3" r="2.5" fill="#10b981" />
          <text x="12" y="6" fill="var(--theme-ui-text-muted)" fontSize="7.4" fontFamily="monospace">
            healthy
          </text>
          <circle cx="78" cy="3" r="2.5" fill="#f59e0b" />
          <text x="87" y="6" fill="var(--theme-ui-text-muted)" fontSize="7.4" fontFamily="monospace">
            degraded
          </text>
          <circle cx="158" cy="3" r="2.5" fill="#8b5cf6" />
          <text x="167" y="6" fill="var(--theme-ui-text-muted)" fontSize="7.4" fontFamily="monospace">
            control plane
          </text>
          <text
            x="620"
            y="6"
            fill="var(--theme-accent)"
            fontSize="7.4"
            fontFamily="monospace"
          >
            Render fleet: 6 services deploying to main
          </text>
        </g>
      </svg>
    </div>
  );
};

export interface RadarDataPoint {
  label: string;
  value: number;
}

// বাংলা মন্তব্য: 8-ডোমেন অডিট স্কোরের ইন্টারঅ্যাক্টিভ রেডিয়াল রাডার চার্ট (SVG + theme-ink-scope টুলটিপ)
export const AuditRadarChart: React.FC<{
  data: RadarDataPoint[];
  width?: number;
  height?: number;
}> = ({ data, width = 360, height = 290 }) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const cx = width / 2;
  const cy = height / 2 + 5;
  const R = Math.min(width, height) * 0.32;
  const n = data.length;

  const pt = (i: number, radius: number): [number, number] => {
    const angle = (Math.PI * 2 * i) / n - Math.PI / 2;
    return [cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius];
  };

  const points = data
    .map((d, i) => {
      const clamped = Math.max(0, Math.min(100, d.value));
      const [x, y] = pt(i, (clamped / 100) * R);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const hoveredPoint = hoveredIdx !== null ? data[hoveredIdx] ?? null : null;

  return (
    <div className="relative w-full flex items-center justify-center overflow-x-auto">
      {hoveredPoint && (
        <div className="absolute top-1 right-1 z-30">
          <AdminVizTooltipCard
            title={String(hoveredPoint.label || '').toUpperCase()}
            rows={[
              {
                label: 'Audit Score',
                value: `${Math.round(hoveredPoint.value)} / 100`,
                color:
                  hoveredPoint.value >= 80
                    ? '#10b981'
                    : hoveredPoint.value >= 55
                      ? '#f59e0b'
                      : '#f43f5e',
              },
              {
                label: 'Readiness',
                value:
                  hoveredPoint.value >= 80
                    ? 'Strong'
                    : hoveredPoint.value >= 55
                      ? 'Watch'
                      : 'Action needed',
                color: 'var(--theme-accent)',
              },
            ]}
          />
        </div>
      )}

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto max-w-full"
        role="img"
        aria-label="Multi-domain score radar"
      >
        <defs>
          <linearGradient id="auditRadarGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--theme-accent)" stopOpacity="0.4" />
            <stop offset="100%" stopColor="var(--theme-accent)" stopOpacity="0.08" />
          </linearGradient>
        </defs>

        {/* Concentric grid rings */}
        {[0.25, 0.5, 0.75, 1.0].map((k) => (
          <polygon
            key={k}
            points={Array.from({ length: n }, (_, i) => {
              const [x, y] = pt(i, R * k);
              return `${x.toFixed(1)},${y.toFixed(1)}`;
            }).join(' ')}
            fill="none"
            stroke="var(--theme-admin-border)"
            strokeWidth="1"
            strokeDasharray={k < 1.0 ? '3 3' : undefined}
          />
        ))}

        {/* Radial Spokes */}
        {Array.from({ length: n }).map((_, i) => {
          const [x, y] = pt(i, R);
          return (
            <line
              key={i}
              x1={cx}
              y1={cy}
              x2={x}
              y2={y}
              stroke="var(--theme-admin-border)"
              strokeWidth={hoveredIdx === i ? '1.8' : '1'}
            />
          );
        })}

        {/* Radar Value Polygon */}
        <polygon
          points={points}
          fill="url(#auditRadarGrad)"
          stroke="var(--theme-accent)"
          strokeWidth="2"
          strokeLinejoin="round"
        />

        {/* Interactive Point Dots */}
        {data.map((d, i) => {
          const clamped = Math.max(0, Math.min(100, d.value));
          const [x, y] = pt(i, (clamped / 100) * R);
          const isHovered = hoveredIdx === i;
          return (
            <g
              key={d.label}
              tabIndex={0}
              role="button"
              aria-label={`${d.label}: ${d.value} out of 100`}
              onMouseEnter={() => setHoveredIdx(i)}
              onMouseLeave={() => setHoveredIdx(null)}
              onFocus={() => setHoveredIdx(i)}
              onBlur={() => setHoveredIdx(null)}
              className="cursor-pointer focus:outline-none"
            >
              <circle cx={x} cy={y} r="10" fill="transparent" />
              <circle
                cx={x}
                cy={y}
                r={isHovered ? '5.5' : '3.8'}
                fill="var(--theme-accent)"
                stroke="var(--theme-surface-strong)"
                strokeWidth="1.8"
              />
            </g>
          );
        })}

        {/* Dimension Labels */}
        {data.map((d, i) => {
          const [x, y] = pt(i, R + 22);
          const anchor = Math.abs(x - cx) < 15 ? 'middle' : x > cx ? 'start' : 'end';
          const isHovered = hoveredIdx === i;
          return (
            <text
              key={d.label}
              x={x}
              y={y + 3}
              textAnchor={anchor}
              fill={isHovered ? 'var(--theme-accent)' : 'var(--theme-ui-text-muted)'}
              onMouseEnter={() => setHoveredIdx(i)}
              onMouseLeave={() => setHoveredIdx(null)}
              className="text-[9px] font-mono select-none cursor-pointer"
              fontWeight={isHovered ? '700' : '500'}
            >
              {String(d.label || '').toUpperCase()} ({d.value})
            </text>
          );
        })}
      </svg>
    </div>
  );
};
