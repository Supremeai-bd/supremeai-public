import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { EN_DICT } from '../locales/en';

const storage = vi.hoisted(() => new Map<string, string>());
const preferences = vi.hoisted(() => ({ language: 'fr', setLanguage: vi.fn() }));
vi.mock('./safeStorage', () => ({
  safeStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  },
}));
vi.mock('../stores/useAppPreferencesStore', () => ({
  useAppPreferencesStore: Object.assign(
    vi.fn((selector: (state: typeof preferences) => unknown) => selector(preferences)),
    { getState: () => preferences }
  ),
}));
vi.mock('../config/env', () => ({ resolveApiUrl: (path: string) => path }));

const cacheKey = 'supremeai_i18n_cache_fr';
const response = (translations: Record<string, unknown>, source = 'database', lang = 'fr') =>
  Response.json({ lang, source, translations });

// বাংলা মন্তব্য: source-aware cache পরীক্ষা; dictionary mock দিয়ে production freshness দাবি নয়।
describe('database-first language dictionary cache', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
    storage.clear();
  });

  it('renders a cached dictionary immediately but revalidates it with the API', async () => {
    storage.set(cacheKey, JSON.stringify({ newChat: 'Ancien' }));
    const { getTranslation, loadLanguageDictionary } = await import('./i18n');
    expect(getTranslation('fr').newChat).toBe('Ancien');
    const fetcher = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(response({ newChat: 'Nouveau' }));
    await loadLanguageDictionary('fr');
    expect(fetcher).toHaveBeenCalledOnce();
    expect(getTranslation('fr').newChat).toBe('Nouveau');
  });

  it('does not persist or mark fallback English as a successfully loaded foreign dictionary', async () => {
    const { getTranslation, loadLanguageDictionary } = await import('./i18n');
    const fetcher = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(response(EN_DICT, 'fallback-en'))
      .mockResolvedValueOnce(response({ newChat: 'Nouveau' }));
    await loadLanguageDictionary('fr');
    expect(storage.has(cacheKey)).toBe(false);
    expect(getTranslation('fr').newChat).toBe(EN_DICT.newChat);
    await loadLanguageDictionary('fr');
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(getTranslation('fr').newChat).toBe('Nouveau');
  });

  it('retains the localized cache on API fallback and on network failure', async () => {
    storage.set(cacheKey, JSON.stringify({ newChat: 'Hors ligne' }));
    const { getTranslation, loadLanguageDictionary } = await import('./i18n');
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(response(EN_DICT, 'fallback-en'))
      .mockRejectedValueOnce(new Error('offline'));
    await loadLanguageDictionary('fr');
    await loadLanguageDictionary('fr');
    expect(getTranslation('fr').newChat).toBe('Hors ligne');
    expect(JSON.parse(storage.get(cacheKey)!).newChat).toBe('Hors ligne');
  });

  it.each([
    ['wrong locale', { lang: 'es', source: 'database', translations: { newChat: 'Incorrect' } }],
    [
      'invalid values',
      { lang: 'fr', source: 'database', translations: { newChat: { label: 'bad' } } },
    ],
    ['unknown source', { lang: 'fr', source: 'surprise', translations: { newChat: 'Incorrect' } }],
    ['array', { lang: 'fr', source: 'database', translations: ['bad'] }],
  ])('rejects %s payloads and permits a subsequent retry', async (_name, body) => {
    const { getTranslation, loadLanguageDictionary } = await import('./i18n');
    const fetcher = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json(body))
      .mockResolvedValueOnce(response({ newChat: 'Nouveau' }));
    await loadLanguageDictionary('fr');
    expect(storage.has(cacheKey)).toBe(false);
    expect(getTranslation('fr').newChat).toBe(EN_DICT.newChat);
    await loadLanguageDictionary('fr');
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(getTranslation('fr').newChat).toBe('Nouveau');
  });

  it('ignores malformed cached values and fills missing keys without storing English fallbacks', async () => {
    storage.set(cacheKey, JSON.stringify({ newChat: 42 }));
    const { getTranslation, loadLanguageDictionary } = await import('./i18n');
    expect(getTranslation('fr').newChat).toBe(EN_DICT.newChat);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(response({ newChat: 'Nouveau' }));
    await loadLanguageDictionary('fr');
    expect(getTranslation('fr').emptyGuestGreeting).toBe(EN_DICT.emptyGuestGreeting);
    expect(JSON.parse(storage.get(cacheKey)!)).toEqual({ newChat: 'Nouveau' });
  });

  it('shares concurrent loads and avoids refetching a successful dictionary in the same session', async () => {
    const { loadLanguageDictionary } = await import('./i18n');
    let finish!: (value: Response) => void;
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const a = loadLanguageDictionary('fr');
    const b = loadLanguageDictionary('fr');
    expect(fetcher).toHaveBeenCalledOnce();
    finish(
      Response.json({
        lang: 'fr',
        source: 'auto-translated',
        complete: true,
        persisted: true,
        translations: { ...EN_DICT, newChat: 'Nouveau' },
      })
    );
    await Promise.all([a, b]);
    await loadLanguageDictionary('fr');
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('forwards the existing account credential for protected missing-key backfill, never in the URL', async () => {
    storage.set('supremeai_access_token', 'test-only-account-token');
    const { loadLanguageDictionary } = await import('./i18n');
    const fetcher = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(response({ newChat: 'Nouveau' }));
    await loadLanguageDictionary('fr');
    expect(fetcher).toHaveBeenCalledWith(
      '/api/i18n/fr',
      expect.objectContaining({
        headers: { Authorization: 'Bearer test-only-account-token' },
        cache: 'no-store',
      })
    );
  });

  it('never fetches for the built-in English dictionary', async () => {
    const { getTranslation, loadLanguageDictionary } = await import('./i18n');
    const fetcher = vi.spyOn(globalThis, 'fetch');
    await loadLanguageDictionary('en');
    expect(fetcher).not.toHaveBeenCalled();
    expect(getTranslation('en')).toEqual(EN_DICT);
  });
});

