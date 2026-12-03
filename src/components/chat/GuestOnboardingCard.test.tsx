import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GuestOnboardingCard } from './GuestOnboardingCard';
import { useThemeStore } from '../../stores/useThemeStore';
import { EN_DICT } from '../../locales/en';

vi.mock('../../services/userPreferencesSyncBus', () => ({ schedulePreferencesPatch: vi.fn() }));
vi.mock('../../utils/i18n', () => ({ useI18n: () => ({ t: EN_DICT }) }));
vi.mock('motion/react', () => ({
  AnimatePresence: ({ children }: React.PropsWithChildren) => <>{children}</>,
  motion: {
    div: ({
      initial,
      animate,
      exit,
      transition,
      ...props
    }: React.HTMLAttributes<HTMLDivElement> & {
      initial?: unknown;
      animate?: unknown;
      exit?: unknown;
      transition?: unknown;
    }) => (
      <div
        {...props}
        data-initial={JSON.stringify(initial)}
        data-animation={JSON.stringify(animate)}
        data-exit={JSON.stringify(exit)}
        data-transition={JSON.stringify(transition)}
      />
    ),
  },
}));

const card = () => screen.queryByTestId('guest-onboarding-card');
const renderCard = (visible = true) => {
  const onTryVoice = vi.fn();
  const onTryCode = vi.fn();
  const result = render(
    <>
      <input aria-label="Search history" />
      <textarea id="supremeai-chat-input" aria-label="Message" />
      <GuestOnboardingCard visible={visible} onTryVoice={onTryVoice} onTryCode={onTryCode} />
    </>
  );
  return { ...result, onTryVoice, onTryCode };
};

describe('compact guest starters', () => {
  beforeEach(() =>
    useThemeStore.setState({
      liveMotion: true,
      prefersReducedMotion: true,
      overrideReducedMotion: false,
    })
  );
  afterEach(cleanup);

  it('preserves both existing actions with keyboard-accessible buttons', () => {
    const { onTryVoice, onTryCode } = renderCard();
    fireEvent.click(screen.getByRole('button', { name: EN_DICT.onboardingVoiceCta }));
    fireEvent.click(screen.getByRole('button', { name: EN_DICT.onboardingCodeCta }));
    expect(onTryVoice).toHaveBeenCalledOnce();
    expect(onTryCode).toHaveBeenCalledOnce();
  });

  it('does not dismiss when typing in search or on the page', () => {
    renderCard();
    fireEvent.keyDown(window, { key: 'a' });
    fireEvent.input(screen.getByRole('textbox', { name: 'Search history' }), {
      target: { value: 'find me' },
    });
    expect(card()).toBeInTheDocument();
  });

  it('dismisses for composer input, including paste/IME rather than only keydown', () => {
    renderCard();
    fireEvent.input(screen.getByRole('textbox', { name: 'Message' }), {
      target: { value: 'বাংলা' },
      inputType: 'insertCompositionText',
    });
    expect(card()).not.toBeInTheDocument();
  });

  it('does not dismiss on an empty composer event', () => {
    renderCard();
    fireEvent.input(screen.getByRole('textbox', { name: 'Message' }), { target: { value: '' } });
    expect(card()).toBeInTheDocument();
  });

  it('does not render when hidden', () => {
    renderCard(false);
    expect(card()).not.toBeInTheDocument();
  });

  it('uses no entrance or exit movement when effective motion is paused', () => {
    renderCard();
    expect(card()).toHaveAttribute('data-initial', 'false');
    expect(card()).toHaveAttribute('data-transition', '{"duration":0}');
    expect(card()).toHaveAttribute('data-exit', '{"opacity":1}');
  });
});
