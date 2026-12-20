// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { onRequest } from './admin/[[path]]';

describe('functions/api/admin/[[path]] W7 hard-cut Edge validation & relay gates', () => {
  it('returns 401 when no admin credentials are provided', async () => {
    const response = await onRequest({
      env: { ADMIN_PASSKEY: 'secret123' },
      request: new Request('https://example.test/api/admin/schema-parity'),
    });
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({
      error: 'Administrator authentication is required.',
    });
  });

  it('returns 403 when invalid admin credentials are provided', async () => {
    const response = await onRequest({
      env: { ADMIN_PASSKEY: 'secret123' },
      request: new Request('https://example.test/api/admin/schema-parity', {
        headers: { 'X-Admin-Token': 'wrong-token' },
      }),
    });
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      error: 'Administrator elevation is required.',
    });
  });

  it('validates /api/admin/auth/verify passkey fail-closed (503, 400, 401, 200)', async () => {
    const unconfigured = await onRequest({
      env: {},
      request: new Request('https://example.test/api/admin/auth/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passkey: 'some-passkey' }),
      }),
    });
    expect(unconfigured.status).toBe(503);

    const emptyPasskey = await onRequest({
      env: { ADMIN_PASSKEY: 'secret123' },
      request: new Request('https://example.test/api/admin/auth/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passkey: '' }),
      }),
    });
    expect(emptyPasskey.status).toBe(400);

    const badPasskey = await onRequest({
      env: { ADMIN_PASSKEY: 'secret123' },
      request: new Request('https://example.test/api/admin/auth/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passkey: 'wrong-passkey' }),
      }),
    });
    expect(badPasskey.status).toBe(401);

    const okPasskey = await onRequest({
      env: { ADMIN_PASSKEY: 'secret123' },
      request: new Request('https://example.test/api/admin/auth/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passkey: 'secret123' }),
      }),
    });
    expect(okPasskey.status).toBe(200);
    await expect(okPasskey.json()).resolves.toMatchObject({
      success: true,
      authenticated: true,
      role: 'admin',
    });
  });

  it('fails closed with 503 when gateway URL is unset and relays authorized admin requests', async () => {
    const failClosed = await onRequest({
      env: { ADMIN_PASSKEY: 'secret123' },
      request: new Request('https://example.test/api/admin/schema-parity', {
        headers: { 'X-Admin-Token': 'secret123' },
      }),
    });
    expect(failClosed.status).toBe(503);

    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe('https://edge.supremeai.test/api/admin/schema-parity');
      return Response.json({ tables: [{ tableName: 'users', rlsEnabled: true }] });
    }) as unknown as typeof fetch;

    const relayed = await onRequest(
      {
        env: {
          ADMIN_PASSKEY: 'secret123',
          SUPREMEAI_EDGE_GATEWAY_URL: 'https://edge.supremeai.test',
        },
        request: new Request('https://example.test/api/admin/schema-parity', {
          headers: { 'X-Admin-Token': 'secret123' },
        }),
      },
      fetchImpl
    );
    expect(relayed.status).toBe(200);
    await expect(relayed.json()).resolves.toEqual({
      tables: [{ tableName: 'users', rlsEnabled: true }],
    });
  });

  it('serves incidents through the shared handler when gateway/Supabase are unset (W5)', async () => {
    const fetchSpy = vi.fn(async () => new Response('{}', { status: 200 }));
    const created = await onRequest(
      {
        env: { ADMIN_PASSKEY: 'secret123' },
        request: new Request('https://example.test/api/admin/incidents', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Admin-Token': 'secret123' },
          body: JSON.stringify({ title: 'Edge incident', severity: 'high' }),
        }),
      },
      fetchSpy as unknown as typeof fetch
    );
    // পুরোনো আচরণ: cfg না থাকলে 503; নতুন: shared handler memory fallback (Node আচরণ)।
    expect(created.status).toBe(201);
    const body = (await created.json()) as { storage: string; incident: { title: string } };
    expect(body.storage).toBe('memory');
    expect(body.incident.title).toBe('Edge incident');
    // Supabase config নেই → কোনো upstream fetch হয়নি।
    expect(fetchSpy).not.toHaveBeenCalled();

    const invalid = await onRequest({
      env: { ADMIN_PASSKEY: 'secret123' },
      request: new Request('https://example.test/api/admin/incidents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Token': 'secret123' },
        body: JSON.stringify({ title: '   ' }),
      }),
    });
    expect(invalid.status).toBe(400);
  });
});
