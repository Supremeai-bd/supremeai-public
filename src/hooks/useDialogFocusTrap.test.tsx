/**
 * `useDialogFocusTrap` shared contract (Issue #512 / P1-37) — যে চারটি
 * WCAG চাহিদা hook দাবি করে সেগুলোর regression tests + nested-overlay
 * containment। DangerConfirmModal-এর a11y suite সেই আচরণ consumer-এ
 * যাচাই করে; এখানে hook নিজেই যাচাই হয় যাতে নতুন consumer (যেমন
 * NodeMaintenanceConfirmModal) একই আচরণ পায়।
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef, useState } from 'react';
import { useDialogFocusTrap } from './useDialogFocusTrap';

interface HarnessProps {
  initialFocus?: boolean;
  onEscape?: () => void;
  label?: string;
}

/** ছোট dialog: trigger বাটন → খুললে panel (২টা focusable)। */
function DialogHarness({ initialFocus = false, onEscape, label = 'dialog' }: HarnessProps) {
  const [open, setOpen] = useState(false);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useDialogFocusTrap<HTMLDivElement>({
    active: open,
    onEscape,
    initialFocusRef: initialFocus ? cancelRef : undefined,
  });
  return (
    <div>
      <button type="button" data-testid={`${label}-trigger`} onClick={() => setOpen(true)}>
        open {label}
      </button>
      {open && (
        <div ref={dialogRef} data-testid={label} role="dialog" aria-modal="true" tabIndex={-1}>
          <button type="button" data-testid={`${label}-first`}>
            first
          </button>
          <button
            ref={cancelRef}
            type="button"
            data-testid={`${label}-cancel`}
            onClick={() => setOpen(false)}
          >
            cancel
          </button>
          <button type="button" data-testid={`${label}-last`}>
            last
          </button>
        </div>
      )}
    </div>
  );
}

afterEach(cleanup);

describe('useDialogFocusTrap — shared dialog keyboard contract (#512 P1-37)', () => {
  it('moves initial focus to initialFocusRef when provided', () => {
    render(<DialogHarness initialFocus />);
    fireEvent.click(screen.getByTestId('dialog-trigger'));
    expect(document.activeElement).toBe(screen.getByTestId('dialog-cancel'));
  });

  it('falls back to the first focusable element when no initialFocusRef', () => {
    render(<DialogHarness />);
    fireEvent.click(screen.getByTestId('dialog-trigger'));
    expect(document.activeElement).toBe(screen.getByTestId('dialog-first'));
  });

  it('keeps Tab on the last element wrapped to the first, and Shift+Tab on the first to the last', () => {
    render(<DialogHarness />);
    fireEvent.click(screen.getByTestId('dialog-trigger'));
    const first = screen.getByTestId('dialog-first');
    const last = screen.getByTestId('dialog-last');

    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(first);

    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it('calls onEscape on Escape and prevents default; ignores Escape when onEscape is undefined', () => {
    const onEscape = vi.fn();
    const { rerender } = render(<DialogHarness onEscape={onEscape} />);
    fireEvent.click(screen.getByTestId('dialog-trigger'));
    const panel = screen.getByTestId('dialog');

    const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    panel.dispatchEvent(ev);
    expect(onEscape).toHaveBeenCalledTimes(1);
    expect(ev.defaultPrevented).toBe(true);

    // pending destructive action অনুকরণ: onEscape undefined হলে Escape উপেক্ষিত।
    rerender(<DialogHarness />);
    const ignored = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    screen.getByTestId('dialog').dispatchEvent(ignored);
    expect(onEscape).toHaveBeenCalledTimes(1);
    expect(ignored.defaultPrevented).toBe(false);
  });

  it('restores focus to the previously focused trigger when the dialog closes', () => {
    render(<DialogHarness />);
    const trigger = screen.getByTestId('dialog-trigger');
    trigger.focus();
    fireEvent.click(trigger);
    expect(document.activeElement).not.toBe(trigger);

    fireEvent.click(screen.getByTestId('dialog-cancel'));
    expect(document.activeElement).toBe(trigger);
  });

  it('contains Tab inside each dialog of a nested overlay pair (sibling panels)', () => {
    render(
      <div>
        <DialogHarness label="outer" />
        <DialogHarness label="inner" />
      </div>
    );
    fireEvent.click(screen.getByTestId('outer-trigger'));
    fireEvent.click(screen.getByTestId('inner-trigger'));

    const innerLast = screen.getByTestId('inner-last');
    const innerFirst = screen.getByTestId('inner-first');
    const outerFirst = screen.getByTestId('outer-first');

    // ভেতরের dialog-এর Tab wrap ভেতরেই থাকে — বাইরেরটিতে যায় না।
    innerLast.focus();
    fireEvent.keyDown(innerLast, { key: 'Tab' });
    expect(document.activeElement).toBe(innerFirst);
    expect(document.activeElement).not.toBe(outerFirst);

    // বাইরের dialog-ও নিজের ভেতরে containment বজায় রাখে।
    const outerLast = screen.getByTestId('outer-last');
    outerLast.focus();
    fireEvent.keyDown(outerLast, { key: 'Tab' });
    expect(document.activeElement).toBe(outerFirst);
  });
});
