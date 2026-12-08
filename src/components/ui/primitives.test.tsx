import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button, IconButton } from './Button';
import { Card } from './Card';
import { Dialog } from './Dialog';
import { GovernanceSectionHeader } from '../admin/governance/GovernanceSectionHeader';

// বাংলা মন্তব্য (#512 P2): shared Button/Card primitive-এর a11y চুক্তি — নাম, state ও submit-নিরাপত্তা।
describe('shared Button / IconButton / Card primitives', () => {
  afterEach(cleanup);

  it('defaults to type="button" so it never submits a surrounding form by accident', () => {
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <Button>Save</Button>
      </form>
    );
    const btn = screen.getByRole('button', { name: 'Save' });
    expect(btn).toHaveAttribute('type', 'button');
    fireEvent.click(btn);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('keeps an explicit submit type', () => {
    render(<Button type="submit">Add</Button>);
    expect(screen.getByRole('button', { name: 'Add' })).toHaveAttribute('type', 'submit');
  });

  it('loading disables the button, marks it aria-busy and swallows clicks', () => {
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Sync
      </Button>
    );
    const btn = screen.getByRole('button', { name: 'Sync' });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('toggle chips expose their selected state through aria-pressed', () => {
    render(
      <>
        <Button pressed>pending</Button>
        <Button pressed={false}>all</Button>
        <Button>plain</Button>
      </>
    );
    expect(screen.getByRole('button', { name: 'pending' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'all' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'plain' })).not.toHaveAttribute('aria-pressed');
  });

  it('variants map to meaning; the smallest size still clears the 24px target minimum', () => {
    render(
      <>
        <Button variant="danger" size="sm">
          Revoke
        </Button>
        <Button variant="primary">Save</Button>
      </>
    );
    const danger = screen.getByRole('button', { name: 'Revoke' });
    expect(danger.className).toContain('bg-rose-600');
    expect(danger.className).toContain('min-h-7');
    expect(screen.getByRole('button', { name: 'Save' }).className).toContain('theme-btn-primary');
  });

  it('IconButton always has an accessible name and a matching tooltip', () => {
    render(<IconButton label="Refresh flags" icon={<svg />} />);
    const btn = screen.getByRole('button', { name: 'Refresh flags' });
    expect(btn).toHaveAttribute('title', 'Refresh flags');
    expect(btn).toHaveAttribute('type', 'button');
  });

  it('Card renders the requested element with the semantic theme surface', () => {
    render(
      <>
        <Card data-testid="c1">body</Card>
        <Card as="section" tone="subtle" padding="md" data-testid="c2">
          body
        </Card>
      </>
    );
    const c1 = screen.getByTestId('c1');
    expect(c1.tagName).toBe('DIV');
    expect(c1.className).toContain('theme-admin-card');
    const c2 = screen.getByTestId('c2');
    expect(c2.tagName).toBe('SECTION');
    expect(c2.className).toContain('theme-admin-subtle');
    expect(c2.className).toContain('p-4');
  });

  it('GovernanceSectionHeader compact refresh is no longer an unnamed icon button', () => {
    const onRefresh = vi.fn();
    render(
      <GovernanceSectionHeader
        title="Passkeys"
        storage="supabase"
        loading={false}
        onRefresh={onRefresh}
        compact
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });
});

// বাংলা মন্তব্য (#512 P2-49): shared Dialog primitive-এর a11y চুক্তি — semantics,
// Escape, backdrop close, initial focus। reference consumer: NodeLogsModal (আলাদা test file)।
describe('shared Dialog primitive', () => {
  afterEach(cleanup);

  function renderDialog(props: Partial<React.ComponentProps<typeof Dialog>> = {}) {
    const onClose = vi.fn();
    const utils = render(
      <Dialog
        open
        onClose={onClose}
        labelledBy="dlg-title"
        className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900"
        {...props}
      >
        <h2 id="dlg-title">Confirm</h2>
        <button type="button">First</button>
        <button type="button">Second</button>
      </Dialog>
    );
    return { onClose, ...utils };
  }

  it('renders nothing when closed', () => {
    renderDialog({ open: false });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('exposes dialog semantics from labelledBy (or label fallback)', () => {
    renderDialog();
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBe('dlg-title');
    cleanup();
    renderDialog({ labelledBy: undefined, label: 'Standalone name' });
    expect(screen.getByRole('dialog').getAttribute('aria-label')).toBe('Standalone name');
  });

  it('closes on Escape and on backdrop click (opt-out supported)', () => {
    const { onClose, rerender } = renderDialog();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    const overlay = screen.getByRole('presentation');
    fireEvent.click(overlay);
    expect(onClose).toHaveBeenCalledTimes(2);
    rerender(
      <Dialog open onClose={onClose} label="X" closeOnOverlay={false} className="w-full">
        <button type="button">Child</button>
      </Dialog>
    );
    fireEvent.click(screen.getByRole('presentation'));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('moves initial focus to the provided ref target', () => {
    const closeRef = React.createRef<HTMLButtonElement>();
    render(
      <Dialog open onClose={vi.fn()} label="Y" className="w-full" initialFocusRef={closeRef}>
        <button type="button">Body</button>
        <button ref={closeRef} type="button">
          Safe close
        </button>
      </Dialog>
    );
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Safe close' }));
  });

  it('falls back to the first focusable child when no initialFocusRef is given', () => {
    renderDialog();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'First' }));
  });
});
