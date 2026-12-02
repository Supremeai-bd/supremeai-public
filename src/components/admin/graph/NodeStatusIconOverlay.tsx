// বাংলা মন্তব্য: টপোলজি নোডের ওপর হেলথ অনুযায়ী রঙ-পরিবর্তনশীল স্ট্যাটাস আইকন ওভারলে (সবুজ/হলুদ/লাল/ধূসর)।

import React from 'react';

export type NodeOverlayHealth = 'healthy' | 'warning' | 'critical' | 'unknown';

interface NodeStatusIconOverlayProps {
  /** Center X coordinate inside parent SVG <g> */
  cx: number;
  /** Center Y coordinate inside parent SVG <g> */
  cy: number;
  /** Normalized health state */
  health: NodeOverlayHealth;
  /** Radius of the icon badge circle (default 8.5) */
  radius?: number;
  /** Optional tooltip text */
  title?: string;
  /** Optional data-testid */
  testId?: string;
}

export function normalizeOverlayHealth(raw: string | undefined | null): NodeOverlayHealth {
  const v = (raw || '').toLowerCase();
  if (v === 'healthy' || v === 'ok' || v === 'live' || v === 'active') return 'healthy';
  if (v === 'warning' || v === 'degraded' || v === 'drift' || v === 'stale' || v === 'paused') {
    return 'warning';
  }
  if (v === 'error' || v === 'critical' || v === 'offline' || v === 'down' || v === 'unreachable' || v === 'unhealthy') {
    return 'critical';
  }
  return 'unknown';
}

export const OVERLAY_HEALTH_PALETTE: Record<
  NodeOverlayHealth,
  { fill: string; ring: string; stroke: string; label: string }
> = {
  healthy: {
    fill: '#10b981', // Green
    ring: 'rgba(16, 185, 129, 0.35)',
    stroke: '#064e3b',
    label: 'Healthy',
  },
  warning: {
    fill: '#eab308', // Yellow
    ring: 'rgba(234, 179, 8, 0.38)',
    stroke: '#713f12',
    label: 'Warning',
  },
  critical: {
    fill: '#ef4444', // Red
    ring: 'rgba(239, 68, 68, 0.45)',
    stroke: '#7f1d1d',
    label: 'Critical',
  },
  unknown: {
    fill: '#64748b', // Slate
    ring: 'rgba(100, 116, 139, 0.30)',
    stroke: '#1e293b',
    label: 'Unverified',
  },
};

/**
 * Crisp vector SVG status icon overlay for topology nodes:
 * - healthy  → Green circle + white checkmark
 * - warning  → Yellow circle + dark exclamation mark
 * - critical → Red circle + white X mark + subtle pulse ring
 * - unknown  → Slate circle + white question mark
 */
export const NodeStatusIconOverlay: React.FC<NodeStatusIconOverlayProps> = ({
  cx,
  cy,
  health,
  radius = 8.5,
  title,
  testId,
}) => {
  const palette = OVERLAY_HEALTH_PALETTE[health];
  const scale = radius / 8.5;

  return (
    <g
      transform={`translate(${cx}, ${cy})`}
      data-testid={testId}
      data-status-icon={health}
      aria-label={`Status: ${palette.label}`}
    >
      <title>{title || `Health: ${palette.label}`}</title>

      {/* Subtle outer status halo (animated ping on critical, respects prefers-reduced-motion) */}
      <circle
        r={radius + 2.4}
        fill="none"
        stroke={palette.ring}
        strokeWidth={1.6}
        className={health === 'critical' ? 'admin-status-critical-ring' : undefined}
      />

      {/* Main colored badge circle */}
      <circle
        r={radius}
        fill={palette.fill}
        stroke="#060b16"
        strokeWidth={1.8}
      />

      {/* Crisp vector glyph inside badge */}
      <g transform={`scale(${scale})`}>
        {health === 'healthy' && (
          <path
            d="M -3.4 0.3 L -1.0 2.7 L 3.6 -2.4"
            fill="none"
            stroke="#ffffff"
            strokeWidth={1.9}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {health === 'warning' && (
          <>
            <line
              x1={0}
              y1={-3.3}
              x2={0}
              y2={0.9}
              stroke="#0f172a"
              strokeWidth={1.9}
              strokeLinecap="round"
            />
            <circle cx={0} cy={3.1} r={1.05} fill="#0f172a" />
          </>
        )}

        {health === 'critical' && (
          <path
            d="M -2.7 -2.7 L 2.7 2.7 M 2.7 -2.7 L -2.7 2.7"
            fill="none"
            stroke="#ffffff"
            strokeWidth={1.9}
            strokeLinecap="round"
          />
        )}

        {health === 'unknown' && (
          <>
            <path
              d="M -1.9 -1.9 C -1.9 -3.3, 1.9 -3.3, 1.9 -1.5 C 1.9 -0.3, 0 0, 0 1.2"
              fill="none"
              stroke="#ffffff"
              strokeWidth={1.6}
              strokeLinecap="round"
            />
            <circle cx={0} cy={3.2} r={0.95} fill="#ffffff" />
          </>
        )}
      </g>
    </g>
  );
};
