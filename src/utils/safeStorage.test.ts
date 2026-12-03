import { afterEach, describe, expect, it } from 'vitest';
import { safeStorage } from './safeStorage';

// বাংলা মন্তব্য: Safari Private Mode, কঠোর WebView SecurityError এবং QuotaExceededError সহ
// সকল স্টোরেজ ব্যর্থতায় safeStorage-এর ক্র্যাশ-নিরাপদ আচরণ যাচাই (#309)।
describe('safeStorage (#309)', () => {
  const originalDescriptor = Object.getOwnPropertyDescriptor(window, 'localStorage');

  afterEach(() => {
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
