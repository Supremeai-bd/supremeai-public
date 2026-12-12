import { safeStorage } from '../../../utils/safeStorage';

export function loadStoredArray<T>(key: string, requiredStringKeys: readonly string[]): T[] {
  try {
    const raw = safeStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (value): value is Record<string, unknown> =>
        Boolean(value) &&
        typeof value === 'object' &&
        requiredStringKeys.every(
          (key) => typeof (value as Record<string, unknown>)[key] === 'string'
        )
    ) as T[];
  } catch {
    return [];
  }
}
