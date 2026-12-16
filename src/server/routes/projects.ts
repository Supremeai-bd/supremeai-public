import type { Express, Request, Response } from 'express';
import { routeRateLimit } from '../routeRateLimit';
import { secureRandomToken } from '../../utils/secureRandom';
import {
  buildGitHubForkUrl,
  createForkedProjectPayload,
  mapWorkflowRunToBuildStatus,
  parseGitHubRepoSlug,
} from '../../utils/projectRepoUtils';
import {
  describeAutoFilledRepo,
  normalizeRepoMetadata,
  summarizeLanguageBytes,
  type GitHubRepoSnapshotInput,
} from '../../shared/githubRepoMetadata';

/**
 * User Projects CRUD & Repository Health / Forking — `GET/POST/DELETE /api/v1/projects*`
 *
 * WHY THIS FILE EXISTS
 *   The projects surface (5 handlers + in-memory `userProjectsStore`) lived inline
 *   in `server.ts` (~258 lines). It is cohesive (single store, single domain,
 *   GitHub fork/status helpers) and has no other consumer. Moving it keeps the
 *   monolith shrinking with minimal ctx.
 *
 * CONTRACT WITH server.ts
 *   - `userProjectsStore` is OWNED here — no other route reads it. The `let`
 *     reassignment in DELETE is local, not via ctx getter/setter.
 *   - `customerDirectory` (for `githubHandle` in fork) and `resolveAuthenticatedEmail`
 *     are injected via ctx because they close over shared auth state inside
 *     `startServer()` and cannot be imported. Read-only customer list.
 */

interface CustomerDirectoryEntry {
  email: string;
  githubHandle?: string;
}

export interface ProjectsContext {
  customerDirectory: readonly CustomerDirectoryEntry[];
  resolveAuthenticatedEmail: (req: Request) => Promise<string | null>;
}

