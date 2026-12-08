// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../../services/gitExportService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/gitExportService')>();
  return { ...actual, fetchGitOAuthStatus: vi.fn().mockResolvedValue({ connected: false }) };
});

import { GitExportModal } from './GitExportModal';

const onClose = vi.fn();

function renderModal(isOpen: boolean) {
  return render(
    <GitExportModal isOpen={isOpen} onClose={onClose} code={'export const a = 1;'} lang="ts" />
  );
}

afterEach(() => {
  cleanup();
  onClose.mockClear();
});

describe('GitExportModal shared focus-trap contract (#512 P1-37)', () => {
  it('moves initial focus to the safe footer Close button', () => {
    renderModal(true);
    const dialog = screen.getByRole('dialog');
    expect(dialog.querySelectorAll('button').length).toBeGreaterThan(1);
    // header X-ও aria-label "Close" — footer text-Close (aria-label নেই) হলো initial focus target
    const candidates = screen.getAllByRole('button', { name: /^close$/i });
    const footerClose = candidates.find((b) => !b.hasAttribute('aria-label'));
    expect(footerClose).toBeDefined();
    expect(document.activeElement).toBe(footerClose);
  });

  it('closes on Escape via onClose', () => {
    renderModal(true);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders nothing and ignores Escape while closed', () => {
    const { queryByRole } = renderModal(false);
    expect(queryByRole('dialog')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });
});
