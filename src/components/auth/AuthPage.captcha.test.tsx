import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const siteKeyMock = vi.fn<() => Promise<string>>();
vi.mock('../../utils/turnstile', () => ({
  fetchTurnstileSiteKey: () => siteKeyMock(),
}));

// The real widget needs Cloudflare's script; this stub hands out a token immediately.
vi.mock('./TurnstileWidget', () => ({
  TurnstileWidget: ({ onToken }: { onToken: (t: string | null) => void }) => (
    <button type="button" data-testid="turnstile-widget" onClick={() => onToken('tok-123')}>
      solve
    </button>
  ),
}));

vi.mock('../theme/LiveScreenBackdrop', () => ({ LiveScreenBackdrop: () => null }));
vi.mock('../theme/ThemeControlPopover', () => ({ ThemeControlPopover: () => null }));

const loginMock = vi.fn(async () => false);
const signupMock = vi.fn(async () => false);
vi.mock('../../stores/useAuthStore', () => {
  const state = {
    login: (...args: unknown[]) => loginMock(...(args as [])),
    signup: (...args: unknown[]) => signupMock(...(args as [])),
    clearAuthError: vi.fn(),
    authUser: null,
    authError: 'nope',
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

function fillAndSubmit(container: HTMLElement) {
  fireEvent.change(container.querySelector('input[type="email"]') as HTMLInputElement, {
    target: { value: 'a@b.co' },
  });
  fireEvent.change(container.querySelector('input[type="password"]') as HTMLInputElement, {
    target: { value: 'secret-pass' },
  });
  fireEvent.submit(container.querySelector('form') as HTMLFormElement);
}

describe('AuthPage Turnstile wiring', () => {
  afterEach(() => {
    cleanup();
    loginMock.mockClear();
    signupMock.mockClear();
  });

  it('does not render the widget and logs in normally when captcha is disabled', async () => {
    siteKeyMock.mockResolvedValue('');
    const { container } = render(<AuthPage onLoginSuccess={vi.fn()} />);
    await waitFor(() => expect(siteKeyMock).toHaveBeenCalled());
    expect(screen.queryByTestId('turnstile-widget')).toBeNull();
    fillAndSubmit(container);
    await waitFor(() => expect(loginMock).toHaveBeenCalledWith('a@b.co', 'secret-pass', null));
  });

  it('waits for a token, then sends it with the login request', async () => {
    siteKeyMock.mockResolvedValue('0xSITE');
    const { container } = render(<AuthPage onLoginSuccess={vi.fn()} />);
    const widget = await screen.findByTestId('turnstile-widget');

    fillAndSubmit(container);
    expect(loginMock).not.toHaveBeenCalled();

    fireEvent.click(widget);
    fillAndSubmit(container);
    await waitFor(() => expect(loginMock).toHaveBeenCalledWith('a@b.co', 'secret-pass', 'tok-123'));
  });

  it('enforces 12+ char lower/upper/digit/symbol password policy on signup (#424)', async () => {
    siteKeyMock.mockResolvedValue('');
    const { container } = render(<AuthPage onLoginSuccess={vi.fn()} />);
    await waitFor(() => expect(siteKeyMock).toHaveBeenCalled());

    const buttons = Array.from(container.querySelectorAll('button'));
    const createTab = buttons.find((b) => b.textContent?.includes('Create'));
    expect(createTab).toBeTruthy();
    fireEvent.click(createTab!);

    const textInputs = container.querySelectorAll('input[type="text"]');
    fireEvent.change(textInputs[0] as HTMLInputElement, { target: { value: 'Alex Rahman' } });
    fireEvent.change(container.querySelector('input[type="email"]') as HTMLInputElement, {
      target: { value: 'alex@b.co' },
    });

    // Weak 8-char password rejected before hitting signup store
    fireEvent.change(container.querySelector('input[type="password"]') as HTMLInputElement, {
      target: { value: 'Abcdef1!' },
    });
    fireEvent.submit(container.querySelector('form') as HTMLFormElement);
    expect(signupMock).not.toHaveBeenCalled();

    // Strong 12+ char password passes client policy gate
    fireEvent.change(container.querySelector('input[type="password"]') as HTMLInputElement, {
      target: { value: 'Str0ng!Pass#2026' },
    });
    fireEvent.submit(container.querySelector('form') as HTMLFormElement);
    await waitFor(() =>
      expect(signupMock).toHaveBeenCalledWith(
        'Alex Rahman',
        'alex@b.co',
        'Str0ng!Pass#2026',
        'Free',
        false,
        null
      )
    );
  });

  it('shows each signup password condition separately and updates live as typed', () => {
    siteKeyMock.mockResolvedValue('');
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
