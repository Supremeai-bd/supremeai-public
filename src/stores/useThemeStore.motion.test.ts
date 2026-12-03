import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../services/userPreferencesSyncBus', () => ({ schedulePreferencesPatch: vi.fn() }));

const storageKey = 'supremeai_studio_theme_v3';

async function loadTheme(saved?: Record<string, unknown>, key = storageKey, reduced = true) {
  if (saved) localStorage.setItem(key, JSON.stringify(saved));
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(prefers-reduced-motion: reduce)' && reduced,
  }));
  return import('./useThemeStore');
}

describe('theme motion preference loading', () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('pauses a fresh reduced-motion profile without disabling the saved live-motion toggle', async () => {
    const { useThemeStore } = await loadTheme();
    expect(useThemeStore.getState().liveMotion).toBe(true);
    expect(useThemeStore.getState().overrideReducedMotion).toBe(false);
    expect(document.documentElement.dataset.liveMotion).toBe('paused');
  });

  it.each([storageKey, 'supremeai_studio_theme_v2'])(
    'does not invent an opt-in when %s has no override field',
    async (key) => {
      const { useThemeStore } = await loadTheme({ liveMotion: true }, key);
      expect(useThemeStore.getState().overrideReducedMotion).toBe(false);
      expect(document.documentElement.dataset.liveMotion).toBe('paused');
    }
  );

  it.each([true, false])('preserves an explicitly saved override=%s', async (override) => {
    const { useThemeStore } = await loadTheme({ overrideReducedMotion: override });
    expect(useThemeStore.getState().overrideReducedMotion).toBe(override);
    expect(document.documentElement.dataset.liveMotion).toBe(override ? 'live' : 'paused');
  });

  it('rejects a non-boolean opt-in', async () => {
    const { useThemeStore } = await loadTheme({ overrideReducedMotion: 'true' });
    expect(useThemeStore.getState().overrideReducedMotion).toBe(false);
    expect(document.documentElement.dataset.liveMotion).toBe('paused');
  });

  it('keeps normal animation enabled when the OS has no reduced-motion preference', async () => {
    const { useThemeStore } = await loadTheme(undefined, storageKey, false);
    expect(useThemeStore.getState().overrideReducedMotion).toBe(false);
    expect(document.documentElement.dataset.liveMotion).toBe('live');
  });

  it('responds to OS changes, explicit opt-in/revocation and the master off switch', async () => {
    const { useThemeStore } = await loadTheme(undefined, storageKey, false);
    const store = useThemeStore.getState();
    store.setPrefersReducedMotion(true);
    expect(document.documentElement.dataset.liveMotion).toBe('paused');
    store.setOverrideReducedMotion(true);
    expect(document.documentElement.dataset.liveMotion).toBe('live');
    store.setLiveMotion(false);
    expect(document.documentElement.dataset.liveMotion).toBe('paused');
    store.setLiveMotion(true);
    store.setOverrideReducedMotion(false);
    expect(document.documentElement.dataset.liveMotion).toBe('paused');
    store.setPrefersReducedMotion(false);
    expect(document.documentElement.dataset.liveMotion).toBe('live');
  });

  it('falls back safely when saved JSON is corrupt', async () => {
    localStorage.setItem(storageKey, '{');
    const { useThemeStore } = await loadTheme();
    expect(useThemeStore.getState().overrideReducedMotion).toBe(false);
    expect(document.documentElement.dataset.liveMotion).toBe('paused');
  });

  it('uses the same effective-motion truth table for all consumers', async () => {
    const { selectThemeMotionEnabled } = await loadTheme();
    for (const liveMotion of [false, true]) {
      for (const prefersReducedMotion of [false, true]) {
        for (const overrideReducedMotion of [false, true]) {
          expect(
            selectThemeMotionEnabled({ liveMotion, prefersReducedMotion, overrideReducedMotion })
          ).toBe(liveMotion && (!prefersReducedMotion || overrideReducedMotion));
        }
      }
    }
  });

  it('preserves the local no-override default when remote config omits it', async () => {
    const { useThemeStore } = await loadTheme();
    useThemeStore.getState().applyRemoteThemeConfig({ liveMotion: true });
    expect(useThemeStore.getState().overrideReducedMotion).toBe(false);
    expect(document.documentElement.dataset.liveMotion).toBe('paused');
  });
});
