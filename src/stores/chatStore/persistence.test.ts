import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSession } from '../../types';
import { safeStorage } from '../../utils/safeStorage';
import { DEFAULT_WORKBENCH_RUN_SETTINGS } from '../../utils/workbenchUtils';
import {
  loadSavedRunSettings,
  persistSessionsSafely,
  RUN_SETTINGS_STORAGE_KEY,
  STORAGE_KEY,
} from './persistence';

beforeEach(() => {
  safeStorage.removeItem(STORAGE_KEY);
  safeStorage.removeItem(RUN_SETTINGS_STORAGE_KEY);
});
afterEach(() => {
  vi.restoreAllMocks();
  safeStorage.removeItem(STORAGE_KEY);
  safeStorage.removeItem(RUN_SETTINGS_STORAGE_KEY);
});

const sessions = (): ChatSession[] => [
  {
    id: 'local-session',
    title: 'Local test',
    createdAt: 1,
    updatedAt: 1,
    model: 'auto',
    roleId: 'general',
    messages: [
      {
        id: 'old',
        role: 'user',
        content: 'Keep history',
        timestamp: 1,
        attachment: { name: 'image.png', mimeType: 'image/png', data: 'x'.repeat(3000) },
      },
      {
        id: 'audio',
        role: 'assistant',
        content: 'Keep transcript',
        timestamp: 2,
        attachment: { name: 'voice.wav', mimeType: 'audio/wav', data: 'a'.repeat(5000) },
      },
      {
        id: 'recent',
        role: 'user',
        content: 'Keep recent',
        timestamp: 3,
        attachment: { name: 'recent.png', mimeType: 'image/png', data: 'y'.repeat(3000) },
      },
    ],
  },
];

describe('chat persistence extraction contract', () => {
  it.each(['', '{invalid-json'])('falls back for malformed/empty settings: %s', (raw) => {
    safeStorage.setItem(RUN_SETTINGS_STORAGE_KEY, raw);
    expect(loadSavedRunSettings()).toBe(DEFAULT_WORKBENCH_RUN_SETTINGS);
  });
  it('preserves missing/read-failure defaults and merges saved partial settings', () => {
    expect(loadSavedRunSettings()).toBe(DEFAULT_WORKBENCH_RUN_SETTINGS);
    safeStorage.setItem(RUN_SETTINGS_STORAGE_KEY, JSON.stringify({ agentLoopEnabled: false }));
    expect(loadSavedRunSettings()).toEqual({
      ...DEFAULT_WORKBENCH_RUN_SETTINGS,
      agentLoopEnabled: false,
    });
    vi.spyOn(safeStorage, 'getItem').mockImplementation(() => {
      throw new Error('read denied');
    });
    expect(loadSavedRunSettings()).toBe(DEFAULT_WORKBENCH_RUN_SETTINGS);
  });
  it('writes audio-compacted copies without mutating in-memory playback or pruning images on success', () => {
    const input = sessions();
    const before = JSON.stringify(input);
    const write = vi.spyOn(safeStorage, 'setItem');
    persistSessionsSafely(input);
    expect(write).toHaveBeenCalledTimes(1);
    const stored = JSON.parse(safeStorage.getItem(STORAGE_KEY)!);
    expect(
      stored[0].messages.map((m: { attachment: { data: string } }) => m.attachment.data.length)
    ).toEqual([3000, 0, 3000]);
    expect(JSON.stringify(input)).toBe(before);
  });
  it('retries only on a failed native write and preserves all text plus recent image data', () => {
    const input = sessions();
    const before = JSON.stringify(input);
    const write = vi
      .spyOn(safeStorage, 'setItem')
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);
    persistSessionsSafely(input);
    expect(write).toHaveBeenCalledTimes(2);
    expect(write.mock.calls.map(([key]) => key)).toEqual([STORAGE_KEY, STORAGE_KEY]);
    const stored = JSON.parse(write.mock.calls[1][1]);
    expect(stored[0].messages.map((m: { content: string }) => m.content)).toEqual([
      'Keep history',
      'Keep transcript',
      'Keep recent',
    ]);
    expect(
      stored[0].messages.map((m: { attachment: { data: string } }) => m.attachment.data.length)
    ).toEqual([0, 0, 3000]);
    expect(JSON.stringify(input)).toBe(before);
  });
  it('uses the existing memory fallback when both native writes throw', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    const input = sessions();
    expect(() => persistSessionsSafely(input)).not.toThrow();
    const stored = JSON.parse(safeStorage.getItem(STORAGE_KEY)!);
    expect(stored[0].messages[0].attachment.data).toBe('');
    expect(stored[0].messages[2].attachment.data).toHaveLength(3000);
    expect(input[0].messages[1].attachment?.data).toHaveLength(5000);
  });
});
