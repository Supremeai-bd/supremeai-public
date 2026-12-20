import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AdminMissionControlView, formatRelativeTime } from './AdminMissionControlView';
import { AdminSectionTabs } from './AdminSectionTabs';
import { useAdminHealthStore } from '../../stores/useAdminHealthStore';
import { useAdminStore } from '../../stores/useAdminStore';
import { usePlatformStore } from '../../stores/usePlatformStore';
import { useAdminInspectorStore } from '../../stores/useAdminInspectorStore';
import { controlCenterService } from '../../services/controlCenterService';
import { OPEN_COMMAND_PALETTE_EVENT } from '../../utils/commandPalette';

afterEach(() => {
  cleanup();
  useAdminInspectorStore.getState().closeInspector();
  window.history.replaceState({}, '', '/');
});

beforeEach(() => {
  window.history.replaceState({}, '', '/');
  useAdminHealthStore.setState({
    providers: [
      {
        id: 'openai',
        provider: 'openai',
        displayName: 'OpenAI',
        maskedKey: 'sk-***',
        status: 'unhealthy',
        latencyMs: 0,
        priority: 1,
        lastChecked: new Date().toISOString(),
        rateLimitTpm: '',
      },
    ],
    deployments: [
      {
        id: 'render-gateway',
        provider: 'Render',
        service: 'supremeai-api (Gateway)',
        deployedAt: null,
        status: 'live',
        commit: null,
      },
    ],
    connections: [
      { id: 'supabase', label: 'Supabase', status: 'connected', detail: 'OK' },
      { id: 'infisical', label: 'Infisical', status: 'connected', detail: 'OK' },
    ],
    lastRefreshedAt: Date.now(),
    isRefreshing: false,
    // never hit the network from tests
    refreshAll: vi.fn().mockResolvedValue(undefined),
  });
  useAdminStore.setState({
    mcpServices: [],
    customers: [],
    queueJobs: [],
    swarmWorkers: [],
    gatewayRoutes: [],
    securityEvents: [],
    blockedIps: [],
    auditRecords: [],
    schemaTables: [],
    fetchGroupCollections: vi.fn().mockResolvedValue(undefined),
  });
  usePlatformStore.setState((s) => ({ config: { ...s.config, maintenanceMode: false } }));
});

