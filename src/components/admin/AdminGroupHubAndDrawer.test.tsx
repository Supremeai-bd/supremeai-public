// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AdminGroupHubView } from './AdminGroupHubView';
import { AdminEntityInspectorDrawer } from './AdminEntityInspectorDrawer';
import { useAdminInspectorStore } from '../../stores/useAdminInspectorStore';
import { useAdminOnDemandStore } from '../../stores/useAdminOnDemandStore';
import { useAdminStore } from '../../stores/useAdminStore';
import { useAdminHealthStore } from '../../stores/useAdminHealthStore';
import { consumeAdminSubView } from '../../config/adminSections';

// বাংলা মন্তব্য: লেভেল ১ গ্রুপ ভিজ্যুয়ালাইজেশন হাব এবং লেভেল ৩ টপোলজি-স্টাইল
// স্লাইড-আউট ইনস্পেক্টর ড্রয়ার (২-স্টেপ কনফার্মেশনসহ) যাচাই করার ইউনিট টেস্ট।

afterEach(() => {
  cleanup();
  useAdminInspectorStore.getState().closeInspector();
  consumeAdminSubView('mcp-tower');
});

beforeEach(() => {
  useAdminOnDemandStore.setState({
    team: {
      members: [
        {
          id: 'tm-1',
          email: 'ops@supremeai.dev',
          name: 'Nadia Ops',
          role: 'admin',
          status: 'active',
          isOwner: false,
          isSelf: false,
          createdAt: '2026-01-01',
          lastSignInAt: '2026-11-28',
          provider: 'google',
        },
      ],
      summary: { total: 4, admins: 2, users: 2, invited: 1, suspended: 0 },
    },
    sessions: {
      users: [],
      summary: { liveSessions: 7, usersOnline: 3, pendingCleanup: 0 },
    },
    packages: [
      {
        id: 'pkg-1',
        kind: 'plan',
        name: 'Pro Plan',
        description: null,
        credits: 1500000,
        priceUsd: 29,
        billingPeriod: 'monthly',
        badge: null,
        sortOrder: 1,
        active: true,
        updatedAt: null,
      },
    ],
    backups: null,
    alerts: null,
    ensureGroupDomains: vi.fn().mockResolvedValue(undefined),
    ensureDomain: vi.fn().mockResolvedValue(undefined),
  });

  useAdminHealthStore.setState({
    lastRefreshedAt: Date.now(),
    providers: [],
    deployments: [],
  });

  useAdminStore.setState({
    customers: [
      {
        id: 'c-1',
        name: 'Tariq Karim',
        email: 'tariq@acme.io',
        tier: 'Pro',
        status: 'active',
        mrr: 49,
        tokensUsed: 120000,
        tokenLimit: 1000000,
        connectedRepos: 3,
        joinedDate: '2026-02-01',
        lastActive: '2m ago',
        region: 'Asia/Dhaka',
      },
    ],
    mcpServices: [],
    gatewayRoutes: [],
    queueJobs: [],
    swarmWorkers: [],
    securityEvents: [],
    blockedIps: [],
    schemaTables: [],
  });
});

describe('AdminGroupHubView & AdminEntityInspectorDrawer', () => {
  it('displays real live on-demand counts for Team, Sessions & Packages (zero proxy data) and opens slide-out drawer on entity click', () => {
    const onNavigate = vi.fn();
    render(
      <>
        <AdminGroupHubView groupId="users" onNavigateTab={onNavigate} />
        <AdminEntityInspectorDrawer onNavigateTab={onNavigate} />
      </>
    );

    expect(screen.getByTestId('admin-group-hub-users')).toBeTruthy();
    // Real live Team RBAC count (4, not proxied customers count 1)
    expect(screen.getByTestId('group-subtile-team-access').textContent).toContain('4');
    expect(screen.getByTestId('group-subtile-sessions').textContent).toContain('7');
    expect(screen.getByTestId('group-subtile-packages').textContent).toContain('1/1');

    // Click live customer entity row → opens Topology-style slide-out drawer
    fireEvent.click(screen.getByTestId('group-entity-row-c-1'));
    const drawer = screen.getByTestId('admin-entity-inspector-drawer');
    expect(drawer.textContent).toContain('Tariq Karim');
    expect(drawer.textContent).toContain('$49/mo');
    // #512 — shared focus trap: backdrop Close-এ initial focus
    expect(document.activeElement).toBe(within(drawer).getByLabelText('Close details drawer'));

    // Destructive Suspend button requires 2-step inline confirmation
    fireEvent.click(within(drawer).getByRole('button', { name: /Suspend/i }));
    expect(screen.getByTestId('inspector-confirm-box')).toBeTruthy();

    // Pressing Escape closes the drawer cleanly (#512: container-scoped trap —
    // focus ড্রয়ারের ভেতরে আটকে থাকে, তাই dialog element-এই dispatch হয়)
    fireEvent.keyDown(drawer, { key: 'Escape' });
    expect(screen.queryByTestId('admin-entity-inspector-drawer')).toBeNull();
  });

  it('preserves MCP Tower 3 sub-views (Mesh, Tools, Model Registry) inside Monitor Group Hub', () => {
    const onNavigate = vi.fn();
    render(<AdminGroupHubView groupId="monitor" onNavigateTab={onNavigate} />);

    expect(screen.getByTestId('group-subview-mcp-tower-mesh')).toBeTruthy();
    expect(screen.getByTestId('group-subview-mcp-tower-tools')).toBeTruthy();
    expect(screen.getByTestId('group-subview-mcp-tower-models')).toBeTruthy();

    fireEvent.click(screen.getByTestId('group-subview-mcp-tower-models'));
    expect(onNavigate).toHaveBeenCalledWith('mcp-tower');
    expect(consumeAdminSubView('mcp-tower')).toBe('models');
  });

  it('renders round-orb radial constellation map & obsidian/cyan minimap on group hubs with interactive orb drill & inspect', () => {
    const onNavigate = vi.fn();
    render(
      <>
        <AdminGroupHubView groupId="users" onNavigateTab={onNavigate} />
        <AdminEntityInspectorDrawer onNavigateTab={onNavigate} />
      </>
    );

    const mapEl = screen.getByTestId('group-radial-map-users');
    const miniEl = screen.getByTestId('group-radial-minimap');
    expect(mapEl.className).toContain('bg-transparent');
    expect(miniEl.className).toContain('bg-transparent');

    // Zoom in then click Zoom Back to restore exact previous zoom level
    const zoomBefore = miniEl.textContent;
    fireEvent.click(within(miniEl).getByLabelText('Zoom in'));
    expect(miniEl.textContent).not.toBe(zoomBefore);
    fireEvent.click(within(miniEl).getByTestId('minimap-zoom-back-btn'));
    expect(miniEl.textContent).toBe(zoomBefore);

    // Clicking a round entity orb opens the slide-out inspector drawer
    fireEvent.click(screen.getByTestId('group-radial-entity-c-1'));
    expect(screen.getByTestId('admin-entity-inspector-drawer').textContent).toContain(
      'Tariq Karim'
    );

    // Clicking a round sub-group orb navigates directly to that sub-tab
    fireEvent.click(screen.getByTestId('group-radial-subnode-team-access'));
    expect(onNavigate).toHaveBeenCalledWith('team-access');
  });
});
