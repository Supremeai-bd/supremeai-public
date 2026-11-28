import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AdminMissionControlView, formatRelativeTime } from './AdminMissionControlView';
import { AdminSectionTabs } from './AdminSectionTabs';
import { useAdminHealthStore } from '../../stores/useAdminHealthStore';
import { useAdminStore } from '../../stores/useAdminStore';
import { usePlatformStore } from '../../stores/usePlatformStore';
import { consumeAdminSubView } from '../../config/adminSections';

afterEach(() => cleanup());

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

describe('AdminMissionControlView', () => {
  it('shows whole-project visual atlas, critical status, and navigates directly to fix & sub-tabs', () => {
    const onNavigate = vi.fn();
    render(<AdminMissionControlView onNavigateTab={onNavigate} />);

    expect(screen.getByTestId('admin-overall-status').getAttribute('data-status')).toBe('critical');
    expect(screen.getByTestId('admin-area-ai').getAttribute('data-status')).toBe('critical');
    expect(screen.getByTestId('whole-project-visual-map')).toBeTruthy();

    const list = screen.getByTestId('admin-issue-list');
    const row = within(list).getByText('OpenAI key is failing').closest('li')!;
    fireEvent.click(within(row).getByRole('button', { name: /fix key/i }));
    expect(onNavigate).toHaveBeenCalledWith('provider-keys');

    // Command Wall: an area visualization tile drills down in place (L2); full page is one click further.
    fireEvent.click(screen.getByTestId('admin-area-users'));
    expect(onNavigate).not.toHaveBeenCalledWith('customers');
    const panel = screen.getByTestId('wall-area-panel');
    fireEvent.click(within(panel).getByRole('button', { name: /open users/i }));
    expect(onNavigate).toHaveBeenCalledWith('customers');
  });

  it('provides sidebar-free section ribbon and clickable visual sub-tab cards', () => {
    const onSelect = vi.fn();
    render(<AdminSectionTabs activeTab="llm-gateway" onSelectTab={onSelect} />);

    const aiNav = screen.getByTestId('admin-nav-ai');
    expect(aiNav.getAttribute('aria-current')).toBe('page');
    expect(within(aiNav).getByTitle(/critical/)).toBeTruthy();

    fireEvent.click(screen.getByTestId('admin-nav-deploy'));
    expect(onSelect).toHaveBeenCalledWith('github-pipeline');

    expect(
      screen.getByRole('tab', { name: /Routing & Pricing/i }).getAttribute('aria-selected')
    ).toBe('true');
    fireEvent.click(screen.getByRole('tab', { name: /Provider Keys/i }));
    expect(onSelect).toHaveBeenCalledWith('provider-keys');
  });

  it('navigates to respective sub-views when clicking the Recharts metric cards', () => {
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

  it('supports 4-level Overview drill-down (Group -> Sub-Group -> Detailed View -> Data List) and Level-4 subview jumps', () => {
    const onNavigate = vi.fn();
    render(<AdminMissionControlView onNavigateTab={onNavigate} />);

    expect(screen.getByTestId('overview-drilldown-explorer')).toBeTruthy();
    expect(screen.getByTestId('overview-domain-comparison-chart')).toBeTruthy();

    // Level 1 (Group) -> Level 2 (Sub-Group) -> Level 3 (Detailed View) -> Level 4 (End Data List)
    fireEvent.click(screen.getByTestId('drill-group-protect'));
    fireEvent.click(screen.getByTestId('drill-section-deploy'));
    fireEvent.click(screen.getByTestId('drill-tab-github-pipeline'));
    expect(screen.getByTestId('overview-drilldown-data-list')).toBeTruthy();

    fireEvent.click(screen.getByTestId('drill-open-full-page'));
    expect(onNavigate).toHaveBeenCalledWith('github-pipeline');

    // Direct Level-4 subview launch from Overview drill-down
    fireEvent.click(screen.getByTestId('drill-group-manage'));
    fireEvent.click(screen.getByTestId('drill-section-ai'));
    fireEvent.click(screen.getByTestId('drill-subview-provider-keys-infisical'));
    expect(onNavigate).toHaveBeenCalledWith('provider-keys');
    expect(consumeAdminSubView('provider-keys')).toBe('infisical');
  });

  it('formats relative time', () => {
    const now = 1_000_000_000;
    expect(formatRelativeTime(null, now)).toBe('never');
    expect(formatRelativeTime(now - 5_000, now)).toBe('just now');
    expect(formatRelativeTime(now - 120_000, now)).toBe('2m ago');
    expect(formatRelativeTime(now - 3 * 3600_000, now)).toBe('3h ago');
  });
});