// বাংলা মন্তব্য: DB-তে নতুন dictionary থাকলে নতুন locale file ছাড়াই menu discovery।
describe('runtime language catalog', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
  });
  it('adds a new database locale once and exposes it to the selector', async () => {
    const { loadAvailableLanguages, APP_LANGUAGE_OPTIONS } = await import('./i18n');
    const fetcher = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({
        source: 'database',
        languages: ['it', 'sr-latn', '<script>'],
      })
    );
    await Promise.all([loadAvailableLanguages(), loadAvailableLanguages()]);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(APP_LANGUAGE_OPTIONS.find((option) => option.id === 'it')?.nativeLabel).toBe('italiano');
    expect(APP_LANGUAGE_OPTIONS.some((option) => option.id === '<script>')).toBe(false);
  });
  it('allows retry after catalog failure', async () => {
    const { loadAvailableLanguages, APP_LANGUAGE_OPTIONS } = await import('./i18n');
    const fetcher = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockResolvedValueOnce(Response.json({ source: 'database', languages: ['it'] }));
    await loadAvailableLanguages();
    await loadAvailableLanguages();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(APP_LANGUAGE_OPTIONS.some((option) => option.id === 'it')).toBe(true);
  });
});

// বাংলা মন্তব্য: অসম্পূর্ণ/অসংরক্ষিত response-কে session-complete বলা যাবে না।
describe('dictionary completeness and persistence truth', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
    storage.clear();
  });

  it('retries a partial database dictionary and merges durable partial progress', async () => {
    const { loadLanguageDictionary, getTranslation, getDictionaryStatus } = await import('./i18n');
    const fetcher = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        Response.json({
          lang: 'fr',
          source: 'database',
          complete: false,
          persisted: true,
          translations: { newChat: 'Nouveau' },
        })
      )
      .mockResolvedValueOnce(
        Response.json({
          lang: 'fr',
          source: 'database',
          complete: false,
          persisted: true,
          translations: { emptyGuestGreeting: 'Bonjour' },
        })
      );
    await loadLanguageDictionary('fr');
    expect(getDictionaryStatus('fr')).toBe('partial');
    await loadLanguageDictionary('fr');
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(getTranslation('fr').newChat).toBe('Nouveau');
    expect(JSON.parse(storage.get(cacheKey)!)).toEqual({
      newChat: 'Nouveau',
      emptyGuestGreeting: 'Bonjour',
    });
  });

  it('renders unsaved translations without replacing the durable disk cache or suppressing retries', async () => {
    storage.set(cacheKey, JSON.stringify({ newChat: 'Durable' }));
    const { loadLanguageDictionary, getTranslation, getDictionaryStatus } = await import('./i18n');
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      Response.json({
        lang: 'fr',
        source: 'auto-translated',
        translations: { newChat: 'Temporary' },
        complete: true,
        persisted: false,
      })
    );
    await loadLanguageDictionary('fr');
    expect(getTranslation('fr').newChat).toBe('Temporary');
    expect(getDictionaryStatus('fr')).toBe('unsaved');
    expect(JSON.parse(storage.get(cacheKey)!)).toEqual({ newChat: 'Durable' });
    await loadLanguageDictionary('fr');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('does not trust complete:true when keys are missing or blank', async () => {
    const { loadLanguageDictionary, getDictionaryStatus } = await import('./i18n');
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      Response.json({
        lang: 'fr',
        source: 'database',
        complete: true,
        persisted: true,
        translations: { newChat: '   ' },
      })
    );
    await loadLanguageDictionary('fr');
    expect(getDictionaryStatus('fr')).not.toBe('ready');
    await loadLanguageDictionary('fr');
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(storage.has(cacheKey)).toBe(false);
  });

  it('reports unavailable on a rejected HTTP response without losing cached text', async () => {
    storage.set(cacheKey, JSON.stringify({ newChat: 'Durable' }));
    const { loadLanguageDictionary, getDictionaryStatus, getTranslation } = await import('./i18n');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 503 }));
    await loadLanguageDictionary('fr');
    expect(getDictionaryStatus('fr')).toBe('unavailable');
    expect(getTranslation('fr').newChat).toBe('Durable');
  });
});

