// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiApp, type ApiDeps } from './app';
import { SYNC_MAX_BODY_BYTES, type SyncBackend } from './routes/sync';
import { createSyncHub, installSyncHub, nodeSyncBackend } from '../server/syncHub';

// বাংলা মন্তব্য (#582): unified Hono sync route — Node hub (live fan-out) ও Edge bridge দুই মোড, contract
// domain যাচাই, header-only token, X-SupremeAI-Device দিয়ে নিজের echo বাদ, 400/405/413/429/503।

const BASE = 'https://studio.example.com';
const AUTH = { Authorization: 'Bearer tok_user_1' };
let temp: string;

function makeHub() {
  return createSyncHub({
    resolveUserKey: async (token) => (token === 'tok_user_1' ? 'user@example.test' : null),
  });
}

function makeApp(deps: ApiDeps = {}) {
  return createApiApp({ fetchGatewayJson: async () => null, ...deps });
}

function post(body: unknown, headers: Record<string, string> = {}) {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...AUTH, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  };
}

async function readUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  predicate: (text: string) => boolean,
  initial = ''
): Promise<string> {
  const decoder = new TextDecoder();
  let text = initial;
  while (!predicate(text)) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
  }
  return text;
}

beforeEach(() => {
  temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-route-'));
  vi.spyOn(process, 'cwd').mockReturnValue(temp);
});

afterEach(() => {
  installSyncHub(null);
  vi.restoreAllMocks();
  fs.rmSync(temp, { recursive: true, force: true });
});

