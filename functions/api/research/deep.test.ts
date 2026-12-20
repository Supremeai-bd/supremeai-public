import { describe, it, expect } from 'vitest';
import { onRequest } from './deep';

describe('functions/api/research/deep thin-proxy', () => {
  it('returns 503 when SUPREMEAI_EDGE_GATEWAY_URL is unset', async () => {
    const res = await onRequest({
      request: new Request('https://example.com/api/research/deep', { method: 'POST', body: '{}' }),
      env: {},
      params: {},
      waitUntil: () => {},
      next: async () => new Response('Not found', { status: 404 }),
    } as any);
    expect(res.status).toBe(503);
  });

  it('exports onRequest handler', () => {
    expect(typeof onRequest).toBe('function');
  });
});
