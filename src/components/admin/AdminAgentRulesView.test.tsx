// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AdminAgentRulesView } from './AdminAgentRulesView';
import { adminAgentRulesService } from '../../services/adminAgentRulesService';
import { useControlCenterStore } from '../../stores/useControlCenterStore';

vi.mock('../../utils/adminWriteError', () => ({
  adminWriteErrorMessage: (_error: unknown, message: string) => message,
}));
vi.mock('../../utils/i18n', () => ({ useI18n: () => ({}) }));
vi.mock('../../services/adminAgentRulesService', () => ({
  adminAgentRulesService: {
    getSummary: vi.fn(),
    listProposals: vi.fn(),
    createProposal: vi.fn(),
    setProposalStatus: vi.fn(),
  },
}));

const summary = {
  ssot: '.github/constitution/rules.yml',
  rules_version: 'v3.1',
  generated: 'AGENTS.md (via ops/ci/generate_agents_md.py; CI drift gate enforces sync)',
  public_sync: 'unified-pipeline → sync_to_public_repo.py auto-PRs AGENTS.md',
  owner_action_queue_issue: 966,
  proposals: { proposed: 1, applied: 2, rejected: 0 },
};

const proposal = {
  proposal_id: 'p-1',
  rule_key: 'memory_retention_days',
  title: 'Raise retention',
  rule_text: 'Retention: 30 days now.',
  status: 'proposed',
  applied_pr: null,
  created_by: 'admin-dashboard:owner',
  created_at: '2026-12-20T00:00:00Z',
};

async function mount() {
  render(<AdminAgentRulesView />);
  await screen.findByText('Raise retention');
}

describe('AdminAgentRulesView (OA-002)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(adminAgentRulesService.getSummary).mockResolvedValue(summary as never);
    vi.mocked(adminAgentRulesService.listProposals).mockResolvedValue([proposal] as never);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    useControlCenterStore.setState({ pendingGate: null, isExecutingGate: false });
  });

  it('renders the SSOT summary and the proposal queue', async () => {
    await mount();
    expect(screen.getByText('.github/constitution/rules.yml')).toBeInTheDocument();
    expect(screen.getByText('issue #966')).toBeInTheDocument();
    expect(screen.getByText('memory_retention_days')).toBeInTheDocument();
    expect(screen.getByText('proposed', { selector: 'span' })).toBeInTheDocument();
    expect(adminAgentRulesService.listProposals).toHaveBeenCalledWith(undefined);
  });

  it('queues a proposal after client-side contract validation', async () => {
    vi.mocked(adminAgentRulesService.createProposal).mockResolvedValue({
      status: 'queued',
      proposal_id: 'p-2',
      content_sha256: 'abc123def456',
    } as never);
    await mount();

    fireEvent.change(screen.getByLabelText('Rule key (snake_case)'), {
      target: { value: 'memory_retention_days' },
    });
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Raise retention' } });
    fireEvent.change(screen.getByLabelText('Rule text (rules.yml entry body)'), {
      target: { value: 'Retention: 30 days now.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Queue Proposal/ }));

    await waitFor(() =>
      expect(adminAgentRulesService.createProposal).toHaveBeenCalledWith({
        rule_key: 'memory_retention_days',
        title: 'Raise retention',
        rule_text: 'Retention: 30 days now.',
      })
    );
    await screen.findByText(/Queued: p-2/);
  });

  it('blocks an invalid rule_key without calling the service', async () => {
    await mount();
    fireEvent.click(screen.getByRole('button', { name: /Queue Proposal/ }));
    await screen.findByText(/rule_key:/);
    expect(adminAgentRulesService.createProposal).not.toHaveBeenCalled();
  });

  it('reloads the list with the selected status filter', async () => {
    await mount();
    fireEvent.click(screen.getByRole('button', { name: 'proposed' }));
    await waitFor(() =>
      expect(adminAgentRulesService.listProposals).toHaveBeenLastCalledWith('proposed')
    );
  });

  it('flips a proposed row to applied with the prompted auto-PR number', async () => {
    vi.spyOn(window, 'prompt').mockReturnValue('42');
    await mount();

    fireEvent.click(screen.getByRole('button', { name: 'Apply Raise retention' }));
    expect(useControlCenterStore.getState().pendingGate?.riskLevel).toBe('high');
    expect(adminAgentRulesService.setProposalStatus).not.toHaveBeenCalled();
    await useControlCenterStore.getState().executeGuardedAction({ dryRun: false });
    await waitFor(() =>
      expect(adminAgentRulesService.setProposalStatus).toHaveBeenCalledWith('p-1', {
        status: 'applied',
        applied_pr: 42,
      })
    );
  });

  it('rejects a proposal when the admin confirms at the gate', async () => {
    await mount();

    fireEvent.click(screen.getByRole('button', { name: 'Reject Raise retention' }));
    expect(useControlCenterStore.getState().pendingGate?.riskLevel).toBe('high');
    await useControlCenterStore.getState().executeGuardedAction({ dryRun: false });
    await waitFor(() =>
      expect(adminAgentRulesService.setProposalStatus).toHaveBeenCalledWith('p-1', {
        status: 'rejected',
        applied_pr: undefined,
      })
    );
  });

  it('does nothing on the dry-run preview (admin does not confirm)', async () => {
    await mount();

    fireEvent.click(screen.getByRole('button', { name: 'Reject Raise retention' }));
    await useControlCenterStore.getState().executeGuardedAction({ dryRun: true });
    expect(adminAgentRulesService.setProposalStatus).not.toHaveBeenCalled();
  });
});
