import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { MOBILE_DRAWER_QUERY, useCloseOnMobileBreakpoint } from './useCloseOnMobileBreakpoint';

// বাংলা মন্তব্য (#512): controllable matchMedia — breakpoint পার হওয়া simulate করা যায়।
function installMatchMedia() {
  const listeners = new Set<(e: MediaQueryListEvent) => void>();
  const mql = {
    matches: false,
    media: MOBILE_DRAWER_QUERY,
    addEventListener: vi.fn((_: string, cb: (e: MediaQueryListEvent) => void) => listeners.add(cb)),
    removeEventListener: vi.fn((_: string, cb: (e: MediaQueryListEvent) => void) =>
      listeners.delete(cb)
    ),
  };
  const matchMedia = vi.fn(() => mql);
  vi.stubGlobal('matchMedia', matchMedia);
  const fire = (matches: boolean) =>
    listeners.forEach((cb) => cb({ matches, media: MOBILE_DRAWER_QUERY } as MediaQueryListEvent));
  return { matchMedia, mql, listeners, fire };
}

describe('useCloseOnMobileBreakpoint (#512 sidebar resize)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('closes only when the viewport crosses into the mobile drawer range', () => {
    const { matchMedia, fire } = installMatchMedia();
    const onEnterMobile = vi.fn();
    renderHook(() => useCloseOnMobileBreakpoint(onEnterMobile));

    expect(matchMedia).toHaveBeenCalledWith(MOBILE_DRAWER_QUERY);
    expect(onEnterMobile).not.toHaveBeenCalled();

    fire(false); // mobile → desktop: user/desktop behaviour untouched
    expect(onEnterMobile).not.toHaveBeenCalled();

    fire(true); // desktop → mobile
    expect(onEnterMobile).toHaveBeenCalledTimes(1);
  });

  it('removes its listener on unmount', () => {
    const { listeners } = installMatchMedia();
    const { unmount } = renderHook(() => useCloseOnMobileBreakpoint(vi.fn()));
    expect(listeners.size).toBe(1);
    unmount();
    expect(listeners.size).toBe(0);
  });
});
