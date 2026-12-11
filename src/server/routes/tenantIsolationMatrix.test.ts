// @vitest-environment node
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createWorkspaceRoutes,
  type BrowserVaultStore,
  type VaultRecord,
} from '../../api/routes/workspace';
import { createSyncRoutes } from '../../api/routes/sync';
import {
  createServerIdentityManager,
  type ServerCustomerRecord,
  type ServerUser,
} from '../userDirectory';
import { createSyncHub } from '../syncHub';
import { adaptExpressGuard } from '../workspaceNodeDeps';
import { registerConversationsRoutes } from './conversations';
import { registerProjectsRoutes } from './projects';
import { registerTeamRoutes } from './team';

/**
 * #923 synthetic tenant A/B matrix. Every identity below is a locally HMAC-signed test session.
 * The Express routes use the real identity manager; the workspace vault uses its public route
 * contract plus a disposable in-memory store. No production or external data is touched.
 */
const ENV_KEYS = [
  'AUTH_TOKEN_SECRET',
  'SESSION_SECRET',
  'ADMIN_EMAIL',
  'ADMIN_EMAILS',
  'ADMIN_USER_IDS',
  'REDIS_URL',
  'SUPREMEAI_BACKEND_URL',
  'SUPABASE_URL',
  'SUPREMEAI_SUPABASE_URL',
  'VITE_SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
] as const;
const savedEnv: Record<string, string | undefined> = {};
const realFetch = globalThis.fetch;

function makeUser(id: string, email: string): ServerUser {
  return {
    id,
    name: email.split('@')[0],
    email,
    passwordHash: 'test-only-not-a-password-hash',
    role: 'user',
    isAdminEligible: false,
    isDeveloperEligible: false,
    plan: 'Pro',
    createdAt: '2026-01-01',
  };
}

function makeCustomer(id: string, email: string): ServerCustomerRecord {
  return {
    id,
    name: email.split('@')[0],
    email,
    tier: 'Pro',
    status: 'active',
    mrr: 0,
    tokensUsed: 0,
    tokenLimit: 1_000_000,
    connectedRepos: 0,
    joinedDate: '2026-01-01',
    lastActive: 'now',
    region: 'test-only',
    isDeveloperEligible: false,
  };
}

function makeIdentityManager(users: ServerUser[], customers: ServerCustomerRecord[] = []) {
  return createServerIdentityManager({
    getUsersDb: () => users,
    getCustomerDirectory: () => customers,
    isHttpsRequest: () => false,
  });
}

