// @vitest-environment node
// বাংলা মন্তব্য: W7 hard-cut Edge fallback-এর প্রথম টেস্ট — control-plane-এর
// `step-up/verify` ও `topology-action` WebCrypto fallback (Issue #582 কভারেজ
// গ্যাপ: ফাইলটি আগে 0/3 ছিল)। admin.test.ts-এর একই প্যাটার্ন: X-Admin-Token =
// ADMIN_PASSKEY, gateway নেই → localFallback চলে।
import { describe, expect, it } from 'vitest';
import { onRequest } from './[[path]]';
import { TOPOLOGY_ACTION_CATALOG } from '../../../../src/shared/topologyActions';

const adminEnv = { ADMIN_PASSKEY: 'secret123' };
const adminHeaders = { 'X-Admin-Token': 'secret123', 'Content-Type': 'application/json' };

describe('functions/api/admin/control-plane/[[path]] — Edge fallback', () => {
  it('step-up/verify: invalid JSON → 400 (catch-arrow) + missing method/code → 400', async () => {
    const broken = await onRequest({
      env: adminEnv,
      request: new Request('https://example.test/api/admin/control-plane/step-up/verify', {
        method: 'POST',
        headers: adminHeaders,
        body: '{ not-json',
      }),
    });
    expect(broken.status).toBe(400);
    await expect(broken.json()).resolves.toMatchObject({
      error: 'Verification method and code are required.',
    });

    const missing = await onRequest({
      env: adminEnv,
      request: new Request('https://example.test/api/admin/control-plane/step-up/verify', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ method: 'totp' }),
      }),
    });
    expect(missing.status).toBe(400);
  });

  it('step-up/verify: passkey without ADMIN_PASSKEY config → 503; wrong code → 401', async () => {
    // ADMIN_PASSKEY/ADMIN_KEY উভয় নেই (শুধু SUPREMEAI_ADMIN_KEY দিয়ে auth) →
    // expectedPass খালি → edge step-up কনফিগ ছাড়া fail-closed 503।
    const unconfigured = await onRequest({
      env: { SUPREMEAI_ADMIN_KEY: 'secret123' },
      request: new Request('https://example.test/api/admin/control-plane/step-up/verify', {
        method: 'POST',
        headers: { 'X-Admin-Token': 'secret123', 'Content-Type': 'application/json' },
        body: JSON.stringify({ method: 'passkey', code: 'whatever' }),
      }),
    });
    expect(unconfigured.status).toBe(503);

    const wrongCode = await onRequest({
      env: adminEnv,
      request: new Request('https://example.test/api/admin/control-plane/step-up/verify', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ method: 'passkey', code: 'nope' }),
      }),
    });
    expect(wrongCode.status).toBe(401);
  });

  it('step-up/verify: valid passkey mints a step-up session (200)', async () => {
    const ok = await onRequest({
      env: adminEnv,
      request: new Request('https://example.test/api/admin/control-plane/step-up/verify', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ method: 'passkey', code: 'secret123' }),
      }),
    });
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as {
      success?: boolean;
      session?: { token?: string; actor?: string; ttlSeconds?: number };
    };
    expect(body.success).toBe(true);
    expect(typeof body.session?.token).toBe('string');
    expect(body.session!.token!.length).toBeGreaterThan(20);
    expect(body.session!.ttlSeconds).toBeGreaterThan(0);
  });

  it('topology-action: invalid payload → 400; invalid JSON → 400 (catch-arrow)', async () => {
    const invalid = await onRequest({
      env: adminEnv,
      request: new Request('https://example.test/api/admin/control-plane/topology-action', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ nodeId: '', actionId: 'nope' }),
      }),
    });
    expect(invalid.status).toBe(400);

    const broken = await onRequest({
      env: adminEnv,
      request: new Request('https://example.test/api/admin/control-plane/topology-action', {
        method: 'POST',
        headers: adminHeaders,
        body: '{{{',
      }),
    });
    expect(broken.status).toBe(400);
    await expect(broken.json()).resolves.toMatchObject({
      error: 'Valid nodeId and actionId are required.',
    });
  });

  it('topology-action: step-up-protected action without token → 412; open action → 200 event', async () => {
    const protectedEntry = Object.entries(TOPOLOGY_ACTION_CATALOG).find(
      ([, spec]) => spec.requiresStepUp
    );
    expect(protectedEntry).toBeDefined();
    const [protectedId] = protectedEntry!;

    const needsStepUp = await onRequest({
      env: adminEnv,
      request: new Request('https://example.test/api/admin/control-plane/topology-action', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ nodeId: 'node-1', actionId: protectedId }),
      }),
    });
    expect(needsStepUp.status).toBe(412);
    await expect(needsStepUp.json()).resolves.toMatchObject({ requiresStepUp: true });

    const openEntry = Object.entries(TOPOLOGY_ACTION_CATALOG).find(
      ([, spec]) => !spec.requiresStepUp
    );
    expect(openEntry).toBeDefined();
    const [openId, openSpec] = openEntry!;

    const executed = await onRequest({
      env: adminEnv,
      request: new Request('https://example.test/api/admin/control-plane/topology-action', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ nodeId: 'node-1', actionId: openId, reason: 'test-run' }),
      }),
    });
    expect(executed.status).toBe(200);
    await expect(executed.json()).resolves.toMatchObject({
      success: true,
      nodeId: 'node-1',
      actionId: openId,
      mode: openSpec.mode,
    });
  });
});
