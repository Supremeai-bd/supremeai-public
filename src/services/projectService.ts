import { ApiError, apiClient } from './apiClient';
import { env } from '../config/env';
import { ProjectBuildStatus, UserProject } from '../types';
import { loadGitTokens } from './gitExportService';
import { INITIAL_USER_PROJECTS } from '../data/userPlugins';
import {
  buildGitHubForkUrl,
  createForkedProjectPayload,
  mapWorkflowRunToBuildStatus,
  parseGitHubRepoSlug,
  type WorkflowRunSnapshot,
} from '../utils/projectRepoUtils';
import {
  describeAutoFilledRepo,
  normalizeRepoMetadata,
  summarizeLanguageBytes,
  type GitHubRepoSnapshotInput,
  type RepoLanguageShare,
  type RepoMetadata,
} from '../shared/githubRepoMetadata';

interface CreateProjectResponse {
  project?: UserProject;
  id?: string;
}

interface BuildStatusResponse {
  buildStatus?: ProjectBuildStatus;
  buildUrl?: string;
  checkedAt?: number;
}

export interface ForkProjectResult {
  project: UserProject;
  remoteForked: boolean;
  githubForkUrl: string | null;
}

interface ForkProjectApiResponse {
  project?: UserProject;
  remoteForked?: boolean;
  githubForkUrl?: string | null;
}

export interface RepoInspectionContext {
  metadata: RepoMetadata;
  languageShares: RepoLanguageShare[];
  rootFiles: string[];
  readmeExcerpt: string;
  keyManifests: Array<{ path: string; snippet: string }>;
  accessible: boolean;
  visibilityNote: string;
}

const GITHUB_API_BASE = 'https://api.github.com';

function buildGitHubHeaders(githubToken?: string, rawText = false): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: rawText ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
  };
  if (githubToken && githubToken.trim()) {
    headers['Authorization'] = `Bearer ${githubToken.trim()}`;
  }
  return headers;
}

async function fetchGitHubApiDirect<T>(
  pathAndQuery: string,
  githubToken?: string,
  timeoutMs = 5500
): Promise<{ ok: boolean; status: number; data: T | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${GITHUB_API_BASE}${pathAndQuery}`, {
      method: 'GET',
      headers: buildGitHubHeaders(githubToken, false),
      signal: controller.signal,
    });
    const data = res.ok ? ((await res.json().catch(() => null)) as T | null) : null;
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchGitHubRawTextDirect(
  pathAndQuery: string,
  githubToken?: string,
  timeoutMs = 5000
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${GITHUB_API_BASE}${pathAndQuery}`, {
      method: 'GET',
      headers: buildGitHubHeaders(githubToken, true),
      signal: controller.signal,
    });
    if (!res.ok) return '';
    return (await res.text().catch(() => '')).trim();
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

function isUnimplementedProjectsEndpointError(err: unknown): boolean {
  return (
    err instanceof ApiError &&
    (err.status === 404 || err.status === 405 || err.status === 501 || err.status === 502)
  );
}