export function registerProjectsRoutes(app: Express, ctx: ProjectsContext): void {
  const projectsRateLimit = routeRateLimit(120);
  const SAFE_GH_PART = /^[A-Za-z0-9](?:[A-Za-z0-9_.-]{0,99})$/;
  const TRUSTED_SERVER_GITHUB_ORGS = new Set(['supremeai-bd']);
  const canUseServerGithubToken = (owner: string): boolean =>
    TRUSTED_SERVER_GITHUB_ORGS.has(owner.trim().toLowerCase());
  let userProjectsStore: Array<{
    id: string;
    name: string;
    description: string;
    repoUrl: string;
    branch: string;
    language: string;
    languageShares?: Array<{ language: string; percent: number }>;
    lastSynced: number;
    stars: number;
    aiReviewStatus: 'idle' | 'analyzing' | 'ready';
    buildStatus?: 'passing' | 'failing' | 'building' | 'unknown';
    buildUrl?: string;
    lastBuildCheckedAt?: number;
    forkedFrom?: string;
    ownerEmail?: string;
  }> = [];

  const readRepoRequest = async (req: Request, res: Response) => {
    const callerOwner = await ctx.resolveAuthenticatedEmail(req).catch(() => null);
    if (!callerOwner) {
      res.status(401).json({ error: 'Authentication is required.' });
      return null;
    }
    const repoUrl = String(req.query.repoUrl || '').trim();
    const candidate = parseGitHubRepoSlug(repoUrl);
    const isSafe = Boolean(
      candidate &&
      SAFE_GH_PART.test(candidate.owner) &&
      SAFE_GH_PART.test(candidate.repo) &&
      !candidate.owner.includes('..') &&
      !candidate.repo.includes('..')
    );
    return { callerOwner, repoUrl, parsed: isSafe ? candidate : null };
  };

  app.get('/api/v1/projects', projectsRateLimit, async (req: Request, res: Response) => {
    const owner = await ctx.resolveAuthenticatedEmail(req);
    if (!owner) {
      res.status(401).json({ error: 'Authentication is required.' });
      return;
    }
    res.json({ projects: userProjectsStore.filter((p) => (p.ownerEmail || '') === owner) });
  });

  app.get(
    '/api/v1/projects/github-status',
    projectsRateLimit,
    async (req: Request, res: Response) => {
      const repoRequest = await readRepoRequest(req, res);
      if (!repoRequest) return;
      const { callerOwner, parsed } = repoRequest;
      const branch = String(req.query.branch || 'main').trim() || 'main';
      const projectId = String(req.query.projectId || '').trim();
      const checkedAt = Date.now();
      if (!parsed) {
        res.json({ buildStatus: 'unknown', checkedAt });
        return;
      }

      const clientToken =
        typeof req.headers['x-github-token'] === 'string'
          ? req.headers['x-github-token'].trim()
          : '';
      const serverToken = canUseServerGithubToken(parsed.owner)
        ? process.env.GITHUB_TOKEN?.trim() || process.env.GITHUB_READONLY_TOKEN?.trim() || ''
        : '';
      const token = clientToken || serverToken;
      const headers: Record<string, string> = {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'SupremeAI-Studio-Projects',
      };
      if (token) headers['Authorization'] = `Bearer ${token}`;

      try {
        const ghRunsUrl = new URL(
          `/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/actions/runs`,
          'https://api.github.com'
        );
        ghRunsUrl.searchParams.set('branch', branch);
        ghRunsUrl.searchParams.set('per_page', '1');
        const ghRes = await fetch(ghRunsUrl.toString(), {
          headers,
          signal: AbortSignal.timeout(4500),
        });
        if (!ghRes.ok) {
          res.json({
            buildStatus: 'unknown',
            buildUrl: `${parsed.normalizedUrl}/actions`,
            checkedAt,
          });
          return;
        }
        const data = (await ghRes.json()) as {
          workflow_runs?: Array<{ status?: string; conclusion?: string | null; html_url?: string }>;
        };
        const latestRun = Array.isArray(data.workflow_runs) ? data.workflow_runs[0] : undefined;
        const buildStatus = mapWorkflowRunToBuildStatus(latestRun);
        const buildUrl = latestRun?.html_url || `${parsed.normalizedUrl}/actions`;

        if (projectId && callerOwner) {
          const target = userProjectsStore.find(
            (p) => p.id === projectId && (p.ownerEmail || '') === callerOwner
          );
          if (target) {
            target.buildStatus = buildStatus;
            target.buildUrl = buildUrl;
            target.lastBuildCheckedAt = checkedAt;
          }
        }

        res.json({ buildStatus, buildUrl, checkedAt });
      } catch {
        res.json({
          buildStatus: 'unknown',
          buildUrl: `${parsed.normalizedUrl}/actions`,
          checkedAt,
        });
      }
    }
  );

  /**
   * বাংলা মন্তব্য: **`GET /api/v1/projects/repo-metadata`** — রিপো URL দিলেই নাম, ডিফল্ট
   * শাখা, ভাষা (শতাংশসহ), description, stars, শেষ পুশ — সব GitHub থেকে নিয়ে আসে।
   *
   * WHY: "Add GitHub Project" মডেলে ব্যবহারকারীকে নাম/ব্রাঞ্চ/ভাষা/বর্ণনা হাতে লিখতে হতো এবং
   * `language` ডিফল্ট ছিল "TypeScript" — Python রিপোতেও ভুল দেখাত (বিভ্রান্তির উৎস)। এখন
   * শুধু URL দিলেই বাকিটা স্বয়ংক্রিয়, আর কোনোই তথ্য না মিললে URL-ভিত্তিক অনুমান + সৎ বার্তা।
   *
   * Token: ক্লায়েন্টের `x-github-token` (GitHub OAuth/PAT) → সার্ভারের GITHUB_TOKEN fallback।
   * সব ব্যর্থতায় 200 + `fromGitHub:false` (কখনো ফর্ম ব্লক করে না)।
   */
  app.get(
    '/api/v1/projects/repo-metadata',
    projectsRateLimit,
    async (req: Request, res: Response) => {
      const repoRequest = await readRepoRequest(req, res);
      if (!repoRequest) return;
      const { repoUrl, parsed } = repoRequest;
      if (!parsed) {
        res.status(400).json({ error: 'A valid GitHub repository URL is required.' });
        return;
      }

      const clientToken =
        typeof req.headers['x-github-token'] === 'string'
          ? req.headers['x-github-token'].trim()
          : '';
      const token =
        clientToken ||
        (canUseServerGithubToken(parsed.owner)
          ? process.env.GITHUB_TOKEN?.trim() || process.env.GITHUB_READONLY_TOKEN?.trim() || ''
          : '');
      const headers: Record<string, string> = {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'SupremeAI-Studio-Projects',
      };
      if (token) headers['Authorization'] = `Bearer ${token}`;

      let snapshot: GitHubRepoSnapshotInput | null = null;
      let languages: Record<string, number> | null = null;
      try {
        const repoApiUrl = new URL(
          `/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}`,
          'https://api.github.com'
        );
        const repoRes = await fetch(repoApiUrl.toString(), {
          headers,
          signal: AbortSignal.timeout(5000),
        });
        if (repoRes.ok) {
          snapshot = (await repoRes.json()) as GitHubRepoSnapshotInput;
        }
        // ভাষার শতাংশ (কেবল রিপো পাওয়া গেলে — অন্যথায় বাড়তি কল নয়)
        if (snapshot) {
          const langRes = await fetch(
            new URL(
              `/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/languages`,
              'https://api.github.com'
            ).toString(),
            { headers, signal: AbortSignal.timeout(4000) }
          );
          if (langRes.ok) {
            languages = (await langRes.json()) as Record<string, number>;
          }
        }
      } catch {
        // বাংলা মন্তব্য: নেটওয়ার্ক/টাইমআউট — metadata ছাড়াই URL-ভিত্তিক অনুমান ফেরত যাবে
      }

      const metadata = normalizeRepoMetadata({ repoUrl, snapshot });
      res.json({
        metadata,
        languageShares: summarizeLanguageBytes(languages),
        notice: describeAutoFilledRepo(metadata),
      });
    }
  );

  app.post('/api/v1/projects', projectsRateLimit, async (req: Request, res: Response) => {
    const owner = await ctx.resolveAuthenticatedEmail(req);
    if (!owner) {
      res.status(401).json({ error: 'Authentication is required.' });
      return;
    }
    const body = req.body || {};
    // বাংলা মন্তব্য (root-fix): আগে `name` বাধ্যতামূলক ছিল এবং language ডিফল্ট "TypeScript"।
    // এখন ক্লায়েন্ট শুধু repoUrl পাঠালেও চলে — রিপো পাথ থেকেই নাম আসে; client-supplied
    // "TypeScript"/"main" ডিফল্ট আর অন্ধভাবে বিশ্বাস করা হয় না, শুধু স্পষ্ট মান নেওয়া হয়।
    const rawRepoUrl = String(body.repoUrl || '').trim();
    const urlSlug = parseGitHubRepoSlug(rawRepoUrl);
    const resolvedName = String(body.name || '').trim() || urlSlug?.repo || '';
    if (!resolvedName) {
      res
        .status(400)
        .json({ error: 'A project name or a valid GitHub repository URL is required.' });
      return;
    }
    const rawBuildStatus = String(body.buildStatus || '');
    const buildStatus: 'passing' | 'failing' | 'building' | 'unknown' =
      rawBuildStatus === 'passing' ||
      rawBuildStatus === 'failing' ||
      rawBuildStatus === 'building' ||
      rawBuildStatus === 'unknown'
        ? rawBuildStatus
        : 'unknown';
    // বাংলা মন্তব্য: পাঠানো না হলে branch/language URL ও client hints থেকে যুক্তিসঙ্গত
    // ডিফল্ট পায় — তবে "TypeScript" জোর করে বসানো হয় না (Python রিপোতে ভুল দেখাত)।
    const clientLanguage = String(body.language || '').trim();
    const clientBranch = String(body.branch || '').trim();
    const project = {
      id: `proj_${Date.now()}`,
      name: resolvedName,
      description: String(body.description || '').trim(),
      repoUrl: rawRepoUrl,
      branch: clientBranch || 'main',
      language: clientLanguage,
      ...(Array.isArray(body.languageShares)
        ? {
            languageShares: (
              body.languageShares as Array<{ language?: unknown; percent?: unknown }>
            )
              .filter(
                (l) =>
                  l &&
                  typeof l.language === 'string' &&
                  typeof l.percent === 'number' &&
                  Number.isFinite(l.percent)
              )
              .slice(0, 6)
              .map((l) => ({
                language: String(l.language),
                percent: Math.round(Number(l.percent) * 10) / 10,
              })),
          }
        : {}),
      lastSynced: Date.now(),
      stars: Number(body.stars) || 0,
      aiReviewStatus: 'idle' as const,
      buildStatus,
      ...(typeof body.buildUrl === 'string' && body.buildUrl.trim()
        ? { buildUrl: body.buildUrl.trim() }
        : {}),
      ...(typeof body.forkedFrom === 'string' && body.forkedFrom.trim()
        ? { forkedFrom: body.forkedFrom.trim() }
        : {}),
      ownerEmail: owner,
    };
    userProjectsStore.unshift(project);
    res.status(201).json({ ...project, project });
  });

  app.post('/api/v1/projects/fork', projectsRateLimit, async (req: Request, res: Response) => {
    const owner = await ctx.resolveAuthenticatedEmail(req);
    if (!owner) {
      res.status(401).json({ error: 'Authentication is required.' });
      return;
    }
    const body = req.body || {};
    const sourceId = String(body.sourceId || '').trim();
    const existing = sourceId
      ? userProjectsStore.find((p) => p.id === sourceId && (p.ownerEmail || '') === owner)
      : undefined;

    const requestedBuildStatus =
      body.buildStatus === 'passing' ||
      body.buildStatus === 'failing' ||
      body.buildStatus === 'building'
        ? (body.buildStatus as 'passing' | 'failing' | 'building')
        : undefined;

    const sourceProject = existing
      ? {
          ...existing,
          buildStatus:
            existing.buildStatus && existing.buildStatus !== 'unknown'
              ? existing.buildStatus
              : requestedBuildStatus || existing.buildStatus || 'passing',
          aiReviewStatus:
            existing.aiReviewStatus === 'ready'
              ? ('reviewed' as const)
              : existing.aiReviewStatus === 'analyzing'
                ? ('pending' as const)
                : ('idle' as const),
        }
      : {
          id: sourceId || `proj_${Date.now()}`,
          name: String(body.name || 'repository').trim(),
          description: String(body.description || 'Connected GitHub repository').trim(),
          repoUrl: String(body.repoUrl || '').trim(),
          branch: String(body.branch || 'main').trim() || 'main',
          language: String(body.language || 'TypeScript').trim() || 'TypeScript',
          lastSynced: Date.now(),
          stars: 0,
          aiReviewStatus: 'idle' as const,
          buildStatus: requestedBuildStatus || ('passing' as const),
        };

    const parsed = parseGitHubRepoSlug(sourceProject.repoUrl);
    const githubForkUrl = buildGitHubForkUrl(sourceProject.repoUrl);
    const clientToken =
      typeof req.headers['x-github-token'] === 'string' ? req.headers['x-github-token'].trim() : '';
    // Never fork arbitrary repositories using the server's GITHUB_TOKEN; require caller OAuth token.
    const token = clientToken;

    let remoteForked = false;
    let remoteForkHtmlUrl = '';
    let remoteForkName = '';
    let remoteForkBranch = sourceProject.branch;

    if (
      parsed &&
      token &&
      SAFE_GH_PART.test(parsed.owner) &&
      SAFE_GH_PART.test(parsed.repo) &&
      !parsed.owner.includes('..') &&
      !parsed.repo.includes('..')
    ) {
      try {
        const ghForkApiUrl = new URL(
          `/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/forks`,
          'https://api.github.com'
        );
        const ghRes = await fetch(ghForkApiUrl.toString(), {
          method: 'POST',
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${token}`,
            'User-Agent': 'SupremeAI-Studio-Projects',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ default_branch_only: false }),
          signal: AbortSignal.timeout(6000),
        });
        if (ghRes.ok) {
          const forkData = (await ghRes.json()) as {
            html_url?: string;
            name?: string;
            default_branch?: string;
          };
          if (forkData.html_url) {
            remoteForked = true;
            remoteForkHtmlUrl = forkData.html_url;
            remoteForkName = forkData.name || `${sourceProject.name}-fork`;
            remoteForkBranch = forkData.default_branch || sourceProject.branch;
          }
        }
      } catch {
        remoteForked = false;
      }
    }

    const customerRec = ctx.customerDirectory.find(
      (c) => c.email.toLowerCase() === owner.toLowerCase()
    );
    const forkPayload = createForkedProjectPayload(sourceProject, customerRec?.githubHandle);

    const forkedProject = {
      id: `proj_${Date.now()}_${secureRandomToken(4)}`,
      name: remoteForked && remoteForkName ? remoteForkName : forkPayload.name,
      description: forkPayload.description,
      repoUrl: remoteForked && remoteForkHtmlUrl ? remoteForkHtmlUrl : forkPayload.repoUrl,
      branch: remoteForked ? remoteForkBranch : forkPayload.branch,
      language: forkPayload.language,
      lastSynced: Date.now(),
      stars: 0,
      aiReviewStatus: 'idle' as const,
      buildStatus: remoteForked ? ('building' as const) : forkPayload.buildStatus,
      ...(forkPayload.buildUrl ? { buildUrl: forkPayload.buildUrl } : {}),
      forkedFrom: forkPayload.forkedFrom,
      ownerEmail: owner,
    };

    userProjectsStore.unshift(forkedProject);
    res.status(201).json({
      project: forkedProject,
      remoteForked,
      githubForkUrl,
    });
  });

  app.delete('/api/v1/projects/:id', projectsRateLimit, async (req: Request, res: Response) => {
    const owner = await ctx.resolveAuthenticatedEmail(req);
    if (!owner) {
      res.status(401).json({ error: 'Authentication is required.' });
      return;
    }
    const target = userProjectsStore.find((p) => p.id === req.params.id);
    if (!target || (target.ownerEmail || '') !== owner) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }
    userProjectsStore = userProjectsStore.filter((p) => p.id !== req.params.id);
    res.json({
      success: true,
      projects: userProjectsStore.filter((p) => (p.ownerEmail || '') === owner),
    });
  });
}
