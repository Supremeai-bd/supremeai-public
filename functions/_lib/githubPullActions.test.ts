import { describe, expect, it, vi } from 'vitest';
import {
  fetchGitHubBranchHead,
  fetchPlatformDeployments,
  handleAdminGitHubRoute,
} from './githubPullActions';

describe('githubPullActions W2 hard-cut Edge Gateway relay & Node helpers', () => {
  it('returns null for non-github admin paths and relays /api/admin/github/* to Edge Gateway', async () => {
    const audit = { actor: 'admin@x.com' };
    expect(
      await handleAdminGitHubRoute(
        '/api/admin/team',
        new Request('https://studio.test/api/admin/team'),
        {},
        audit
      )
    ).toBeNull();

    const failClosed = await handleAdminGitHubRoute(
      '/api/admin/github/runs',
      new Request('https://studio.test/api/admin/github/runs?repo=Supremeai-bd/supremeai-public'),
      {},
      audit
    );
    expect(failClosed?.status).toBe(503);

    const fetchImpl = vi.fn(async (input: RequestInfo | URL) =>
      Response.json({ url: String(input), runs: [] }, { status: 200 })
    ) as unknown as typeof fetch;
    const relayed = await handleAdminGitHubRoute(
      '/api/admin/github/runs',
      new Request('https://studio.test/api/admin/github/runs?repo=Supremeai-bd/supremeai-public'),
      { SUPREMEAI_EDGE_GATEWAY_URL: 'https://edge.supremeai.test' },
      audit,
      fetchImpl
    );
    expect(relayed?.status).toBe(200);
    await expect(relayed?.json()).resolves.toEqual({
      url: 'https://edge.supremeai.test/api/admin/github/runs?repo=Supremeai-bd/supremeai-public',
      runs: [],
    });
  });

  it('retries unauthenticated on fetchGitHubBranchHead 403 and falls back on fetchPlatformDeployments', async () => {
    let calls = 0;
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls += 1;
      if (new Headers(init?.headers).get('Authorization')) {
        return Response.json({ message: 'Forbidden' }, { status: 403 });
      }
      return Response.json({
        sha: '30abf096b5c7e8b5ccc97bc9dd78590195a28742',
        commit: { message: 'refactor: hard-cut', author: { name: 'SupremeAI', date: '2026-11-29' } },
      });
    }) as unknown as typeof fetch;

    const head = await fetchGitHubBranchHead(
      { GITHUB_TOKEN: 'scoped-pat' },
      'Supremeai-bd/supremeai-public',
      'main',
      fetchImpl
    );
    expect(calls).toBe(2);
    expect(head.sha).toBe('30abf09');
    expect(head.provenance).toBe('live-github');

    const fallbackDeployments = await fetchPlatformDeployments(
      {},
      'https://mcp.test',
      'https://api.test'
    );
    expect(Array.isArray(fallbackDeployments.deployments)).toBe(true);
    expect(fallbackDeployments.deployments.length).toBeGreaterThan(0);
  });
});