export const projectService = {
  async fetchProjects(): Promise<UserProject[]> {
    if (env.isMockEnabled) {
      return INITIAL_USER_PROJECTS;
    }
    const res = await apiClient.get<{ projects?: UserProject[] }>('/api/v1/projects');
    if (res && Array.isArray(res.projects)) {
      return res.projects;
    }
    throw new Error('Unexpected /api/v1/projects response from server');
  },

  /**
   * বাংলা মন্তব্য: রিপো URL → স্বয়ংক্রিয় metadata (নাম, শাখা, ভাষা+শতাংশ, বর্ণনা, stars)।
   * ১) আগে ব্যাকএন্ড `/api/v1/projects/repo-metadata` চেষ্টা করে;
   * ২) প্রোডাকশন Cloudflare Pages প্রক্সি `x-github-token` বাদ দিলে বা প্রাইমারি গেটওয়েতে
   *    রুটটি 404 হলে সরাসরি GitHub REST API থেকে আসল মেটাডেটা ও ভাষার অনুপাত নিয়ে আসে।
   */
  async fetchRepoMetadata(
    repoUrl: string,
    githubToken?: string
  ): Promise<{ metadata: RepoMetadata; languageShares: RepoLanguageShare[]; notice: string }> {
    const fallback = normalizeRepoMetadata({ repoUrl });
    if (env.isMockEnabled) {
      return {
        metadata: fallback,
        languageShares: [],
        notice: describeAutoFilledRepo(fallback),
      };
    }
    try {
      const headers: Record<string, string> = {};
      if (githubToken && githubToken.trim()) headers['x-github-token'] = githubToken.trim();
      const res = await apiClient.get<{
        metadata?: RepoMetadata;
        languageShares?: RepoLanguageShare[];
        notice?: string;
      }>(`/api/v1/projects/repo-metadata?repoUrl=${encodeURIComponent(repoUrl)}`, {
        headers,
        timeoutMs: 6500,
      });
      if (res?.metadata?.fromGitHub) {
        return {
          metadata: res.metadata,
          languageShares: Array.isArray(res.languageShares) ? res.languageShares : [],
          notice: res.notice || describeAutoFilledRepo(res.metadata),
        };
      }
    } catch {
      // Fall through to direct GitHub REST API lookup below
    }

    const parsed = parseGitHubRepoSlug(repoUrl);
    if (parsed) {
      const repoRes = await fetchGitHubApiDirect<GitHubRepoSnapshotInput>(
        `/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}`,
        githubToken
      );
      if (repoRes.ok && repoRes.data) {
        const langRes = await fetchGitHubApiDirect<Record<string, number>>(
          `/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/languages`,
          githubToken,
          4000
        );
        const metadata = normalizeRepoMetadata({ repoUrl, snapshot: repoRes.data });
        return {
          metadata,
          languageShares: summarizeLanguageBytes(langRes.data),
          notice: describeAutoFilledRepo(metadata),
        };
      }
    }

    return {
      metadata: fallback,
      languageShares: [],
      notice: describeAutoFilledRepo(fallback),
    };
  },

  async createProject(
    project: Omit<UserProject, 'id' | 'lastSynced' | 'stars' | 'aiReviewStatus'>
  ): Promise<UserProject> {
    const parsedGh = parseGitHubRepoSlug(project.repoUrl);
    const fallbackItem: UserProject = {
      ...project,
      id: `proj_${Date.now()}`,
      lastSynced: Date.now(),
      stars: 0,
      aiReviewStatus: 'idle',
      buildStatus: project.buildStatus || 'unknown',
      ...(parsedGh ? { buildUrl: `${parsedGh.normalizedUrl}/actions` } : {}),
    };
    if (env.isMockEnabled) {
      return fallbackItem;
    }
    try {
      const res = await apiClient.post<CreateProjectResponse>('/api/v1/projects', {
        name: project.name,
        description: project.description,
        repoUrl: project.repoUrl,
        branch: project.branch,
        language: project.language,
        ...(project.languageShares ? { languageShares: project.languageShares } : {}),
        ...(project.buildStatus ? { buildStatus: project.buildStatus } : {}),
        ...(project.buildUrl ? { buildUrl: project.buildUrl } : {}),
        ...(project.forkedFrom ? { forkedFrom: project.forkedFrom } : {}),
      });
      const created = res?.project || (res as unknown as Partial<UserProject>);
      return {
        ...fallbackItem,
        ...created,
        id: created?.id || fallbackItem.id,
      };
    } catch (err) {
      if (isUnimplementedProjectsEndpointError(err)) {
        return fallbackItem;
      }
      throw err;
    }
  },

  async fetchBuildStatus(
    repoUrl: string,
    branch: string,
    githubToken?: string,
    projectId?: string
  ): Promise<{ buildStatus: ProjectBuildStatus; buildUrl?: string; checkedAt: number }> {
    const parsedGh = parseGitHubRepoSlug(repoUrl);
    const defaultBuildUrl = parsedGh ? `${parsedGh.normalizedUrl}/actions` : undefined;
    const checkedAt = Date.now();
    if (env.isMockEnabled) {
      return {
        buildStatus: 'passing',
        buildUrl: defaultBuildUrl,
        checkedAt,
      };
    }
    try {
      const params: Record<string, string> = {
        repoUrl,
        branch: branch || 'main',
      };
      if (projectId) params.projectId = projectId;
      const query = new URLSearchParams(params).toString();
      const headers: Record<string, string> = {};
      if (githubToken && githubToken.trim()) {
        headers['x-github-token'] = githubToken.trim();
      }
      const res = await apiClient.get<BuildStatusResponse>(
        `/api/v1/projects/github-status?${query}`,
        { headers, timeoutMs: 5500 }
      );
      const status = res?.buildStatus;
      if (status === 'passing' || status === 'failing' || status === 'building') {
        return {
          buildStatus: status,
          buildUrl: res?.buildUrl || defaultBuildUrl,
          checkedAt: typeof res?.checkedAt === 'number' ? res.checkedAt : checkedAt,
        };
      }
    } catch {
      // Fall through to direct GitHub Actions lookup below
    }

    if (parsedGh) {
      const runsRes = await fetchGitHubApiDirect<{ workflow_runs?: WorkflowRunSnapshot[] }>(
        `/repos/${encodeURIComponent(parsedGh.owner)}/${encodeURIComponent(parsedGh.repo)}/actions/runs?branch=${encodeURIComponent(branch || 'main')}&per_page=1`,
        githubToken,
        5000
      );
      if (runsRes.ok && runsRes.data) {
        const latestRun = Array.isArray(runsRes.data.workflow_runs)
          ? runsRes.data.workflow_runs[0]
          : undefined;
        return {
          buildStatus: mapWorkflowRunToBuildStatus(latestRun),
          buildUrl: latestRun?.html_url || defaultBuildUrl,
          checkedAt,
        };
      }
    }

    return {
      buildStatus: 'unknown',
      buildUrl: defaultBuildUrl,
      checkedAt,
    };
  },

  /**
   * বাংলা মন্তব্য: "AI Review" বা "Ask SupremeAI" চাপলে রিপোজিটরিটির আসল ফাইল ট্রি,
   * ভাষা, README ও manifest (`package.json`, `tsconfig.json`, `Cargo.toml`, `pyproject.toml`)
   * GitHub থেকে তুলে আনে — যাতে মডেল অন্ধভাবে শুধু URL দেখে অনুমান না করে আসল কোডবেস রিভিউ করে,
   * আর প্রাইভেট রিপোতে টোকেন না থাকলে পরিষ্কারভাবে সেটাও জানায়।
   */
  async fetchRepoInspectionContext(
    project: Pick<UserProject, 'name' | 'repoUrl' | 'branch' | 'language' | 'description'>,
    githubToken?: string
  ): Promise<RepoInspectionContext> {
    const parsed = parseGitHubRepoSlug(project.repoUrl);
    const fallbackMeta = normalizeRepoMetadata({ repoUrl: project.repoUrl });
    if (!parsed || env.isMockEnabled) {
      return {
        metadata: fallbackMeta,
        languageShares: [],
        rootFiles: [],
        readmeExcerpt: '',
        keyManifests: [],
        accessible: false,
        visibilityNote: 'Local/mock repository reference without live GitHub API snapshot.',
      };
    }

    const baseRepoPath = `/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}`;
    const repoRes = await fetchGitHubApiDirect<GitHubRepoSnapshotInput>(baseRepoPath, githubToken);

    if (!repoRes.ok || !repoRes.data) {
      const hasTok = Boolean(githubToken && githubToken.trim());
      const visibilityNote =
        repoRes.status === 404 || repoRes.status === 401 || repoRes.status === 403
          ? hasTok
            ? `GitHub returned HTTP ${repoRes.status} for ${parsed.slug}; verify the connected GitHub token has repository read access.`
            : `GitHub returned HTTP ${repoRes.status} for ${parsed.slug} (repository is likely private and no GitHub token is connected in Studio Git settings).`
          : 'Live GitHub API snapshot was unreachable from the browser.';
      return {
        metadata: fallbackMeta,
        languageShares: [],
        rootFiles: [],
        readmeExcerpt: '',
        keyManifests: [],
        accessible: false,
        visibilityNote,
      };
    }

    const metadata = normalizeRepoMetadata({ repoUrl: project.repoUrl, snapshot: repoRes.data });
    const effectiveRef = encodeURIComponent(project.branch || metadata.defaultBranch || 'main');

    const [langRes, contentsRes, readmeRaw] = await Promise.all([
      fetchGitHubApiDirect<Record<string, number>>(`${baseRepoPath}/languages`, githubToken, 4000),
      fetchGitHubApiDirect<Array<{ name?: string; type?: string; path?: string }>>(
        `${baseRepoPath}/contents?ref=${effectiveRef}`,
        githubToken,
        4500
      ),
      fetchGitHubRawTextDirect(`${baseRepoPath}/readme?ref=${effectiveRef}`, githubToken, 4500),
    ]);

    const rootEntries = Array.isArray(contentsRes.data) ? contentsRes.data : [];
    const rootFiles = rootEntries
      .filter((e) => typeof e?.name === 'string' && e.name)
      .slice(0, 60)
      .map((e) => `${e.type === 'dir' ? `${e.name}/` : e.name}`);

    const candidateManifests = [
      'package.json',
      'tsconfig.json',
      'pyproject.toml',
      'Cargo.toml',
    ].filter((fname) => rootEntries.some((e) => e?.name === fname && e?.type === 'file'));

    const keyManifests: Array<{ path: string; snippet: string }> = [];
    await Promise.all(
      candidateManifests.slice(0, 3).map(async (manifestPath) => {
        const raw = await fetchGitHubRawTextDirect(
          `${baseRepoPath}/contents/${encodeURIComponent(manifestPath)}?ref=${effectiveRef}`,
          githubToken,
          4000
        );
        if (raw) {
          keyManifests.push({ path: manifestPath, snippet: raw.slice(0, 2200) });
        }
      })
    );

    return {
      metadata,
      languageShares: summarizeLanguageBytes(langRes.data),
      rootFiles,
      readmeExcerpt: readmeRaw ? readmeRaw.slice(0, 2600) : '',
      keyManifests,
      accessible: true,
      visibilityNote: metadata.isPrivate
        ? 'Verified live snapshot via connected GitHub token (private repository).'
        : 'Verified live snapshot via GitHub REST API.',
    };
  },

  async forkProject(source: UserProject, githubToken?: string): Promise<ForkProjectResult> {
    const fallbackPayload = createForkedProjectPayload(source);
    const githubForkUrl = buildGitHubForkUrl(source.repoUrl);
    const fallbackProject: UserProject = {
      ...fallbackPayload,
      id: `proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      lastSynced: Date.now(),
      stars: 0,
      aiReviewStatus: 'idle',
    };

    if (env.isMockEnabled) {
      return {
        project: fallbackProject,
        remoteForked: false,
        githubForkUrl,
      };
    }

    try {
      const headers: Record<string, string> = {};
      if (githubToken && githubToken.trim()) {
        headers['x-github-token'] = githubToken.trim();
      }
      const res = await apiClient.post<ForkProjectApiResponse>(
        '/api/v1/projects/fork',
        {
          sourceId: source.id,
          name: source.name,
          description: source.description,
          repoUrl: source.repoUrl,
          branch: source.branch,
          language: source.language,
          buildStatus: source.buildStatus,
        },
        { headers, timeoutMs: 8000 }
      );
      return {
        project: res?.project ? { ...fallbackProject, ...res.project } : fallbackProject,
        remoteForked: Boolean(res?.remoteForked),
        githubForkUrl: res?.githubForkUrl ?? githubForkUrl,
      };
    } catch (err) {
      if (isUnimplementedProjectsEndpointError(err)) {
        return {
          project: fallbackProject,
          remoteForked: false,
          githubForkUrl,
        };
      }
      throw err;
    }
  },

  async deleteProject(id: string): Promise<boolean> {
    if (env.isMockEnabled) {
      return true;
    }
    try {
      await apiClient.delete(`/api/v1/projects/${encodeURIComponent(id)}`);
      return true;
    } catch (err) {
      if (isUnimplementedProjectsEndpointError(err)) {
        return true;
      }
      throw err;
    }
  },
};

export function buildProjectChatPrompt(
  mode: 'chat' | 'review',
  project: UserProject,
  ctx?: RepoInspectionContext
): string {
  const header =
    mode === 'review'
      ? `Perform a comprehensive AI Code Review for the repository "${project.name}" (${project.repoUrl}, branch: ${project.branch || 'main'}). Check for security vulnerabilities, TypeScript strictness, and clean architecture.`
      : `Please inspect my connected GitHub repository: "${project.name}" (${project.repoUrl}, branch: ${project.branch || 'main'}). Give me a quick architecture summary and recommended next steps.`;

  if (!ctx) return header;

  if (!ctx.accessible) {
    return `${header}\n\n[Repository Access Note: ${ctx.visibilityNote} Do NOT invent file contents that were not fetched; state clearly what could not be accessed and provide actionable guidance based on verified context or how to connect a GitHub token in Studio Git settings.]`;
  }

  const langSummary =
    ctx.languageShares.length > 0
      ? ctx.languageShares.map((l) => `${l.language} (${l.percent}%)`).join(', ')
      : ctx.metadata.language || project.language || 'Unknown';

  const sections: string[] = [
    header,
    `[LIVE GITHUB REPOSITORY SNAPSHOT — ${ctx.metadata.fullName || project.name}@${project.branch || ctx.metadata.defaultBranch}]`,
    `- Languages: ${langSummary}`,
    ...(ctx.metadata.description || project.description
      ? [`- Description: ${ctx.metadata.description || project.description}`]
      : []),
    ...(ctx.rootFiles.length > 0 ? [`- Root entries: ${ctx.rootFiles.join(', ')}`] : []),
  ];

  for (const mf of ctx.keyManifests) {
    sections.push(`\n--- ${mf.path} ---\n${mf.snippet}`);
  }
  if (ctx.readmeExcerpt) {
    sections.push(`\n--- README excerpt ---\n${ctx.readmeExcerpt}`);
  }
  return sections.join('\n');
}

export async function prepareGroundedProjectPrompt(
  mode: 'chat' | 'review',
  project: UserProject
): Promise<string> {
  const ctx = await projectService
    .fetchRepoInspectionContext(project, loadGitTokens().githubToken)
    .catch(() => undefined);
  return buildProjectChatPrompt(mode, project, ctx);
}
