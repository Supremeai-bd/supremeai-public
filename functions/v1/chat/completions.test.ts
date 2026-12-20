// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { onRequest, resetV1ChatRateLimitForTests } from './completions';

describe('/v1/chat/completions edge endpoint', () => {
  beforeEach(() => {
    resetV1ChatRateLimitForTests();
  });

  it('rejects non-POST methods with 405', async () => {
    const res = await onRequest({
      env: {},
      request: new Request('https://example.test/v1/chat/completions', { method: 'GET' }),
    });
    expect(res.status).toBe(405);
  });

  it('rejects missing or placeholder caller auth with 401', async () => {
    const res = await onRequest({
      env: {},
      request: new Request('https://example.test/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: 'Bearer guest', 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }),
      }),
    });
    expect(res.status).toBe(401);
  });

  it('rejects disallowed browser Origin with 403', async () => {
    const res = await onRequest({
      env: {},
      request: new Request('https://example.test/v1/chat/completions', {
        method: 'POST',
        headers: {
          Origin: 'https://evil.example.com',
          Authorization: 'Bearer real-token-123',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }),
      }),
    });
    expect(res.status).toBe(403);
  });

  it('rejects empty messages array with 400', async () => {
    const res = await onRequest({
      env: {},
      request: new Request('https://example.test/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer real-token-123',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ messages: [] }),
      }),
    });
    expect(res.status).toBe(400);
  });
});
