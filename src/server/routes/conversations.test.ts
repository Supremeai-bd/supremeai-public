// @vitest-environment node
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerConversationsRoutes } from './conversations';

const realFetch = globalThis.fetch;
const SB_ORIGIN = 'https://conv-test.supabase.co';

function makeAuthHeader(email: string | null): Record<string, string> {
  return email ? { 'x-test-user': email } : {};
}

describe('src/server/routes/conversations — ownership, persistence & Supabase fallback', () => {
  let tmpDir = '';
  let server: http.Server;
  let baseUrl = '';
  const savedEnv: Record<string, string | undefined> = {};

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'supremeai-conv-test-'));
    // Seed an unowned legacy conversation to verify takeover protection.
    const nowIso = new Date().toISOString();
    fs.writeFileSync(
      path.join(tmpDir, 'conversations.json'),
      JSON.stringify([
        {
          id: 'legacy_unowned',
          title: 'Legacy Chat',
          created_at: nowIso,
          updated_at: nowIso,
          messages: [{ id: 'm0', role: 'user', content: 'secret legacy', created_at: nowIso }],
        },
      ]),
      'utf-8'
    );

    const app = express();
    app.use(express.json());
    registerConversationsRoutes(app, {
      dataDir: tmpDir,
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
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    for (const k of [
      'SUPABASE_URL',
      'SUPREMEAI_SUPABASE_URL',
      'VITE_SUPABASE_URL',
      'SUPABASE_SERVICE_ROLE_KEY',
    ]) {
      savedEnv[k] = process.env[k];
      delete process.env[k];
    }
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    vi.restoreAllMocks();
  });

  async function reqJson(
    method: string,
    route: string,
    user: string | null,
    body?: unknown
  ): Promise<{ status: number; headers: Headers; data: Record<string, unknown> }> {
    const res = await realFetch(`${baseUrl}${route}`, {
      method,
      headers: {
        ...makeAuthHeader(user),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return {
      status: res.status,
      headers: res.headers,
      data: (await res.json()) as Record<string, unknown>,
    };
  }

  it('rejects unauthenticated requests with 401 across all 6 conversation routes', async () => {
    const checks = [
      reqJson('GET', '/api/v1/conversations', null),
      reqJson('POST', '/api/v1/conversations', null, { title: 'x' }),
      reqJson('GET', '/api/v1/conversations/c1/messages', null),
      reqJson('POST', '/api/v1/conversations/c1/messages', null, { content: 'hi' }),
      reqJson('PATCH', '/api/v1/conversations/c1', null, { title: 'y' }),
      reqJson('DELETE', '/api/v1/conversations/c1', null),
    ];
    for (const result of await Promise.all(checks)) {
      expect(result.status).toBe(401);
    }
  });

  it('enforces local owner scoping across CRUD and blocks hijacking unowned legacy records', async () => {
    const hijack = await reqJson('POST', '/api/v1/conversations', 'eve@example.com', {
      id: 'legacy_unowned',
      title: 'Stolen',
    });
    expect(hijack.status).toBe(403);

    const created = await reqJson('POST', '/api/v1/conversations', 'alice@example.com', {
      id: 'conv_alice_1',
      title: 'Alice Thread',
    });
    expect(created.status).toBe(201);

    const msgRes = await reqJson(
      'POST',
      '/api/v1/conversations/conv_alice_1/messages',
      'alice@example.com',
      { role: 'user', content: 'Hello world' }
    );
    expect(msgRes.status).toBe(201);

    // Re-posting Alice's own conversation must preserve existing local messages.
    const repost = await reqJson('POST', '/api/v1/conversations', 'alice@example.com', {
      id: 'conv_alice_1',
      title: 'Alice Thread Renamed',
    });
    expect(repost.status).toBe(201);
    const aliceMsgs = await reqJson(
      'GET',
      '/api/v1/conversations/conv_alice_1/messages',
      'alice@example.com'
    );
    expect(aliceMsgs.data.messages).toHaveLength(1);

    // Bob cannot overwrite, read, post messages, rename, or delete Alice's thread.
    expect(
      (await reqJson('POST', '/api/v1/conversations', 'bob@example.com', { id: 'conv_alice_1' }))
        .status
    ).toBe(403);
    expect(
      (await reqJson('GET', '/api/v1/conversations/conv_alice_1/messages', 'bob@example.com')).data
        .messages
    ).toEqual([]);
    expect(
      (
        await reqJson('POST', '/api/v1/conversations/conv_alice_1/messages', 'bob@example.com', {
          content: 'inject',
        })
      ).status
    ).toBe(404);
    expect(
      (
        await reqJson('PATCH', '/api/v1/conversations/conv_alice_1', 'bob@example.com', {
          title: 'pwn',
        })
      ).status
    ).toBe(404);
    expect(
      (await reqJson('DELETE', '/api/v1/conversations/conv_alice_1', 'bob@example.com')).data
        .deleted
    ).toBe(false);

    // Alice can list, rename, and delete her own thread.
    const listed = await reqJson('GET', '/api/v1/conversations?limit=10', 'alice@example.com');
    expect(listed.data.conversations).toHaveLength(1);
    expect(
      (
        await reqJson('PATCH', '/api/v1/conversations/conv_alice_1', 'alice@example.com', {
          title: 'Final Title',
        })
      ).data.title
    ).toBe('Final Title');
    expect(
      (await reqJson('DELETE', '/api/v1/conversations/conv_alice_1', 'alice@example.com')).data
        .deleted
    ).toBe(true);
  });

  it('blocks Supabase 409 primary-key collision hijack instead of falling back to local-fallback', async () => {
    process.env.SUPABASE_URL = SB_ORIGIN;
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb-service-key';

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = String(input);
      if (new URL(urlStr).origin === SB_ORIGIN) {
        if (init?.method === 'POST' && urlStr.includes('/rest/v1/conversations')) {
          return new Response(JSON.stringify({ code: '23505', message: 'duplicate key' }), {
            status: 409,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (init?.method === 'GET' && urlStr.includes('id=eq.conv_cold_victim')) {
          return new Response(JSON.stringify([{ owner_email: 'victim@example.com' }]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      }
      return realFetch(input, init);
    }) as unknown as typeof fetch;

    const hijack = await reqJson('POST', '/api/v1/conversations', 'attacker@example.com', {
      id: 'conv_cold_victim',
      title: 'Cold Takeover',
    });
    expect(hijack.status).toBe(403);
    expect(hijack.headers.get('x-supremeai-storage')).not.toBe('local-fallback');
  });

  it('returns supabase storage header on live list and falls back cleanly on transient 503', async () => {
    process.env.SUPABASE_URL = SB_ORIGIN;
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb-service-key';
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const nowIso = new Date().toISOString();

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = String(input);
      if (new URL(urlStr).origin === SB_ORIGIN) {
        if (urlStr.includes('/rest/v1/conversations?')) {
          return new Response(
            JSON.stringify([
              { id: 'sb_1', title: 'Cloud Thread', created_at: nowIso, updated_at: nowIso },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (urlStr.includes('/rest/v1/conversation_messages?')) {
          return new Response(
            JSON.stringify([{ conversation_id: 'sb_1' }, { conversation_id: 'sb_1' }]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
      }
      return realFetch(input, undefined);
    }) as unknown as typeof fetch;

    const ok = await reqJson('GET', '/api/v1/conversations', 'cloud@example.com');
    expect(ok.status).toBe(200);
    expect(ok.headers.get('x-supremeai-storage')).toBe('supabase');
    expect(ok.data.conversations).toEqual([
      {
        id: 'sb_1',
        title: 'Cloud Thread',
        created_at: nowIso,
        updated_at: nowIso,
        message_count: 2,
      },
    ]);

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (new URL(String(input)).origin === SB_ORIGIN) {
        return new Response('down', { status: 503 });
      }
      return realFetch(input, undefined);
    }) as unknown as typeof fetch;

    const degraded = await reqJson('GET', '/api/v1/conversations', 'cloud@example.com');
    expect(degraded.status).toBe(200);
    expect(degraded.headers.get('x-supremeai-storage')).toBe('local-fallback');
    expect(warnSpy).toHaveBeenCalled();
  });

  it('persists atomically: main file is valid JSON and no temp file is left behind', async () => {
    const created = await reqJson('POST', '/api/v1/conversations', 'carol@example.com', {
      id: 'conv_atomic_1',
      title: 'Atomic Thread',
    });
    expect(created.status).toBe(201);

    const mainRaw = fs.readFileSync(path.join(tmpDir, 'conversations.json'), 'utf-8');
    const parsed = JSON.parse(mainRaw) as Array<{ id: string }>;
    expect(parsed.some((item) => item.id === 'conv_atomic_1')).toBe(true);
    expect(fs.existsSync(path.join(tmpDir, 'conversations.json.tmp'))).toBe(false);
  });

  it('recovers from a complete temp file when the main persist file is corrupt', async () => {
    const recoveryDir = fs.mkdtempSync(path.join(os.tmpdir(), 'supremeai-conv-recovery-'));
    const nowIso = new Date().toISOString();
    fs.writeFileSync(path.join(recoveryDir, 'conversations.json'), '{broken json', 'utf-8');
    fs.writeFileSync(
      path.join(recoveryDir, 'conversations.json.tmp'),
      JSON.stringify([
        {
          id: 'conv_recovered',
          title: 'Recovered Thread',
          created_at: nowIso,
          updated_at: nowIso,
          ownerEmail: 'rec@example.com',
          messages: [],
        },
      ]),
      'utf-8'
    );

    const app2 = express();
    app2.use(express.json());
    registerConversationsRoutes(app2, {
      dataDir: recoveryDir,
      resolveAuthenticatedEmail: async (req) => {
        const hdr = req.headers['x-test-user'];
        return typeof hdr === 'string' && hdr.trim() ? hdr.trim().toLowerCase() : null;
      },
    });
    const server2 = http.createServer(app2);
    await new Promise<void>((resolve) => server2.listen(0, '127.0.0.1', resolve));
    try {
      const port2 = (server2.address() as AddressInfo).port;
      const res = await realFetch(`http://127.0.0.1:${port2}/api/v1/conversations?limit=10`, {
        headers: { 'x-test-user': 'rec@example.com' },
      });
      const data = (await res.json()) as { conversations?: Array<{ id: string }> };
      expect(res.status).toBe(200);
      expect(data.conversations?.some((c) => c.id === 'conv_recovered')).toBe(true);
    } finally {
      await new Promise<void>((resolve) => server2.close(() => resolve()));
      fs.rmSync(recoveryDir, { recursive: true, force: true });
    }
  });
});
