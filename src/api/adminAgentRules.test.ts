// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  createAdminAgentRulesRoutes,
  handleAdminAgentRulesRequest,
  resolveAgentRulesCoreLink,
} from './routes/adminAgentRules';

const CORE_ENV = {
  SUPREMEAI_CORE_URL: 'https://core.test',
  SUPREMEAI_API_TOKEN: 'svc-secret',
};

function req(path: string, init?: RequestInit): Request {
  return new Request(`https://studio.test${path}`, init);
}

describe('resolveAgentRulesCoreLink', () => {
  it('prefers SUPREMEAI_CORE_URL and SUPREMEAI_API_TOKEN, falls back to API_KEY', () => {
    expect(
      resolveAgentRulesCoreLink({
        SUPREMEAI_CORE_URL: 'https://core.test/',
        SUPREMEAI_API_KEY: 'key-only',
      })
    ).toEqual({ origin: 'https://core.test', token: 'key-only' });
  });

  it('derives the primary-node origin when nothing is configured (fail-closed token)', () => {
    const link = resolveAgentRulesCoreLink({});
    expect(link.origin).toContain('supremeai-primary-node-5xso');
    expect(link.token).toBe('');
  });
});

describe('handleAdminAgentRulesRequest', () => {
  it('maps GET /summary to core /admin-api/agent-rules/summary with the service token', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://core.test/admin-api/agent-rules/summary');
      expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer svc-secret');
      return Response.json({ ssot: '.github/constitution/rules.yml' });
    }) as unknown as typeof fetch;

    const res = await handleAdminAgentRulesRequest(req('/api/admin/agent-rules/summary'), {
      env: CORE_ENV,
      fetchImpl,
    });
    expect(res?.status).toBe(200);
    await expect(res?.json()).resolves.toEqual({ ssot: '.github/constitution/rules.yml' });
  });

  it('returns null for paths it does not own', async () => {
    const res = await handleAdminAgentRulesRequest(req('/api/admin/tool-access/overview'), {
      env: CORE_ENV,
    });
    expect(res).toBeNull();
  });

  it('answers 405 with Allow for a wrong method', async () => {
    const res = await handleAdminAgentRulesRequest(
      req('/api/admin/agent-rules/summary', { method: 'POST', body: '{}' }),
      { env: CORE_ENV }
    );
    expect(res?.status).toBe(405);
    await expect(res?.json()).resolves.toMatchObject({ allow: 'GET' });
  });

  it('answers 404 for an unknown suffix under the owned prefix', async () => {
    const res = await handleAdminAgentRulesRequest(req('/api/admin/agent-rules/bogus'), {
      env: CORE_ENV,
    });
    expect(res?.status).toBe(404);
  });

  it('fails closed with 503 when the core service token is missing', async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const res = await handleAdminAgentRulesRequest(req('/api/admin/agent-rules/summary'), {
      env: { SUPREMEAI_CORE_URL: 'https://core.test' },
      fetchImpl,
    });
    expect(res?.status).toBe(503);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects an invalid rule_key locally without calling core', async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const res = await handleAdminAgentRulesRequest(
      req('/api/admin/agent-rules/proposals', {
        method: 'POST',
        body: JSON.stringify({
          rule_key: 'Bad Key!',
          title: 'ok title',
          rule_text: 'x'.repeat(20),
        }),
      }),
      { env: CORE_ENV, fetchImpl }
    );
    expect(res?.status).toBe(400);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('forwards a valid proposal create, normalized, and records the audit', async () => {
    const audit = vi.fn();
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://core.test/admin-api/agent-rules/proposals');
      expect(init?.method).toBe('POST');
      expect(JSON.parse(String(init?.body))).toEqual({
        rule_key: 'memory_retention_days',
        title: 'Raise retention',
        rule_text: 'Retention: 30 days now.',
      });
      return Response.json({
        status: 'queued',
        proposal_id: 'p-1',
        content_sha256: 'abc123def456',
      });
    }) as unknown as typeof fetch;

    const res = await handleAdminAgentRulesRequest(
      req('/api/admin/agent-rules/proposals', {
        method: 'POST',
        body: JSON.stringify({
          rule_key: 'memory_retention_days',
          title: 'Raise retention',
          rule_text: 'Retention: 30 days now.',
        }),
      }),
      { env: CORE_ENV, fetchImpl, audit }
    );
    expect(res?.status).toBe(200);
    await expect(res?.json()).resolves.toMatchObject({ proposal_id: 'p-1' });
    expect(audit).toHaveBeenCalledWith('agent-rules.proposal.create', 'p-1', expect.any(String));
  });

  it('maps the status-flip path with the proposal id and passes the body through', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(
        'https://core.test/admin-api/agent-rules/proposals/abc-123/status'
      );
      expect(JSON.parse(String(init?.body))).toEqual({ status: 'applied', applied_pr: 42 });
      return Response.json({ status: 'ok', proposal_id: 'abc-123', new_status: 'applied' });
    }) as unknown as typeof fetch;

    const res = await handleAdminAgentRulesRequest(
      req('/api/admin/agent-rules/proposals/abc-123/status', {
        method: 'POST',
        body: JSON.stringify({ status: 'applied', applied_pr: 42 }),
      }),
      { env: CORE_ENV, fetchImpl }
    );
    expect(res?.status).toBe(200);
    await expect(res?.json()).resolves.toMatchObject({ new_status: 'applied' });
  });

  it('keeps the status query on GET /proposals', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe(
        'https://core.test/admin-api/agent-rules/proposals?status=proposed'
      );
      return Response.json([]);
    }) as unknown as typeof fetch;

    const res = await handleAdminAgentRulesRequest(
      req('/api/admin/agent-rules/proposals?status=proposed'),
      { env: CORE_ENV, fetchImpl }
    );
    expect(res?.status).toBe(200);
    await expect(res?.json()).resolves.toEqual([]);
  });

  it('passes an upstream 409 duplicate rejection through unchanged', async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({ detail: 'identical proposal already pending: p-9' }, { status: 409 })
    ) as unknown as typeof fetch;

    const res = await handleAdminAgentRulesRequest(
      req('/api/admin/agent-rules/proposals', {
        method: 'POST',
        body: JSON.stringify({
          rule_key: 'memory_retention_days',
          title: 'Raise retention',
          rule_text: 'Retention: 30 days now.',
        }),
      }),
      { env: CORE_ENV, fetchImpl }
    );
    expect(res?.status).toBe(409);
    await expect(res?.json()).resolves.toEqual({
      detail: 'identical proposal already pending: p-9',
    });
  });

  it('answers 504 when core is unreachable', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('network down');
    }) as unknown as typeof fetch;
    const res = await handleAdminAgentRulesRequest(req('/api/admin/agent-rules/summary'), {
      env: CORE_ENV,
      fetchImpl,
    });
    expect(res?.status).toBe(504);
  });
});

describe('createAdminAgentRulesRoutes (Node mount)', () => {
  it('denies with the injected in-route guard before touching core', async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const app = createAdminAgentRulesRoutes({
      authenticate: () => Response.json({ error: 'denied' }, { status: 401 }),
      resolveCoreLink: () => ({ origin: 'https://core.test', token: 't' }),
      fetchImpl,
    });
    const res = await app.fetch(req('/api/admin/agent-rules/summary'));
    expect(res.status).toBe(401);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('forwards an authenticated request through the guard', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ ssot: 'x' })) as unknown as typeof fetch;
    const app = createAdminAgentRulesRoutes({
      authenticate: async () => null,
      resolveCoreLink: () => ({ origin: 'https://core.test', token: 't' }),
      fetchImpl,
    });
    const res = await app.fetch(req('/api/admin/agent-rules/summary'));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ssot: 'x' });
  });
});
