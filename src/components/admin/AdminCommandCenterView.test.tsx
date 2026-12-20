import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminCommandCenterView } from './AdminCommandCenterView';
import { useAdminHealthStore } from '../../stores/useAdminHealthStore';
import { useAdminStore } from '../../stores/useAdminStore';

// বাংলা মন্তব্য: Command Center হলো action-first landing — attention queue আগে, topology
// পরে। ডেটা না থাকলে সৎ "awaiting" অবস্থা দেখায়; কোনো issue না থাকলে মিথ্যা critical তৈরি হয় না।

const healthyProvider = {
  id: 'gemini',
  provider: 'gemini',
  displayName: 'Gemini',
  maskedKey: '***',
  status: 'healthy',
  latencyMs: 120,
  priority: 1,
  lastChecked: new Date().toISOString(),
  rateLimitTpm: '',
} as never;

const unhealthyProvider = {
  ...healthyProvider,
  id: 'openai',
  provider: 'openai',
  displayName: 'OpenAI',
  status: 'unhealthy',
  latencyMs: 0,
} as never;

const seedBaseState = () => {
  useAdminHealthStore.setState({
    providers: null,
    vault: null,
    connections: null,
    deployments: null,
    lastRefreshedAt: null,
    isRefreshing: false,
    refreshAll: vi.fn().mockResolvedValue(undefined),
  });
  useAdminStore.setState({
    mcpServices: [],
    customers: [],
    queueJobs: [],
    swarmWorkers: [],
    gatewayRoutes: [],
    securityEvents: [],
    schemaTables: [],
    blockedIps: [],
    auditRecords: [],
  });
};

describe('AdminCommandCenterView', () => {
  afterEach(() => {
    cleanup();
    seedBaseState();
  });

  it('renders the four command zones: health, attention, operations and activity', () => {
    seedBaseState();
    render(<AdminCommandCenterView onNavigateTab={() => {}} />);

    expect(screen.getByTestId('admin-command-center')).toBeTruthy();
    expect(screen.getByText('System Command')).toBeTruthy();
    expect(screen.getByTestId('cc-live-status')).toBeTruthy();
    // Parity contract (#582): the view must state where its data came from
    expect(screen.getByTestId('data-source-badge')).toBeTruthy();
    expect(screen.getByTestId('cc-kpi-services')).toBeTruthy();
    expect(screen.getByTestId('cc-kpi-pending')).toBeTruthy();
    expect(screen.getByTestId('cc-kpi-workers')).toBeTruthy();
    expect(screen.getByTestId('cc-kpi-release')).toBeTruthy();
    expect(screen.getByTestId('cc-attention')).toBeTruthy();
    expect(screen.getByTestId('cc-operations')).toBeTruthy();
    expect(screen.getByTestId('cc-activity')).toBeTruthy();
    // Operations covers every management domain area from the summary
    expect(screen.getByTestId('cc-area-services')).toBeTruthy();
    expect(screen.getByTestId('cc-area-security')).toBeTruthy();
    expect(screen.getByTestId('cc-area-deploy')).toBeTruthy();
    // Quick jumps to all five domains + overview stay one click away
    expect(screen.getByTestId('cc-open-cockpit')).toBeTruthy();
    expect(screen.getByTestId('cc-open-logs')).toBeTruthy();
  });

  it('surfaces failing checks in Needs Your Attention and jumps straight to the fix tab', () => {
    seedBaseState();
    useAdminHealthStore.setState({ providers: [unhealthyProvider] });
    const onNavigate = vi.fn();
    render(<AdminCommandCenterView onNavigateTab={onNavigate} />);

    const items = screen.getAllByTestId('cc-attention-item');
    expect(items.length).toBeGreaterThan(0);
    // Critical rows sort first
    expect(items[0].getAttribute('data-severity')).toBe('critical');
    expect(items[0].textContent).toMatch(/OpenAI|provider/i);

    const jump = items[0].querySelector('button')!;
    fireEvent.click(jump);
    expect(onNavigate).toHaveBeenCalledWith('provider-keys');

    // Pending-actions KPI reflects the same queue
    expect(screen.getByTestId('cc-kpi-pending').textContent).toMatch(/[1-9]/);
  });

  it('shows an honest all-clear state when live checks report no open issues', () => {
    seedBaseState();
    useAdminHealthStore.setState({ providers: [healthyProvider] });
    render(<AdminCommandCenterView onNavigateTab={() => {}} />);

    expect(screen.getByTestId('cc-attention-empty')).toBeTruthy();
    expect(screen.getByTestId('cc-attention-empty').textContent).toMatch(/All clear/i);
    expect(screen.queryByTestId('cc-attention-item')).toBeNull();
  });

  it('keeps the Topology Cockpit one click away and returns to the command view', async () => {
    seedBaseState();
    useAdminHealthStore.setState({
      providers: [healthyProvider],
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
        { id: 'supabase', label: 'Supabase', status: 'connected', detail: 'OK', missingEnv: [] },
      ],
      lastRefreshedAt: Date.now(),
    });
    const onNavigate = vi.fn();
    render(<AdminCommandCenterView onNavigateTab={onNavigate} />);

    fireEvent.click(screen.getByTestId('cc-open-cockpit'));
    // Mission Control mounts lazily inside the cockpit slot
    await waitFor(() => expect(screen.getByTestId('cc-back-to-command')).toBeTruthy(), {
      timeout: 5000,
    });
    expect(screen.queryByTestId('admin-command-center')).toBeNull();

    fireEvent.click(screen.getByTestId('cc-back-to-command'));
    await waitFor(() => expect(screen.getByTestId('admin-command-center')).toBeTruthy());
    expect(screen.queryByTestId('cc-back-to-command')).toBeNull();
  });
});
