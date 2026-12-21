// @vitest-environment node
/**
 * W8 (#582) — admin providers + Infisical vault Hono port-এর টেস্ট।
 * পুরনো Express `providers.test.ts`-এর ২টি আচরণ অক্ষত: add-validation +
 * probe-throw isolation + unique same-ms ids, priority validation +
 * probe-all failure isolation + vault/sync/delete। Harness: Hono
 * `app.request` — probe/env/audit সব injected (docs recipe)।
 */
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  InfisicalVaultKeyEntry,
  LlmKeyTestResult,
  ProviderMeshEntry,
} from '../server/providerRegistry';
import type { AdminProvidersDeps } from './routes/adminProviders';
import { createAdminProvidersRoutes } from './routes/adminProviders';
import { resetRouteRateLimitForTests } from './routes/routeRateLimit';

function buildApp(deps: AdminProvidersDeps): Hono {
  const app = new Hono();
  app.route(
    '/',
    createAdminProvidersRoutes(() => deps)
  );
  return app;
}

describe('src/api/routes/adminProviders — CRUD, probe error isolation & priority validation', () => {
  let mesh: ProviderMeshEntry[] = [];
  let extraKeys: InfisicalVaultKeyEntry[] = [];
  const audits: string[] = [];
  const probeMock = vi.fn<
    (
      provider: string,
      apiKey: string
    ) => Promise<{
      status: 'healthy' | 'degraded' | 'unhealthy' | 'untested';
      latencyMs: number;
      message: string;
    }>
  >();
  const llmMock =
    vi.fn<
      (
        provider: string,
        apiKey: string,
        options?: { model?: string; message?: string }
      ) => Promise<LlmKeyTestResult>
    >();
  const savedEnv: Record<string, string | undefined> = {};

  const makeDeps = (): AdminProvidersDeps => ({
    get providerMesh() {
      return mesh;
    },
    set providerMesh(next) {
      mesh = next;
    },
    get infisicalExtraVaultKeys() {
      return extraKeys;
    },
    set infisicalExtraVaultKeys(next) {
      extraKeys = next;
    },
    PROVIDER_KEY_ENV: { openai: 'OPENAI_API_KEY', anthropic: 'ANTHROPIC_API_KEY' },
    PROVIDER_DISPLAY_NAMES: { openai: 'OpenAI', anthropic: 'Anthropic' },
    maskServerSecret: (val) => `${val.slice(0, 3)}***${val.slice(-2)}`,
    probeProviderUpstream: (p, k) => probeMock(p, k),
    testLlmCompletion: (p, k, o) => llmMock(p, k, o),
    buildInfisicalVaultKeys: () =>
      mesh.map((m) => ({ id: m.id, status: m.status, avgLatencyMs: m.avgLatencyMs })),
    googleAiProbe: async () => ({ status: 'healthy', latencyMs: 5, message: 'handshake ok' }),
    resolveAuditActor: (_req, explicit) => (typeof explicit === 'string' ? explicit : 'admin'),
    recordAudit: (_actor, action) => audits.push(action),
  });

  beforeEach(() => {
    mesh = [];
    extraKeys = [];
    audits.length = 0;
    probeMock.mockReset();
    llmMock.mockReset();
    resetRouteRateLimitForTests();
    for (const key of ['INFISICAL_TOKEN', 'INFISICAL_PROJECT_ID']) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const [key, val] of Object.entries(savedEnv)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('validates add input, survives probe throws without 500, and assigns unique same-ms IDs', async () => {
    const app = buildApp(makeDeps());

    const missingName = await app.request('/api/admin/providers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawKey: 'sk-123456' }),
    });
    expect(missingName.status).toBe(400);

    vi.spyOn(Date, 'now').mockReturnValue(1_796_400_555_000);
    probeMock.mockRejectedValueOnce(new Error('DNS timeout'));
    const add1 = await app.request('/api/admin/providers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'openai', displayName: 'OpenAI A', rawKey: 'sk-abcdef99' }),
    });
    expect(add1.status).toBe(201);
    const p1 = (await add1.json()) as { provider: ProviderMeshEntry };
    expect(p1.provider.status).toBe('degraded');
    expect(p1.provider.maskedKey).toBe('sk-***99');

    probeMock.mockResolvedValueOnce({ status: 'healthy', latencyMs: 42, message: 'OK' });
    const add2 = await app.request('/api/admin/providers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'anthropic',
        displayName: 'Anthropic B',
        rawKey: 'sk-ant-9999',
      }),
    });
    expect(add2.status).toBe(201);
    const p2 = (await add2.json()) as { provider: ProviderMeshEntry };
    expect(p1.provider.id).not.toBe(p2.provider.id);
    expect(p2.provider.status).toBe('healthy');
    expect(audits).toContain('PROVIDER_KEY_ADDED');
  });

  it('rejects invalid priority direction (400), handles probe-all per-provider failures, and syncs Infisical keys', async () => {
    probeMock.mockResolvedValue({ status: 'healthy', latencyMs: 30, message: 'OK' });
    const app = buildApp(makeDeps());

    const r1 = (await (
      await app.request('/api/admin/providers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'openai', displayName: 'First', rawKey: 'sk-111111' }),
      })
    ).json()) as { provider: ProviderMeshEntry };
    const r2 = (await (
      await app.request('/api/admin/providers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'anthropic', displayName: 'Second', rawKey: 'sk-222222' }),
      })
    ).json()) as { provider: ProviderMeshEntry };

    const badDir = await app.request('/api/admin/providers/priority', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ providerId: r1.provider.id, direction: 'sideways' }),
    });
    expect(badDir.status).toBe(400);
    expect(mesh[0]!.id).toBe(r1.provider.id);

    await app.request('/api/admin/providers/priority', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ providerId: r2.provider.id, direction: 'up' }),
    });
    expect(mesh[0]!.id).toBe(r2.provider.id);

    // probe-all continues after first provider rejects.
    vi.stubEnv('OPENAI_API_KEY', 'sk-live-openai');
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-live-anth');
    probeMock
      .mockRejectedValueOnce(new Error('socket hangup'))
      .mockResolvedValueOnce({ status: 'healthy', latencyMs: 50, message: 'OK' });

    const allRes = await app.request('/api/admin/providers/probe-all', { method: 'POST' });
    expect(allRes.status).toBe(200);
    expect(mesh.find((m) => m.provider === 'anthropic')?.status).toBe('degraded');
    expect(mesh.find((m) => m.provider === 'openai')?.status).toBe('healthy');

    const vault = (await (await app.request('/api/admin/infisical/vault-keys')).json()) as {
      totalKeys: number;
      mode: string;
    };
    expect(vault.totalKeys).toBe(2);
    expect(vault.mode).toBe('local-env');

    const sync = await app.request('/api/admin/infisical/sync', { method: 'POST' });
    expect(sync.status).toBe(200);

    const del = await app.request(`/api/admin/providers/${r1.provider.id}`, { method: 'DELETE' });
    expect(del.status).toBe(200);
    expect(mesh).toHaveLength(1);
  });

  /**
   * বাংলা মন্তব্য: **বানানো p95 বন্ধ।** আগে `avgLatencyMs × 1.45/1.5/1.55` দিয়ে p95
   * "হিসাব" করা হতো — অর্থাৎ dashboard-এ একটা percentile দেখাত যা কোনো ডেটা থেকে আসেনি।
   * p95 মানে মাপা percentile; একবার probe করে তা জানা যায় না। এখন যা মাপা হয় সেটাই
   * রিপোর্ট হয় (একই নমুনা), বানানো গুণ নয়।
   */
  it('never fabricates p95 latency by scaling the average', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'live-key-for-test');
    probeMock.mockResolvedValue({ status: 'healthy', latencyMs: 100, message: 'OK' });
    const app = buildApp(makeDeps());
    // mesh-এ একটা OpenAI entry থাকতে হবে যাতে probe-all সেটাই আপডেট করে
    const addRes = await app.request('/api/admin/providers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'openai',
        displayName: 'OpenAI P95 Check',
        rawKey: 'live-key-for-test',
      }),
    });
    expect(addRes.status).toBe(201);

    const res = await app.request('/api/admin/providers/probe-all', { method: 'POST' });
    expect(res.status).toBe(200);
    const openai = mesh.find((m) => m.provider === 'openai');
    expect(openai?.p95LatencyMs).toBe(100);
    // ★ মূল বাগ: আগে 150/155/145 হতো — মাপা মানের গুণিতক, বানানো সংখ্যা
    expect(openai?.p95LatencyMs).not.toBe(150);
    expect(openai?.p95LatencyMs).not.toBe(155);
  });

  it('Key Tester answers honest no_key (no upstream call) when the server env key is missing', async () => {
    vi.stubEnv('OPENAI_API_KEY', '');
    probeMock.mockResolvedValue({ status: 'healthy', latencyMs: 5, message: 'OK' });
    const app = buildApp(makeDeps());
    await app.request('/api/admin/providers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'openai',
        displayName: 'OpenAI',
        rawKey: 'placeholder-key',
      }),
    });

    const res = await app.request('/api/admin/llm-keys/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'openai' }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.success).toBe(false);
    expect(body.status).toBe('no_key');
    expect(body.envVar).toBe('OPENAI_API_KEY');
    expect(String(body.message)).toContain('OPENAI_API_KEY');
    expect(llmMock).not.toHaveBeenCalled();
    expect(audits).toContain('LLM_KEY_TEST');
  });

  it('Key Tester forwards the chat test server-side and never leaks the key', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'sk-super-secret-key-123');
    probeMock.mockResolvedValue({ status: 'healthy', latencyMs: 5, message: 'OK' });
    llmMock.mockResolvedValue({
      ok: true,
      code: 'ok',
      model: 'gpt-4o-mini',
      latencyMs: 42,
      text: 'pong',
    });
    const app = buildApp(makeDeps());
    await app.request('/api/admin/providers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'openai',
        displayName: 'OpenAI',
        rawKey: 'sk-super-secret-key-123',
      }),
    });

    const res = await app.request('/api/admin/llm-keys/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'openai', model: 'gpt-4o-mini', message: 'ping' }),
    });
    const raw = await res.text();
    expect(raw).not.toContain('sk-super-secret-key-123');
    const body = JSON.parse(raw) as Record<string, unknown>;
    expect(body.success).toBe(true);
    expect(body.status).toBe('ok');
    expect(body.text).toBe('pong');
    expect(body.latencyMs).toBe(42);
    expect(llmMock).toHaveBeenCalledWith('openai', 'sk-super-secret-key-123', {
      model: 'gpt-4o-mini',
      message: 'ping',
    });
  });

  it('Key Tester surfaces upstream failures honestly (no fake success)', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'ant-key-xyz');
    probeMock.mockResolvedValue({ status: 'healthy', latencyMs: 5, message: 'OK' });
    llmMock.mockResolvedValue({
      ok: false,
      code: 'upstream_error',
      model: 'claude-3-5-haiku-latest',
      latencyMs: 10,
      error: 'HTTP 401: invalid x-api-key',
    });
    const app = buildApp(makeDeps());
    await app.request('/api/admin/providers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'anthropic', displayName: 'Claude', rawKey: 'ant-key-xyz' }),
    });

    const res = await app.request('/api/admin/llm-keys/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'anthropic' }),
    });
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.success).toBe(false);
    expect(body.status).toBe('upstream_error');
    expect(String(body.error)).toContain('401');
  });
});
