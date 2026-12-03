import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModelDetail, RolePersona } from '../../types';
import { useThemeStore } from '../../stores/useThemeStore';
import { ChatEmptyState } from './ChatEmptyState';
import { EN_DICT } from '../../locales/en';
import { BN_DICT } from '../../locales/bn';

const locale = vi.hoisted(() => ({ current: 'en' }));

vi.mock('../../services/userPreferencesSyncBus', () => ({ schedulePreferencesPatch: vi.fn() }));
vi.mock('../../utils/i18n', () => ({
  useI18n: () => ({ t: locale.current === 'bn' ? BN_DICT : EN_DICT }),
}));

// বাংলা মন্তব্য: Motion-এর timing নয়, component থেকে পাঠানো animation contract যাচাই।
vi.mock('motion/react', () => {
  const element = (tag: 'div' | 'h1') =>
    function MotionProbe({
      animate,
      initial,
      transition,
      ...props
    }: React.HTMLAttributes<HTMLElement> & {
      animate?: unknown;
      initial?: unknown;
      transition?: unknown;
    }) {
      return React.createElement(tag, {
        ...props,
        'data-animation': JSON.stringify(animate),
        'data-initial': JSON.stringify(initial),
        'data-transition': JSON.stringify(transition),
      });
    };
  return { motion: { div: element('div'), h1: element('h1') } };
});

const role = { name: 'Generalist' } as RolePersona;
const model = { name: 'Model' } as ModelDetail;
function emblem(container: HTMLElement) {
  return container.querySelector('[data-animation]')!;
}

describe('ChatEmptyState motion preference', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useThemeStore.setState({
      liveMotion: true,
      prefersReducedMotion: true,
      overrideReducedMotion: false,
    });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('renders a static hero without entrance or typing motion when paused', () => {
    const { container } = render(<ChatEmptyState activeRole={role} activeModel={model} />);
    expect(emblem(container).getAttribute('data-animation')).toBe('{"scale":1}');
    expect(screen.getByRole('heading').getAttribute('data-initial')).toBe('false');
    fireEvent.keyDown(window, { key: 'a' });
    expect(emblem(container).getAttribute('data-animation')).toBe('{"scale":1}');
  });

  it('enables repeat/typing only with effective motion and stops when the OS changes', () => {
    useThemeStore.setState({ prefersReducedMotion: false });
    const { container } = render(<ChatEmptyState activeRole={role} activeModel={model} />);
    expect(emblem(container).getAttribute('data-animation')).toBe('{"scale":[1,1.04,1]}');
    fireEvent.keyDown(window, { key: 'a' });
    expect(emblem(container).getAttribute('data-animation')).toBe('{"scale":1.14}');
    act(() => useThemeStore.getState().setPrefersReducedMotion(true));
    expect(emblem(container).getAttribute('data-animation')).toBe('{"scale":1}');
    expect(emblem(container).getAttribute('data-transition')).toBe('{"duration":0}');
    act(() => vi.advanceTimersByTime(300));
    expect(emblem(container).getAttribute('data-animation')).toBe('{"scale":1}');
  });

  it('honors explicit opt-in but the master off switch still wins', () => {
    useThemeStore.setState({ overrideReducedMotion: true });
    const { container } = render(<ChatEmptyState activeRole={role} activeModel={model} />);
    expect(emblem(container).getAttribute('data-animation')).toBe('{"scale":[1,1.04,1]}');
    act(() => useThemeStore.getState().setLiveMotion(false));
    expect(emblem(container).getAttribute('data-animation')).toBe('{"scale":1}');
  });
});

describe('ChatEmptyState localized greeting', () => {
  afterEach(() => {
    cleanup();
    locale.current = 'en';
  });

  it.each(['Guest', 'guest', '', '   ', '!!!'])(
    'uses a complete guest sentence for %j',
    (userName) => {
      render(<ChatEmptyState activeRole={role} activeModel={model} userName={userName} />);
      expect(screen.getByRole('heading')).toHaveTextContent('What would you like to create?');
      expect(screen.getByRole('heading')).not.toHaveTextContent('there?');
    }
  );

  it('retains a named-user greeting', () => {
    render(<ChatEmptyState activeRole={role} activeModel={model} userName="Alex Morgan" />);
    expect(screen.getByRole('heading')).toHaveTextContent('Where should we start, Alex?');
  });

  it('uses the complete Bengali guest greeting', () => {
    locale.current = 'bn';
    render(<ChatEmptyState activeRole={role} activeModel={model} />);
    expect(screen.getByRole('heading')).toHaveTextContent('আজ কী তৈরি করতে চান?');
  });
});
