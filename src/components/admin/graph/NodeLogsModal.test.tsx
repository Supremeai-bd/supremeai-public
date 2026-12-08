// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NodeLogsModal } from './NodeLogsModal';
import type { NodeLogsModalTarget } from './NodeLogsModal';

const node: NodeLogsModalTarget = {
  id: 'node-7',
  title: 'render-edge-07',
  subtitle: 'ap-south-1',
  status: 'healthy',
  statusText: 'HEALTHY',
  logs: [],
};

afterEach(cleanup);

describe('NodeLogsModal shared focus-trap contract (#512 P1-37)', () => {
  it('exposes dialog semantics and focuses the safe Close button', () => {
    render(<NodeLogsModal node={node} onClose={vi.fn()} />);
    const dialog = screen.getByTestId('node-logs-modal');
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBe('node-logs-modal-title');
    expect(document.activeElement).toBe(screen.getByTestId('node-logs-modal-close'));
  });

  it('closes on Escape (container-scoped, not window)', () => {
    const onClose = vi.fn();
    render(<NodeLogsModal node={node} onClose={onClose} />);
    fireEvent.keyDown(screen.getByTestId('node-logs-modal'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders nothing when node is null', () => {
    render(<NodeLogsModal node={null} onClose={vi.fn()} />);
    expect(screen.queryByTestId('node-logs-modal')).toBeNull();
  });
});
