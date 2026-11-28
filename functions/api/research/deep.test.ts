// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { handleDeepResearch } from './deep';

describe('Cloudflare Edge /api/research/deep multi-hop handler', () => {
  it('handles CORS preflight and validates empty queries', async () => {
    const optRes = await handleDeepResearch({
      request: new Request('https://supremeai-studio.pages.dev/api/research/deep', {
        method: 'OPTIONS',
        headers: { Origin: 'https://supremeai-studio.pages.dev' },
      }),
      env: {},
    });
    expect(optRes.status).toBe(204);

    const badRes = await handleDeepResearch({
      request: new Request('https://supremeai-studio.pages.dev/api/research/deep', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: '   ' }),
      }),
      env: {},
    });
    expect(badRes.status).toBe(400);
  });

  it('synthesizes multi-source research report using injected fetchImpl with zero live network calls', async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const host = new URL(String(input)).hostname;
      if (host === 'wikipedia.org' || host.endsWith('.wikipedia.org')) {
        return Response.json({
          query: { search: [{ title: 'WebAssembly', snippet: 'Portable binary-code format.' }] },
        });
      }
      if (host === 'export.arxiv.org') {
        return new Response(
          '<feed><entry><id>https://arxiv.org/abs/2401.12345</id><title>WASM Sandboxing</title><summary>Zero-cost isolation.</summary></entry></feed>',
          { status: 200 }
        );
      }
      return Response.json({});
    }) as unknown as typeof fetch;

    const res = await handleDeepResearch(
      {
        request: new Request('https://supremeai-studio.pages.dev/api/research/deep', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: 'WebAssembly sandboxing', max_steps: 5, language: 'bn' }),
        }),
        env: {},
      },
      { fetchImpl: mockFetch, skipUpstreamProxy: true }
    );

    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      source: string;
      total_sources: number;
      report: { title: string; sources: Array<{ url: string }> };
    };
    expect(data.source).toBe('edge-deep-research-multihop');
    expect(data.total_sources).toBeGreaterThanOrEqual(2);
    expect(
      data.report.sources.some((s) => {
        const host = new URL(s.url).hostname;
        return host === 'arxiv.org' || host.endsWith('.arxiv.org');
      })
    ).toBe(true);
  });
});
