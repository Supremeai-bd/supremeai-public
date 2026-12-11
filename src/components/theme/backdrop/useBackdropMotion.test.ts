import { act, cleanup, fireEvent, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useBackdropMotion } from './useBackdropMotion';
import { startBackdropFrames } from './useBackdropCanvas';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('visibility, parallax, keyboard timer ও pause cleanup অক্ষত থাকে', () => {
  vi.useFakeTimers();
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const raf = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(7);
  const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
  const { result, rerender, unmount } = renderHook(
    ({ blocked }) => useBackdropMotion('cyber-studio', true, blocked),
    { initialProps: { blocked: false } }
  );
  const root = document.createElement('div');
  result.current.backdropRootRef.current = root;
  act(() => fireEvent.mouseMove(window, { clientX: window.innerWidth }));
  act(() => raf.mock.calls[0][0](100));
  expect(root.style.getPropertyValue('--parallax-x')).toBe('-9.00px');
  act(() => fireEvent.keyDown(window, { key: 'Tab' }));
  expect(result.current.keyPulse).toBe(0);
  act(() => fireEvent.keyDown(window, { key: 'x' }));
  expect(result.current.keyPulse).toBe(1);
  act(() => vi.advanceTimersByTime(280));
  expect(result.current.keyPulse).toBe(0);
  hidden.mockReturnValue(true);
  act(() => document.dispatchEvent(new Event('visibilitychange')));
  expect(result.current.shouldAnimate).toBe(false);
  expect(root.style.getPropertyValue('--parallax-x')).toBe('0px');
  hidden.mockReturnValue(false);
  act(() => document.dispatchEvent(new Event('visibilitychange')));
  expect(result.current.shouldAnimate).toBe(true);
  rerender({ blocked: true });
  expect(result.current.shouldAnimate).toBe(false);
  rerender({ blocked: false });
  act(() => fireEvent.mouseMove(window, { clientX: 0 }));
  act(() => fireEvent.keyDown(window, { key: 'Enter' }));
  unmount();
  expect(cancel).toHaveBeenCalledWith(7);
  expect(vi.getTimerCount()).toBe(0);
});

it('photo RAF 33ms-এ throttle হয় এবং cancel হলে draw থামে', () => {
  vi.spyOn(performance, 'now').mockReturnValue(0);
  const raf = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(9);
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
  const draw = vi.fn();
  let cancelled = false;
  const stop = startBackdropFrames({ current: 1 }, draw, 33, () => cancelled);
  raf.mock.calls[0][0](20);
  expect(draw).not.toHaveBeenCalled();
  raf.mock.calls[1][0](40);
  expect(draw).toHaveBeenCalledWith(0.04, 0.02);
  cancelled = true;
  raf.mock.calls[2][0](80);
  expect(draw).toHaveBeenCalledOnce();
  stop();
});