describe('Hono /api/v1/sync — Node hub mode', () => {
  it('answers guests locally and never reads tokens from the query string', async () => {
    const app = makeApp({ syncBackend: makeHub() });
    const get = await app.request(`${BASE}/api/v1/sync/state?token=tok_user_1`);
    expect(await get.json()).toMatchObject({ status: 'guest', envelopes: [] });
    expect(get.headers.get('cache-control')).toBe('no-store');
    const write = await app.request(`${BASE}/api/v1/sync/state`, {
      method: 'POST',
      body: JSON.stringify({ domain: 'models', payload: {} }),
    });
    expect(await write.json()).toEqual({ status: 'guest-local-only', synced: false });
  });

  it('accepts every contract domain (voice_avatar) and rejects off-contract ones (workspace)', async () => {
    const app = makeApp({ syncBackend: makeHub() });
    const ok = await app.request(
      `${BASE}/api/v1/sync/state`,
      post({ domain: 'voice_avatar', updatedAt: 10, payload: { voice: 'Kore' } })
    );
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ synced: true, accepted: true });

    const bad = await app.request(
      `${BASE}/api/v1/sync/state`,
      post({ domain: 'workspace', payload: {} })
    );
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toBe(
      'Unsupported sync domain: workspace'
    );
  });

  it('validates bodies: malformed JSON 400, wrong types 400 with issues, oversized 413', async () => {
    const app = makeApp({ syncBackend: makeHub() });
    expect((await app.request(`${BASE}/api/v1/sync/state`, post('{nope'))).status).toBe(400);

    const typed = await app.request(
      `${BASE}/api/v1/sync/state`,
      post({ domain: 'models', revision: -1, payload: {} })
    );
    expect(typed.status).toBe(400);
    expect(await typed.json()).toMatchObject({ success: false, issues: [{ path: 'revision' }] });

    const big = await app.request(
      `${BASE}/api/v1/sync/state`,
      post('{}', { 'Content-Length': String(SYNC_MAX_BODY_BYTES + 1) })
    );
    expect(big.status).toBe(413);
  });

  it('applies last-write-wins and returns a domain-keyed snapshot for every client format', async () => {
    const app = makeApp({ syncBackend: makeHub() });
    await app.request(
      `${BASE}/api/v1/sync/state`,
      post({ domain: 'models', updatedAt: 200, payload: { selectedModelId: 'new' } })
    );
    const stale = await app.request(
      `${BASE}/api/sync/state`,
      post({ domain: 'models', updatedAt: 100, payload: { selectedModelId: 'old' } })
    );
    expect(await stale.json()).toMatchObject({
      accepted: false,
      envelope: { updatedAt: 200, payload: { selectedModelId: 'new' } },
    });
    await app.request(
      `${BASE}/api/v1/sync/state`,
      post({ domain: 'chats', updatedAt: 50, payload: [{ id: 'c1' }] })
    );

    const snap = (await (
      await app.request(`${BASE}/api/v1/sync/state`, { headers: AUTH })
    ).json()) as Record<string, unknown> & { envelopes: Array<{ domain: string }> };
    expect(snap.userId).toBe('user@example.test');
    expect(snap.envelopes.map((e) => e.domain)).toEqual(['chats', 'models']);
    expect(snap.models).toEqual({ updatedAt: 200, data: { selectedModelId: 'new' } });
    expect(snap.chats).toMatchObject({ items: [{ id: 'c1' }], data: [{ id: 'c1' }] });
  });

  it('fans out live over SSE, skipping the sender identified by X-SupremeAI-Device', async () => {
    const hub = makeHub();
    const app = makeApp({ syncBackend: hub });
    const stream = await app.request(`${BASE}/api/v1/sync/stream`, {
      headers: { ...AUTH, 'X-SupremeAI-Device': 'dev-web', 'X-SupremeAI-Platform': 'desktop' },
    });
    expect(stream.status).toBe(200);
    expect(stream.headers.get('content-type')).toContain('text/event-stream');
    const reader = stream.body!.getReader();
    let text = await readUntil(reader, (t) => t.includes('event: connected'));
    expect(text).toContain('"status":"connected"');
    expect(text).toContain('"platform":"desktop"');
    expect(text).toContain('"activeDevices":1');

    // বাংলা মন্তব্য: একই device-এর লেখা ফেরত আসবে না; অন্য device-এরটা আসবে
    await app.request(
      `${BASE}/api/v1/sync/state`,
      post(
        { domain: 'theme', updatedAt: 1, payload: { mine: true } },
        { 'X-SupremeAI-Device': 'dev-web' }
      )
    );
    await app.request(
      `${BASE}/api/v1/sync/state`,
      post(
        { domain: 'models', updatedAt: 2, payload: { from: 'vsix' } },
        { 'X-SupremeAI-Device': 'dev-vsix' }
      )
    );
    text = await readUntil(reader, (t) => t.includes('"from":"vsix"'), text);
    expect(text).not.toContain('"mine":true');

    await reader.cancel();
    // বাংলা মন্তব্য: cancel হলে subscriber সরে যায় — নতুন subscriber আবার একমাত্র device
    const sub = hub.subscribe('user@example.test', {
      deviceId: 'x',
      platform: 'web',
      send: () => {},
    });
    expect(sub.activeDevices).toBe(1);
    sub.unsubscribe();
  });

  it('returns 503 (not a silent guest) when the late-bound hub is not installed yet', async () => {
    const app = makeApp({ syncBackend: nodeSyncBackend });
    const res = await app.request(`${BASE}/api/v1/sync/state`, { headers: AUTH });
    expect(res.status).toBe(503);
    installSyncHub(makeHub());
    expect((await app.request(`${BASE}/api/v1/sync/state`, { headers: AUTH })).status).toBe(200);
  });

  it('answers 405 with Allow and 429 past 240 requests per minute per IP', async () => {
    const app = makeApp({ syncBackend: makeHub() });
    const del = await app.request(`${BASE}/api/v1/sync/state`, { method: 'DELETE' });
    expect(del.status).toBe(405);
    expect(del.headers.get('allow')).toBe('GET, POST, PUT');
    const streamPost = await app.request(`${BASE}/api/v1/sync/stream`, { method: 'POST' });
    expect(streamPost.headers.get('allow')).toBe('GET');

    const headers = { 'cf-connecting-ip': '198.51.100.7' };
    for (let i = 0; i < 240; i++) {
      await app.request(`${BASE}/api/v1/sync/state`, { headers });
    }
    const limited = await app.request(`${BASE}/api/v1/sync/state`, { headers });
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBeTruthy();
  });
});