describe('AdminMissionControlView (Single-Tab 4-Level Hierarchical Swimlane Graph)', () => {
  it('renders Level-1 8 master group nodes, multi-color edge legend, minimap, and RED broken connection diagnostics', () => {
    const onNavigate = vi.fn();
    render(<AdminMissionControlView onNavigateTab={onNavigate} />);

    const canvasEl = screen.getByTestId('swimlane-graph-canvas');
    const minimapEl = screen.getByTestId('graph-minimap');
    expect(canvasEl.className).toContain('bg-transparent');
    expect(minimapEl.className).toContain('bg-transparent');
    expect(screen.getByTestId('graph-edge-legend')).toBeTruthy();

    // Zoom in and restore previous zoom with Zoom Back button
    const zoomBefore = minimapEl.textContent;
    fireEvent.click(within(minimapEl).getByLabelText('Zoom in'));
    expect(minimapEl.textContent).not.toBe(zoomBefore);
    fireEvent.click(within(minimapEl).getByTestId('minimap-zoom-back-btn'));
    expect(minimapEl.textContent).toBe(zoomBefore);

    expect(screen.getByTestId('graph-level-badge').textContent).toBe('L1/3');
    expect(screen.getByTestId('admin-overall-status').getAttribute('data-status')).toBe('critical');

    // All 8 Level-1 summary group nodes exist
    expect(screen.getByTestId('graph-node-grp-clients')).toBeTruthy();
    expect(screen.getByTestId('graph-node-grp-users')).toBeTruthy();
    expect(screen.getByTestId('graph-node-grp-edge-ci')).toBeTruthy();
    expect(screen.getByTestId('graph-node-grp-security')).toBeTruthy();
    expect(screen.getByTestId('graph-node-grp-control-runtime')).toBeTruthy();
    expect(screen.getByTestId('graph-node-grp-agents-queue')).toBeTruthy();
    expect(screen.getByTestId('graph-node-grp-ai-vault').getAttribute('data-node-status')).toBe(
      'error'
    );
    expect(screen.getByTestId('graph-node-grp-data-ops')).toBeTruthy();

    // Failing OpenAI provider automatically turns Control -> AI connection RED
    const aiEdge = screen.getByTestId('graph-edge-l1-control-ai');
    expect(aiEdge.getAttribute('data-edge-health')).toBe('error');

    // Clicking the Red Links pill opens the Inspector on that broken edge
    fireEvent.click(screen.getByTestId('broken-edges-pill'));
    const inspector = screen.getByTestId('graph-leaf-inspector');
    expect(within(inspector).getByText(/Connection Problem Detected/i)).toBeTruthy();
    expect(within(inspector).getByText(/OpenAI/i)).toBeTruthy();

    // Attention strip still exposes direct Fix action
    const list = screen.getByTestId('admin-issue-list');
    const row = within(list).getByText('OpenAI key is failing').closest('li')!;
    fireEvent.click(within(row).getByRole('button', { name: /fix key/i }));
    expect(onNavigate).toHaveBeenCalledWith('provider-keys');
  });

  it('drills smoothly from L1 → L2 → L3 → Leaf Inspector (Details, Logs & Admin Actions) and navigates back via breadcrumbs', () => {
    const onNavigate = vi.fn();
    render(<AdminMissionControlView onNavigateTab={onNavigate} />);

    // 1. Click Level-1 node → transitions in-place to Level 2
    fireEvent.click(screen.getByTestId('graph-node-grp-ai-vault'));
    expect(screen.getByTestId('graph-level-badge').textContent).toBe('L2/3');
    expect(screen.getByTestId('graph-node-l2-provider-keys')).toBeTruthy();
    expect(screen.getByTestId('graph-node-l2-llm-routing')).toBeTruthy();

    // 2. Click Level-2 sub-group → transitions in-place to Level 3 entities
    fireEvent.click(screen.getByTestId('graph-node-l2-provider-keys'));
    expect(screen.getByTestId('graph-level-badge').textContent).toBe('L3/3');
    const leafNode = screen.getByTestId('graph-node-leaf-prov-openai');
    expect(leafNode.getAttribute('data-node-status')).toBe('error');

    // 3. Click Leaf entity → opens full Details / Logs / Actions Inspector
    fireEvent.click(leafNode);
    const inspector = screen.getByTestId('graph-leaf-inspector');
    expect(within(inspector).getByText('OpenAI')).toBeTruthy();

    // Switch to Logs tab
    fireEvent.click(screen.getByTestId('inspector-tab-logs'));
    expect(screen.getByTestId('inspector-tab-logs')).toBeTruthy();

    // Switch to Actions tab and test Open Full View escape hatch
    fireEvent.click(screen.getByTestId('inspector-tab-actions'));
    fireEvent.click(screen.getByTestId('inspector-open-full-view'));
    expect(onNavigate).toHaveBeenCalledWith('provider-keys');

    // 4. Click root breadcrumb to return straight to Level 1
    fireEvent.click(screen.getByTestId('breadcrumb-root'));
    expect(screen.getByTestId('graph-level-badge').textContent).toBe('L1/3');
    expect(screen.getByTestId('graph-node-grp-clients')).toBeTruthy();
  });

  it('renders unified 52px header with breadcrumb, slim Level-2 sibling tabs, and global Ctrl+K trigger', () => {
    const onSelect = vi.fn();
    const paletteSpy = vi.fn();
    window.addEventListener(OPEN_COMMAND_PALETTE_EVENT, paletteSpy);

    render(<AdminSectionTabs activeTab="llm-gateway" onSelectTab={onSelect} />);

    // Domain switcher lives in the dedicated AdminSidebar now; the header keeps the
    // 3-level breadcrumb (Overview › AI & Agents › Routing & Pricing).
    expect(screen.getByTestId('admin-breadcrumb-overview')).toBeTruthy();
    expect(screen.getByTestId('admin-breadcrumb-group-ai')).toBeTruthy();

    // Level-2 slim sibling tab strip
    expect(
      screen.getByRole('tab', { name: /Routing & Pricing/i }).getAttribute('aria-selected')
    ).toBe('true');
    fireEvent.click(screen.getByRole('tab', { name: /Provider Keys/i }));
    expect(onSelect).toHaveBeenCalledWith('provider-keys');

    // Global Ctrl+K search trigger dispatches existing OPEN_COMMAND_PALETTE_EVENT
    fireEvent.click(screen.getByTestId('admin-global-search-trigger'));
    expect(paletteSpy).toHaveBeenCalledTimes(1);
    window.removeEventListener(OPEN_COMMAND_PALETTE_EVENT, paletteSpy);
  });

  it('renders color-coded NodeStatusIconOverlay, in-canvas Health Status filter dock, unified Tools drawer (Modules, Path Trace, Ops & KPIs), level-wise Errors & Warnings strip, and Blast Radius highlight', () => {
    // Seed a warning condition alongside the critical OpenAI failure so BOTH Errors and Warnings appear
    useAdminStore.setState({
      queueJobs: [
        {
          id: 'job-dlq-1',
          type: 'crawl',
          status: 'dlq',
          attempts: 3,
          createdAt: new Date().toISOString(),
          error: 'Timeout waiting for target',
        } as never,
      ],
    });

    const onNavigate = vi.fn();
    render(<AdminMissionControlView onNavigateTab={onNavigate} />);

    // 1. Verify Top-Level Errors & Warnings Strip displays BOTH critical errors and warnings with severity filters
    const alertsStrip = screen.getByTestId('top-alerts-strip');
    expect(alertsStrip).toBeTruthy();
    expect(within(alertsStrip).getByTestId('alert-filter-critical').textContent).toMatch(
      /Errors \([1-9]/
    );
    expect(within(alertsStrip).getByTestId('alert-filter-warning').textContent).toMatch(
      /Warnings \([1-9]/
    );

    // Filter to Warnings only -> only warning rows shown; filter to Errors only -> only critical rows shown
    fireEvent.click(screen.getByTestId('alert-filter-warning'));
    const warnRows = within(screen.getByTestId('admin-issue-list')).getAllByRole('listitem');
    expect(warnRows.length).toBeGreaterThan(0);
    expect(warnRows.every((li) => li.getAttribute('data-alert-severity') === 'warning')).toBe(true);

    fireEvent.click(screen.getByTestId('alert-filter-critical'));
    const errRows = within(screen.getByTestId('admin-issue-list')).getAllByRole('listitem');
    expect(errRows.length).toBeGreaterThan(0);
    expect(errRows.every((li) => li.getAttribute('data-alert-severity') === 'critical')).toBe(true);

    fireEvent.click(screen.getByTestId('alert-filter-all'));

    // Collapse & expand alerts strip cleanly
    fireEvent.click(screen.getByTestId('toggle-alerts-strip'));
    expect(screen.queryByTestId('admin-issue-list')).toBeNull();
    fireEvent.click(screen.getByTestId('toggle-alerts-strip'));
    expect(screen.getByTestId('admin-issue-list')).toBeTruthy();

    // 2. Verify NodeStatusIconOverlay reflects live health states (critical red vs healthy green)
    const aiOverlay = screen.getByTestId('node-status-overlay-grp-ai-vault');
    expect(aiOverlay.getAttribute('data-status-icon')).toBe('critical');
    const clientsOverlay = screen.getByTestId('node-status-overlay-grp-clients');
    expect(clientsOverlay.getAttribute('data-status-icon')).toBe('healthy');

    // 3. Verify floating in-canvas Health Status Filter bar filters down to critical nodes and resets cleanly
    const canvas = screen.getByTestId('swimlane-graph-canvas');
    expect(within(canvas).getByTestId('graph-status-filter-bar')).toBeTruthy();
    fireEvent.click(screen.getByTestId('status-filter-error'));
    expect(screen.getByTestId('graph-node-grp-ai-vault')).toBeTruthy();
    expect(screen.queryByTestId('graph-node-grp-clients')).toBeNull();
    fireEvent.click(screen.getByTestId('status-filter-all'));
    expect(screen.getByTestId('graph-node-grp-clients')).toBeTruthy();

    // 4. Verify Unified Tools Drawer organizes Modules, Path Trace, and Ops/KPIs cleanly out of the top bar
    expect(screen.queryByTestId('graph-tools-drawer')).toBeNull();
    fireEvent.click(screen.getByTestId('open-tools-menu-btn'));
    expect(screen.getByTestId('graph-tools-drawer')).toBeTruthy();
    expect(screen.getByTestId('all-modules-panel')).toBeTruthy();

    // Switch to Path Trace tab and verify shortest-path computation
    fireEvent.click(screen.getByTestId('tools-tab-path'));
    expect(screen.getByTestId('path-tracer-panel')).toBeTruthy();
    fireEvent.change(screen.getByTestId('path-start-select'), { target: { value: 'grp-clients' } });
    fireEvent.change(screen.getByTestId('path-end-select'), { target: { value: 'grp-ai-vault' } });
    const highlightBanner = screen.getByTestId('graph-highlight-banner');
    expect(highlightBanner.textContent).toMatch(/Path:/i);
    expect(highlightBanner.textContent).toMatch(/hop/i);

    // Switch to Ops & Telemetry tab -> contains KPI ribbon & quick ops
    fireEvent.click(screen.getByTestId('tools-tab-ops'));
    expect(screen.getByTestId('quick-ops-panel')).toBeTruthy();
    expect(screen.getByTestId('graph-kpi-ribbon')).toBeTruthy();

    // 5. Verify Canvas edge label toggle & expand toggle
    fireEvent.click(screen.getByTestId('toggle-edge-labels-btn'));
    fireEvent.click(screen.getByTestId('toggle-canvas-expand-btn'));
    expect(screen.getByTestId('toggle-canvas-expand-btn').getAttribute('aria-pressed')).toBe(
      'true'
    );

    // 6. Verify Blast Radius highlight action from GraphLeafInspector (via right-click quick-inspect)
    fireEvent.contextMenu(screen.getByTestId('graph-node-grp-control-runtime'));
    const blastBtn = screen.getByTestId('inspector-blast-radius-btn');
    fireEvent.click(blastBtn);
    expect(screen.getByTestId('graph-highlight-banner').textContent).toMatch(/Blast Radius/i);
  });

  it('renders Central Radial Hub Overview with Groups + Sub-Groups, supports direct 1-click Sub-Group jump, layout switching, and opens Node Logs Modal from the node overlay Show Logs button', () => {
    const onNavigate = vi.fn();
    render(<AdminMissionControlView onNavigateTab={onNavigate} />);

    // 1. Default Overview layout is Central Radial Hub with central core + outer sub-groups
    expect(screen.getByTestId('swimlane-graph-canvas').getAttribute('data-layout-mode')).toBe(
      'radial'
    );
    expect(screen.getByTestId('radial-central-hub')).toBeTruthy();
    expect(screen.getByTestId('radial-subgroup-l2-provider-keys')).toBeTruthy();

    // 2. Clicking 'Show Logs' directly on a topology node overlay opens NodeLogsModal for that node
    fireEvent.click(screen.getByTestId('node-show-logs-grp-ai-vault'));
    const modal = screen.getByTestId('node-logs-modal');
    expect(within(modal).getByText(/AI Providers & Vault/i)).toBeTruthy();
    expect(within(modal).getByTestId('node-logs-list')).toBeTruthy();
    fireEvent.click(screen.getByTestId('node-logs-modal-close'));
    expect(screen.queryByTestId('node-logs-modal')).toBeNull();

    // 3. Direct 1-click jump from Overview Sub-Group goes straight to Level 3 entities
    fireEvent.click(screen.getByTestId('radial-subgroup-l2-provider-keys'));
    expect(screen.getByTestId('graph-level-badge').textContent).toBe('L3/3');
    expect(screen.getByTestId('graph-node-leaf-prov-openai')).toBeTruthy();

    // 4. 'Show Logs' also works on Swimlane Level-3 leaf nodes
    fireEvent.click(screen.getByTestId('node-show-logs-leaf-prov-openai'));
    expect(
      within(screen.getByTestId('node-logs-modal')).getByRole('heading', { name: /OpenAI/i })
    ).toBeTruthy();
    fireEvent.click(screen.getByTestId('node-logs-modal-close'));

    // 5. Return to Overview and switch cleanly to Swimlane layout
    fireEvent.click(screen.getByTestId('breadcrumb-root'));
    fireEvent.click(screen.getByTestId('layout-mode-swimlane'));
    expect(screen.getByTestId('layout-mode-swimlane').getAttribute('aria-pressed')).toBe('true');
  });

  it('requires confirmation dialog before executing emergency Restart Node and Drain Traffic quick-actions from node overlay', async () => {
    const execSpy = vi.spyOn(controlCenterService, 'executeTopologyAction').mockResolvedValue({
      success: true,
      outcome: 'queued',
      mode: 'queue',
      nodeId: 'grp-control-runtime',
      actionId: 'restart_request',
      message: 'Audited restart request queued',
      event: {
        id: 'ev-1',
        nodeId: 'grp-control-runtime',
        actionId: 'restart_request',
        risk: 'high',
        outcome: 'queued',
        actor: 'admin',
        message: 'Audited restart request queued',
        createdAt: new Date().toISOString(),
      },
    });

    try {
      render(<AdminMissionControlView onNavigateTab={vi.fn()} />);

      // 1. Click Restart Node overlay -> opens confirmation modal, does NOT call API yet
      fireEvent.click(screen.getByTestId('node-restart-grp-control-runtime'));
      const restartDialog = screen.getByTestId('node-maintenance-confirm-modal');
      expect(restartDialog.getAttribute('data-maintenance-action')).toBe('restart');
      expect(execSpy).not.toHaveBeenCalled();

      // Cancel closes modal without executing
      fireEvent.click(screen.getByTestId('cancel-maintenance-btn'));
      expect(screen.queryByTestId('node-maintenance-confirm-modal')).toBeNull();
      expect(execSpy).not.toHaveBeenCalled();

      // 2. Re-open Restart Node and confirm -> executes audited restart_request
      fireEvent.click(screen.getByTestId('node-restart-grp-control-runtime'));
      fireEvent.click(screen.getByTestId('confirm-maintenance-execute-btn'));
      await waitFor(() => {
        expect(execSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            actionId: 'restart_request',
            nodeLabel: 'Control Tower & Services',
          })
        );
      });
      await waitFor(() => {
        expect(screen.queryByTestId('node-maintenance-confirm-modal')).toBeNull();
      });

      // 3. Click Drain Traffic overlay and confirm -> executes audited maintenance_on
      fireEvent.click(screen.getByTestId('node-drain-grp-control-runtime'));
      const drainDialog = screen.getByTestId('node-maintenance-confirm-modal');
      expect(drainDialog.getAttribute('data-maintenance-action')).toBe('drain');
      fireEvent.click(screen.getByTestId('confirm-maintenance-execute-btn'));
      await waitFor(() => {
        expect(execSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            actionId: 'maintenance_on',
            nodeLabel: 'Control Tower & Services',
          })
        );
      });
    } finally {
      execSpy.mockRestore();
    }
  });

  it('formats relative time', () => {
    const now = 1_000_000_000;
    expect(formatRelativeTime(null, now)).toBe('never');
    expect(formatRelativeTime(now - 5_000, now)).toBe('just now');
    expect(formatRelativeTime(now - 120_000, now)).toBe('2m ago');
    expect(formatRelativeTime(now - 3 * 3600_000, now)).toBe('3h ago');
  });
});