// বাংলা মন্তব্য: real timers/provider নয়; bounded UI continuation, account/screen lifecycle যাচাই।
describe('automatic dictionary batch continuation', () => {
  const keys = Object.keys(EN_DICT);
  const partial = (overrides: Record<string, unknown> = {}) =>
    Response.json({
      lang: 'fr',
      source: 'auto-translated',
      persisted: true,
      complete: false,
      sourceVersion: 'source-v1',
      missingKeys: keys.slice(1),
      translations: { [keys[0]]: 'Premier' },
      ...overrides,
    });
  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
    vi.useFakeTimers();
    storage.clear();
    preferences.language = 'fr';
    storage.set('supremeai_access_token', 'test-only-account-token');
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('continues paced durable partial batches to a complete dictionary without another switch', async () => {
    const { loadLanguageDictionary, getDictionaryStatus, getTranslation } = await import('./i18n');
    const fetcher = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(partial())
      .mockResolvedValueOnce(
        partial({ missingKeys: keys.slice(2), translations: { [keys[1]]: 'Deuxième' } })
      )
      .mockResolvedValueOnce(
        partial({
          complete: true,
          missingKeys: [],
          translations: { ...EN_DICT, newChat: 'Nouveau' },
        })
      );
    await Promise.all([loadLanguageDictionary('fr'), loadLanguageDictionary('fr')]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(getDictionaryStatus('fr')).toBe('partial');
    await vi.advanceTimersByTimeAsync(1999);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetcher).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2000);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(getDictionaryStatus('fr')).toBe('ready');
    expect(getTranslation('fr').newChat).toBe('Nouveau');
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['logout', 'token rotation', 'language switch', 'hidden page', 'offline'])(
    'stops queued continuation after %s',
    async (reason) => {
      const { loadLanguageDictionary } = await import('./i18n');
      const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => partial());
      await loadLanguageDictionary('fr');
      if (reason === 'logout') storage.delete('supremeai_access_token');
      if (reason === 'token rotation') storage.set('supremeai_access_token', 'another-test-token');
      if (reason === 'language switch') preferences.language = 'es';
      if (reason === 'hidden page')
        vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      if (reason === 'offline') vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      await vi.advanceTimersByTimeAsync(30000);
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    }
  );

  it.each([
    { persisted: false },
    { error: 'save-failed' },
    { error: 'sign-in-required' },
    { sourceVersion: undefined },
    { missingKeys: undefined },
    { missingKeys: [42] },
  ])('does not automatically retry unsafe or legacy metadata: %j', async (metadata) => {
    const { loadLanguageDictionary } = await import('./i18n');
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => partial(metadata));
    await loadLanguageDictionary('fr');
    await vi.advanceTimersByTimeAsync(60000);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not auto-generate for an absent account credential', async () => {
    storage.clear();
    const { loadLanguageDictionary } = await import('./i18n');
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => partial());
    await loadLanguageDictionary('fr');
    await vi.advanceTimersByTimeAsync(60000);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('stops on repeated no-progress snapshots rather than polling indefinitely', async () => {
    const { loadLanguageDictionary, getDictionaryStatus } = await import('./i18n');
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => partial());
    await loadLanguageDictionary('fr');
    await vi.advanceTimersByTimeAsync(300000);
    expect(fetcher).toHaveBeenCalledTimes(11);
    expect(getDictionaryStatus('fr')).toBe('partial');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('bounds total requests even if the source changes every time', async () => {
    const { loadLanguageDictionary } = await import('./i18n');
    let version = 0;
    const fetcher = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => partial({ sourceVersion: `v${version++}` }));
    await loadLanguageDictionary('fr');
    await vi.advanceTimersByTimeAsync(900000);
    expect(fetcher).toHaveBeenCalledTimes(64);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not persist a delayed response after its account credential changed', async () => {
    const { loadLanguageDictionary, getDictionaryStatus } = await import('./i18n');
    let finish!: (value: Response) => void;
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const job = loadLanguageDictionary('fr');
    storage.set('supremeai_access_token', 'different-test-account');
    finish(partial());
    await job;
    expect(storage.has(cacheKey)).toBe(false);
    expect(getDictionaryStatus('fr')).toBe('unavailable');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops before another request when a sleeping tab exceeds the wall-clock budget', async () => {
    const { loadLanguageDictionary } = await import('./i18n');
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => partial());
    await loadLanguageDictionary('fr');
    vi.setSystemTime(Date.now() + 13 * 60 * 1000);
    await vi.advanceTimersByTimeAsync(2000);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('shares an explicit refresh with a scheduled batch instead of issuing overlapping requests', async () => {
    const { loadLanguageDictionary } = await import('./i18n');
    let finish!: (value: Response) => void;
    const fetcher = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(partial())
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          })
      );
    await loadLanguageDictionary('fr');
    const one = loadLanguageDictionary('fr');
    const two = loadLanguageDictionary('fr');
    await vi.advanceTimersByTimeAsync(4000);
    expect(fetcher).toHaveBeenCalledTimes(2);
    finish(partial({ complete: true, missingKeys: [], translations: EN_DICT }));
    await Promise.all([one, two]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rechecks credential ownership after asynchronous response body parsing', async () => {
    const { loadLanguageDictionary } = await import('./i18n');
    let finish!: (value: unknown) => void;
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    } as Response);
    const job = loadLanguageDictionary('fr');
    await Promise.resolve();
    storage.delete('supremeai_access_token');
    finish({ lang: 'fr', source: 'database', persisted: true, translations: { newChat: 'Old' } });
    await job;
    expect(storage.has(cacheKey)).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('resumes the selected locale on visibility return and removes lifecycle listeners on unmount', async () => {
    const { useI18n, getDictionaryStatus } = await import('./i18n');
    let dictionaryRequests = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (String(url).endsWith('/languages'))
        return Response.json({ source: 'database', languages: ['fr'] });
      dictionaryRequests++;
      return dictionaryRequests === 1
        ? partial()
        : partial({ complete: true, missingKeys: [], translations: EN_DICT });
    });
    const hook = renderHook(() => useI18n());
    await act(async () => {
      await Promise.resolve();
    });
    expect(dictionaryRequests).toBe(1);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(dictionaryRequests).toBe(1);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(dictionaryRequests).toBe(2);
    expect(getDictionaryStatus('fr')).toBe('ready');
    hook.unmount();
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    expect(dictionaryRequests).toBe(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  // বাংলা মন্তব্য (2027-01-01 audit): হাতে-লেখা bn ক্যাটালগ আগে runtime-এ কোথাও লোড হত না।
  it('serves the hand-written Bengali catalog without any network call', async () => {
    const { getTranslation, loadLanguageDictionary, getDictionaryStatus } = await import('./i18n');
    const { BN_DICT } = await import('../locales/bn');
    const fetcher = vi.spyOn(globalThis, 'fetch');
    await loadLanguageDictionary('bn');
    expect(fetcher).not.toHaveBeenCalled();
    expect(getTranslation('bn').newChat).toBe(BN_DICT.newChat);
    expect(Object.keys(getTranslation('bn')).length).toBeGreaterThanOrEqual(
      Object.keys(EN_DICT).length
    );
    expect(getDictionaryStatus('bn')).toBe('ready');
    // একই session-এ আবার চাইলেও নেটওয়ার্ক নেই
    await loadLanguageDictionary('bn');
    expect(fetcher).not.toHaveBeenCalled();
  });

  // বাংলা মন্তব্য (dialect root-fix): bn-* উপভাষা নেটওয়ার্ক পথেই থাকে; সার্ভারের static
  // প্রমিত-বাংলা fallback এখন গৃহীত হয় (আগে শুধু database/auto-translated নয়তো 'unavailable')।
  it('accepts the static Bangla base for a dialect instead of staying unavailable', async () => {
    const { getTranslation, loadLanguageDictionary, getDictionaryStatus } = await import('./i18n');
    const { BN_DICT } = await import('../locales/bn');
    const fetcher = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({
        lang: 'bn-ctg',
        source: 'static',
        complete: true,
        persisted: true,
        translations: { ...EN_DICT, ...BN_DICT },
      })
    );
    await loadLanguageDictionary('bn-ctg');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(String(fetcher.mock.calls[0][0])).toBe('/api/i18n/bn-ctg');
    expect(getDictionaryStatus('bn-ctg')).toBe('ready');
    expect(getTranslation('bn-ctg').newChat).toBe(BN_DICT.newChat);
    expect(storage.get('supremeai_i18n_cache_bn-ctg')).not.toBeNull();
  });
});