describe('Hono /api/v1/sync — Edge mode (no injected backend)', () => {
  it('relays to SUPREMEAI_SYNC_HUB_URL first and falls back to the preferences bridge', async () => {
    const send = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://hub.example/api/v1/sync/state') {
        return new Response(JSON.stringify({ status: 'ok', from: 'hub' }), { status: 200 });
      }
      if (url.endsWith('/api/v1/user/preferences') && (init?.method || 'GET') === 'GET') {
        return new Response(JSON.stringify({ preferences: { theme: 'dark' } }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    });
    const app = makeApp({ fetch: send as unknown as typeof fetch });

    const relayed = await app.request(
      `${BASE}/api/v1/sync/state`,
      { headers: AUTH },
      { SUPREMEAI_SYNC_HUB_URL: 'https://hub.example/' }
    );
    expect(await relayed.json()).toEqual({ status: 'ok', from: 'hub' });

    const bridged = await app.request(`${BASE}/api/v1/sync/state`, { headers: AUTH }, {});
    expect(await bridged.json()).toMatchObject({
      status: 'ok',
      preferences: { theme: 'dark' },
      source: 'edge-preferences-bridge',
    });
    expect(send.mock.calls.some(([u]) => String(u).includes('hub.example'))).toBe(true);
  });

  it('persists accepted envelopes into __sync_domains and streams a closing snapshot with retry', async () => {
    let saved: Record<string, unknown> = {};
    const send = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method || 'GET') === 'POST') {
        saved = { ...saved, ...(JSON.parse(String(init?.body)) as Record<string, unknown>) };
        return new Response('{}', { status: 200 });
      }
      expect(String(input)).toBe('https://core.example/api/v1/user/preferences');
      return new Response(JSON.stringify({ preferences: saved }), { status: 200 });
    });
    const app = makeApp({ fetch: send as unknown as typeof fetch });
    const env = { SUPREMEAI_CORE_URL: 'https://core.example' };

    const res = await app.request(
      `${BASE}/api/v1/sync/state`,
      post({ domain: 'preferences', updatedAt: 5, payload: { language: 'bn' } }),
      env
    );
    expect(await res.json()).toMatchObject({ accepted: true, envelope: { domain: 'preferences' } });
    expect(saved.language).toBe('bn');
    expect(Object.keys(saved.__sync_domains as object)).toEqual(['preferences']);

    const stream = await app.request(`${BASE}/api/v1/sync/stream`, { headers: AUTH }, env);
    const text = await stream.text();
    expect(text.startsWith('retry: 15000\n')).toBe(true);
    expect(text).toContain('"status":"edge-bridge"');
    expect(text).toContain('event: sync');
    expect(text).toContain('"language":"bn"');
  });

  it('keeps guest streams short-lived with a retry hint', async () => {
    const backendless = makeApp();
    const text = await (await backendless.request(`${BASE}/api/v1/sync/stream`)).text();
    expect(text).toContain('retry: 15000');
    expect(text).toContain('"status":"guest"');
  });

  it('lets an injected backend fully replace the bridge (contract smoke)', async () => {
    const backend: SyncBackend = {
      resolveUserKey: async () => 'k',
      snapshot: async () => ({ envelopes: [], preferences: { a: 1 } }),
      upsert: async (_k, envelope) => ({ accepted: true, envelope }),
    };
    const res = await makeApp({ syncBackend: backend }).request(`${BASE}/api/v1/sync/state`, {
      headers: AUTH,
    });
    expect(await res.json()).toMatchObject({ status: 'ok', preferences: { a: 1 } });
  });
});
