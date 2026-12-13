import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { projectService, buildProjectChatPrompt } from './projectService';

describe('projectService (GitHub direct fallback + grounded AI review)', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('falls back directly to api.github.com with Bearer token when /api/v1/projects/repo-metadata returns fromGitHub:false or 404', async () => {
    const seenAuth: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = new Headers(init?.headers);
      if (url.includes('/api/v1/projects/repo-metadata')) {
        return new Response(JSON.stringify({ error: 'Not Found' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === 'https://api.github.com/repos/Supremeai-bd/supremeai') {
        seenAuth.push(headers.get('Authorization') || '');
        return new Response(
          JSON.stringify({
            name: 'supremeai',
            full_name: 'Supremeai-bd/supremeai',
            default_branch: 'main',
            language: 'Python',
            description: 'SupremeAI Core Engine',
            stargazers_count: 12,
            private: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === 'https://api.github.com/repos/Supremeai-bd/supremeai/languages') {
        return new Response(JSON.stringify({ Python: 80000, TypeScript: 20000 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const out = await projectService.fetchRepoMetadata(
      'https://github.com/Supremeai-bd/supremeai/',
      'ghp_test_token_123'
    );

    expect(seenAuth).toEqual(['Bearer ghp_test_token_123']);
    expect(out.metadata.fromGitHub).toBe(true);
    expect(out.metadata.language).toBe('Python');
    expect(out.metadata.isPrivate).toBe(true);
    expect(out.languageShares[0]).toEqual({ language: 'Python', percent: 80 });
  });

  it('falls back directly to GitHub Actions workflow runs when /api/v1/projects/github-status returns unknown', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/projects/github-status')) {
        return new Response(JSON.stringify({ buildStatus: 'unknown', checkedAt: 1 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('https://api.github.com/repos/Supremeai-bd/supremeai/actions/runs')) {
        return new Response(
          JSON.stringify({
            workflow_runs: [
              {
                status: 'completed',
                conclusion: 'success',
                html_url: 'https://github.com/Supremeai-bd/supremeai/actions/runs/999',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const res = await projectService.fetchBuildStatus(
      'https://github.com/Supremeai-bd/supremeai/',
      'main',
      'ghp_test_token_123'
    );
    expect(res.buildStatus).toBe('passing');
    expect(res.buildUrl).toBe('https://github.com/Supremeai-bd/supremeai/actions/runs/999');
  });

  it('builds a grounded AI Code Review prompt with live file tree and honest private-repo guidance', () => {
    const project = {
      id: 'p1',
      name: 'supremeai',
      description: 'Core engine',
      repoUrl: 'https://github.com/Supremeai-bd/supremeai/',
      branch: 'main',
      language: 'Python',
      lastSynced: 1,
      stars: 5,
      aiReviewStatus: 'idle' as const,
    };

    const grounded = buildProjectChatPrompt('review', project, {
      metadata: {
        name: 'supremeai',
        fullName: 'Supremeai-bd/supremeai',
        defaultBranch: 'main',
        language: 'Python',
        description: 'Core engine',
        stars: 5,
        isPrivate: true,
        pushedAt: null,
        fromGitHub: true,
      },
      languageShares: [{ language: 'Python', percent: 85 }],
      rootFiles: ['app/', 'pyproject.toml', 'README.md'],
      readmeExcerpt: '# SupremeAI Core',
      keyManifests: [{ path: 'pyproject.toml', snippet: '[project]\nname = "supremeai"' }],
      accessible: true,
      visibilityNote: 'Verified live snapshot',
    });

    expect(grounded).toContain('[LIVE GITHUB REPOSITORY SNAPSHOT — Supremeai-bd/supremeai@main]');
    expect(grounded).toContain('pyproject.toml');
    expect(grounded).toContain('# SupremeAI Core');
  });
});
