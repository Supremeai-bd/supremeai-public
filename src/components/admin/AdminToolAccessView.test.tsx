// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AdminToolAccessView } from './AdminToolAccessView';
import { adminToolAccessService } from '../../services/adminToolAccessService';

vi.mock('../../utils/adminWriteError', () => ({
  adminWriteErrorMessage: (_error: unknown, message: string) => message,
}));
vi.mock('../../utils/i18n', () => ({ useI18n: () => ({}) }));
vi.mock('../../services/adminToolAccessService', () => ({
  adminToolAccessService: {
    getOverview: vi.fn(),
    setPolicy: vi.fn(),
    setCapability: vi.fn(),
    deletePolicy: vi.fn(),
    deleteCapability: vi.fn(),
  },
}));
const policy = {
  id: 'policy-1',
  scope_type: 'client',
  scope_value: 'agent-client',
  tool_name: 'github_list_prs',
  effect: 'deny',
  priority: 0,
  updated_at: '2026-12-07T00:00:00Z',
};
const capability = {
  id: 'cap-1',
  pattern_type: 'exact',
  pattern: 'github_list_prs',
  access: 'restricted',
  risk_level: 'R4',
  data_class: 'secret',
  required_scope: 'repo:read',
  approval_required: true,
  priority: 0,
  description: 'পরীক্ষিত scope',
};

async function mount() {
  render(<AdminToolAccessView />);
  await screen.findByRole('button', { name: 'Edit policy github_list_prs' });
}

describe('Tool Access editor', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(adminToolAccessService.getOverview).mockResolvedValue({
      policies: [policy],
      capabilities: [capability],
      tools: [],
      counts: { policies: 1, capabilities: 1, tools: 0 },
    } as never);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('বিদ্যমান policy edit করে priority zero অক্ষত রাখে', async () => {
    await mount();
    fireEvent.click(screen.getByRole('button', { name: 'Edit policy github_list_prs' }));
    fireEvent.change(screen.getByLabelText('Effect'), { target: { value: 'allow' } });
    fireEvent.click(screen.getByRole('button', { name: 'Grant Rule' }));
    await waitFor(() =>
      expect(adminToolAccessService.setPolicy).toHaveBeenCalledWith({
        scopeType: 'client',
        scopeValue: 'agent-client',
        toolName: 'github_list_prs',
        effect: 'allow',
        priority: 0,
      })
    );
  });

  it('capability edit-এ scope/approval/priority/description reset করে না', async () => {
    await mount();
    fireEvent.click(screen.getByRole('button', { name: 'Edit capability github_list_prs' }));
    fireEvent.click(screen.getByRole('button', { name: 'Set' }));
    await waitFor(() =>
      expect(adminToolAccessService.setCapability).toHaveBeenCalledWith({
        patternType: 'exact',
        pattern: 'github_list_prs',
        access: 'restricted',
        riskLevel: 'R4',
        dataClass: 'secret',
        requiredScope: 'repo:read',
        approvalRequired: true,
        priority: 0,
        description: 'পরীক্ষিত scope',
      })
    );
  });

  it('অবৈধ priority নীরবে 100 বানায় না', async () => {
    await mount();
    fireEvent.click(screen.getByRole('button', { name: 'Edit policy github_list_prs' }));
    fireEvent.change(screen.getByLabelText('Priority'), { target: { value: '1junk' } });
    fireEvent.click(screen.getByRole('button', { name: 'Grant Rule' }));
    expect(adminToolAccessService.setPolicy).not.toHaveBeenCalled();
  });

  it('confirmation বাতিল হলে কোনো rule মুছে না', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    await mount();
    for (const button of screen.getAllByRole('button', { name: 'Delete' })) fireEvent.click(button);
    expect(adminToolAccessService.deletePolicy).not.toHaveBeenCalled();
    expect(adminToolAccessService.deleteCapability).not.toHaveBeenCalled();
  });
});
