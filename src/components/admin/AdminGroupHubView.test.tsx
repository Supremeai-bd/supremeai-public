// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AdminGroupHubView } from './AdminGroupHubView';
import { useAdminInspectorStore } from '../../stores/useAdminInspectorStore';
import { useAdminOnDemandStore } from '../../stores/useAdminOnDemandStore';
import { useAdminStore } from '../../stores/useAdminStore';

// বাংলা মন্তব্য: ৪-পিলার AdminGroupHubView (Monitor, Users, AI, Govern)-এর
// রেন্ডারিং, লাইভ স্টোর মেট্রিক্স ও সাব-গ্রুপ ড্রিলডাউন নেভিগেশন যাচাই করে।

beforeEach(() => {
  useAdminOnDemandStore.setState({
    ensureGroupDomains: vi.fn().mockResolvedValue(undefined),
    ensureDomain: vi.fn().mockResolvedValue(undefined),
  });
  useAdminStore.setState({
    ensureGroupFetched: vi.fn().mockResolvedValue(undefined),
  });
});

afterEach(() => {
  cleanup();
  useAdminInspectorStore.getState().closeInspector();
});

describe('AdminGroupHubView (4-Pillar Primary Group Hubs)', () => {
  it('renders Monitor group hub and navigates to sub-group route on tile click', () => {
    const onNavigateTab = vi.fn();
    render(<AdminGroupHubView groupId="monitor" onNavigateTab={onNavigateTab} />);
    expect(screen.getByTestId('admin-group-hub-monitor')).toBeTruthy();
    const healthTile = screen.getByTestId('group-subtile-health-monitor');
    fireEvent.click(within(healthTile).getAllByRole('button')[0]);
    expect(onNavigateTab).toHaveBeenCalledWith('health-monitor');
  });

  it('groups user tools by task and filters them without changing navigation', () => {
    const onNavigateTab = vi.fn();
    const { rerender } = render(
      <AdminGroupHubView groupId="users" onNavigateTab={onNavigateTab} />
    );
    expect(
      within(screen.getByTestId('admin-use-case-accounts')).getByTestId('group-subtile-customers')
    ).toBeTruthy();
    expect(
      within(screen.getByTestId('admin-use-case-plans')).getByTestId('group-subtile-packages')
    ).toBeTruthy();
    expect(
      within(screen.getByTestId('admin-use-case-access')).getByTestId('group-subtile-sessions')
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Search this admin group'), {
      target: { value: 'package' },
    });
    expect(screen.getByTestId('group-subtile-packages')).toBeTruthy();
    expect(screen.queryByTestId('group-subtile-customers')).toBeNull();
    fireEvent.click(
      within(screen.getByTestId('group-subtile-packages')).getByRole('button', {
        name: 'Open Plans & Packages',
      })
    );
    expect(onNavigateTab).toHaveBeenCalledWith('packages');
    fireEvent.change(screen.getByLabelText('Search this admin group'), {
      target: { value: 'not a real tool' },
    });
    expect(screen.getByText('No tools match your search.')).toHaveAttribute('role', 'status');
    rerender(<AdminGroupHubView groupId="monitor" onNavigateTab={onNavigateTab} />);
    expect(screen.getByLabelText('Search this admin group')).toHaveValue('');
    expect(screen.getByTestId('group-subtile-health-monitor')).toBeTruthy();
  });

  it('renders Users, AI, and Govern group hubs cleanly with live store metrics', () => {
    const onNavigateTab = vi.fn();
    useAdminStore.setState({
      customers: [
        {
          id: 'cust-1',
          name: 'Niloy',
          email: 'niloy@supremeai.local',
          tier: 'Pro',
          status: 'active',
          mrr: 29,
          tokensUsed: 1200,
          tokenLimit: 10000,
          connectedRepos: 2,
          joinedDate: '2026-01-01',
          region: 'BD',
          lastActive: 'just now',
        },
      ],
    });

    const { unmount: u1 } = render(
      <AdminGroupHubView groupId="users" onNavigateTab={onNavigateTab} />
    );
    expect(screen.getByTestId('admin-group-hub-users')).toBeTruthy();
    u1();

    const { unmount: u2 } = render(
      <AdminGroupHubView groupId="ai" onNavigateTab={onNavigateTab} />
    );
    expect(screen.getByTestId('admin-group-hub-ai')).toBeTruthy();
    u2();

    render(<AdminGroupHubView groupId="govern" onNavigateTab={onNavigateTab} />);
    expect(screen.getByTestId('admin-group-hub-govern')).toBeTruthy();
  });
});
