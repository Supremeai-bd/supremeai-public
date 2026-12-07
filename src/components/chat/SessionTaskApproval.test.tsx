import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SessionTaskApproval } from './SessionTaskApproval';
import type { PendingTaskApproval } from '../../shared/agentTypes';

const approval: PendingTaskApproval = {
  id: 'approval',
  sessionId: 'source',
  originalPrompt: 'Do something',
  summary: 'Confirm',
  language: 'en',
  steps: [],
  actions: [],
  draftAnswer: '',
};

describe('SessionTaskApproval', () => {
  afterEach(cleanup);
  it('requires returning to the source chat before showing approval controls', () => {
    const select = vi.fn();
    const approve = vi.fn();
    const { rerender } = render(
      <SessionTaskApproval
        approval={approval}
        sourceSessionExists
        activeSessionId="other"
        onSelectSession={select}
        onApprove={approve}
        onSkip={vi.fn()}
        onCancel={vi.fn()}
      />
    );
    expect(screen.queryByTestId('task-approval-approve-btn')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Go to that chat' }));
    expect(select).toHaveBeenCalledWith('source');
    rerender(
      <SessionTaskApproval
        approval={approval}
        sourceSessionExists
        activeSessionId="source"
        onSelectSession={select}
        onApprove={approve}
        onSkip={vi.fn()}
        onCancel={vi.fn()}
      />
    );
    fireEvent.click(screen.getByTestId('task-approval-approve-btn'));
    expect(approve).toHaveBeenCalledOnce();
  });
  it('allows discarding an approval if its source chat was deleted', () => {
    const cancel = vi.fn();
    render(
      <SessionTaskApproval
        approval={approval}
        activeSessionId="other"
        sourceSessionExists={false}
        onSelectSession={vi.fn()}
        onApprove={vi.fn()}
        onSkip={vi.fn()}
        onCancel={cancel}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Discard pending action' }));
    expect(cancel).toHaveBeenCalledOnce();
    expect(screen.queryByTestId('task-approval-approve-btn')).toBeNull();
  });
  it('keeps legacy approvals without a session id accessible', () => {
    render(
      <SessionTaskApproval
        approval={{ ...approval, sessionId: undefined }}
        sourceSessionExists
        activeSessionId="other"
        onSelectSession={vi.fn()}
        onApprove={vi.fn()}
        onSkip={vi.fn()}
        onCancel={vi.fn()}
      />
    );
    expect(screen.getByTestId('task-approval-approve-btn')).toBeInTheDocument();
  });
});
