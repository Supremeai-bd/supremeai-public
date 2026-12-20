import { describe, expect, it, vi } from 'vitest';
import { fetchGitHubBranchHead, fetchPlatformDeployments } from './githubPullActions';

describe('githubPullActions Node metadata helpers', () => {
  it('retries unauthenticated on fetchGitHubBranchHead 403 and falls back on fetchPlatformDeployments', async () => {
    let calls = 0;
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls += 1;
      if (new Headers(init?.headers).get('Authorization')) {
        return Response.json({ message: 'Forbidden' }, { status: 403 });
      }
      return Response.json({
        sha: '7075865e8de69999999999999999999999999999',
        commit: { message: 'refactor: batch 2', author: { name: 'SupremeAI', date: '2026-11-29' } },
      });
    }) as unknown as typeof fetch;

    const head = await fetchGitHubBranchHead(
      { GITHUB_TOKEN: 'scoped-pat' },
      'Supremeai-bd/supremeai-public',
      'main',
      fetchImpl
    );
    expect(calls).toBe(2);
    expect(head.sha).toBe('7075865');
    expect(head.provenance).toBe('live-github');

    const fallbackDeployments = await fetchPlatformDeployments(
      {},
      'https://mcp.test',
      'https://api.test'
    );
    expect(fallbackDeployments.deployments.length).toBe(5);
  });
});
