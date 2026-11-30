// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AdminIncidentsView } from './AdminIncidentsView';
import { adminIncidentService } from '../../services/adminIncidentService';
import type { AdminIncident } from '../../types/incidents';
import { useControlCenterStore } from '../../stores/useControlCenterStore';

const NOW = new Date().toISOString();

function makeIncident(overrides: Partial<AdminIncident> = {}): AdminIncident {
  return {
    id: 'inc_1',
    title: 'MCP Tower elevated 502 latency',
    description: 'Health probes timing out on primary node',
    status: 'open',
    severity: 'critical',
    service: 'mcp-tower',
    assignee: 'nadia-oncall',
    sourceAlertId: null,
    createdAt: NOW,
    updatedAt: NOW,
    acknowledgedAt: null,
    acknowledgedBy: null,
    mitigatedAt: null,
    mitigatedBy: null,
    resolvedAt: null,
    resolvedBy: null,
    resolutionNotes: null,
    timeline: [
      {
        id: 'tl_1',
        at: NOW,
        actor: 'admin@supremeai.dev',
        action: 'created',
        toStatus: 'open',
        note: 'Health probes timing out on primary node',
      },
    ],
    ...overrides,
  };
}

afterEach(cleanup);
beforeEach(() => {
  vi.restoreAllMocks();
  useControlCenterStore.setState({ pendingGate: null, isExecutingGate: false });
});