async function withServer(
  setup: (app: express.Express) => void,
  run: (baseUrl: string) => Promise<void>
): Promise<void> {
  const app = express();
  app.use(express.json());
  setup(app);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function requestJson(
  baseUrl: string,
  route: string,
  options: {
    method?: string;
    token?: string;
    headers?: Record<string, string>;
    body?: unknown;
  } = {}
): Promise<{ status: number; text: string; body: Record<string, unknown> }> {
  const response = await fetch(`${baseUrl}${route}`, {
    method: options.method || 'GET',
    headers: {
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    // The matrix endpoints return JSON; keep failures readable if a route unexpectedly does not.
  }
  return { status: response.status, text, body };
}

function scopedTestVaultStore(records: Map<string, VaultRecord>): BrowserVaultStore {
  return {
    async load(identity) {
      return {
        ok: true,
        status: 200,
        entries: Array.from(records.values()).filter((entry) => entry.ownerEmail === identity),
      };
    },
    async upsert(identity, record) {
      const existing = records.get(record.id);
      if (existing?.ownerEmail && existing.ownerEmail !== identity) {
        return { ok: false, status: 403, error: 'Cannot overwrite another user vault entry.' };
      }
      const stamped = { ...record, ownerEmail: identity };
      records.set(stamped.id, stamped);
      return {
        ok: true,
        status: 200,
        entries: Array.from(records.values()).filter((entry) => entry.ownerEmail === identity),
      };
    },
    async remove(identity, id) {
      const existing = records.get(id);
      if (!existing || existing.ownerEmail !== identity) {
        return { ok: false, status: 404, error: 'Vault entry not found.' };
      }
      records.delete(id);
      return { ok: true, status: 200 };
    },
  };
}

async function readUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  marker: string,
  initial = ''
): Promise<string> {
  const decoder = new TextDecoder();
  let text = initial;
  while (!text.includes(marker)) {
    const { done, value } = await reader.read();
    if (done) throw new Error(`SSE closed before expected frame marker: ${marker}`);
    text += decoder.decode(value, { stream: true });
  }
  return text;
}

beforeEach(() => {
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
  process.env.AUTH_TOKEN_SECRET = 'tenant-matrix-local-secret-not-for-production';
  process.env.ADMIN_EMAIL = '';
  process.env.ADMIN_EMAILS = '';
  process.env.ADMIN_USER_IDS = '';
  process.env.SUPREMEAI_BACKEND_URL = 'https://gateway.test';
  delete process.env.SESSION_SECRET;
  delete process.env.REDIS_URL;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPREMEAI_SUPABASE_URL;
  delete process.env.VITE_SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const key of ENV_KEYS) {
    const prior = savedEnv[key];
    if (prior === undefined) delete process.env[key];
    else process.env[key] = prior;
  }
});

describe('synthetic tenant A/B resource isolation (#923)', () => {
  it('scopes project, conversation, and team list/read/create/update/delete effects to verified owners', async () => {
    const users = [
      makeUser('tenant-a-user', 'tenant-a@example.test'),
      makeUser('tenant-b-user', 'tenant-b@example.test'),
    ];
    const customers = [
      makeCustomer('customer-a', 'tenant-a@example.test'),
      makeCustomer('customer-b', 'tenant-b@example.test'),
    ];
    const identity = makeIdentityManager(users, customers);
    const tokenA = identity.signLocalSessionToken({
      sub: 'tenant-a-user',
      email: 'tenant-a@example.test',
      iat: Date.now(),
      role: 'user',
    });
    const tokenB = identity.signLocalSessionToken({
      sub: 'tenant-b-user',
      email: 'tenant-b@example.test',
      iat: Date.now(),
      role: 'user',
    });
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tenant-isolation-matrix-'));
    const conversationsDir = path.join(tempRoot, 'conversations');
    const forgedTenantHeaders = {
      'X-Tenant-ID': 'tenant-b',
      'X-Owner-ID': 'tenant-b-user',
      'X-User-ID': 'tenant-b-user',
    };
    const forgedTenantAHeaders = {
      'X-Tenant-ID': 'tenant-a',
      'X-Owner-ID': 'tenant-a-user',
      'X-User-ID': 'tenant-a-user',
    };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (new URL(url).origin === 'https://api.github.com') {
        return Response.json({
          workflow_runs: [
            {
              status: 'completed',
              conclusion: 'success',
              html_url: 'https://github.com/acme/alpha/actions/runs/923',
            },
          ],
        });
      }
      return realFetch(input, init);
    });

    try {
      await withServer(
        (app) => {
          registerProjectsRoutes(app, {
            customerDirectory: customers,
            resolveAuthenticatedEmail: identity.resolveAuthenticatedEmail,
          });
          registerConversationsRoutes(app, {
            dataDir: conversationsDir,
            resolveAuthenticatedEmail: identity.resolveAuthenticatedEmail,
          });
          registerTeamRoutes(app, {
            customerDirectory: customers,
            usersDb: users,
            resolveAuthenticatedEmail: identity.resolveAuthenticatedEmail,
          });
        },
        async (baseUrl) => {
          const projectCreate = await requestJson(baseUrl, '/api/v1/projects', {
            method: 'POST',
            token: tokenA,
            headers: forgedTenantHeaders,
            body: {
              name: 'tenant-a-private-project-923',
              ownerEmail: 'tenant-b@example.test',
              ownerId: 'tenant-b-user',
              owner_id: 'tenant-b-user',
              user_id: 'tenant-b-user',
              tenantId: 'tenant-b',
            },
          });
          expect(projectCreate.status).toBe(201);
          const project = projectCreate.body.project as Record<string, unknown>;
          expect(projectCreate.body.ownerEmail).toBe('tenant-a@example.test');
          expect(project.ownerEmail).toBe('tenant-a@example.test');
          const projectId = String(project.id);

          const bobProjects = await requestJson(baseUrl, '/api/v1/projects', {
            token: tokenB,
            headers: forgedTenantAHeaders,
          });
          expect(bobProjects.status).toBe(200);
          expect(bobProjects.body.projects).toEqual([]);
          expect(bobProjects.text).not.toContain('tenant-a-private-project-923');
          const bobStatusUpdate = await requestJson(
            baseUrl,
            `/api/v1/projects/github-status?repoUrl=${encodeURIComponent('https://github.com/acme/alpha')}&projectId=${encodeURIComponent(projectId)}`,
            { token: tokenB, headers: forgedTenantAHeaders }
          );
          expect(bobStatusUpdate.status).toBe(200);
          const projectAfterBobStatus = await requestJson(baseUrl, '/api/v1/projects', {
            token: tokenA,
          });
          expect(
            ((projectAfterBobStatus.body.projects as Array<Record<string, unknown>>)[0] || {})
              .buildStatus
          ).toBe('unknown');
          const bobProjectDelete = await requestJson(
            baseUrl,
            `/api/v1/projects/${encodeURIComponent(projectId)}`,
            { method: 'DELETE', token: tokenB, headers: forgedTenantAHeaders }
          );
          expect(bobProjectDelete.status).toBe(404);
          const aliceProjectList = await requestJson(baseUrl, '/api/v1/projects', {
            token: tokenA,
          });
          expect((aliceProjectList.body.projects as unknown[]).length).toBe(1);
          const aliceProjectDelete = await requestJson(
            baseUrl,
            `/api/v1/projects/${encodeURIComponent(projectId)}`,
            { method: 'DELETE', token: tokenA }
          );
          expect(aliceProjectDelete.status).toBe(200);
          expect((aliceProjectDelete.body.projects as unknown[]).length).toBe(0);

          const conversationId = 'tenant-a-conversation-923';
          const secretMarker = 'TENANT_A_CONVERSATION_SECRET_923';
          const conversationCreate = await requestJson(baseUrl, '/api/v1/conversations', {
            method: 'POST',
            token: tokenA,
            headers: forgedTenantHeaders,
            body: {
              id: conversationId,
              title: 'Tenant A private conversation',
              ownerEmail: 'tenant-b@example.test',
              ownerId: 'tenant-b-user',
              owner_id: 'tenant-b-user',
              user_id: 'tenant-b-user',
              tenant_id: 'tenant-b',
            },
          });
          expect(conversationCreate.status).toBe(201);
          expect(conversationCreate.body.ownerEmail).toBe('tenant-a@example.test');
          const persistedCreate = JSON.parse(
            fs.readFileSync(path.join(conversationsDir, 'conversations.json'), 'utf8')
          ) as Array<Record<string, unknown>>;
          expect(persistedCreate).toHaveLength(1);
          expect(persistedCreate[0].ownerEmail).toBe('tenant-a@example.test');

          const messageCreate = await requestJson(
            baseUrl,
            `/api/v1/conversations/${conversationId}/messages`,
            {
              method: 'POST',
              token: tokenA,
              body: { content: secretMarker, ownerId: 'tenant-b-user', user_id: 'tenant-b-user' },
            }
          );
          expect(messageCreate.status).toBe(201);
          const bobConversations = await requestJson(baseUrl, '/api/v1/conversations?limit=10', {
            token: tokenB,
            headers: forgedTenantAHeaders,
          });
          expect(bobConversations.status).toBe(200);
          expect(bobConversations.text).not.toContain(conversationId);
          expect(bobConversations.text).not.toContain(secretMarker);

          const bobRead = await requestJson(
            baseUrl,
            `/api/v1/conversations/${conversationId}/messages`,
            { token: tokenB, headers: forgedTenantAHeaders }
          );
          expect(bobRead.status).toBe(200);
          expect(bobRead.body.messages).toEqual([]);
          expect(bobRead.text).not.toContain(secretMarker);
          const bobMessageWrite = await requestJson(
            baseUrl,
            `/api/v1/conversations/${conversationId}/messages`,
            {
              method: 'POST',
              token: tokenB,
              headers: forgedTenantAHeaders,
              body: { content: 'cross-tenant-write' },
            }
          );
          expect(bobMessageWrite.status).toBe(404);
          const bobRename = await requestJson(baseUrl, `/api/v1/conversations/${conversationId}`, {
            method: 'PATCH',
            token: tokenB,
            headers: forgedTenantAHeaders,
            body: { title: 'forged rename', ownerId: 'tenant-a-user' },
          });
          expect(bobRename.status).toBe(404);
          const bobDelete = await requestJson(baseUrl, `/api/v1/conversations/${conversationId}`, {
            method: 'DELETE',
            token: tokenB,
            headers: forgedTenantAHeaders,
          });
          expect(bobDelete.body.deleted).toBe(false);
          expect(bobDelete.text).not.toContain(secretMarker);

          const aliceRead = await requestJson(
            baseUrl,
            `/api/v1/conversations/${conversationId}/messages`,
            { token: tokenA }
          );
          expect(aliceRead.status).toBe(200);
          expect(aliceRead.text).toContain(secretMarker);
          const aliceRename = await requestJson(
            baseUrl,
            `/api/v1/conversations/${conversationId}`,
            {
              method: 'PATCH',
              token: tokenA,
              body: { title: 'Tenant A renamed', ownerId: 'tenant-b-user' },
            }
          );
          expect(aliceRename.status).toBe(200);
          expect(aliceRename.body.title).toBe('Tenant A renamed');
          expect(aliceRename.body.ownerEmail).toBe('tenant-a@example.test');
          const afterRename = JSON.parse(
            fs.readFileSync(path.join(conversationsDir, 'conversations.json'), 'utf8')
          ) as Array<Record<string, unknown>>;
          expect(afterRename[0].ownerEmail).toBe('tenant-a@example.test');
          expect(afterRename[0].title).toBe('Tenant A renamed');

          const aliceDelete = await requestJson(
            baseUrl,
            `/api/v1/conversations/${conversationId}`,
            { method: 'DELETE', token: tokenA }
          );
          expect(aliceDelete.body.deleted).toBe(true);
          const afterDelete = JSON.parse(
            fs.readFileSync(path.join(conversationsDir, 'conversations.json'), 'utf8')
          ) as Array<Record<string, unknown>>;
          expect(afterDelete).toEqual([]);

          const aliceRoster = await requestJson(baseUrl, '/api/user/team', { token: tokenA });
          expect(aliceRoster.status).toBe(200);
          const inviteCreate = await requestJson(baseUrl, '/api/user/team', {
            method: 'POST',
            token: tokenA,
            headers: forgedTenantHeaders,
            body: {
              email: 'invitee-a@example.test',
              role: 'Reviewer',
              ownerId: 'tenant-b-user',
              owner_id: 'tenant-b-user',
              user_id: 'tenant-b-user',
              tenantId: 'tenant-b',
            },
          });
          expect(inviteCreate.status).toBe(201);
          const inviteMember = inviteCreate.body.member as Record<string, unknown>;
          const inviteId = String(inviteMember.id);
          const bobRoster = await requestJson(baseUrl, '/api/user/team', {
            token: tokenB,
            headers: forgedTenantAHeaders,
          });
          expect(bobRoster.status).toBe(200);
          expect(bobRoster.text).not.toContain('invitee-a@example.test');

          const bobMemberPatch = await requestJson(
            baseUrl,
            `/api/user/team/${encodeURIComponent(inviteId)}`,
            {
              method: 'PATCH',
              token: tokenB,
              headers: forgedTenantAHeaders,
              body: { role: 'Owner', ownerId: 'tenant-a-user' },
            }
          );
          expect(bobMemberPatch.status).toBe(404);
          const bobMemberDelete = await requestJson(
            baseUrl,
            `/api/user/team/${encodeURIComponent(inviteId)}`,
            { method: 'DELETE', token: tokenB, headers: forgedTenantAHeaders }
          );
          expect(bobMemberDelete.status).toBe(404);

          const aliceMemberPatch = await requestJson(
            baseUrl,
            `/api/user/team/${encodeURIComponent(inviteId)}`,
            { method: 'PATCH', token: tokenA, body: { role: 'Viewer', ownerId: 'tenant-b-user' } }
          );
          expect(aliceMemberPatch.status).toBe(200);
          expect((aliceMemberPatch.body.member as Record<string, unknown>).role).toBe('Viewer');
          const aliceMemberDelete = await requestJson(
            baseUrl,
            `/api/user/team/${encodeURIComponent(inviteId)}`,
            { method: 'DELETE', token: tokenA }
          );
          expect(aliceMemberDelete.status).toBe(200);
          expect(aliceMemberDelete.body.success).toBe(true);
        }
      );
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it('isolates sync snapshots and live SSE fan-out by verified user key', async () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tenant-sync-matrix-'));
    const cwdSpy = vi.spyOn(process, 'cwd').mockReturnValue(tempRoot);
    const identity = makeIdentityManager([
      makeUser('tenant-a-user', 'tenant-a@example.test'),
      makeUser('tenant-b-user', 'tenant-b@example.test'),
    ]);
    const tokenA = identity.signLocalSessionToken({
      sub: 'tenant-a-user',
      email: 'tenant-a@example.test',
      iat: Date.now(),
      role: 'user',
    });
    const tokenB = identity.signLocalSessionToken({
      sub: 'tenant-b-user',
      email: 'tenant-b@example.test',
      iat: Date.now(),
      role: 'user',
    });
    const hub = createSyncHub({
      resolveUserKey: async (token) => (await identity.verifyBearerIdentity(token))?.userId || null,
    });
    const app = createSyncRoutes({ syncBackend: hub });
    const abortA = new AbortController();
    const abortB = new AbortController();
    let readerA: ReadableStreamDefaultReader<Uint8Array> | undefined;
    let readerB: ReadableStreamDefaultReader<Uint8Array> | undefined;

    try {
      const streamA = await app.request('/api/v1/sync/stream?device_id=listener-a&platform=web', {
        headers: { Authorization: `Bearer ${tokenA}` },
        signal: abortA.signal,
      });
      const streamB = await app.request('/api/v1/sync/stream?device_id=listener-b&platform=web', {
        headers: { Authorization: `Bearer ${tokenB}` },
        signal: abortB.signal,
      });
      expect(streamA.status).toBe(200);
      expect(streamA.headers.get('content-type')).toContain('text/event-stream');
      expect(streamB.status).toBe(200);
      readerA = streamA.body!.getReader();
      readerB = streamB.body!.getReader();
      let textA = await readUntil(readerA, 'event: connected');
      const textB = await readUntil(readerB, 'event: connected');
      expect(textA).toContain('event: connected');
      expect(textB).toContain('event: connected');

      const marker = 'TENANT_A_SYNC_ONLY_923';
      const write = await app.request('/api/v1/sync/state', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenA}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          protocolVersion: '1.0.0',
          domain: 'preferences',
          deviceId: 'writer-a',
          platform: 'web',
          updatedAt: Date.now(),
          revision: 1,
          payload: {
            privateMarker: marker,
            ownerId: 'tenant-b-user',
            tenantId: 'tenant-b',
          },
        }),
      });
      expect(write.status).toBe(200);
      textA = await readUntil(readerA, marker, textA);
      expect(textA).toContain(marker);

      const timeoutResult = await new Promise<'quiet' | 'frame'>((resolve) => {
        const timer = setTimeout(() => resolve('quiet'), 100);
        void readerB!.read().then(
          ({ done }) => {
            clearTimeout(timer);
            resolve(done ? 'quiet' : 'frame');
          },
          () => {
            clearTimeout(timer);
            resolve('quiet');
          }
        );
      });
      expect(timeoutResult).toBe('quiet');

      const tenantBSnapshot = await app.request('/api/v1/sync/state', {
        headers: { Authorization: `Bearer ${tokenB}` },
      });
      expect(tenantBSnapshot.status).toBe(200);
      const tenantBBody = await tenantBSnapshot.json();
      expect(JSON.stringify(tenantBBody)).not.toContain(marker);
      expect(tenantBBody).toMatchObject({ status: 'ok', userId: 'tenant-b-user', envelopes: [] });

      const tenantASnapshot = await app.request('/api/v1/sync/state', {
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      const tenantABody = await tenantASnapshot.json();
      expect(JSON.stringify(tenantABody)).toContain(marker);
      expect(tenantABody).toMatchObject({ status: 'ok', userId: 'tenant-a-user' });

      const persisted = JSON.parse(
        fs.readFileSync(path.join(tempRoot, '.supremeai-sync-state.json'), 'utf8')
      ) as Record<string, unknown>;
      expect(Object.keys(persisted).sort()).toEqual(['tenant-a-user', 'tenant-b-user']);
      expect(JSON.stringify(persisted['tenant-a-user'])).toContain(marker);
      expect(JSON.stringify(persisted['tenant-b-user'])).not.toContain(marker);
      expect(persisted['tenant-b-user']).toMatchObject({ domains: {}, preferences: {} });
    } finally {
      abortA.abort();
      abortB.abort();
      await Promise.all([
        readerA?.cancel().catch(() => undefined),
        readerB?.cancel().catch(() => undefined),
      ]);
      cwdSpy.mockRestore();
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  }, 15_000);

  it('uses the authenticated workspace identity for browser-vault rows and blocks cross-owner CRUD', async () => {
    const identity = makeIdentityManager([
      makeUser('tenant-a-user', 'tenant-a@example.test'),
      makeUser('tenant-b-user', 'tenant-b@example.test'),
    ]);
    const tokenA = identity.signLocalSessionToken({
      sub: 'tenant-a-user',
      email: 'tenant-a@example.test',
      iat: Date.now(),
      role: 'user',
    });
    const tokenB = identity.signLocalSessionToken({
      sub: 'tenant-b-user',
      email: 'tenant-b@example.test',
      iat: Date.now(),
      role: 'user',
    });
    const records = new Map<string, VaultRecord>();
    const app = createWorkspaceRoutes({
      requireWorkspaceAuth: adaptExpressGuard(identity.requireAuthMiddleware),
      resolveVaultIdentity: async (request) => {
        const authorization = request.headers.get('authorization') || '';
        const token = authorization.replace(/^Bearer\s+/i, '').trim();
        return (await identity.verifyBearerIdentity(token))?.email || null;
      },
      browserVaultStore: scopedTestVaultStore(records),
    });
    const forgedTenantHeaders = {
      'X-Tenant-ID': 'tenant-b',
      'X-Owner-ID': 'tenant-b-user',
      'Content-Type': 'application/json',
    };

    const anonymous = await app.request('/api/workspace/browser-vault', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ domain: 'example.test', encryptedPayload: 'cipher', iv: 'iv' }),
    });
    expect(anonymous.status).toBe(401);

    const marker = 'TENANT_A_VAULT_CIPHERTEXT_923';
    const created = await app.request('/api/workspace/browser-vault', {
      method: 'POST',
      headers: { ...forgedTenantHeaders, Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        id: 'shared-vault-id-923',
        domain: 'example.test',
        encryptedPayload: marker,
        iv: 'synthetic-iv',
        ownerId: 'tenant-b-user',
        owner_id: 'tenant-b-user',
        user_id: 'tenant-b-user',
        tenantId: 'tenant-b',
      }),
    });
    expect(created.status).toBe(200);
    expect(records.get('shared-vault-id-923')?.ownerEmail).toBe('tenant-a@example.test');
    expect(records.get('shared-vault-id-923')?.encryptedPayload).toBe(marker);

    const bobList = await app.request('/api/workspace/browser-vault', {
      headers: { Authorization: `Bearer ${tokenB}`, 'X-Tenant-ID': 'tenant-a' },
    });
    expect(bobList.status).toBe(200);
    const bobListText = await bobList.text();
    expect(bobListText).not.toContain(marker);
    expect(bobListText).not.toContain('shared-vault-id-923');

    const bobOverwrite = await app.request('/api/workspace/browser-vault', {
      method: 'POST',
      headers: { ...forgedTenantHeaders, Authorization: `Bearer ${tokenB}` },
      body: JSON.stringify({
        id: 'shared-vault-id-923',
        domain: 'example.test',
        encryptedPayload: 'tenant-b-cipher',
        iv: 'tenant-b-iv',
      }),
    });
    expect(bobOverwrite.status).toBe(403);
    expect(records.get('shared-vault-id-923')?.encryptedPayload).toBe(marker);

    const bobDelete = await app.request('/api/workspace/browser-vault/shared-vault-id-923', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenB}`, 'X-Tenant-ID': 'tenant-a' },
    });
    expect(bobDelete.status).toBe(404);
    expect(records.has('shared-vault-id-923')).toBe(true);

    const aliceList = await app.request('/api/workspace/browser-vault', {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    const aliceBody = (await aliceList.json()) as { entries: Array<Record<string, unknown>> };
    expect(aliceBody.entries).toHaveLength(1);
    expect(aliceBody.entries[0]).toMatchObject({
      id: 'shared-vault-id-923',
      ownerEmail: 'tenant-a@example.test',
      hasEncryptedSecret: true,
    });
    expect(aliceBody.entries[0]).not.toHaveProperty('encryptedPayload');
    expect(aliceBody.entries[0]).not.toHaveProperty('iv');

    const aliceDelete = await app.request('/api/workspace/browser-vault/shared-vault-id-923', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    expect(aliceDelete.status).toBe(200);
    expect(records.has('shared-vault-id-923')).toBe(false);
  });
});
