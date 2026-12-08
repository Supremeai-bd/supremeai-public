// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../../utils/turnstile', () => ({ fetchTurnstileSiteKey: vi.fn(async () => '') }));
vi.mock('./TurnstileWidget', () => ({ TurnstileWidget: () => null }));
vi.mock('../theme/LiveScreenBackdrop', () => ({ LiveScreenBackdrop: () => null }));
vi.mock('../theme/ThemeControlPopover', () => ({ ThemeControlPopover: () => null }));

vi.mock('../../stores/useAuthStore', () => {
  const state = {
    login: vi.fn(async () => false),
    signup: vi.fn(async () => false),
    clearAuthError: vi.fn(),
    authUser: null,
    authError: null,
  };
  const useAuthStore = Object.assign((selector: (s: typeof state) => unknown) => selector(state), {
    getState: () => state,
  });
  return { useAuthStore };
});

vi.mock('../../stores/usePlatformStore', () => {
  const state = { config: { allowNewSignups: true }, fetchConfig: vi.fn() };
  return { usePlatformStore: (selector: (s: typeof state) => unknown) => selector(state) };
});

import { AuthPage } from './AuthPage';

afterEach(cleanup);

describe('AuthPage modal shared focus-trap contract (#512 P1-37)', () => {
  it('exposes dialog semantics and focuses the safe Close button when modal', () => {
    render(<AuthPage onLoginSuccess={vi.fn()} isModal onClose={vi.fn()} />);
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toContain('-heading');
    expect(document.activeElement).toBe(screen.getByLabelText('Close sign in dialog'));
  });

  it('closes on Escape exactly once', () => {
    const onClose = vi.fn();
    render(<AuthPage onLoginSuccess={vi.fn()} isModal onClose={onClose} />);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('stays a plain page (no dialog, no Escape trap) in inline mode', () => {
    const onClose = vi.fn();
    render(<AuthPage onLoginSuccess={vi.fn()} onClose={onClose} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });
});
