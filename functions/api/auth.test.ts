// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { processProxiedHtml } from '../../src/shared/browserProxyHtml';
import {
  decodeBase32ToBytes,
  generateEdgeHotp,
  resetEdgeTotpReplayCache,
  verifyEdgeTotpTokenDetailed,
} from '../_lib/edgeHelpers';
import { onRequest as totpOnRequest } from './auth/totp/[[path]]';
import { onRequest as verify2faOnRequest } from './auth/verify-2fa';

describe('functions/api/auth W6 hard-cut Edge validation & TOTP replay gates', () => {
  beforeEach(() => {
    resetEdgeTotpReplayCache();
  });

  it('enforces 401 and 400 validation gates on /api/auth/verify-2fa and relays when valid', async () => {
    const unauth = await verify2faOnRequest({
      env: {},
      request: new Request('https://example.test/api/auth/verify-2fa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: '123456' }),
      }),
    });
    expect(unauth.status).toBe(401);

    const badFormat = await verify2faOnRequest({
      env: {},
      request: new Request('https://example.test/api/auth/verify-2fa', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid-user-session',
        },
        body: JSON.stringify({ token: '12345' }),
      }),
    });
    expect(badFormat.status).toBe(400);

    const failClosed = await verify2faOnRequest({
      env: {},
      request: new Request('https://example.test/api/auth/verify-2fa', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid-user-session',
        },
        body: JSON.stringify({ token: '123456' }),
      }),
    });
    expect(failClosed.status).toBe(503);

    const fetchImpl = vi.fn(async () =>
      Response.json({ success: true, verified: true })
    ) as unknown as typeof fetch;
    const relayed = await verify2faOnRequest(
      {
        env: { SUPREMEAI_EDGE_GATEWAY_URL: 'https://edge.supremeai.test' },
        request: new Request('https://example.test/api/auth/verify-2fa', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer valid-user-session',
          },
          body: JSON.stringify({ token: '123456' }),
        }),
      },
      fetchImpl
    );
    expect(relayed.status).toBe(200);
  });

  it('rejects replayed 6-digit TOTP codes within the same 30-second step window', async () => {
    const secret = 'JBSWY3DPEHPK3PXP';
    const currentStep = Math.floor(Date.now() / 1000 / 30);
    const liveCode = await generateEdgeHotp(decodeBase32ToBytes(secret), currentStep, 6);

    const first = await verifyEdgeTotpTokenDetailed(secret, liveCode, 1, {
      replayKey: 'vault:admin',
    });
    expect(first.valid).toBe(true);

    const replay = await verifyEdgeTotpTokenDetailed(secret, liveCode, 1, {
      replayKey: 'vault:admin',
    });
    expect(replay.valid).toBe(false);
    expect(replay.reason).toBe('replayed_step');
  });

  it('scopes postToHost targetOrigin to parentOrigin in browserProxyHtml', () => {
    const result = processProxiedHtml(
      '<html><head><title>Login</title></head><body><input type="password" /></body></html>',
      'https://target.example.com/login',
      'target.example.com',
      'https://supremeai-studio.pages.dev'
    );
    expect(result.html).toContain('var _hostOrigin="https://supremeai-studio.pages.dev"');
    expect(result.html).toContain('if(window.parent!==window.top||window.parent===window)return;');
  });

  it('validates /api/auth/totp/confirm auth (401) and 6-digit code format (400)', async () => {
    const unauth = await totpOnRequest({
      env: {},
      request: new Request('https://example.test/api/auth/totp/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: '123456' }),
      }),
    });
    expect(unauth.status).toBe(401);

    const bad = await totpOnRequest({
      env: {},
      request: new Request('https://example.test/api/auth/totp/confirm', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid-admin-session',
        },
        body: JSON.stringify({ token: '123' }),
      }),
    });
    expect(bad.status).toBe(400);
  });

  it('verify-2fa & totp/confirm: unparseable JSON → catch-arrow → 400 token format', async () => {
    // বাংলা মন্তব্য: `clone().json().catch(() => ({}))` শুধু যখন json() REJECT করে
    // তখনই execute হয় (v8 function coverage) — আগের সব টেস্ট valid JSON পাঠাত।
    const verify = await verify2faOnRequest({
      env: {},
      request: new Request('https://example.test/api/auth/verify-2fa', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid-user-session',
        },
        body: '{broken-json',
      }),
    });
    expect(verify.status).toBe(400);
    await expect(verify.json()).resolves.toMatchObject({ success: false });

    const totpConfirm = await totpOnRequest({
      env: {},
      request: new Request('https://example.test/api/auth/totp/confirm', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid-admin-session',
        },
        body: '{broken-json',
      }),
    });
    expect(totpConfirm.status).toBe(400);
    await expect(totpConfirm.json()).resolves.toMatchObject({ success: false });
  });
});
