// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AdminArchitectureTopologyView } from './AdminArchitectureTopologyView';
import { mapOverviewToMeshNodes, type OverviewMeshPayload } from './meshGraphLayout';

vi.mock('./VisualQueueConveyor', () => ({
  VisualQueueConveyor: () => <div data-testid="mock-queue-conveyor" />,
}));

vi.mock('./ProviderRadar', () => ({
  ProviderRadar: () => <div data-testid="mock-provider-radar" />,
}));

vi.mock('../../services/adminIncidentService', () => ({
  adminIncidentService: {
    list: vi.fn().mockResolvedValue({ incidents: [] }),
    create: vi.fn(),
    update: vi.fn(),
  },
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe('mapOverviewToMeshNodes', () => {
  it('maps real service health, latency, SHAs, and incident counts from /api/admin/overview', () => {
    const overview: OverviewMeshPayload = {
      provenance: 'live-gateway',
      summary: { gatewayRpm: 120, avgLatencyMs: 65, totalUsers: 18 },
      incidents: { total: 3, open: 2, acknowledged: 1, mitigated: 0, resolved: 0, criticalOpen: 1 },
      incidentsByService: {
        'svc-api': { total: 2, open: 1, critical: 1 },
        'svc-worker': { total: 1, open: 1, critical: 0 },
      },
      services: [
        { id: 'render-mcp', name: 'MCP Control Tower', status: 'healthy', latencyMs: 42 },
        { id: 'render-api', name: 'Gateway API Shield', status: 'healthy', latencyMs: 55 },
        { id: 'render-core', name: 'Decision Core', status: 'healthy', latencyMs: 84 },
        { id: 'render-worker', name: 'Async Worker', status: 'healthy', latencyMs: 91 },
      ],
      connections: [
        { id: 'supabase', name: 'Supabase', status: 'connected', detail: 'Supabase Auth + DB OK' },
        { id: 'github', name: 'GitHub', status: 'connected', detail: 'Actions green' },
      ],
      deployments: [
        { id: 'github-core', provider: 'GitHub', service: 'supremeai', status: 'success', commit: 'f12a34b' },
        { id: 'github-public', provider: 'GitHub', service: 'supremeai-public', status: 'success', commit: '98bc76d' },
        { id: 'cloudflare-studio', provider: 'Cloudflare', service: 'studio', status: 'active', commit: '112233a' },
      ],
    };

    const nodes = mapOverviewToMeshNodes(overview, {}, {});
    const byId = new Map(nodes.map((n) => [n.id, n]));

    // Healthy live probes override static 'drift' defaults
    expect(byId.get('svc-primary')?.status).toBe('healthy');
    expect(byId.get('svc-primary')?.latencyMs).toBe(84);

    // Critical incident upgrades svc-api to offline and sets incident count metadata
    expect(byId.get('svc-api')?.status).toBe('offline');
    expect(byId.get('svc-api')?.latencyMs).toBe(55);
    expect(byId.get('svc-api')?.metadata.activeIncidents).toBe(2);
    expect(byId.get('svc-api')?.metadata.criticalIncidents).toBe(1);

    // Non-critical incident upgrades healthy worker to degraded
    expect(byId.get('svc-worker')?.status).toBe('degraded');
    expect(byId.get('svc-worker')?.metadata.activeIncidents).toBe(1);

    // Deployment SHAs & Tower global incident counts
    expect(byId.get('repo-core')?.sha).toBe('f12a34b');
    expect(byId.get('repo-public')?.sha).toBe('98bc76d');
    expect(byId.get('fe-studio')?.sha).toBe('112233a');
    expect(byId.get('tower-mcp')?.status).toBe('healthy');
    expect(byId.get('tower-mcp')?.latencyMs).toBe(42);
    expect(byId.get('tower-mcp')?.metadata.globalActiveIncidents).toBe(3);
  });
});

describe('AdminArchitectureTopologyView /api/admin/overview planetary visualizer', () => {
  it('fetches /api/admin/overview and renders live latency, SHAs, and incident badges on Planetary Mesh', async () => {
    const overviewResponse: OverviewMeshPayload = {
      provenance: 'edge+upstream',
      summary: { gatewayRpm: 88, avgLatencyMs: 49, totalUsers: 12 },
      incidents: { total: 2, open: 2, acknowledged: 0, mitigated: 0, resolved: 0, criticalOpen: 1 },
      incidentsByService: {
        'render-api': { total: 2, open: 2, critical: 1 },
      },
      services: [
        { id: 'render-mcp', name: 'MCP Control Tower', status: 'healthy', latencyMs: 42 },
        { id: 'render-api', name: 'Gateway API', status: 'healthy', latencyMs: 115 },
        { id: 'render-core', name: 'Decision Core', status: 'healthy', latencyMs: 76 },
      ],
      connections: [
        { id: 'supabase', name: 'Supabase', status: 'connected', detail: 'DB OK' },
      ],
      deployments: [
        { id: 'github-core', provider: 'GitHub', service: 'supremeai', status: 'success', commit: 'abc1234' },
      ],
    };

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/admin/overview')) {
        return new Response(JSON.stringify(overviewResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/health')) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url.includes('/api/mcp-tower/services')) {
        return new Response(JSON.stringify({ services: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    const onNavigateTab = vi.fn();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    render(<AdminArchitectureTopologyView onNavigateTab={onNavigateTab} />);

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('/api/admin/overview'),
        expect.any(Object)
      );
    });

    const svg = screen.getByTestId('planetary-mesh-svg');
    expect(svg).toBeTruthy();

    await waitFor(() => {
      expect(screen.getByTestId('mesh-incident-badge-svc-api').textContent).toBe('2');
    });

    expect(screen.getByTestId('mesh-node-tower-mcp').textContent).toContain('42ms');
    expect(screen.getByTestId('mesh-node-tower-mcp').textContent).toContain('2 inc');
    expect(screen.getByTestId('mesh-node-repo-core').textContent).toContain('abc1234');

    // Priority Attention Strip surfaces real offline svc-api node and opens its drawer on click
    const attentionStrip = screen.getByTestId('topology-attention-strip');
    expect(attentionStrip.textContent).toContain('Gateway API Shield');
    fireEvent.click(screen.getByTestId('attention-jump-svc-api'));

    const drawer = screen.getByTestId('topology-diagnostic-drawer');
    expect(within(drawer).getByText('Gateway API Shield')).toBeTruthy();
    expect(
      within(drawer).getByText(/2 active incidents mapped from \/api\/admin\/overview/)
    ).toBeTruthy();

    // Copy JSON Diagnostics copies real node telemetry bundle
    fireEvent.click(within(drawer).getByTestId('drawer-copy-diagnostics'));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });
    expect(writeText.mock.calls[0][0]).toContain('"svc-api"');

    // Kind filter bar is interactive and drawer supports Connections tab + honest queued action confirmation
    expect(screen.getByTestId('topology-filter-service')).toBeTruthy();
    fireEvent.click(within(drawer).getByTestId('drawer-tab-connections'));
    expect(within(drawer).getByText(/BFS Blast Radius/)).toBeTruthy();

    fireEvent.click(within(drawer).getByTestId('drawer-tab-overview'));
    fireEvent.click(within(drawer).getByTestId('topology-action-restart_request'));
    const confirmBox = within(drawer).getByTestId('topology-action-confirm');
    expect(confirmBox.textContent).toContain('Queued');
    expect(confirmBox.textContent).toContain('not auto-executed');

    // Shortest-Path BFS Tracer highlights route between Studio UI and Supabase
    fireEvent.change(screen.getByTestId('topology-path-start'), { target: { value: 'fe-studio' } });
    fireEvent.change(screen.getByTestId('topology-path-end'), { target: { value: 'prov-supabase' } });
    const pathSummary = screen.getByTestId('topology-path-summary');
    expect(pathSummary.textContent).toContain('Shortest path');
    expect(pathSummary.textContent).toContain('Studio Web');
    expect(pathSummary.textContent).toContain('Supabase');

    // 8-Domain Constellation Atlas renders live domains and navigates to real Admin Console tabs
    fireEvent.click(screen.getByTestId('topology-tab-constellation'));
    expect(screen.getByTestId('constellation-svg')).toBeTruthy();
    fireEvent.click(screen.getByTestId('constellation-domain-ai-llm-routing'));
    fireEvent.click(screen.getByTestId('constellation-open-tab'));
    expect(onNavigateTab).toHaveBeenCalledWith('provider-keys');
  });

  it('marks unprobed nodes honestly as unknown instead of fabricated drift or healthy', () => {
    const nodes = mapOverviewToMeshNodes(null, {}, {});
    const byId = new Map(nodes.map((n) => [n.id, n]));
    expect(byId.get('fe-desktop')?.status).toBe('unknown');
    expect(byId.get('svc-worker')?.status).toBe('unknown');
    expect(byId.get('svc-worker')?.sha).toBeUndefined();
  });
});

