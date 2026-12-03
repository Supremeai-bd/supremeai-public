import { describe, expect, it } from 'vitest';
import type { Request } from 'express';
import { createResolveAuditActor } from './auditActor';
import type { ServerUser } from './userDirectory';

// P1 #588 #6 — resolveAuditActor-এ session identity-ই আগে, body-র `actor` নয়।

function fakeReq(headers: Record<string, string>): Request {
  return { headers } as unknown as Request;
}

function buildUser(id: string, email: string): ServerUser {
  return {
    id,
    name: email.split('@')[0],
    email,
    passwordHash: 'scrypt:x:y',
    role: 'user',
    isAdminEligible: false,
    isDeveloperEligible: false,
    plan: 'Pro',
    createdAt: '2026-01-01',
  };
}

const user = buildUser('usr_1', 'session@supremeai.bd');

function buildResolve(overrides?: Partial<Parameters<typeof createResolveAuditActor>[0]>) {
  return createResolveAuditActor({
    verifySessionToken: () => null,
    activeAuthSessions: new Map(),
    activeAdminSessions: new Map(),
    getUsersDb: () => [user],
    ...overrides,
  });
}

describe('createResolveAuditActor (#588 #6)', () => {
  it('prefers the bearer session identity over the body actor', () => {
    const sessions = new Map([['tok_abc', 'usr_1']]);
    const resolve = buildResolve({ activeAuthSessions: sessions });
    const actor = resolve(fakeReq({ authorization: 'Bearer tok_abc' }), 'spoofed@evil.example');
    expect(actor).toBe('session@supremeai.bd');
  });

  it('prefers the admin cookie session identity over the body actor', () => {
    const sessions = new Map([['tok_cookie', 'usr_1']]);
    const resolve = buildResolve({ activeAuthSessions: sessions });
    const actor = resolve(
      fakeReq({ cookie: 'supremeai_admin_session=tok_cookie' }),
      'spoofed@evil.example'
    );
    expect(actor).toBe('session@supremeai.bd');
  });

  it('falls back to a verified bearer payload when no session map entry exists', () => {
    const resolve = buildResolve({
      verifySessionToken: (token) =>
        token === 'tok_signed' ? { email: 'signed@supremeai.bd' } : null,
    });
    const actor = resolve(fakeReq({ authorization: 'Bearer tok_signed' }), 'body@actor.example');
    expect(actor).toBe('signed@supremeai.bd');
  });

  it('uses explicitActor only when no session identity resolves', () => {
    const resolve = buildResolve();
    const actor = resolve(fakeReq({}), 'admin@supremeai.bd');
    expect(actor).toBe('admin@supremeai.bd');
  });

  it('falls back to system-operator when nothing resolves', () => {
    const resolve = buildResolve();
    expect(resolve(fakeReq({}), undefined)).toBe('system-operator');
    expect(resolve(fakeReq({}), '   ')).toBe('system-operator');
  });
});
