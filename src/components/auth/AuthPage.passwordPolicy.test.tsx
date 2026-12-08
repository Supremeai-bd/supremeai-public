import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../../utils/turnstile', () => ({
  fetchTurnstileSiteKey: () => Promise.resolve(''),
}));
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
  return {
    usePlatformStore: (selector: (s: typeof state) => unknown) => selector(state),
  };
});

import { AuthPage } from './AuthPage';

describe('AuthPage signup password checklist', () => {
  afterEach(() => cleanup());

  it('shows each condition separately and updates live as password is typed', () => {
    const { container } = render(<AuthPage onLoginSuccess={vi.fn()} />);

    expect(screen.queryByTestId('password-policy-checklist')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /create account/i }));

    const list = screen.getByTestId('password-policy-checklist');
    const rule = (key: string) =>
      list.querySelector(`[data-rule="${key}"]`)?.getAttribute('data-met');

    expect(rule('length')).toBe('false');
    expect(rule('uppercase')).toBe('false');
    expect(rule('lowercase')).toBe('false');
    expect(rule('digit')).toBe('false');
    expect(rule('symbol')).toBe('false');

    const pwInput = container.querySelector('input[type="password"]') as HTMLInputElement;
    fireEvent.change(pwInput, { target: { value: 'Ab1!' } });

    expect(rule('length')).toBe('false');
    expect(rule('uppercase')).toBe('true');
    expect(rule('lowercase')).toBe('true');
    expect(rule('digit')).toBe('true');
    expect(rule('symbol')).toBe('true');

    fireEvent.change(pwInput, { target: { value: 'Ab1!abcdefgh' } });
    expect(rule('length')).toBe('true');
  });
});