describe('AdminIncidentsView', () => {
  it('renders empty state when no incidents exist and opens a new incident', async () => {
    vi.spyOn(adminIncidentService, 'list').mockResolvedValue({
      incidents: [],
      source: 'live',
      lastUpdatedMs: Date.now(),
    });
    const created = makeIncident({ id: 'inc_new', title: 'Gateway timeout spike', severity: 'high' });
    const createSpy = vi.spyOn(adminIncidentService, 'create').mockResolvedValue({
      incident: created,
      source: 'live',
    });

    render(<AdminIncidentsView />);

    expect(await screen.findByTestId('incidents-empty-state')).toHaveTextContent(
      'No incidents logged'
    );

    fireEvent.click(screen.getByTestId('open-incident-btn'));
    fireEvent.change(screen.getByLabelText('Incident Title'), {
      target: { value: 'Gateway timeout spike' },
    });
    fireEvent.change(screen.getByLabelText('Affected Service'), {
      target: { value: 'llm-gateway' },
    });
    fireEvent.change(screen.getByLabelText('Severity'), {
      target: { value: 'high' },
    });
    fireEvent.change(screen.getByLabelText('Impact & Initial Triage Notes'), {
      target: { value: '12% upstream timeout rate' },
    });
    fireEvent.submit(screen.getByTestId('create-incident-form'));

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith({
        title: 'Gateway timeout spike',
        service: 'llm-gateway',
        severity: 'high',
        assignee: null,
        description: '12% upstream timeout rate',
        sourceAlertId: null,
      });
    });

    const row = await screen.findByTestId('incident-row-inc_new');
    expect(within(row).getByTestId('severity-badge-high')).toHaveTextContent('High');
    expect(within(row).getByTestId('status-badge-open')).toHaveTextContent('Open');
  });

  it('tracks full lifecycle Open -> Acknowledged -> Mitigated -> Resolved -> Reopen', async () => {
    const initial = makeIncident();
    vi.spyOn(adminIncidentService, 'list').mockResolvedValue({
      incidents: [initial],
      source: 'live',
      lastUpdatedMs: Date.now(),
    });

    const updateSpy = vi
      .spyOn(adminIncidentService, 'update')
      .mockImplementation(async (_id, patch) => {
        const nextStatus = patch.status ?? initial.status;
        return {
          incident: {
            ...initial,
            status: nextStatus,
            acknowledgedAt: nextStatus !== 'open' ? NOW : null,
            mitigatedAt:
              nextStatus === 'mitigated' || nextStatus === 'resolved' ? NOW : null,
            resolvedAt: nextStatus === 'resolved' ? NOW : null,
            timeline: [
              {
                id: `tl_${nextStatus}`,
                at: NOW,
                actor: 'admin',
                action: 'status_changed',
                fromStatus: initial.status,
                toStatus: nextStatus,
              },
              ...initial.timeline,
            ],
          },
          source: 'live',
        };
      });

    render(<AdminIncidentsView />);
    const detail = await screen.findByTestId('incident-detail-panel');
    expect(within(detail).getByTestId('severity-badge-critical')).toHaveTextContent('Critical');
    expect(within(detail).getByTestId('status-badge-open')).toHaveTextContent('Open');

    // 1. Open -> Acknowledged
    fireEvent.click(screen.getByTestId('transition-acknowledged-btn'));
    await waitFor(() =>
      expect(updateSpy).toHaveBeenCalledWith('inc_1', {
        status: 'acknowledged',
        note: undefined,
      })
    );
    expect(within(detail).getByTestId('status-badge-acknowledged')).toHaveTextContent(
      'Acknowledged'
    );

    // 2. Acknowledged -> Mitigated
    fireEvent.click(screen.getByTestId('transition-mitigated-btn'));
    await waitFor(() =>
      expect(updateSpy).toHaveBeenCalledWith('inc_1', {
        status: 'mitigated',
        note: undefined,
      })
    );
    expect(within(detail).getByTestId('status-badge-mitigated')).toHaveTextContent('Mitigated');

    // 3. Mitigated -> Resolved
    fireEvent.click(screen.getByTestId('transition-resolved-btn'));
    await waitFor(() =>
      expect(updateSpy).toHaveBeenCalledWith('inc_1', {
        status: 'resolved',
        note: undefined,
      })
    );
    expect(within(detail).getByTestId('status-badge-resolved')).toHaveTextContent('Resolved');

    // 4. Reopen
    fireEvent.click(screen.getByTestId('transition-open-btn'));
    await waitFor(() =>
      expect(updateSpy).toHaveBeenCalledWith('inc_1', {
        status: 'open',
        note: undefined,
      })
    );
    expect(within(detail).getByTestId('status-badge-open')).toHaveTextContent('Open');
  });

  it('filters by lifecycle status, severity badge tier, and search query', async () => {
    const list: AdminIncident[] = [
      makeIncident({ id: 'i1', title: 'Core API Down', status: 'open', severity: 'critical', service: 'core-api' }),
      makeIncident({ id: 'i2', title: 'Slow cache reads', status: 'mitigated', severity: 'medium', service: 'redis' }),
      makeIncident({ id: 'i3', title: 'Old DNS blip', status: 'resolved', severity: 'low', service: 'cloudflare' }),
    ];
    vi.spyOn(adminIncidentService, 'list').mockResolvedValue({
      incidents: list,
      source: 'live',
      lastUpdatedMs: Date.now(),
    });

    render(<AdminIncidentsView />);
    await screen.findByTestId('incident-row-i1');

    expect(screen.getByTestId('incident-kpi-open')).toHaveTextContent('1');
    expect(screen.getByTestId('incident-kpi-mitigated')).toHaveTextContent('1');
    expect(screen.getByTestId('incident-kpi-resolved')).toHaveTextContent('1');

    // Filter by Mitigated status
    fireEvent.click(screen.getByTestId('filter-status-mitigated'));
    expect(screen.queryByTestId('incident-row-i1')).toBeNull();
    expect(screen.getByTestId('incident-row-i2')).toBeTruthy();

    // Reset status, filter by Low severity
    fireEvent.click(screen.getByTestId('filter-status-all'));
    fireEvent.click(screen.getByTestId('filter-severity-low'));
    expect(screen.queryByTestId('incident-row-i1')).toBeNull();
    expect(screen.getByTestId('incident-row-i3')).toBeTruthy();

    // Reset severity, search by service
    fireEvent.click(screen.getByTestId('filter-severity-all'));
    fireEvent.change(screen.getByTestId('incident-search-input'), {
      target: { value: 'core-api' },
    });
    expect(screen.getByTestId('incident-row-i1')).toBeTruthy();
    expect(screen.queryByTestId('incident-row-i2')).toBeNull();
  });

  it('updates severity, posts timeline notes, and deletes through safety gate', async () => {
    const inc = makeIncident();
    vi.spyOn(adminIncidentService, 'list').mockResolvedValue({
      incidents: [inc],
      source: 'live',
      lastUpdatedMs: Date.now(),
    });
    const updateSpy = vi.spyOn(adminIncidentService, 'update').mockResolvedValue({
      incident: { ...inc, severity: 'high' },
      source: 'live',
    });
    const removeSpy = vi.spyOn(adminIncidentService, 'remove').mockResolvedValue();

    render(<AdminIncidentsView />);
    await screen.findByTestId('incident-detail-panel');

    fireEvent.change(screen.getByTestId('detail-severity-select'), {
      target: { value: 'high' },
    });
    await waitFor(() =>
      expect(updateSpy).toHaveBeenCalledWith('inc_1', { severity: 'high' })
    );

    fireEvent.change(screen.getByTestId('incident-note-input'), {
      target: { value: 'Failover traffic routed to backup node' },
    });
    fireEvent.click(screen.getByTestId('add-incident-note-btn'));
    await waitFor(() =>
      expect(updateSpy).toHaveBeenCalledWith('inc_1', {
        note: 'Failover traffic routed to backup node',
        assignee: 'nadia-oncall',
      })
    );

    fireEvent.click(screen.getByTestId('delete-incident-btn'));
    expect(removeSpy).not.toHaveBeenCalled();
    await useControlCenterStore.getState().pendingGate!.onExecute({ dryRun: false } as never);
    expect(removeSpy).toHaveBeenCalledWith('inc_1');
  });

  it('displays error alert when incident fetch fails', async () => {
    vi.spyOn(adminIncidentService, 'list').mockRejectedValue(new Error('Incident store offline'));
    render(<AdminIncidentsView />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Incident store offline');
  });

  it('renders severity bar chart grouped by Critical, High, Medium, Low and filters on click', async () => {
    const list: AdminIncident[] = [
      makeIncident({ id: 'c1', title: 'Primary DB Outage', severity: 'critical', status: 'open' }),
      makeIncident({ id: 'c2', title: 'Auth Edge 503', severity: 'critical', status: 'acknowledged' }),
      makeIncident({ id: 'h1', title: 'High LLM Latency', severity: 'high', status: 'open' }),
      makeIncident({ id: 'm1', title: 'Cache Eviction Spike', severity: 'medium', status: 'mitigated' }),
      makeIncident({ id: 'l1', title: 'Minor Webhook Retry', severity: 'low', status: 'resolved' }),
    ];
    vi.spyOn(adminIncidentService, 'list').mockResolvedValue({
      incidents: list,
      source: 'live',
      lastUpdatedMs: Date.now(),
    });

    render(<AdminIncidentsView />);
    const chartSection = await screen.findByTestId('incidents-severity-chart');
    expect(chartSection).toHaveTextContent('Incidents by Severity');

    expect(within(chartSection).getByTestId('severity-chart-chip-critical')).toHaveTextContent('Critical2');
    expect(within(chartSection).getByTestId('severity-chart-chip-high')).toHaveTextContent('High1');
    expect(within(chartSection).getByTestId('severity-chart-chip-medium')).toHaveTextContent('Medium1');
    expect(within(chartSection).getByTestId('severity-chart-chip-low')).toHaveTextContent('Low1');

    // Interactive click on High severity chip filters the queue
    fireEvent.click(screen.getByTestId('severity-chart-chip-high'));
    expect(screen.getByTestId('incident-row-h1')).toBeTruthy();
    expect(screen.queryByTestId('incident-row-c1')).toBeNull();

    // Clicking Clear resets severity filter
    fireEvent.click(screen.getByTestId('severity-chart-clear'));
    expect(screen.getByTestId('incident-row-c1')).toBeTruthy();
  });
});
