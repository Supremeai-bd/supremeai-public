import { vi } from 'vitest';

/**
 * Shared semantic-analyzer fetch stubs for intent/voice routing tests.
 * বাংলা মন্তব্য: analyzer network stub তিন test file-এ copy-paste হয়েছিল —
 * clone gate ধরায় এক জায়গায় রেখে সবাই import করে।
 */
export function stubAnalyzerUnavailable(): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new TypeError('network down');
    })
  );
}

export function stubAnalyzerIntent(intent: Record<string, unknown>): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(JSON.stringify({ source: 'gemini', intent }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
    )
  );
}
