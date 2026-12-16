// @vitest-environment node
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerProjectsRoutes } from './projects';

const realFetch = globalThis.fetch;
const GITHUB_API_ORIGIN = 'https://api.github.com';

describe('src/server/routes/projects — auth gates, owner scoping & GitHub token protection', () => {
  let server: http.Server;
  let baseUrl = '';
  const savedGhToken = process.env.GITHUB_TOKEN;
  const savedRoToken = process.env.GITHUB_READONLY_TOKEN;

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    registerProjectsRoutes(app, {
      customerDirectory: [{ email: 'alice@example.com', githubHandle: 'alice-dev' }],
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
  });

  beforeEach(() => {
    delete process.env.GITHUB_TOKEN;
    delete process.env.GITHUB_READONLY_TOKEN;
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    if (savedGhToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = savedGhToken;
    if (savedRoToken === undefined) delete process.env.GITHUB_READONLY_TOKEN;
    else process.env.GITHUB_READONLY_TOKEN = savedRoToken;
    vi.restoreAllMocks();
  });

  it('rejects unauthenticated requests on every project route including github-status (no server token leak)', async () => {
    process.env.GITHUB_TOKEN = 'ghp_server_secret_token';
    const githubCalls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (new URL(String(input)).origin === GITHUB_API_ORIGIN) {
        githubCalls.push(String(input));
        return new Response(
          JSON.stringify({ workflow_runs: [{ status: 'completed', conclusion: 'success' }] }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }
        );
      }
      return realFetch(input, init);
    }) as unknown as typeof fetch;

    const statusRes = await realFetch(
      `${baseUrl}/api/v1/projects/github-status?repoUrl=${encodeURIComponent('https://github.com/org/private-repo')}`
    );
    expect(statusRes.status).toBe(401);
    expect(githubCalls).toEqual([]);

    expect((await realFetch(`${baseUrl}/api/v1/projects`)).status).toBe(401);
    expect(
      (
        await realFetch(`${baseUrl}/api/v1/projects`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Demo' }),
        })
      ).status
    ).toBe(401);
    expect(
      (
        await realFetch(`${baseUrl}/api/v1/projects/fork`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Demo' }),
        })
      ).status
    ).toBe(401);
    expect((await realFetch(`${baseUrl}/api/v1/projects/p1`, { method: 'DELETE' })).status).toBe(
      401
    );
  });

  it('validates input, isolates projects per owner, updates build status, forks, and deletes cleanly', async () => {
    const badCreate = await realFetch(`${baseUrl}/api/v1/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-user': 'alice@example.com' },
      body: JSON.stringify({ name: '   ' }),
    });
    expect(badCreate.status).toBe(400);

    const createRes = await realFetch(`${baseUrl}/api/v1/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-user': 'alice@example.com' },
      body: JSON.stringify({
        name: 'Alpha Studio',
        repoUrl: 'https://github.com/acme/alpha',
        branch: 'main',
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { id: string; name: string };
    expect(created.name).toBe('Alpha Studio');

    // Bob cannot see or delete Alice's project.
    const bobList = (await (
      await realFetch(`${baseUrl}/api/v1/projects`, {
        headers: { 'x-test-user': 'bob@example.com' },
      })
    ).json()) as { projects: unknown[] };
    expect(bobList.projects).toHaveLength(0);
    expect(
      (
        await realFetch(`${baseUrl}/api/v1/projects/${created.id}`, {
          method: 'DELETE',
          headers: { 'x-test-user': 'bob@example.com' },
        })
      ).status
    ).toBe(404);

    // Authenticated github-status query updates the owner's project buildStatus.
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (new URL(String(input)).origin === GITHUB_API_ORIGIN) {
        return new Response(
          JSON.stringify({
            workflow_runs: [
              {
                status: 'completed',
                conclusion: 'success',
                html_url: 'https://github.com/acme/alpha/actions/runs/99',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return realFetch(input, init);
    }) as unknown as typeof fetch;

    const ghStatus = (await (
      await realFetch(
        `${baseUrl}/api/v1/projects/github-status?repoUrl=${encodeURIComponent('https://github.com/acme/alpha')}&projectId=${encodeURIComponent(created.id)}`,
        { headers: { 'x-test-user': 'alice@example.com' } }
      )
    ).json()) as { buildStatus: string; buildUrl: string };
    expect(ghStatus.buildStatus).toBe('passing');
    expect(ghStatus.buildUrl).toContain('/runs/99');

    // Local fork fallback when no token is configured.
    const forkRes = await realFetch(`${baseUrl}/api/v1/projects/fork`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-user': 'alice@example.com' },
      body: JSON.stringify({ sourceId: created.id }),
    });
    expect(forkRes.status).toBe(201);
    const forked = (await forkRes.json()) as { remoteForked: boolean; project: { id: string } };
    expect(forked.remoteForked).toBe(false);

    // Delete original project leaves only the fork.
    const delRes = await realFetch(`${baseUrl}/api/v1/projects/${created.id}`, {
      method: 'DELETE',
      headers: { 'x-test-user': 'alice@example.com' },
    });
    expect(delRes.status).toBe(200);
    const delData = (await delRes.json()) as { projects: Array<{ id: string }> };
    expect(delData.projects.map((p) => p.id)).toEqual([forked.project.id]);
  });

  it('returns unknown status without hitting GitHub for malformed or traversal repo slugs', async () => {
    const ghSpy = vi.fn();
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (new URL(String(input)).origin === GITHUB_API_ORIGIN) {
        ghSpy();
      }
      return realFetch(input, init);
    }) as unknown as typeof fetch;

    const bad = (await (
      await realFetch(
        `${baseUrl}/api/v1/projects/github-status?repoUrl=${encodeURIComponent('https://github.com/acme/..evil')}`,
        { headers: { 'x-test-user': 'alice@example.com' } }
      )
    ).json()) as { buildStatus: string };
    expect(bad.buildStatus).toBe('unknown');
    expect(ghSpy).not.toHaveBeenCalled();
  });

  /**
   * বাংলা মন্তব্য (root-fix): "Add GitHub Project"-এ আগে নাম/শাখা/ভাষা/বর্ণনা হাতে লিখতে
   * হতো, আর language ডিফল্ট ছিল "TypeScript" (Python রিপোতেও ভুল)। এখন শুধু URL দিলেই
   * এই endpoint সব এনে দেয় — ব্যবহারকারীর কোনো ইনপুট ছাড়া।
   */
  it('derives repo metadata (name, branch, language, description) from a URL alone', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/languages')) {
        return new Response(JSON.stringify({ Python: 9000, Shell: 1000 }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          name: 'shop',
          full_name: 'acme/shop',
          description: 'E-commerce backend',
          default_branch: 'develop',
          language: 'Python',
          stargazers_count: 12,
          owner: { login: 'acme' },
        }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    const res = await realFetch(
      `${baseUrl}/api/v1/projects/repo-metadata?repoUrl=${encodeURIComponent('https://github.com/acme/shop')}`,
      { headers: { 'x-test-user': 'alice@example.com' } }
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      metadata: { name: string; defaultBranch: string; language: string; description: string };
      languageShares: Array<{ language: string; percent: number }>;
      notice: string;
    };
    expect(data.metadata.name).toBe('shop');
    expect(data.metadata.defaultBranch).toBe('develop');
    expect(data.metadata.language).toBe('Python');
    expect(data.metadata.description).toBe('E-commerce backend');
    expect(data.languageShares[0].language).toBe('Python');
    expect(data.notice).toContain('Python');
  });

  it('never blocks the form when GitHub is unreachable (URL-based fallback)', async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new Error('network down');
    }) as unknown as typeof fetch;

    const res = await realFetch(
      `${baseUrl}/api/v1/projects/repo-metadata?repoUrl=${encodeURIComponent('git@github.com:acme/legacy.git')}`,
      { headers: { 'x-test-user': 'alice@example.com' } }
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      metadata: { name: string; defaultBranch: string; language: string; fromGitHub: boolean };
      notice: string;
    };
    expect(data.metadata.name).toBe('legacy');
    expect(data.metadata.defaultBranch).toBe('main');
    expect(data.metadata.fromGitHub).toBe(false);
    // ★ কোনো বানানো "TypeScript" নেই
    expect(data.metadata.language).toBe('');
  });

  it('rejects invalid repo URLs and unauthenticated callers', async () => {
    const unauth = await realFetch(
      `${baseUrl}/api/v1/projects/repo-metadata?repoUrl=${encodeURIComponent('https://github.com/o/r')}`
    );
    expect(unauth.status).toBe(401);

    const badUrl = await realFetch(
      `${baseUrl}/api/v1/projects/repo-metadata?repoUrl=${encodeURIComponent('https://gitlab.com/o/r')}`,
      { headers: { 'x-test-user': 'alice@example.com' } }
    );
    expect(badUrl.status).toBe(400);
  });

  it('creates a project from repoUrl alone (name derived, no fabricated language)', async () => {
    const res = await realFetch(`${baseUrl}/api/v1/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-user': 'alice@example.com' },
      body: JSON.stringify({ repoUrl: 'https://github.com/acme/cool-app' }),
    });
    expect(res.status).toBe(201);
    const data = (await res.json()) as {
      project: { name: string; language: string; repoUrl: string };
    };
    expect(data.project.name).toBe('cool-app');
    expect(data.project.repoUrl).toBe('https://github.com/acme/cool-app');
    // বাংলা মন্তব্য: ভাষা অনিশ্চিত হলে খালি — "TypeScript" জোর করে বসানো হয় না
    expect(data.project.language).toBe('');
  });

  it('scopes server GITHUB_TOKEN strictly to trusted org repos and never uses it on fork', async () => {
    process.env.GITHUB_TOKEN = 'ghp_server_secret_token';
    const seenHeaders: Array<{ url: string; auth: string | null }> = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const auth = new Headers(init?.headers).get('Authorization');
      seenHeaders.push({ url, auth });
      if (url.includes('/actions/runs')) {
        return new Response(JSON.stringify({ workflow_runs: [] }), { status: 200 });
      }
      if (url.endsWith('/languages')) {
        return new Response(JSON.stringify({ TypeScript: 1000 }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          name: 'demo',
          full_name: 'demo/demo',
          default_branch: 'main',
          owner: { login: 'demo' },
        }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    // Untrusted external repo MUST NOT receive server GITHUB_TOKEN
    await realFetch(
      `${baseUrl}/api/v1/projects/github-status?repoUrl=${encodeURIComponent('https://github.com/acme/private-repo')}`,
      { headers: { 'x-test-user': 'alice@example.com' } }
    );
    await realFetch(
      `${baseUrl}/api/v1/projects/repo-metadata?repoUrl=${encodeURIComponent('https://github.com/acme/private-repo')}`,
      { headers: { 'x-test-user': 'alice@example.com' } }
    );

    const externalCalls = seenHeaders.filter((h) => h.url.includes('/repos/acme/private-repo'));
    expect(externalCalls.length).toBeGreaterThanOrEqual(2);
    for (const call of externalCalls) {
      expect(call.auth).toBeNull();
    }

    // Trusted org repo MAY use server GITHUB_TOKEN fallback
    await realFetch(
      `${baseUrl}/api/v1/projects/github-status?repoUrl=${encodeURIComponent('https://github.com/Supremeai-bd/supremeai-public')}`,
      { headers: { 'x-test-user': 'alice@example.com' } }
    );
    const trustedCalls = seenHeaders.filter((h) =>
      h.url.includes('/repos/Supremeai-bd/supremeai-public')
    );
    expect(trustedCalls.length).toBeGreaterThanOrEqual(1);
    expect(trustedCalls[0].auth).toBe('Bearer ghp_server_secret_token');

    // Fork endpoint MUST NOT call GitHub with server GITHUB_TOKEN when caller omits x-github-token
    const forkRes = await realFetch(`${baseUrl}/api/v1/projects/fork`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-user': 'alice@example.com' },
      body: JSON.stringify({ repoUrl: 'https://github.com/acme/private-repo' }),
    });
    expect(forkRes.status).toBe(201);
    const forkBody = (await forkRes.json()) as { remoteForked?: boolean };
    expect(forkBody.remoteForked).toBe(false);
    expect(seenHeaders.some((h) => h.url.endsWith('/forks'))).toBe(false);
  });
});
