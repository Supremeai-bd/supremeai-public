// @vitest-environment node
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { registerTeamRoutes } from './team';

describe('src/server/routes/team — tier seat limits, role allowlist & owner protection', () => {
  let server: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    registerTeamRoutes(app, {
      customerDirectory: [
        { email: 'pro@example.com', tier: 'Pro', name: 'Pro Owner' },
        { email: 'other@example.com', tier: 'Pro', name: 'Other Owner' },
      ],
      usersDb: [],
      resolveAuthenticatedEmail: async (req) => {
        const hdr = req.headers['x-test-user'];
        return typeof hdr === 'string' && hdr.trim() ? hdr.trim().toLowerCase() : null;
      },
    });
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('rejects unauthenticated requests with 401', async () => {
    expect((await fetch(`${baseUrl}/api/user/team`)).status).toBe(401);
    expect(
      (
        await fetch(`${baseUrl}/api/user/team`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'dev@example.com' }),
        })
      ).status
    ).toBe(401);
    expect((await fetch(`${baseUrl}/api/user/team/m1`, { method: 'PATCH' })).status).toBe(401);
    expect((await fetch(`${baseUrl}/api/user/team/m1`, { method: 'DELETE' })).status).toBe(401);
  });

  it('defaults unknown accounts to Free (1 seat) on BOTH GET and POST (no Pro fallback bypass)', async () => {
    const roster = (await (
      await fetch(`${baseUrl}/api/user/team`, {
        headers: { 'x-test-user': 'freebie@example.com' },
      })
    ).json()) as { tier: string; maxSeats: number; members: Array<{ role: string }> };
    expect(roster.tier).toBe('Free');
    expect(roster.maxSeats).toBe(1);
    expect(roster.members).toHaveLength(1);
    expect(roster.members[0].role).toBe('Owner');

    const invite = await fetch(`${baseUrl}/api/user/team`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-user': 'freebie@example.com' },
      body: JSON.stringify({ email: 'extra@example.com', role: 'Developer' }),
    });
    expect(invite.status).toBe(403);

    // Calling POST before any GET still reserves the owner seat so Free users stay capped at 1.
    const coldInvite = await fetch(`${baseUrl}/api/user/team`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-user': 'cold-free@example.com' },
      body: JSON.stringify({ email: 'sneaky@example.com', role: 'Developer' }),
    });
    expect(coldInvite.status).toBe(403);
  });

  it('rejects non-allowlisted invite roles (including Owner escalation) and prevents demoting the sole Owner', async () => {
    const getRes = (await (
      await fetch(`${baseUrl}/api/user/team`, {
        headers: { 'x-test-user': 'pro@example.com' },
      })
    ).json()) as { members: Array<{ id: string; role: string }> };
    const ownerId = getRes.members[0].id;

    // Cannot invite as Owner or arbitrary role string.
    for (const badRole of ['Owner', 'SuperAdmin', 123]) {
      const res = await fetch(`${baseUrl}/api/user/team`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-user': 'pro@example.com' },
        body: JSON.stringify({ email: 'esc@example.com', role: badRole }),
      });
      expect(res.status).toBe(400);
    }

    // Cannot demote the sole workspace owner (prevents DELETE bypass).
    const demoteSole = await fetch(`${baseUrl}/api/user/team/${encodeURIComponent(ownerId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-test-user': 'pro@example.com' },
      body: JSON.stringify({ role: 'Viewer' }),
    });
    expect(demoteSole.status).toBe(400);

    // Same-millisecond invites receive unique IDs, duplicate email returns 409, cross-owner access 404.
    vi.spyOn(Date, 'now').mockReturnValue(1_796_400_000_000);
    const inv1 = await fetch(`${baseUrl}/api/user/team`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-user': 'pro@example.com' },
      body: JSON.stringify({ email: 'dev1@example.com', role: 'Developer' }),
    });
    const inv2 = await fetch(`${baseUrl}/api/user/team`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-user': 'pro@example.com' },
      body: JSON.stringify({ email: 'dev2@example.com', role: 'Reviewer' }),
    });
    expect(inv1.status).toBe(201);
    expect(inv2.status).toBe(201);
    const m1 = ((await inv1.json()) as { member: { id: string } }).member;
    const m2 = ((await inv2.json()) as { member: { id: string } }).member;
    expect(m1.id).not.toBe(m2.id);

    const dup = await fetch(`${baseUrl}/api/user/team`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-user': 'pro@example.com' },
      body: JSON.stringify({ email: 'DEV1@example.com', role: 'Viewer' }),
    });
    expect(dup.status).toBe(409);

    // Another workspace owner cannot patch or delete pro's member.
    expect(
      (
        await fetch(`${baseUrl}/api/user/team/${encodeURIComponent(m1.id)}`, {
          method: 'DELETE',
          headers: { 'x-test-user': 'other@example.com' },
        })
      ).status
    ).toBe(404);

    // Cannot delete Owner; can patch & delete regular member.
    expect(
      (
        await fetch(`${baseUrl}/api/user/team/${encodeURIComponent(ownerId)}`, {
          method: 'DELETE',
          headers: { 'x-test-user': 'pro@example.com' },
        })
      ).status
    ).toBe(400);

    const badPatch = await fetch(`${baseUrl}/api/user/team/${encodeURIComponent(m1.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-test-user': 'pro@example.com' },
      body: JSON.stringify({ role: 'InvalidRole' }),
    });
    expect(badPatch.status).toBe(400);

    const goodDel = await fetch(`${baseUrl}/api/user/team/${encodeURIComponent(m2.id)}`, {
      method: 'DELETE',
      headers: { 'x-test-user': 'pro@example.com' },
    });
    expect(goodDel.status).toBe(200);
  });
});
