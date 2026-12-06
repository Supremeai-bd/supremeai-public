// @vitest-environment node
/**
 * শেয়ার্ড workspace routes-এর Node-পাথ: `installWorkspaceNodeDeps` দিয়ে auth guard,
 * gmail secret ও vault store inject করে contract যাচাই (Edge-পাথ ধরে রাখা হয়েছে
 * `src/stores/workspaceUtilities.test.ts`-এ, সেখানে Pages handlers সরাসরি চলে)।
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createWorkspaceRoutes } from './routes/workspace';
import { installWorkspaceNodeDeps, nodeWorkspaceDeps } from '../server/workspaceNodeDeps';

const ALICE = 'Bearer alice-token';
const BOB = 'Bearer bob-token';

function testApp() {
  return createWorkspaceRoutes(nodeWorkspaceDeps);
}

async function postJson(
  app: ReturnType<typeof testApp>,
  path: string,
  body: unknown,
  auth?: string
) {
  return app.request(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(auth ? { Authorization: auth } : {}),
    },
    body: JSON.stringify(body),
  });
}

beforeAll(() => {
  process.env.GMAIL_SESSION_SECRET = 'workspace-test-sealing-secret-32ch';
  installWorkspaceNodeDeps({
    requireAuthMiddleware: async (req, res, next) => {
      const auth = String(req.headers.authorization || '');
      if (auth !== ALICE && auth !== BOB) {
        res.status(401).json({ error: 'Authentication is required.' });
        return;
      }
      next();
    },
    resolveAuthenticatedEmail: async (req) => {
      const auth = String(req.headers.authorization || '');
      if (auth === ALICE) return 'alice@example.com';
      if (auth === BOB) return 'bob@example.com';
      return null;
    },
  });
});

afterEach(() => {
  delete process.env.GMAIL_SESSION_SECRET;
});

describe('workspace routes with Node deps installed', () => {
  it('applies the workspace auth guard to every route (401 without Bearer)', async () => {
    const app = testApp();
    const gmail = await app.request('/api/workspace/gmail-session', { method: 'GET' });
    expect(gmail.status).toBe(401);
    expect(await gmail.json()).toEqual({ error: 'Authentication is required.' });

    const vault = await app.request('/api/workspace/browser-vault', { method: 'GET' });
    expect(vault.status).toBe(401);
  });

  it('seals and restores the gmail session cookie with the injected file-chain secret', async () => {
    const app = testApp();
    const postRes = await postJson(
      app,
      '/api/workspace/gmail-session',
      { accessToken: 'ya29.node_token', uid: 'u-1', email: 'alice@example.com' },
      ALICE
    );
    expect(postRes.status).toBe(200);
    const postBody = (await postRes.json()) as { ok: boolean; persisted: boolean };
    expect(postBody.ok).toBe(true);
    expect(postBody.persisted).toBe(true);
    const setCookie = postRes.headers.get('set-cookie') || '';
    expect(setCookie).toContain('supremeai_gmail_session=');
    const cookiePair = setCookie.split(';')[0];

    const getRes = await app.request('/api/workspace/gmail-session?uid=u-1', {
      headers: { cookie: cookiePair, Authorization: ALICE },
    });
    expect(getRes.status).toBe(200);
    const getBody = (await getRes.json()) as {
      authenticated: boolean;
      accessToken: string;
      uid: string;
    };
    expect(getBody.authenticated).toBe(true);
    expect(getBody.accessToken).toBe('ya29.node_token');
    expect(getBody.uid).toBe('u-1');

    const wrongUid = await app.request('/api/workspace/gmail-session?uid=other', {
      headers: { cookie: cookiePair, Authorization: ALICE },
    });
    expect(wrongUid.status).toBe(401);

    const delRes = await app.request('/api/workspace/gmail-session', {
      method: 'DELETE',
      headers: { Authorization: ALICE },
    });
    expect(delRes.status).toBe(200);
    expect(delRes.headers.get('set-cookie') || '').toContain('Max-Age=0');
  });

  it('runs the in-memory vault store: upsert, redacted list, owner guards, delete', async () => {
    const app = testApp();
    const entry = {
      id: 'vault_node_1',
      domain: 'github.com',
      mode: 'session',
      label: 'GitHub Node',
      encryptedPayload: 'ciphertext',
      iv: 'iv',
      algorithm: 'AES-256-GCM',
    };

    const save = await postJson(app, '/api/workspace/browser-vault', entry, ALICE);
    expect(save.status).toBe(200);
    const saveBody = (await save.json()) as {
      success: boolean;
      entry: Record<string, unknown>;
      entries: Array<Record<string, unknown>>;
    };
    expect(saveBody.success).toBe(true);
    expect(saveBody.entry.hasEncryptedSecret).toBe(true);
    expect(saveBody.entry.encryptedPayload).toBeUndefined();
    expect(saveBody.entries).toHaveLength(1);

    const list = await app.request('/api/workspace/browser-vault?domain=github', {
      headers: { Authorization: ALICE },
    });
    expect(list.status).toBe(200);
    const listBody = (await list.json()) as { entries: Array<Record<string, unknown>> };
    // Edge-এর মতো `.includes()` ফিল্টার (পুরোনো Node exact ছিল না — ইচ্ছাকৃত drift)
    expect(listBody.entries).toHaveLength(1);
    expect(listBody.entries[0].encryptedPayload).toBeUndefined();

    // cross-owner overwrite → 403 (Node-এর নিজস্ব গার্ড)
    const cross = await postJson(app, '/api/workspace/browser-vault', entry, BOB);
    expect(cross.status).toBe(403);
    expect(await cross.json()).toEqual({
      error: 'Cannot overwrite another user vault entry.',
    });

    // validation শেয়ার্ড — পুরোনো দুই কপির একই বার্তা
    const bad = await postJson(
      app,
      '/api/workspace/browser-vault',
      { domain: '', encryptedPayload: '', iv: '' },
      ALICE
    );
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({
      error: 'domain, encryptedPayload, and iv are required.',
    });

    // id ছাড়া delete → 400 (Node-এর মতো; Edge আগে no-op দিত)
    const noId = await app.request('/api/workspace/browser-vault', {
      method: 'DELETE',
      headers: { Authorization: ALICE },
    });
    expect(noId.status).toBe(400);

    // অন্য owner-এর delete → 404
    const foreign = await app.request('/api/workspace/browser-vault?id=vault_node_1', {
      method: 'DELETE',
      headers: { Authorization: BOB },
    });
    expect(foreign.status).toBe(404);

    const del = await app.request('/api/workspace/browser-vault?id=vault_node_1', {
      method: 'DELETE',
      headers: { Authorization: ALICE },
    });
    expect(del.status).toBe(200);
    expect(await del.json()).toEqual({
      success: true,
      id: 'vault_node_1',
      deletedId: 'vault_node_1',
    });

    const after = await app.request('/api/workspace/browser-vault', {
      headers: { Authorization: ALICE },
    });
    expect(((await after.json()) as { entries: unknown[] }).entries).toHaveLength(0);
  });

  it('answers 405 with Allow for unsupported methods and 204 for OPTIONS', async () => {
    const app = testApp();
    const put = await app.request('/api/workspace/gmail-session', {
      method: 'PUT',
      headers: { Authorization: ALICE },
    });
    expect(put.status).toBe(405);
    expect(put.headers.get('Allow')).toBe('GET, POST, DELETE');
    expect(await put.json()).toEqual({ error: 'Method not allowed.' });

    // পুরোনো Node-এও L525-এর guard OPTIONS-এও চলত (app.use সব method-এ) — এখনও সেটাই;
    // Edge-এ honoAdapter preflight আগেই ধরে নেয়, তাই route-এ আসে না।
    const optionsDenied = await app.request('/api/workspace/browser-vault', {
      method: 'OPTIONS',
    });
    expect(optionsDenied.status).toBe(401);

    const options = await app.request('/api/workspace/browser-vault', {
      method: 'OPTIONS',
      headers: { Authorization: ALICE },
    });
    expect(options.status).toBe(204);
    expect(options.headers.get('Allow')).toBe('GET, POST, DELETE');
  });
});
