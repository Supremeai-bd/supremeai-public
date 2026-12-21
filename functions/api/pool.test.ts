// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { onRequest } from './pool/[[path]]';

describe('functions/api/pool — W4 hard-cut Edge Gateway relay', () => {
  it('গেটওয়ে আনসেট থাকলেও GET /api/pool/providers লোকাল ম্যানিফেস্ট দেয়', async () => {
    const res = await onRequest({
      env: {},
      request: new Request('https://app.test/api/pool/providers'),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { providers: Array<{ id: string }>; source: string };
    expect(body.source).toBe('edge');
    expect(body.providers.some((p) => p.id === 'gemini')).toBe(true);
  });

  it('লগইন ছাড়া 401 এবং সেশন সার্ভিস ডাউন থাকলে বা গেটওয়ে আনসেট থাকলে 503 ফেরত দেয়', async () => {
    const unauth = await onRequest(
      { env: {}, request: new Request('https://app.test/api/pool/keys') },
      async () => ({ valid: false, isGuest: true })
    );
    expect(unauth.status).toBe(401);

    const sessionDown = await onRequest(
      { env: {}, request: new Request('https://app.test/api/pool/keys') },
      async () => ({ valid: false, isGuest: false, unavailable: true })
    );
    expect(sessionDown.status).toBe(503);

    const gatewayUnset = await onRequest(
      { env: {}, request: new Request('https://app.test/api/pool/keys') },
      async () => ({ valid: true, isGuest: false, user_id: 'u1', email: 'u@x.com' })
    );
    expect(gatewayUnset.status).toBe(503);
  });

  it('SUPREMEAI_EDGE_GATEWAY_URL সেট থাকলে quota ও contribute রিকোয়েস্ট রিলে করে', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const target = String(input);
      if (target.endsWith('/api/pool/contribute') && init?.method === 'POST') {
        return Response.json({ status: 'accepted', provider: 'groq', bonus_earned: 100000 });
      }
      return Response.json({ user_id: 'u1', valid_keys_count: 3, daily_bonus_tokens: 300000 });
    }) as unknown as typeof fetch;

    const env = { SUPREMEAI_EDGE_GATEWAY_URL: 'https://edge.supremeai.test' };
    const authed = async () => ({ valid: true, isGuest: false, user_id: 'u1', email: 'u@x.com' });

    const quotaRes = await onRequest(
      { env, request: new Request('https://app.test/api/pool/quota') },
      authed,
      fetchImpl
    );
    expect(quotaRes.status).toBe(200);
    await expect(quotaRes.json()).resolves.toMatchObject({ daily_bonus_tokens: 300000 });

    const contributeRes = await onRequest(
      {
        env,
        request: new Request('https://app.test/api/pool/contribute', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ provider: 'groq', api_key: 'demo-key' }),
        }),
      },
      authed,
      fetchImpl
    );
    expect(contributeRes.status).toBe(200);
    await expect(contributeRes.json()).resolves.toMatchObject({
      status: 'accepted',
      bonus_earned: 100000,
    });
  });
});
