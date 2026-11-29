/**
 * বাংলা মন্তব্য: W2 হার্ড-কাট — `/api/admin/github/*` পাইপলাইন কন্ট্রোল রুটগুলো এখন
 * `supremeai-core-edge` ওয়ার্কারে হোস্ট করা; লোকাল Node সার্ভারের জন্য কেবল হালকা মেটাডেটা হেল্পার রাখা হয়েছে।
 */

import { GITHUB_MONOREPO_SLUG, GITHUB_PUBLIC_REPO_SLUG } from '../../src/config/platformEndpoints';
import {
  isSafeGitHubRepoSlug,
  onRequestViaEdgeGateway,
  relayPagesToEdgeGateway,
} from './edgeHelpers';

type Env = Record<string, string | undefined> | undefined;

export interface GitHubHeadCommitInfo {
  repo: string;
  sha: string;
  message: string;
  author: string;
  date: string;
  provenance: 'live-github' | 'local-snapshot';
}

export async function fetchGitHubBranchHead(
  env: Env,
  repo: string = GITHUB_MONOREPO_SLUG,
  branch = 'main',
  fetchImpl: typeof fetch = fetch
): Promise<GitHubHeadCommitInfo> {
  if (isSafeGitHubRepoSlug(repo)) {
    const token = String(
      (repo.toLowerCase() === GITHUB_PUBLIC_REPO_SLUG.toLowerCase()
        ? env?.GITHUB_PUBLIC_TOKEN || env?.GITHUB_TOKEN
        : env?.GITHUB_TOKEN) ||
        env?.GITHUB_READONLY_TOKEN ||
        ''
    ).trim();
    try {
      const headers: Record<string, string> = {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'SupremeAI-Studio-Node',
      };
      if (token) headers.Authorization = `Bearer ${token}`;
      const url = `https://api.github.com/repos/${repo.trim()}/commits/${encodeURIComponent(branch)}`;
      let res = await fetchImpl(url, { headers });
      if (token && (res.status === 401 || res.status === 403)) {
        res = await fetchImpl(url, {
          headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'SupremeAI-Studio-Node' },
        });
      }
      if (res.ok) {
        const payload = (await res.json().catch(() => null)) as {
          sha?: string;
          commit?: { message?: string; author?: { name?: string; date?: string } };
        } | null;
        return {
          repo,
          sha: String(payload?.sha || '').slice(0, 7) || 'head',
          message: String(payload?.commit?.message || '').split('\n')[0].trim() || 'main sync',
          author: String(payload?.commit?.author?.name || 'SupremeAI Maintainer'),
          date: String(payload?.commit?.author?.date || new Date().toISOString()),
          provenance: 'live-github',
        };
      }
    } catch {
      // Fall back to deterministic local snapshot below
    }
  }
  return {
    repo,
    sha: branch,
    message: 'SupremeAI Studio Mainline',
    author: 'Supremeai-bd',
    date: new Date().toISOString(),
    provenance: 'local-snapshot',
  };
}

export async function fetchPlatformDeployments(
  env: Env,
  mcpOrigin: string,
  upstreamOrigin: string,
  fetchImpl: typeof fetch = fetch
) {
  const relayed = await relayPagesToEdgeGateway(
    {
      request: new Request('https://supremeai.local/api/mcp-tower/deployments'),
      env,
    },
    fetchImpl
  );
  if (relayed && relayed.ok) {
    const json = (await relayed.json().catch(() => null)) as {
      checkedAt?: string;
      deployments?: unknown[];
    } | null;
    if (json && Array.isArray(json.deployments)) return json;
  }

  return {
    checkedAt: new Date().toISOString(),
    deployments: [
      {
        id: 'cloudflare-studio',
        provider: 'Cloudflare Pages',
        service: 'supremeai-studio',
        deployedAt: null,
        status: env?.CLOUDFLARE_API_TOKEN ? 'unknown' : 'unconfigured',
        commit: null,
      },
      {
        id: 'github-public',
        provider: 'GitHub Actions',
        service: `${GITHUB_PUBLIC_REPO_SLUG} (main)`,
        deployedAt: null,
        status: 'unknown',
        commit: null,
      },
      {
        id: 'github-core',
        provider: 'GitHub Actions',
        service: `${GITHUB_MONOREPO_SLUG} (main)`,
        deployedAt: null,
        status: 'unknown',
        commit: null,
      },
      {
        id: 'render-tower',
        provider: 'Render',
        service: mcpOrigin,
        deployedAt: null,
        status: 'unknown',
        commit: null,
      },
      {
        id: 'render-gateway',
        provider: 'Render',
        service: upstreamOrigin,
        deployedAt: null,
        status: 'unknown',
        commit: null,
      },
    ],
  };
}

export async function handleAdminGitHubRoute(
  path: string,
  request: Request,
  env: Env,
  _audit: { actor: string; details?: string },
  fetchImpl: typeof fetch = fetch
): Promise<Response | null> {
  if (!path.startsWith('/api/admin/github/')) return null;
  return onRequestViaEdgeGateway({ request, env }, fetchImpl);
}
