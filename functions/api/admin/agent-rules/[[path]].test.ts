// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequest } from './[[path]]';

const AUTH_ENV = {
  ADMIN_KEY: 'adm-secret',
  SUPREMEAI_CORE_URL: 'https://core.test',
  SUPREMEAI_API_TOKEN: 'svc-token',
};

function ctx(
  path: string,
  env?: Record<string, string | undefined>,
  init?: RequestInit
): { request: Request; env?: Record<string, string | undefined> } {
  return { request: new Request(`https://studio.test${path}`, init), env };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('agent-rules Edge route (OA-002)', () => {
  it('answers CORS preflight without credentials', async () => {
    const res = await onRequest(
      ctx('/api/admin/agent-rules/summary', undefined, { method: 'OPTIONS' })
    );
    expect(res.status).toBe(204);
  });

  it('rejects a missing credential with 401', async () => {
    const res = await onRequest(ctx('/api/admin/agent-rules/summary'));
    expect(res.status).toBe(401);
  });

  it('rejects a wrong admin key with 403 (no session fetch needed)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('session lookup must not be required for the key path');
      })
    );
    const res = await onRequest(
      ctx(
        '/api/admin/agent-rules/summary',
        { ADMIN_KEY: 'right' },
        {
          headers: { 'X-Admin-Token': 'wrong' },
        }
      )
    );
    expect(res.status).toBe(403);
  });

  it('forwards an authorized request to core with the service token', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://core.test/admin-api/agent-rules/summary');
      expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer svc-token');
      return Response.json({ ssot: '.github/constitution/rules.yml' });
    }) as unknown as typeof fetch;

    const res = await onRequest(
      ctx('/api/admin/agent-rules/summary', AUTH_ENV, {
        headers: { 'X-Admin-Token': 'adm-secret' },
      }),
      fetchImpl
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ssot: '.github/constitution/rules.yml' });
  });

  it('fails closed with 503 when no core service token is configured', async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const res = await onRequest(
      ctx(
        '/api/admin/agent-rules/summary',
        { ADMIN_KEY: 'adm-secret' },
        {
          headers: { 'X-Admin-Token': 'adm-secret' },
        }
      ),
      fetchImpl
    );
    expect(res.status).toBe(503);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown suffix under the owned prefix', async () => {
    const res = await onRequest(
      ctx('/api/admin/agent-rules/bogus', AUTH_ENV, {
        headers: { 'X-Admin-Token': 'adm-secret' },
      })
    );
    expect(res.status).toBe(404);
  });
});
