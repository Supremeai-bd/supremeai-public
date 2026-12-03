import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EN_DICT } from '../locales/en';

const storage = vi.hoisted(() => new Map<string, string>());
vi.mock('./safeStorage', () => ({
  safeStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  },
}));
vi.mock('../stores/useAppPreferencesStore', () => ({ useAppPreferencesStore: vi.fn() }));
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
