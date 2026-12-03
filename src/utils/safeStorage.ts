/**
 * Safari Private Mode, কঠোর WebView এবং Quota-পূর্ণ ব্রাউজার পরিবেশের জন্য
 * ক্র্যাশ-নিরাপদ স্টোরেজ র‍্যাপার (Issue #309)।
 *
 * বাংলা মন্তব্য: কিছু ব্রাউজার/WebView-এ `window.localStorage` প্রপার্টি পড়া বা
 * `getItem`/`setItem` কল করলেই `SecurityError` অথবা `QuotaExceededError` ছোড়ে।
 * `safeStorage` নেটিভ `localStorage` উপলব্ধ ও কার্যকর থাকলে সরাসরি সেখানে পড়ে/লেখে,
 * এবং কোনো ত্রুটি ঘটলে স্বচ্ছভাবে ইন-মেমোরি ফলব্যাক `Map`-এ সুইচ করে যাতে রেন্ডার বা
 * বুটস্ট্র্যাপ কখনো ক্র্যাশ না করে।
 */

const memoryFallback = new Map<string, string>();

function resolveNativeLocalStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && 'localStorage' in window) {
      const candidate = window.localStorage;
      if (candidate && typeof candidate.getItem === 'function') {
        return candidate;
      }
      return null;
    }
    const candidate = (globalThis as { localStorage?: Storage }).localStorage;
    if (candidate && typeof candidate.getItem === 'function') {
      return candidate;
    }
    return null;
  } catch {
    return null;
  }
}

export interface SafeStorage extends Storage {
  /** Returns `true` when persisted to native `localStorage`, `false` when stored in memory fallback. */
  setItem(key: string, value: string): boolean;
  /** Parses JSON safely, returning `fallback` when absent or malformed. */
  getJson<T>(key: string, fallback: T): T;
  /** Serializes JSON safely; returns `true` when persisted to native `localStorage`. */
  setJson(key: string, value: unknown): boolean;
  /** Checks whether native `localStorage` can currently be accessed without throwing. */
  isNativeAvailable(): boolean;
}

export const safeStorage: SafeStorage = {
  get length(): number {
    const native = resolveNativeLocalStorage();
    if (native) {
      try {
        return native.length;
      } catch {
        // Fall through to memory fallback size
      }
    }
    return memoryFallback.size;
  },

  key(index: number): string | null {
    const native = resolveNativeLocalStorage();
    if (native) {
      try {
        return native.key(index);
      } catch {
        // Fall through to memory fallback keys
      }
    }
    return Array.from(memoryFallback.keys())[index] ?? null;
  },

  getItem(key: string): string | null {
    // বাংলা মন্তব্য: ব্যর্থ write-এর নতুন RAM value পুরোনো disk snapshot-এর চেয়ে অগ্রাধিকার পাবে।
    const pendingValue = memoryFallback.get(key);
    if (pendingValue !== undefined) return pendingValue;
    const native = resolveNativeLocalStorage();
    if (native) {
      try {
        const value = native.getItem(key);
        if (value !== null) {
          return value;
        }
        return memoryFallback.get(key) ?? null;
      } catch {
        return memoryFallback.get(key) ?? null;
      }
    }
    return memoryFallback.get(key) ?? null;
  },

  setItem(key: string, value: string): boolean {
    const strValue = String(value);
    const native = resolveNativeLocalStorage();
    if (native) {
      try {
        native.setItem(key, strValue);
        memoryFallback.delete(key);
        return true;
      } catch {
        memoryFallback.set(key, strValue);
        return false;
      }
    }
    memoryFallback.set(key, strValue);
    return false;
  },

  removeItem(key: string): void {
    memoryFallback.delete(key);
    const native = resolveNativeLocalStorage();
    if (native) {
      try {
        native.removeItem(key);
      } catch {
        // Ignore restricted WebView / Private Mode SecurityError
      }
    }
  },

  clear(): void {
    memoryFallback.clear();
    const native = resolveNativeLocalStorage();
    if (native) {
      try {
        native.clear();
      } catch {
        // Ignore restricted WebView / Private Mode SecurityError
      }
    }
  },

  getJson<T>(key: string, fallback: T): T {
    const raw = safeStorage.getItem(key);
    if (raw === null || raw === '') return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  },

  setJson(key: string, value: unknown): boolean {
    try {
      return safeStorage.setItem(key, JSON.stringify(value));
    } catch {
      return false;
    }
  },

  isNativeAvailable(): boolean {
    const native = resolveNativeLocalStorage();
    if (!native) return false;
    const probeKey = '__supremeai_storage_probe__';
    try {
      native.setItem(probeKey, '1');
      native.removeItem(probeKey);
      return true;
    } catch {
      return false;
    }
  },
};
