import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatIdleFrostOverlay } from './ChatIdleFrostOverlay';

describe('ChatIdleFrostOverlay', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('stays hidden until idleMs elapses when armed, then appears and thaws on click', () => {
    const onThaw = vi.fn();
    render(<ChatIdleFrostOverlay armed={true} idleMs={5000} onThaw={onThaw} />);

    expect(screen.queryByTestId('chat-idle-frost-overlay')).toBeNull();

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    const overlay = screen.getByTestId('chat-idle-frost-overlay');
    expect(overlay).toBeTruthy();

    fireEvent.click(overlay);
    expect(onThaw).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('chat-idle-frost-overlay')).toBeNull();
  });

  it('never appears when armed is false', () => {
    render(<ChatIdleFrostOverlay armed={false} idleMs={1000} />);
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.queryByTestId('chat-idle-frost-overlay')).toBeNull();
  });
});
