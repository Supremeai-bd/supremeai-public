import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AiLabView } from './AiLabView';
import { useAiLabSeedStore } from '../../stores/useAiLabSeedStore';

describe('AiLabView chat seed', () => {
  beforeEach(() => {
    useAiLabSeedStore.getState().clearSeed();
  });

  afterEach(() => {
    cleanup();
  });

  it('defaults to Deep Research without a seed', () => {
    render(<AiLabView />);
    expect(screen.getByTestId('ailab-tab-deep-research')).toHaveAttribute('aria-selected', 'true');
  });

  it('switches section when a chat seed arrives', () => {
    render(<AiLabView />);
    act(() => {
      useAiLabSeedStore.getState().setSeed({ section: 'animate-image', query: 'ocean sunset' });
    });
    // zustand update re-renders subscriber synchronously via React; assert selection flipped
    expect(screen.getByTestId('ailab-tab-animate-image')).toHaveAttribute('aria-selected', 'true');
  });
});
