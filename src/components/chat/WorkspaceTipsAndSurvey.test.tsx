import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceTipBar } from './WorkspaceTipsAndSurvey';
import { EN_DICT } from '../../locales/en';
import { useThemeStore } from '../../stores/useThemeStore';

vi.mock('../../services/userPreferencesSyncBus', () => ({ schedulePreferencesPatch: vi.fn() }));
vi.mock('../../utils/i18n', () => ({ useI18n: () => ({ t: EN_DICT }) }));

describe('WorkspaceTipBar feature tips', () => {
  beforeEach(() => {
    useThemeStore.setState({
      liveMotion: true,
      prefersReducedMotion: false,
      overrideReducedMotion: false,
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('renders a tip with Skip, Mute and an action control', () => {
    render(<WorkspaceTipBar visible onAction={vi.fn()} onMuteTips={vi.fn()} />);
    expect(screen.getByRole('button', { name: /Skip/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Mute/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Dismiss tip' })).toBeTruthy();
    // One of the feature tip titles is on screen (start index is random).
    const titles = [
      EN_DICT.tipDevTitle,
      EN_DICT.tipRagTitle,
      EN_DICT.tipResearchTitle,
      EN_DICT.tipRecipesTitle,
      EN_DICT.tipAppearanceTitle,
      EN_DICT.tipVideoTitle,
      EN_DICT.tipImageTitle,
      EN_DICT.tipVoiceTitle,
      EN_DICT.tipScheduleTitle,
      EN_DICT.tipInboxTitle,
      EN_DICT.tipMemoryTitle,
    ];
    expect(titles.some((title) => document.body.textContent?.includes(title))).toBe(true);
  });

  it('Skip advances to a different tip', () => {
    render(<WorkspaceTipBar visible onAction={vi.fn()} onMuteTips={vi.fn()} />);
    const before = document.body.textContent;
    fireEvent.click(screen.getByRole('button', { name: /Skip/ }));
    expect(document.body.textContent).not.toBe(before);
  });

  it('action button forwards the tip actionType to onAction', () => {
    const onAction = vi.fn();
    render(<WorkspaceTipBar visible onAction={onAction} onMuteTips={vi.fn()} />);
    const actionButton = screen
      .getAllByRole('button')
      .find(
        (b) =>
          b.getAttribute('aria-label') !== 'Dismiss tip' &&
          b.textContent?.trim() !== EN_DICT.tipSkip &&
          b.textContent?.trim() !== EN_DICT.tipMute
      );
    expect(actionButton).toBeTruthy();
    fireEvent.click(actionButton!);
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(typeof onAction.mock.calls[0][0]).toBe('string');
  });

  it('Mute forwards to onMuteTips and Dismiss hides the bar for the session', () => {
    const onMuteTips = vi.fn();
    render(<WorkspaceTipBar visible onAction={vi.fn()} onMuteTips={onMuteTips} />);
    fireEvent.click(screen.getByRole('button', { name: /Mute/ }));
    expect(onMuteTips).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss tip' }));
    expect(screen.queryByRole('button', { name: /Skip/ })).toBeNull();
  });

  it('auto-hides after display window and blooms back with a new tip after interval while motion is enabled', () => {
    vi.useFakeTimers();
    render(<WorkspaceTipBar visible onAction={vi.fn()} onMuteTips={vi.fn()} />);
    const before = document.body.textContent;
    expect(document.querySelector('.tip-enter')).toBeTruthy();
    act(() => vi.advanceTimersByTime(8500));
    expect(document.querySelector('.tip-enter')).toBeNull();
    act(() => vi.advanceTimersByTime(180_000));
    expect(document.querySelector('.tip-enter')).toBeTruthy();
    expect(document.body.textContent).not.toBe(before);
  });

  it('does not auto-rotate or animate when motion is reduced', () => {
    vi.useFakeTimers();
    useThemeStore.setState({ prefersReducedMotion: true });
    render(<WorkspaceTipBar visible onAction={vi.fn()} onMuteTips={vi.fn()} />);
    const before = document.body.textContent;
    act(() => vi.advanceTimersByTime(14000));
    expect(document.body.textContent).toBe(before);
    expect(document.querySelector('.tip-enter')).toBeNull();
  });
});
