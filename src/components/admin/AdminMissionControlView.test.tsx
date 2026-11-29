import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AdminMissionControlView, formatRelativeTime } from './AdminMissionControlView';
import { AdminSectionTabs } from './AdminSectionTabs';
import { useAdminHealthStore } from '../../stores/useAdminHealthStore';
import { useAdminStore } from '../../stores/useAdminStore';
import { usePlatformStore } from '../../stores/usePlatformStore';
import { useAdminInspectorStore } from '../../stores/useAdminInspectorStore';
import { OPEN_COMMAND_PALETTE_EVENT } from '../../utils/commandPalette';

afterEach(() => {
  cleanup();
  useAdminInspectorStore.getState().closeInspector();
});

beforeEach(() => {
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
    lastRefreshedAt: Date.now(),
    isRefreshing: false,
    // never hit the network from tests
    refreshAll: vi.fn().mockResolvedValue(undefined),
  });
  useAdminStore.setState({ mcpServices: [], customers: [], queueJobs: [], swarmWorkers: [] });
  usePlatformStore.setState((s) => ({ config: { ...s.config, maintenanceMode: false } }));
});

describe('AdminMissionControlView (Level 0 Single-Screen Cockpit)', () => {
  it('renders single Project Telemetry Atlas, critical status, Attention Strip, and 4 clickable Primary Group cards', () => {
    const onNavigate = vi.fn();
    render(<AdminMissionControlView onNavigateTab={onNavigate} />);

    expect(screen.getByTestId('project-telemetry-atlas')).toBeTruthy();
    expect(screen.getByTestId('admin-overall-status').getAttribute('data-status')).toBe('critical');
    expect(screen.getByTestId('overview-group-card-ai').getAttribute('data-status')).toBe('critical');

    // Attention Strip: direct fix navigation
    const list = screen.getByTestId('admin-issue-list');
    const row = within(list).getByText('OpenAI key is failing').closest('li')!;
    fireEvent.click(within(row).getByRole('button', { name: /fix key/i }));
    expect(onNavigate).toHaveBeenCalledWith('provider-keys');

    // Clicking an issue title opens the slide-out Inspector Drawer
    fireEvent.click(within(row).getByText('OpenAI key is failing'));
    expect(useAdminInspectorStore.getState().entity?.title).toBe('OpenAI key is failing');

    // Level 0 → Level 1 Full-Page Group Hub navigation
    fireEvent.click(screen.getByTestId('overview-group-card-users'));
    expect(onNavigate).toHaveBeenCalledWith('admin-group-users');

    fireEvent.click(screen.getByTestId('overview-group-card-monitor'));
    expect(onNavigate).toHaveBeenCalledWith('admin-group-monitor');

    fireEvent.click(screen.getByTestId('overview-group-card-govern'));
    expect(onNavigate).toHaveBeenCalledWith('admin-group-govern');
  });

  it('renders unified 52px header with 4-group switcher, slim Level-2 sibling tabs, and global Ctrl+K trigger', () => {
    const onSelect = vi.fn();
    const paletteSpy = vi.fn();
    window.addEventListener(OPEN_COMMAND_PALETTE_EVENT, paletteSpy);

    render(<AdminSectionTabs activeTab="llm-gateway" onSelectTab={onSelect} />);

    const aiNav = screen.getByTestId('admin-group-nav-ai');
    expect(aiNav.getAttribute('aria-current')).toBe('page');
    expect(within(aiNav).getByTitle(/critical/)).toBeTruthy();

    fireEvent.click(screen.getByTestId('admin-group-nav-govern'));
    expect(onSelect).toHaveBeenCalledWith('admin-group-govern');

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

  it('navigates to respective Level-2 views when clicking the bottom telemetry tiles', () => {
    const onNavigate = vi.fn();
    render(<AdminMissionControlView onNavigateTab={onNavigate} />);

    expect(screen.getByTestId('mission-control-recharts-grid')).toBeTruthy();

    fireEvent.click(screen.getByTestId('kpi-card-dau'));
    expect(onNavigate).toHaveBeenCalledWith('customers');

    fireEvent.click(screen.getByTestId('kpi-card-api-requests'));
    expect(onNavigate).toHaveBeenCalledWith('llm-gateway');

    fireEvent.click(screen.getByTestId('kpi-card-swarm-activity'));
    expect(onNavigate).toHaveBeenCalledWith('agent-swarm');
  });

  it('formats relative time', () => {
    const now = 1_000_000_000;
    expect(formatRelativeTime(null, now)).toBe('never');
    expect(formatRelativeTime(now - 5_000, now)).toBe('just now');
    expect(formatRelativeTime(now - 120_000, now)).toBe('2m ago');
    expect(formatRelativeTime(now - 3 * 3600_000, now)).toBe('3h ago');
  });
});
