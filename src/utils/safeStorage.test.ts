import { afterEach, describe, expect, it, vi } from 'vitest';
import { safeStorage } from './safeStorage';

// বাংলা মন্তব্য: Safari Private Mode, কঠোর WebView SecurityError এবং QuotaExceededError সহ
// সকল স্টোরেজ ব্যর্থতায় safeStorage-এর ক্র্যাশ-নিরাপদ আচরণ যাচাই (#309)।
describe('safeStorage (#309)', () => {
  const originalDescriptor = Object.getOwnPropertyDescriptor(window, 'localStorage');

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalDescriptor) {
      Object.defineProperty(window, 'localStorage', originalDescriptor);
    }
    safeStorage.clear();
  });

  it('persists and reads values normally when native storage is available', () => {
    expect(safeStorage.isNativeAvailable()).toBe(true);
    expect(safeStorage.setItem('theme', 'dark')).toBe(true);
    expect(safeStorage.getItem('theme')).toBe('dark');
    expect(safeStorage.length).toBeGreaterThanOrEqual(1);
    expect(safeStorage.key(0)).toBe('theme');

    safeStorage.removeItem('theme');
    expect(safeStorage.getItem('theme')).toBeNull();
  });

  it('falls back to in-memory storage when window.localStorage getter throws SecurityError', () => {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('Access is denied for this document.', 'SecurityError');
      },
    });

    expect(safeStorage.isNativeAvailable()).toBe(false);
    expect(safeStorage.setItem('session_draft', 'hello')).toBe(false);
    expect(safeStorage.getItem('session_draft')).toBe('hello');
    expect(safeStorage.length).toBe(1);
    expect(safeStorage.key(0)).toBe('session_draft');

    safeStorage.removeItem('session_draft');
    expect(safeStorage.getItem('session_draft')).toBeNull();
  });

  it('falls back cleanly when setItem throws QuotaExceededError', () => {
    const quotaBrokenStorage: Storage = {
      length: 0,
      clear: () => {},
      getItem: () => null,
      key: () => null,
      removeItem: () => {},
      setItem: () => {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      },
    };

    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: quotaBrokenStorage,
    });

    expect(safeStorage.isNativeAvailable()).toBe(false);
    expect(safeStorage.setItem('large_payload', 'cached-in-ram')).toBe(false);
    expect(safeStorage.getItem('large_payload')).toBe('cached-in-ram');
  });

  // বাংলা মন্তব্য: quota failure-এর পর একই key-এর পুরোনো disk value যেন নতুন RAM value না ঢাকে।
  function failNativeWrites() {
    return vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });
  }

  it('reads the newest failed overwrite instead of the stale native value', () => {
    safeStorage.setItem('sessions', 'saved-before');
    failNativeWrites();
    expect(safeStorage.setItem('sessions', 'unsaved-newer')).toBe(false);
    expect(localStorage.getItem('sessions')).toBe('saved-before');
    expect(safeStorage.getItem('sessions')).toBe('unsaved-newer');
  });

  it('keeps the latest repeated fallback write, including an empty string', () => {
    safeStorage.setItem('draft', 'saved-before');
    failNativeWrites();
    expect(safeStorage.setItem('draft', 'revision-one')).toBe(false);
    expect(safeStorage.getItem('draft')).toBe('revision-one');
    expect(safeStorage.setItem('draft', '')).toBe(false);
    expect(safeStorage.getItem('draft')).toBe('');
  });

  it('uses the new JSON snapshot after a quota failure', () => {
    safeStorage.setJson('history', [{ title: 'Before' }]);
    failNativeWrites();
    expect(safeStorage.setJson('history', [{ title: 'After' }])).toBe(false);
    expect(safeStorage.getJson('history', [])).toEqual([{ title: 'After' }]);
  });

  it('drops the fallback after a successful retry and follows later native changes', () => {
    safeStorage.setItem('draft', 'saved-before');
    const write = failNativeWrites();
    expect(safeStorage.setItem('draft', 'unsaved')).toBe(false);
    expect(safeStorage.getItem('draft')).toBe('unsaved');
    write.mockRestore();
    expect(safeStorage.setItem('draft', 'persisted-retry')).toBe(true);
    expect(localStorage.getItem('draft')).toBe('persisted-retry');
    localStorage.setItem('draft', 'other-tab-update');
    expect(safeStorage.getItem('draft')).toBe('other-tab-update');
  });

  it('removes both the fallback and the old native snapshot', () => {
    safeStorage.setItem('draft', 'saved-before');
    failNativeWrites();
    safeStorage.setItem('draft', 'unsaved');
    safeStorage.removeItem('draft');
    expect(safeStorage.getItem('draft')).toBeNull();
    expect(localStorage.getItem('draft')).toBeNull();
  });

  it('clears pending fallback writes together with native values', () => {
    safeStorage.setItem('draft', 'saved-before');
    failNativeWrites();
    safeStorage.setItem('draft', 'unsaved');
    safeStorage.clear();
    expect(safeStorage.getItem('draft')).toBeNull();
    expect(localStorage.getItem('draft')).toBeNull();
  });

  it('handles JSON serialization, deserialization, and malformed payloads safely', () => {
    expect(safeStorage.setJson('prefs', { compact: true, count: 3 })).toBe(true);
    expect(safeStorage.getJson('prefs', { compact: false, count: 0 })).toEqual({
      compact: true,
      count: 3,
    });

    safeStorage.setItem('corrupt_json', '{not-valid-json');
    expect(safeStorage.getJson('corrupt_json', { fallback: true })).toEqual({
      fallback: true,
    });
  });
});
