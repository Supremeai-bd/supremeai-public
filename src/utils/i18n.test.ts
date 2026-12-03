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
    finish(response({ newChat: 'Nouveau' }, 'auto-translated'));
    await Promise.all([a, b]);
    await loadLanguageDictionary('fr');
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('never fetches for the built-in English dictionary', async () => {
    const { getTranslation, loadLanguageDictionary } = await import('./i18n');
    const fetcher = vi.spyOn(globalThis, 'fetch');
    await loadLanguageDictionary('en');
    expect(fetcher).not.toHaveBeenCalled();
    expect(getTranslation('en')).toEqual(EN_DICT);
  });
});
