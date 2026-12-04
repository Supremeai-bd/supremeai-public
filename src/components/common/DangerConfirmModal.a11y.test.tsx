import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { DangerConfirmModal, type DangerConfirmState } from './DangerConfirmModal';

// বাংলা মন্তব্য (#512 P1): dialog semantics, initial focus, Tab containment, Escape ও
// focus restore — keyboard/screen-reader ব্যবহারকারীর জন্য চুক্তি-টেস্ট।
const STATE: DangerConfirmState = {
  action: 'delete_session',
  title: 'Delete this conversation?',
  description: 'This cannot be undone.',
  confirmLabel: 'Delete conversation',
};

function Harness({ isRunning = false, onConfirm = vi.fn() }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open trigger
      </button>
      <DangerConfirmModal
        dangerConfirm={open ? STATE : null}
        isRunning={isRunning}
        onCancel={() => setOpen(false)}
        onConfirm={onConfirm}
      />
    </>
  );
}

function openDialog(props: Parameters<typeof Harness>[0] = {}) {
  render(<Harness {...props} />);
  const trigger = screen.getByRole('button', { name: 'Open trigger' });
  trigger.focus();
  fireEvent.click(trigger);
  return { trigger, dialog: screen.getByRole('alertdialog') };
}

describe('DangerConfirmModal accessibility contract', () => {
  afterEach(cleanup);

  it('exposes modal alertdialog semantics with accessible name and description', () => {
    const { dialog } = openDialog();
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    const labelledBy = dialog.getAttribute('aria-labelledby')!;
    const describedBy = dialog.getAttribute('aria-describedby')!;
    expect(document.getElementById(labelledBy)?.textContent).toBe(STATE.title);
    expect(document.getElementById(describedBy)?.textContent).toBe(STATE.description);
    expect(screen.getByRole('button', { name: 'Delete conversation' })).toBeTruthy();
  });

  it('moves initial focus to the safe Cancel action', () => {
    openDialog();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
  });

  it('keeps Tab and Shift+Tab inside the dialog', () => {
    const { dialog } = openDialog();
    const close = screen.getByRole('button', { name: 'Close confirmation' });
    const confirm = screen.getByRole('button', { name: 'Delete conversation' });

    confirm.focus();
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(document.activeElement).toBe(close);

    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(confirm);
  });

  it('closes on Escape and restores focus to the trigger', () => {
    const { trigger, dialog } = openDialog();
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('closes on backdrop press but not on panel press', () => {
    const { dialog } = openDialog();
    fireEvent.mouseDown(dialog);
    expect(screen.queryByRole('alertdialog')).not.toBeNull();
    fireEvent.mouseDown(dialog.parentElement!);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('ignores Escape and backdrop while a destructive action is pending', () => {
    const { dialog } = openDialog({ isRunning: true });
    fireEvent.keyDown(dialog, { key: 'Escape' });
    fireEvent.mouseDown(dialog.parentElement!);
    expect(screen.queryByRole('alertdialog')).not.toBeNull();
    expect(dialog.getAttribute('aria-busy')).toBe('true');
    expect((screen.getByRole('button', { name: /Executing/ }) as HTMLButtonElement).disabled).toBe(
      true
    );
  });
});
