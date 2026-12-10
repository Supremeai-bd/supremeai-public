// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createAdminControlPlaneRoutes,
  handleControlPlaneRequest,
} from './routes/adminControlPlane';
import { mintStepUpToken, resolveStepUpSecret, ADMIN_STEP_UP_HEADER } from '../shared/adminStepUp';
import { TOPOLOGY_ACTION_CATALOG, type TopologyActionId } from '../shared/topologyActions';

const PATHS = {
  verify: '/api/admin/control-plane/step-up/verify',
  topology: '/api/admin/control-plane/topology-action',
  wipe: '/api/admin/control-plane/memory/wipe',
};

const baseEnv = {
  ADMIN_PASSKEY: 'test-admin-passkey-32-chars-secure!',
  ADMIN_STEP_UP_SECRET: 'test-stepup-hmac-secret-32-chars!!',
};

function post(path: string, body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(`https://api.test${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

async function call(
  path: string,
  body: unknown,
  deps: Parameters<typeof createAdminControlPlaneRoutes>[0] = {},
  headers: Record<string, string> = {}
): Promise<Response> {
  const app = createAdminControlPlaneRoutes(deps);
  return app.fetch(post(path, body, headers), baseEnv);
}

describe('admin control-plane shared route (W5)', () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
  });

  it('injects admin auth in-route (L358 guard never sees Hono-mounted paths)', async () => {
    const denied = new Response(JSON.stringify({ error: 'admin only' }), { status: 401 });
    const authenticate = vi.fn(async () => denied);
    const res = await call(PATHS.verify, { method: 'passkey', code: 'x' }, { authenticate });
    expect(res.status).toBe(401);
    expect(authenticate).toHaveBeenCalledTimes(1);

    const allowed = vi.fn(async () => null);
    const ok = await call(
      PATHS.verify,
      { method: 'passkey', code: 'x' },
      { authenticate: allowed }
    );
    expect(ok.status).not.toBe(401);
  });

  it('step-up/verify: passkey mints session; wrong code 403 + audit; empty list 503', async () => {
    const calls: string[] = [];
    const ok = await call(
      PATHS.verify,
      { method: 'passkey', code: baseEnv.ADMIN_PASSKEY },
      { recordAudit: (...args) => calls.push(`${args[0]}:${args[1]}`) }
    );
    expect(ok.status).toBe(200);
    const okBody = (await ok.json()) as { success: boolean; session: { token: string } };
    expect(okBody.success).toBe(true);
    expect(okBody.session.token.startsWith('st1.')).toBe(true);
    expect(calls.some((c) => c.includes('ADMIN_STEP_UP_VERIFIED'))).toBe(true);

    const wrong = await call(
      PATHS.verify,
      { method: 'passkey', code: 'nope' },
      {
        recordAudit: (...args) => calls.push(`${args[0]}:${args[1]}`),
      }
    );
    expect(wrong.status).toBe(403);
    expect(calls.some((c) => c.includes('ADMIN_STEP_UP_FAILED'))).toBe(true);

    // খালি candidate list → fail-closed 503 (পুরোনো Edge-এর 503 কভার এখানে)।
    const empty = await handleControlPlaneRequest(
      post(PATHS.verify, { method: 'passkey', code: 'x' }),
      {
        env: { ADMIN_STEP_UP_SECRET: baseEnv.ADMIN_STEP_UP_SECRET },
      }
    );
    expect(empty?.status).toBe(503);

    // Edge-এর মতো verifier না থাকলে totp → 503 (runtime সীমা, 400 নয়)।
    const noTotp = await call(PATHS.verify, { method: 'totp', code: '123456' });
    expect(noTotp.status).toBe(503);
  });

  it('step-up gate: invalid token on topology → 403 requiresStepUp; dryRun bypasses gate', async () => {
    const forged = await call(
      PATHS.topology,
      { nodeId: 'node-1', actionId: 'probe' },
      {},
      { [ADMIN_STEP_UP_HEADER]: 'st1.forged.token' }
    );
    expect(forged.status).toBe(403);
    await expect(forged.json()).resolves.toMatchObject({ requiresStepUp: true });

    const dryRun = await call(
      PATHS.wipe,
      { dryRun: true },
      {},
      { [ADMIN_STEP_UP_HEADER]: 'st1.forged.token' }
    );
    expect(dryRun.status).toBe(200);
  });

  it('topology-action: validation 400s, missing step-up 403, probe via canonical URL', async () => {
    expect((await call(PATHS.topology, { nodeId: '', actionId: 'probe' })).status).toBe(400);
    expect((await call(PATHS.topology, { nodeId: 'n1', actionId: 'nope' })).status).toBe(400);

    const protectedId = (
      Object.entries(TOPOLOGY_ACTION_CATALOG).find(([, s]) => s.requiresStepUp) as [
        TopologyActionId,
        unknown,
      ]
    )[0];
    const needsStepUp = await call(PATHS.topology, {
      nodeId: 'node-1',
      actionId: protectedId,
      reason: 'testing gate',
    });
    expect(needsStepUp.status).toBe(403);
    await expect(needsStepUp.json()).resolves.toMatchObject({ requiresStepUp: true });

    // probe: client targetUrl উপেক্ষা + canonical /health + injected fetch।
    const probed: string[] = [];
    const probeFetch = vi.fn(async (input: RequestInfo | URL) => {
      probed.push(String(input));
      return new Response('{}', { status: 200 });
    });
    const probeRes = await call(
      PATHS.topology,
      { nodeId: 'svc-api', actionId: 'probe', targetUrl: 'https://attacker.example/x' },
      { probeFetch: probeFetch as unknown as typeof fetch }
    );
    expect(probeRes.status).toBe(200);
    const probeBody = (await probeRes.json()) as { probeStatus: string; httpStatus: number };
    expect(probeBody.probeStatus).toBe('healthy');
    expect(probeBody.httpStatus).toBe(200);
    expect(probed[0]).toMatch(/\/health$/);
    expect(probed[0]).not.toContain('attacker.example');
  });

  it('non-probe topology delegates to onNonExecute (Node federation)', async () => {
    const onNonExecute = vi.fn(
      async () => new Response(JSON.stringify({ success: true, deferred: true }), { status: 200 })
    );
    const nonProbe = (
      Object.entries(TOPOLOGY_ACTION_CATALOG).find(
        ([id, s]) => id !== 'probe' && !s.requiresStepUp
      ) as [TopologyActionId, unknown]
    )[0];
    const res = await call(
      PATHS.topology,
      { nodeId: 'node-1', actionId: nonProbe, reason: 'rolling restart now' },
      { onNonExecute }
    );
    expect(res.status).toBe(200);
    expect(onNonExecute).toHaveBeenCalledTimes(1);
    const args = onNonExecute.mock.calls[0][0] as { nodeId: string; def: { id: string } };
    expect(args.nodeId).toBe('node-1');
    expect(args.def.id).toBe(nonProbe);
  });

  it('memory/wipe: idempotency 400, missing step-up 412, dry-run 200, minted live 200', async () => {
    expect((await call(PATHS.wipe, { dryRun: false, idempotencyKey: 'short' })).status).toBe(400);

    const noStepUp = await call(PATHS.wipe, {
      dryRun: false,
      idempotencyKey: 'idem_valid_12345',
    });
    expect(noStepUp.status).toBe(412);
    await expect(noStepUp.json()).resolves.toMatchObject({
      requiresStepUp: true,
      safetyMode: 'dry-run-hitl',
    });

    expect((await call(PATHS.wipe, { dryRun: true })).status).toBe(200);

    const session = await mintStepUpToken({
      actor: 'ops@supremeai.bd',
      method: 'passkey',
      // resolveStepUpSecret DOMAIN_SEPARATOR যোগ করে সিক্রেট তৈরি করে — সরাসরি
      // raw string দিলে HMAC mismatch → gate 403।
      secret: resolveStepUpSecret(baseEnv),
    });
    const audits: string[] = [];
    const stepUpHeaders = {
      [ADMIN_STEP_UP_HEADER]: session.token,
      'x-admin-email': 'ops@supremeai.bd',
    };
    const liveBody = { dryRun: false, idempotencyKey: 'idem_valid_67890' };
    const recordAudit = (...args: unknown[]) => void audits.push(String(args[1]));

    // বাংলা মন্তব্য: memory store কনফিগ নেই → কিছুই মোছা হয়নি → সৎ 503 (আগে জাল 200 removed:0)।
    const unconfigured = await call(PATHS.wipe, liveBody, { recordAudit }, stepUpHeaders);
    expect(unconfigured.status).toBe(503);
    expect(((await unconfigured.json()) as { success?: boolean }).success).toBeUndefined();
    expect(audits).not.toContain('MEMORY_GDPR_WIPE');

    const storeEnv = {
      ...baseEnv,
      SUPABASE_URL: 'https://db.test',
      SUPABASE_SERVICE_ROLE_KEY: 'k',
    };
    const callWithStore = () =>
      createAdminControlPlaneRoutes({ recordAudit }).fetch(
        post(PATHS.wipe, liveBody, stepUpHeaders),
        storeEnv
      );
    const supabaseCalls: string[] = [];
    try {
      // store DELETE প্রত্যাখ্যান করলে → 502, সাফল্য নয়।
      vi.stubGlobal('fetch', async () => new Response('boom', { status: 500 }));
      const rejected = await callWithStore();
      expect(rejected.status).toBe(502);
      expect(audits).not.toContain('MEMORY_GDPR_WIPE');

      // আসল purge → 200, store-এর গোনা সংখ্যা (Content-Range) ফেরত।
      vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        supabaseCalls.push(`${init?.method} ${String(input)}`);
        return new Response(null, { status: 204, headers: { 'Content-Range': '*/3' } });
      });
      const live = await callWithStore();
      expect(live.status).toBe(200);
      expect(await live.json()).toMatchObject({ success: true, removed: 3 });
      expect(supabaseCalls).toEqual([
        'DELETE https://db.test/rest/v1/memories?status=eq.quarantined',
      ]);
      expect(audits).toContain('MEMORY_GDPR_WIPE');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  /**
   * বাংলা মন্তব্য: PostgREST `count=exact` সব সময় Content-Range দেয় না। সেই শাখাটাই আগে
   * জাল `removed:0` তৈরি করত। এখন সংখ্যা অজানা থাকলে `removed` কী-টাই বাদ যায় — কেউ
   * ভুল করে "0 মোছা হয়েছে" দাবি করতে না পারে।
   */
  it('memory/wipe: reports no `removed` count when the store omits Content-Range', async () => {
    const session = await mintStepUpToken({
      actor: 'ops@supremeai.bd',
      method: 'passkey',
      secret: resolveStepUpSecret(baseEnv),
    });
    const audits: string[] = [];
    const storeEnv = {
      ...baseEnv,
      SUPABASE_URL: 'https://db.test',
      SUPABASE_SERVICE_ROLE_KEY: 'k',
    };
    try {
      vi.stubGlobal(
        'fetch',
        async () => new Response(null, { status: 204 }) // count শিরোনাম ছাড়া
      );
      const res = await createAdminControlPlaneRoutes({
        recordAudit: (...args) => void audits.push(String(args[1])),
      }).fetch(
        post(
          PATHS.wipe,
          { dryRun: false, idempotencyKey: 'idem_valid_67890' },
          {
            [ADMIN_STEP_UP_HEADER]: session.token,
            'x-admin-email': 'ops@supremeai.bd',
          }
        ),
        storeEnv
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { success: boolean; removed?: number };
      expect(body.success).toBe(true);
      expect(body.removed).toBeUndefined();
      expect(body).not.toHaveProperty('removed');
      // audit লেখা হয়েছে, কিন্তু কোনো বানানো সংখ্যা নয়
      expect(audits).toContain('MEMORY_GDPR_WIPE');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('non-probe topology without an executor answers an honest 503, never success:true', async () => {
    const nonProbe = (
      Object.entries(TOPOLOGY_ACTION_CATALOG).find(
        ([id, s]) => id !== 'probe' && !s.requiresStepUp
      ) as [TopologyActionId, unknown]
    )[0];
    const res = await call(PATHS.topology, {
      nodeId: 'node-1',
      actionId: nonProbe,
      reason: 'rolling restart now',
    });
    expect(res.status).toBe(503);
    expect(((await res.json()) as { success?: boolean }).success).toBeUndefined();
  });

  it('rejects non-POST with 405 on registered paths', async () => {
    const app = createAdminControlPlaneRoutes({});
    const res = await app.fetch(
      new Request(`https://api.test${PATHS.topology}`, { method: 'GET' }),
      baseEnv
    );
    expect(res.status).toBe(405);
  });
});
