import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminSidebar } from './AdminSidebar';
import { useAdminHealthStore } from '../../stores/useAdminHealthStore';

// বাংলা মন্তব্য: Dedicated Admin Shell sidebar — registry থেকে সব domain/feature derive হয়,
// Studio sidebar-এর মতো আলাদা navigation list নয়; critical issue badge নিজস্ক থেকে আসে।

describe('AdminSidebar', () => {
  afterEach(() => {
    cleanup();
    useAdminHealthStore.setState({ providers: [] });
  });

  it('renders Command Center, all five domains and Back to Studio from the registry', () => {
    render(
      <AdminSidebar
        isOpen
        onToggleOpen={() => {}}
        activeTab="admin-overview"
        onSelectTab={() => {}}
      />
    );

    expect(screen.getByTestId('admin-sidebar-overview')).toBeTruthy();
    for (const id of ['monitor', 'users', 'ai', 'govern', 'delivery']) {
      expect(screen.getByTestId(`admin-sidebar-${id}`), id).toBeTruthy();
    }
    expect(screen.getByTestId('admin-sidebar-back-to-studio')).toBeTruthy();

    // Domain labels come straight from ADMIN_PRIMARY_GROUPS (single source of truth)
    expect(screen.getByTestId('admin-sidebar-monitor')).toHaveTextContent(
      'Infrastructure & Runtime'
    );
    expect(screen.getByTestId('admin-sidebar-delivery')).toHaveTextContent('Platform & Delivery');
    expect(screen.getByTestId('admin-sidebar-back-to-studio')).toHaveTextContent('Back to Studio');
  });

  it('navigates to domain hubs and expands only the active domain into its feature tabs', () => {
    const onSelect = vi.fn();
    render(
      <AdminSidebar isOpen onToggleOpen={() => {}} activeTab="mcp-tower" onSelectTab={onSelect} />
    );

    // Active domain (monitor) is expanded with its Level-2 features; others stay collapsed.
    expect(screen.getByTestId('admin-sidebar-child-mcp-tower').getAttribute('aria-current')).toBe(
      'page'
    );
    expect(screen.getByTestId('admin-sidebar-child-incidents')).toBeTruthy();
    expect(screen.queryByTestId('admin-sidebar-child-customers')).toBeNull();
    expect(screen.queryByTestId('admin-sidebar-child-github-pipeline')).toBeNull();

    fireEvent.click(screen.getByTestId('admin-sidebar-child-incidents'));
    expect(onSelect).toHaveBeenCalledWith('incidents');

    fireEvent.click(screen.getByTestId('admin-sidebar-delivery'));
    expect(onSelect).toHaveBeenCalledWith('admin-group-delivery');

    fireEvent.click(screen.getByTestId('admin-sidebar-overview'));
    expect(onSelect).toHaveBeenCalledWith('admin-overview');

    fireEvent.click(screen.getByTestId('admin-sidebar-back-to-studio'));
    expect(onSelect).toHaveBeenCalledWith('chat');
  });

  it('shows a critical issue badge on the domain that owns the failing check', () => {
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
        } as never,
      ],
    });

    render(
      <AdminSidebar
        isOpen
        onToggleOpen={() => {}}
        activeTab="admin-overview"
        onSelectTab={() => {}}
      />
    );

    const aiDomain = screen.getByTestId('admin-sidebar-ai');
    expect(within(aiDomain).getByTitle(/critical/)).toBeTruthy();
    // Unrelated domains stay quiet — no false alarms.
    expect(
      within(screen.getByTestId('admin-sidebar-delivery')).queryByTitle(/critical/)
    ).toBeNull();
  });

  it('returns null when closed so the header toggle can re-open it', () => {
    const { container } = render(
      <AdminSidebar
        isOpen={false}
        onToggleOpen={() => {}}
        activeTab="admin-overview"
        onSelectTab={() => {}}
      />
    );
    expect(screen.queryByTestId('admin-sidebar')).toBeNull();
    expect(container.innerHTML).toBe('');
  });
});
