import express from 'express';
import { getRequestListener } from '@hono/node-server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerControlPlaneRoutes } from './controlPlaneRouter';
import { createAdminControlPlaneRoutes } from '../api/routes/adminControlPlane';
import { ADMIN_STEP_UP_HEADER } from '../shared/adminStepUp';

describe('controlPlaneRouter hardened step-up & topology probe guards', () => {
  const originalPasskey = process.env.ADMIN_PASSKEY;
  const originalStepUpSecret = process.env.ADMIN_STEP_UP_SECRET;

  afterEach(() => {
    if (originalPasskey === undefined) delete process.env.ADMIN_PASSKEY;
    else process.env.ADMIN_PASSKEY = originalPasskey;
    if (originalStepUpSecret === undefined) delete process.env.ADMIN_STEP_UP_SECRET;
    else process.env.ADMIN_STEP_UP_SECRET = originalStepUpSecret;
    vi.restoreAllMocks();
  });

  function createTestApp() {
    process.env.ADMIN_PASSKEY = 'test-admin-passkey-32-chars-secure!';
    process.env.ADMIN_STEP_UP_SECRET = 'test-stepup-hmac-secret-32-chars!!';
    const app = express();
    // W5: তিনটি লোকাল রাউট এখন shared Hono core-তে — express.json()-এর আগে mount
    // (নইলে body stream আগে পড়ে হারায়; server.ts-ও mountApiOnExpress ঠিক এভাবেই আগে
    // বসায়)। auth-less (পুরোনো harness আচরণ); holder install নিচে আলাদা।
    const cpRoutes = createAdminControlPlaneRoutes({ recordAudit: vi.fn() });
    const cpListener = getRequestListener((request) => cpRoutes.fetch(request, process.env));
    app.all(
      [
        '/api/admin/control-plane/step-up/verify',
        '/api/admin/control-plane/topology-action',
        '/api/admin/control-plane/memory/wipe',
      ],
      (req, res) => void cpListener(req, res)
    );
    app.use(express.json());
    registerControlPlaneRoutes(app, {
      recordAudit: vi.fn(),
      isIpBlocked: () => false,
    });
    return app;
  }

  it('blocks unverified approvalToken bypass in dry-run-hitl mode and allows signed X-Admin-StepUp-Token', async () => {
    const app = createTestApp();
    const server = app.listen(0);
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;

    try {
      // 1. Forged client approvalToken without signed X-Admin-StepUp-Token MUST fail with 412
      const forgedRes = await fetch(`${base}/api/admin/control-plane/memory/wipe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dryRun: false,
          approvalToken: 'HITL-FORGED',
          idempotencyKey: 'idem_valid_12345',
        }),
      });
      expect(forgedRes.status).toBe(412);
      const forgedBody = (await forgedRes.json()) as { requiresStepUp?: boolean };
      expect(forgedBody.requiresStepUp).toBe(true);

      // 2. Mint real server-signed step-up token via passkey
      const verifyRes = await fetch(`${base}/api/admin/control-plane/step-up/verify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-email': 'ops@supremeai.bd',
        },
        body: JSON.stringify({
          method: 'passkey',
          code: 'test-admin-passkey-32-chars-secure!',
        }),
      });
      expect(verifyRes.status).toBe(200);
      const verifyJson = (await verifyRes.json()) as {
        success: boolean;
        session: { token: string };
      };
      expect(verifyJson.success).toBe(true);
      expect(verifyJson.session.token.startsWith('st1.')).toBe(true);

      // 3. Verified X-Admin-StepUp-Token passes the gate. বাংলা মন্তব্য: এই harness-এ memory
      //    store কনফিগ নেই, তাই gate পার হওয়ার পর সৎ 503 (কিছু মোছা হয়নি) — আগে জাল 200 ছিল।
      const authedRes = await fetch(`${base}/api/admin/control-plane/memory/wipe`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-email': 'ops@supremeai.bd',
          [ADMIN_STEP_UP_HEADER]: verifyJson.session.token,
        },
        body: JSON.stringify({
          dryRun: false,
          idempotencyKey: 'idem_valid_67890',
        }),
      });
      expect(authedRes.status).toBe(503);
      const authedJson = (await authedRes.json()) as {
        requiresStepUp?: boolean;
        success?: boolean;
      };
      expect(authedJson.requiresStepUp).toBeUndefined();
      expect(authedJson.success).toBeUndefined();
    } finally {
      server.close();
    }
  });

  it('ignores client-supplied targetUrl during topology probe to prevent SSRF', async () => {
    const app = createTestApp();
    const server = app.listen(0);
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;

    const realFetch = globalThis.fetch;
    const observedExternalUrls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith(base)) {
        return realFetch(input, init);
      }
      observedExternalUrls.push(url);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    try {
      const res = await realFetch(`${base}/api/admin/control-plane/topology-action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nodeId: 'unknown-custom-node',
          actionId: 'probe',
          targetUrl: 'https://attacker.example/ssrf-canary',
        }),
      });
      expect(res.status).toBe(200);
      expect(observedExternalUrls.length).toBe(1);
      expect(observedExternalUrls[0]).not.toContain('attacker.example');
      expect(observedExternalUrls[0]).toMatch(/\/health$/);
    } finally {
      server.close();
    }
  });
});
