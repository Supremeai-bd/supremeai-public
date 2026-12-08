// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AdminEntityInspectorDrawer } from './AdminEntityInspectorDrawer';
import { useAdminInspectorStore } from '../../stores/useAdminInspectorStore';
import { useAdminOnDemandStore } from '../../stores/useAdminOnDemandStore';
import { adminTeamService } from '../../services/adminTeamService';
import { creditPackageService } from '../../services/creditPackageService';

// বাংলা মন্তব্য: অব্যবহৃত AdminQuickStatsCard-এর পরিবর্তে নতুন অন-ডিমান্ড SWR স্টোর ও
// MCP Model Registry কুইক-স্ট্যাটস ইনস্পেক্টর ড্রয়ারের কার্যকারিতা যাচাই করে।

afterEach(() => {
  cleanup();
  useAdminInspectorStore.getState().closeInspector();
});

describe('AdminEntityInspectorDrawer & useAdminOnDemandStore quick-stats', () => {
  beforeEach(() => {
    useAdminOnDemandStore.setState({
      team: null,
      sessions: null,
      packages: null,
      backups: null,
      alerts: null,
      meta: {
        team: { loading: false, fetchedAt: null, error: null },
        sessions: { loading: false, fetchedAt: null, error: null },
        packages: { loading: false, fetchedAt: null, error: null },
        backups: { loading: false, fetchedAt: null, error: null },
        alerts: { loading: false, fetchedAt: null, error: null },
      },
    });
  });

  it('caches on-demand team and package quick stats within SWR TTL unless forced', async () => {
    const teamSpy = vi.spyOn(adminTeamService, 'list').mockResolvedValue({
      members: [],
      summary: { total: 3, admins: 1, users: 2, invited: 0, suspended: 0 },
    });
    const pkgSpy = vi.spyOn(creditPackageService, 'listAll').mockResolvedValue([]);

    await useAdminOnDemandStore.getState().ensureDomain('team');
    await useAdminOnDemandStore.getState().ensureDomain('team');
    expect(teamSpy).toHaveBeenCalledTimes(1);

    await useAdminOnDemandStore.getState().ensureDomain('team', { force: true });
    expect(teamSpy).toHaveBeenCalledTimes(2);

    await useAdminOnDemandStore.getState().ensureDomain('packages');
    expect(pkgSpy).toHaveBeenCalledTimes(1);

    teamSpy.mockRestore();
    pkgSpy.mockRestore();
  });

  it('opens MCP Model Registry entity quick-stats in slide-out drawer and closes on Escape', () => {
    const onNavigateTab = vi.fn();
    useAdminInspectorStore.getState().openInspector({
      entityType: 'mcp-model',
      id: 'gemini-4-hydrogen',
      title: 'Gemini 4 Hydrogen',
      subtitle: 'google · orchestrator',
      status: 'ok',
      statusLabel: 'Enabled',
      metrics: [
        { label: 'Role', value: 'orchestrator' },
        { label: 'Auth', value: 'oauth_session' },
      ],
      payload: {
        id: '00000000-0000-4000-8000-000000000001',
        modelKey: 'gemini-4-hydrogen',
        authUrl: 'https://gemini.google.com/app',
        enabled: true,
      },
    });

    render(<AdminEntityInspectorDrawer onNavigateTab={onNavigateTab} />);
    expect(screen.getByTestId('admin-entity-inspector-drawer')).toHaveTextContent(
      'Gemini 4 Hydrogen'
    );
    expect(screen.getByTestId('admin-entity-inspector-drawer')).toHaveTextContent('orchestrator');

    fireEvent.keyDown(screen.getByTestId('admin-entity-inspector-drawer'), { key: 'Escape' });
    expect(useAdminInspectorStore.getState().entity).toBeNull();
  });
});
