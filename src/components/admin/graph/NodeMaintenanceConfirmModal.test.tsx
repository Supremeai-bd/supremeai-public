/**
 * NodeMaintenanceConfirmModal a11y contract (#512 P1-37 phase 2) — হ্যান্ড-রোলড
 * window-Escape listener বাদে shared `useDialogFocusTrap`-এ migrate করার পর
 * আচরণ অক্ষত: initial focus নিরাপদ Cancel-এ, Tab containment, idle-এ Escape
 * দিয়ে বাতিল, busy (pending destructive) অবস্থায় Escape উপেক্ষিত।
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NodeMaintenanceConfirmModal } from './NodeMaintenanceConfirmModal';
import type { NodeMaintenanceTarget } from './NodeMaintenanceConfirmModal';

const node: NodeMaintenanceTarget = {
  id: 'node-1',
  title: 'render-edge-01',
  subtitle: 'ap-south-1',
  status: 'degraded',
  statusText: 'DEGRADED',
};

function setup(overrides: { onConfirm?: () => Promise<void> } = {}) {
  const onCancel = vi.fn();
  const onConfirm = overrides.onConfirm ?? vi.fn(async () => undefined);
  render(
    <NodeMaintenanceConfirmModal
      pending={{ node, action: 'restart' }}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
  return { onCancel, onConfirm };
}

afterEach(cleanup);

describe('NodeMaintenanceConfirmModal — shared focus-trap contract', () => {
  it('exposes dialog semantics and moves initial focus to the safe Cancel button', () => {
    setup();
    const dialog = screen.getByTestId('node-maintenance-confirm-modal');
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBe('node-maintenance-confirm-title');
    expect(document.activeElement).toBe(screen.getByTestId('cancel-maintenance-btn'));
  });

  it('keeps Tab and Shift+Tab inside the dialog', () => {
    setup();
    const dialog = screen.getByTestId('node-maintenance-confirm-modal');
    const focusables = dialog.querySelectorAll('button, textarea, [tabindex]:not([tabindex="-1"])');
    const first = focusables[0] as HTMLElement;
    const last = focusables[focusables.length - 1] as HTMLElement;

    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(first);

    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it('cancels on Escape while idle', () => {
    const { onCancel } = setup();
    fireEvent.keyDown(screen.getByTestId('node-maintenance-confirm-modal'), { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('ignores Escape while the destructive action is pending (busy)', async () => {
    let resolveConfirm: () => void = () => undefined;
    const confirmGate = new Promise<void>((r) => {
      resolveConfirm = r;
    });
    const { onCancel, onConfirm } = setup({
      onConfirm: vi.fn(async () => confirmGate),
    });

    fireEvent.change(screen.getByTestId('maintenance-reason-input'), {
      target: { value: 'rolling restart for patch window' },
    });
    fireEvent.click(screen.getByTestId('confirm-maintenance-execute-btn'));
    expect(onConfirm).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(screen.getByTestId('node-maintenance-confirm-modal'), { key: 'Escape' });
    expect(onCancel).not.toHaveBeenCalled();

    resolveConfirm();
    await confirmGate;
  });
});
