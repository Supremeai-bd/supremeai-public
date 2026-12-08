// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ExternalShareBridgeModal } from './ExternalShareBridgeModal';

function openShare(text = 'ship the quarterly report draft', title = 'Q4 notes') {
  act(() => {
    window.dispatchEvent(new CustomEvent('supremeai-external-share', { detail: { text, title } }));
  });
}

afterEach(cleanup);

describe('ExternalShareBridgeModal dialog contract (#512 P1-37)', () => {
  it('renders role=dialog with accessible name once a share arrives', async () => {
    render(
      <ExternalShareBridgeModal isGuest={false} onSendToChat={vi.fn()} onSelectTab={vi.fn()} />
    );
    openShare();
    const dialog = await screen.findByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBe('external-share-bridge-title');
    expect(screen.getByText('Shared to SupremeAI Studio')).toBeTruthy();
  });

  it('focuses the safe Close button initially', async () => {
    render(
      <ExternalShareBridgeModal isGuest={false} onSendToChat={vi.fn()} onSelectTab={vi.fn()} />
    );
    openShare();
    await screen.findByRole('dialog');
    expect(document.activeElement).toBe(screen.getByLabelText('Close'));
  });

  it('closes on Escape', async () => {
    render(
      <ExternalShareBridgeModal isGuest={false} onSendToChat={vi.fn()} onSelectTab={vi.fn()} />
    );
    openShare();
    const dialog = await screen.findByRole('dialog');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
