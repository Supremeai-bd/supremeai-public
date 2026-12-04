import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const patchSpy = vi.hoisted(() => vi.fn());
vi.mock('../services/userPreferencesSyncBus', () => ({ schedulePreferencesPatch: patchSpy }));

import {
  AUTO_ROTATE_CHECK_MS,
  AUTO_ROTATE_SLOT_KEY,
  useThemeAutoRotate,
} from './useThemeAutoRotate';
import { DEFAULT_THEME_OPTIONS, getAutoRotateSlot, useThemeStore } from '../stores/useThemeStore';

const STORAGE_KEY = 'supremeai_studio_theme_v3';

describe('useThemeAutoRotate', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // 10:05 স্থানীয় সময় → time-of-day = oceanic-horizon
    vi.setSystemTime(new Date(2026, 11, 4, 10, 5));
    localStorage.clear();
    patchSpy.mockClear();
    useThemeStore.setState({
      liveTheme: 'alpine-dunes',
      themeOptions: { ...DEFAULT_THEME_OPTIONS },
      autoRotate: 'off',
      previewSnapshot: null,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does nothing while off', () => {
    renderHook(() => useThemeAutoRotate());
    act(() => vi.advanceTimersByTime(AUTO_ROTATE_CHECK_MS * 4));
    expect(useThemeStore.getState().liveTheme).toBe('alpine-dunes');
  });

  it('applies the slot theme locally without a server PATCH, then keeps a manual pick until the next slot', () => {
    useThemeStore.setState({ autoRotate: 'time-of-day' });
    renderHook(() => useThemeAutoRotate());
    expect(useThemeStore.getState().liveTheme).toBe('oceanic-horizon');
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!).liveTheme).toBe('oceanic-horizon');
    expect(patchSpy).not.toHaveBeenCalled();

    // ইউজার নিজে থিম বাছল — একই slot-এ টিকে থাকে।
    act(() => useThemeStore.getState().setLiveTheme('nebula'));
    act(() => vi.advanceTimersByTime(AUTO_ROTATE_CHECK_MS * 3));
    expect(useThemeStore.getState().liveTheme).toBe('nebula');

    // ১৩:০০-তে নতুন slot → নতুন দৃশ্য।
    act(() => {
      vi.setSystemTime(new Date(2026, 11, 4, 13, 0, 10));
      vi.advanceTimersByTime(AUTO_ROTATE_CHECK_MS);
    });
    expect(useThemeStore.getState().liveTheme).toBe('emerald-highlands');
  });

  it('does not switch during a theme-panel preview', () => {
    useThemeStore.setState({ autoRotate: 'hourly' });
    useThemeStore.getState().beginThemePreview();
    renderHook(() => useThemeAutoRotate());
    act(() => vi.advanceTimersByTime(AUTO_ROTATE_CHECK_MS * 2));
    expect(useThemeStore.getState().liveTheme).toBe('alpine-dunes');
    expect(localStorage.getItem(AUTO_ROTATE_SLOT_KEY)).toBeNull();
  });

  it('survives a reload inside the same slot (persisted slot key)', () => {
    const slot = getAutoRotateSlot('hourly', new Date())!;
    localStorage.setItem(AUTO_ROTATE_SLOT_KEY, slot.key);
    useThemeStore.setState({ autoRotate: 'hourly', liveTheme: 'cyberpunk' });
    renderHook(() => useThemeAutoRotate());
    expect(useThemeStore.getState().liveTheme).toBe('cyberpunk');
  });
});
