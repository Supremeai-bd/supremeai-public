// @vitest-environment node
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InfisicalVaultKeyEntry, ProviderMeshEntry } from '../../providerRegistry';
import { registerAdminProvidersRoutes } from './providers';

describe('admin/providers routes — CRUD, probe error isolation & priority validation', () => {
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
  let srv: http.Server;
  let url = '';

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    registerAdminProvidersRoutes(app, {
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
      buildInfisicalVaultKeys: () =>
        mesh.map((m) => ({ id: m.id, status: m.status, avgLatencyMs: m.avgLatencyMs })),
      resolveAuditActor: (_req, explicit) => (typeof explicit === 'string' ? explicit : 'admin'),
      recordAudit: (_actor, action) => audits.push(action),
    });
    srv = http.createServer(app);
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((r) => srv.close(() => r()));
  });

  beforeEach(() => {
    mesh = [];
    extraKeys = [];
    audits.length = 0;
    probeMock.mockReset();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('validates add input, survives probe throws without 500, and assigns unique same-ms IDs', async () => {
    const missingName = await fetch(`${url}/api/admin/providers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawKey: 'sk-123456' }),
    });
    expect(missingName.status).toBe(400);

    vi.spyOn(Date, 'now').mockReturnValue(1_796_400_555_000);
    probeMock.mockRejectedValueOnce(new Error('DNS timeout'));
    const add1 = await fetch(`${url}/api/admin/providers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'openai', displayName: 'OpenAI A', rawKey: 'sk-abcdef99' }),
    });
    expect(add1.status).toBe(201);
    const p1 = ((await add1.json()) as { provider: ProviderMeshEntry }).provider;
    expect(p1.status).toBe('degraded');
    expect(p1.maskedKey).toBe('sk-***99');

    probeMock.mockResolvedValueOnce({ status: 'healthy', latencyMs: 42, message: 'OK' });
    const add2 = await fetch(`${url}/api/admin/providers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'anthropic',
        displayName: 'Anthropic B',
        rawKey: 'sk-ant-9999',
      }),
    });
    expect(add2.status).toBe(201);
    const p2 = ((await add2.json()) as { provider: ProviderMeshEntry }).provider;
    expect(p1.id).not.toBe(p2.id);
    expect(p2.status).toBe('healthy');
  });

  it('rejects invalid priority direction (400), handles probe-all per-provider failures, and syncs Infisical keys', async () => {
    probeMock.mockResolvedValue({ status: 'healthy', latencyMs: 30, message: 'OK' });
    const r1 = (await (
      await fetch(`${url}/api/admin/providers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'openai', displayName: 'First', rawKey: 'sk-111111' }),
      })
    ).json()) as { provider: ProviderMeshEntry };
    const r2 = (await (
      await fetch(`${url}/api/admin/providers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'anthropic', displayName: 'Second', rawKey: 'sk-222222' }),
      })
    ).json()) as { provider: ProviderMeshEntry };

    const badDir = await fetch(`${url}/api/admin/providers/priority`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ providerId: r1.provider.id, direction: 'sideways' }),
    });
    expect(badDir.status).toBe(400);
    expect(mesh[0].id).toBe(r1.provider.id);

    await fetch(`${url}/api/admin/providers/priority`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ providerId: r2.provider.id, direction: 'up' }),
    });
    expect(mesh[0].id).toBe(r2.provider.id);

    // probe-all continues after first provider rejects.
    vi.stubEnv('OPENAI_API_KEY', 'sk-live-openai');
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-live-anth');
    probeMock
      .mockRejectedValueOnce(new Error('socket hangup'))
      .mockResolvedValueOnce({ status: 'healthy', latencyMs: 50, message: 'OK' });

    const allRes = await fetch(`${url}/api/admin/providers/probe-all`, { method: 'POST' });
    expect(allRes.status).toBe(200);
    expect(mesh.find((m) => m.provider === 'anthropic')?.status).toBe('degraded');
    expect(mesh.find((m) => m.provider === 'openai')?.status).toBe('healthy');

    const vault = (await (await fetch(`${url}/api/admin/infisical/vault-keys`)).json()) as {
      totalKeys: number;
      mode: string;
    };
    expect(vault.totalKeys).toBe(2);
    expect(vault.mode).toBe('local-env');

    const sync = await fetch(`${url}/api/admin/infisical/sync`, { method: 'POST' });
    expect(sync.status).toBe(200);

    const del = await fetch(`${url}/api/admin/providers/${r1.provider.id}`, { method: 'DELETE' });
    expect(del.status).toBe(200);
    expect(mesh).toHaveLength(1);
  });
});
