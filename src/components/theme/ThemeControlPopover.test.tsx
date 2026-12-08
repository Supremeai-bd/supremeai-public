// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ThemeControlPopover } from './ThemeControlPopover';

afterEach(cleanup);

function openPopover() {
  render(<ThemeControlPopover />);
  const trigger = screen.getByRole('button', { name: /Switch theme & live screen backdrop/i });
  trigger.focus(); // ব্রাউজার click trigger-এ focus দেয়; jsdom দেয় না — harness fidelity
  fireEvent.click(trigger);
  const dialog = screen.getByRole('dialog');
  return { trigger, dialog };
}

describe('ThemeControlPopover shared focus-trap contract (#512 P1-37)', () => {
  it('moves focus into the popover when opened', () => {
    const { dialog } = openPopover();
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it('closes on Escape and restores focus to the trigger', () => {
    const { trigger, dialog } = openPopover();
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
