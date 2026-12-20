// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequest as analyzeFace } from './avatar/analyze-face';
import { onRequest as analyzeIntent } from './intent/analyze';
import { onRequest as runSchedule } from './workspace/browser-schedules';

const apiKey = 'test-gemini-key-for-regression';
afterEach(() => vi.restoreAllMocks());

describe('Edge Gemini request defaults (#445)', () => {
  it.each(['avatar', 'intent', 'schedule'] as const)(
    'uses header authentication and Gemini 2.5-compatible config for %s',
    async (route) => {
      const geminiCalls: Array<{ url: URL; init?: RequestInit }> = [];
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const url = new URL(String(input));
        if (url.hostname === 'generativelanguage.googleapis.com') {
          geminiCalls.push({ url, init });
          const output =
            route === 'avatar'
              ? { faceFound: true }
              : route === 'intent'
                ? { primaryGoal: 'chat' }
                : { headline: 'OK', report: 'Page checked' };
          return Response.json({
            candidates: [{ content: { parts: [{ text: JSON.stringify(output) }] } }],
          });
        }
        if (url.href === 'https://example.com/probe')
          return new Response('<title>Test</title>Hello');
        if (url.pathname === '/api/v1/user/preferences') {
          if (init?.method === 'POST') return new Response(null, { status: 204 });
          return Response.json({
            preferences: {
              browser_schedules: [
                {
                  id: 's1',
                  targetUrl: 'https://example.com/probe',
                  instruction: 'Summarize page',
                },
              ],
            },
          });
        }
        return new Response(null, { status: 503 });
      });
      const handler =
        route === 'avatar' ? analyzeFace : route === 'intent' ? analyzeIntent : runSchedule;
      const response = await handler({
        env: { GEMINI_API_KEY: apiKey, SUPREMEAI_BACKEND_URL: 'https://backend.example.test' },
        // বাংলা মন্তব্য: intent, avatar ও schedule এখন Hono route — path-ভিত্তিক routing,
        // তাই আসল path দরকার (W2 আগে schedule-এর হ্যান্ডলার path পড়ত না)।
        request: new Request(
          `https://example.test/api/${
            route === 'intent'
              ? 'intent/analyze'
              : route === 'avatar'
                ? 'avatar/analyze-face'
                : 'workspace/browser-schedules'
          }`,
          {
            method: 'POST',
            headers: { Authorization: 'Bearer test-user', 'Content-Type': 'application/json' },
            body: JSON.stringify(
              route === 'avatar'
                ? { imageData: 'ZmFrZQ==' }
                : route === 'intent'
                  ? { prompt: 'Hello' }
                  : { action: 'run', id: 's1' }
            ),
          }
        ),
      });
      expect(response.status).toBe(200);
      expect(geminiCalls).toHaveLength(1);
      const { url, init } = geminiCalls[0];
      expect(url.pathname).toBe('/v1beta/models/gemini-2.5-pro:generateContent');
      expect(url.search).toBe('');
      expect(new Headers(init?.headers).get('x-goog-api-key')).toBe(apiKey);
      const body = JSON.parse(String(init?.body));
      expect(body.generationConfig).not.toHaveProperty('thinkingConfig.thinkingLevel');
      if (route !== 'avatar')
        expect(body.generationConfig.thinkingConfig).toEqual({ thinkingBudget: 128 });
    }
  );
});
