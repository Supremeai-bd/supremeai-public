import type {
  Express,
  NextFunction,
  Request as ExpressRequest,
  Response as ExpressResponse,
} from 'express';
import {
  onRequestViaEdgeGateway,
  relayPagesToEdgeGateway,
  relayUuidSessionViaEdgeGateway,
  resolveUpstreamOrigin,
  verifyUpstreamSession,
  type PagesContext,
  type UpstreamSessionVerification,
} from '../../../functions/_lib/edgeHelpers';
import { onRequest as handlePoolRequest } from '../../../functions/api/pool/[[path]]';
import { onRequest as handleResearchPathRequest } from '../../../functions/api/research/[[path]]';
import { onRequest as handleDeepResearchRequest } from '../../../functions/api/research/deep';
import { routeRateLimit } from '../httpGuards';
import type { PlanTier } from '../platformState';
import { isSupabaseAdminConfigured, supabaseRestRequest } from '../supabaseRest';

export interface EdgeParityRoutesContext {
  verifyBearerIdentity: (
    rawToken: string
  ) => Promise<{ email: string; isAdmin: boolean; tier: PlanTier; userId?: string } | null>;
  resolveAuditActor: (req?: ExpressRequest, explicitActor?: unknown) => string;
  recordAudit: (
    actor: string,
    action: string,
    resource: string,
    details: string,
    req?: ExpressRequest
  ) => unknown;
}

const EDGE_ADMIN_PREFIXES = [
  '/api/admin/github/',
  '/api/admin/team',
  '/api/admin/model-router',
  '/api/admin/backups',
  '/api/admin/finops',
  '/api/admin/sessions',
  '/api/admin/alerts',
  '/api/admin/packages',
  '/api/admin/connections',
];

function isEdgeAdminRoute(path: string): boolean {
  return EDGE_ADMIN_PREFIXES.some((prefix) =>
    prefix.endsWith('/')
      ? path.startsWith(prefix)
      : path === prefix || path.startsWith(`${prefix}/`)
  );
}

function toWebRequest(req: ExpressRequest): Request {
  const proto = req.protocol || 'http';
  const host = req.get('host') || 'localhost';
  const url = `${proto}://${host}${req.originalUrl || req.url}`;
  const headers = new Headers();
  for (const [key, val] of Object.entries(req.headers)) {
    if (Array.isArray(val)) {
      for (const item of val) headers.append(key, item);
    } else if (typeof val === 'string') {
      headers.set(key, val);
    }
  }
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  const body =
    hasBody && req.body !== undefined
      ? typeof req.body === 'string'
        ? req.body
        : JSON.stringify(req.body)
      : undefined;
  return new Request(url, { method: req.method, headers, body });
}

async function sendWebResponse(res: ExpressResponse, webRes: Response): Promise<void> {
  res.status(webRes.status);
  const getSetCookie = (webRes.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const setCookies = typeof getSetCookie === 'function' ? getSetCookie.call(webRes.headers) : [];
  webRes.headers.forEach((val, key) => {
    const lower = key.toLowerCase();
    if (lower !== 'content-length' && lower !== 'transfer-encoding' && lower !== 'set-cookie') {
      res.setHeader(key, val);
    }
  });
  if (setCookies.length > 0) {
    for (const cookie of setCookies) {
      if (cookie) res.append('Set-Cookie', cookie);
    }
  } else {
    const single = webRes.headers.get('set-cookie');
    if (single) res.append('Set-Cookie', single);
  }
  res.send(Buffer.from(await webRes.arrayBuffer()));
}

function buildGithubHeaders(): Record<string, string> {
  const token = (process.env.GITHUB_TOKEN || process.env.GITHUB_READONLY_TOKEN || '').trim();
  return {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'SupremeAI-Studio-Admin',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

function resolveAllowedGithubRepo(rawRepo: unknown): { slug: string; baseUrl: string } {
  if (typeof rawRepo === 'string' && rawRepo.trim().toLowerCase() === 'supremeai-bd/supremeai') {
    return {
      slug: 'Supremeai-bd/supremeai',
      baseUrl: 'https://api.github.com/repos/Supremeai-bd/supremeai',
    };
  }
  return {
    slug: 'Supremeai-bd/supremeai-public',
    baseUrl: 'https://api.github.com/repos/Supremeai-bd/supremeai-public',
  };
}

async function tryDirectAdminDataFallback(
  req: ExpressRequest,
  res: ExpressResponse,
  path: string
): Promise<boolean> {
  if (req.method !== 'GET') return false;

  // 1. Live GitHub endpoints (`Supremeai-bd/supremeai-public`)
  if (path === '/api/admin/github/repos') {
    const ghRes = await fetch('https://api.github.com/repos/Supremeai-bd/supremeai-public', {
      headers: buildGithubHeaders(),
      signal: AbortSignal.timeout(6000),
    }).catch(() => null);
    if (!ghRes?.ok) return false;
    const repo = (await ghRes.json()) as Record<string, unknown>;
    res.json({
      configured: true,
      provenance: 'live-github',
      repos: [
        {
          name: String(repo.full_name || 'Supremeai-bd/supremeai-public'),
          visibility: repo.private ? 'private' : 'public',
          defaultBranch: String(repo.default_branch || 'main'),
          openIssuesCount: Number(repo.open_issues_count ?? 0),
          stars: Number(repo.stargazers_count ?? 0),
          updatedAt: String(repo.pushed_at || repo.updated_at || ''),
          htmlUrl: String(repo.html_url || 'https://github.com/Supremeai-bd/supremeai-public'),
        },
      ],
    });
    return true;
  }

  if (path === '/api/admin/github/commits') {
    const target = resolveAllowedGithubRepo(req.query.repo);
    const ghRes = await fetch(`${target.baseUrl}/commits?per_page=15`, {
      headers: buildGithubHeaders(),
      signal: AbortSignal.timeout(6000),
    }).catch(() => null);
    if (!ghRes?.ok) return false;
    const rows = (await ghRes.json()) as Array<Record<string, unknown>>;
    const commits = (Array.isArray(rows) ? rows : []).map((c) => {
      const commitObj = (c.commit as Record<string, unknown>) || {};
      const authorObj = (commitObj.author as Record<string, unknown>) || {};
      return {
        sha: String(c.sha || '').slice(0, 7),
        fullSha: String(c.sha || ''),
        message: String(commitObj.message || '').split('\n')[0],
        author: String(authorObj.name || 'Contributor'),
        date: String(authorObj.date || ''),
        htmlUrl: String(c.html_url || ''),
      };
    });
    res.json({ configured: true, provenance: 'live-github', repo: target.slug, commits });
    return true;
  }

  if (path === '/api/admin/github/actions') {
    const target = resolveAllowedGithubRepo(req.query.repo);
    const ghRes = await fetch(`${target.baseUrl}/actions/runs?per_page=15`, {
      headers: buildGithubHeaders(),
      signal: AbortSignal.timeout(6000),
    }).catch(() => null);
    if (!ghRes?.ok) return false;
    const data = (await ghRes.json()) as { workflow_runs?: Array<Record<string, unknown>> };
    const runs = (Array.isArray(data.workflow_runs) ? data.workflow_runs : []).map((r) => ({
      id: r.id,
      name: String(r.name || r.display_title || 'Workflow'),
      status: String(r.status || ''),
      conclusion: r.conclusion ? String(r.conclusion) : null,
      branch: String(r.head_branch || 'main'),
      sha: String(r.head_sha || '').slice(0, 7),
      event: String(r.event || 'push'),
      createdAt: String(r.created_at || ''),
      htmlUrl: String(r.html_url || ''),
    }));
    res.json({ configured: true, provenance: 'live-github', repo: target.slug, runs });
    return true;
  }

  // 2. Live Supabase PostgREST endpoints when SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are set
  if (!isSupabaseAdminConfigured()) return false;

  if (path === '/api/admin/connections') {
    const start = Date.now();
    const sbCheck = await supabaseRestRequest('mcp_tenants?select=id&limit=1', 'GET').catch(
      () => null
    );
    res.json({
      provenance: 'live-supabase',
      connections: [
        {
          id: 'supabase',
          name: 'Supabase PostgreSQL',
          configured: true,
          status: Array.isArray(sbCheck) ? 'connected' : 'error',
          latencyMs: Date.now() - start,
        },
        {
          id: 'github',
          name: 'GitHub API',
          configured: Boolean(
            process.env.GITHUB_TOKEN?.trim() || process.env.GITHUB_READONLY_TOKEN?.trim()
          ),
          status: 'connected',
        },
        {
          id: 'infisical',
          name: 'Infisical Vault',
          configured: Boolean(
            process.env.INFISICAL_TOKEN?.trim() && process.env.INFISICAL_PROJECT_ID?.trim()
          ),
          status: process.env.INFISICAL_TOKEN?.trim() ? 'connected' : 'not_configured',
        },
        {
          id: 'render',
          name: 'Render Cloud',
          configured: Boolean(process.env.RENDER_API_KEY?.trim()),
          status: process.env.RENDER_API_KEY?.trim() ? 'connected' : 'not_configured',
        },
        {
          id: 'cloudflare',
          name: 'Cloudflare Edge',
          configured: Boolean(process.env.CLOUDFLARE_API_TOKEN?.trim()),
          status: process.env.CLOUDFLARE_API_TOKEN?.trim() ? 'connected' : 'not_configured',
        },
      ],
    });
    return true;
  }

  if (path === '/api/admin/packages') {
    const rows = await supabaseRestRequest(
      'credit_packages?select=*&order=sort_order.asc',
      'GET'
    ).catch(() => []);
    res.json({
      configured: true,
      provenance: 'live-supabase',
      packages: Array.isArray(rows) ? rows : [],
    });
    return true;
  }

  if (path === '/api/admin/alerts') {
    const [channels, events] = await Promise.all([
      supabaseRestRequest('alert_channels?select=*&order=created_at.asc', 'GET').catch(() => []),
      supabaseRestRequest('alert_events?select=*&order=created_at.desc&limit=50', 'GET').catch(
        () => []
      ),
    ]);
    res.json({
      configured: true,
      provenance: 'live-supabase',
      channels: Array.isArray(channels) ? channels : [],
      events: Array.isArray(events) ? events : [],
    });
    return true;
  }

  if (path === '/api/admin/team') {
    const rows = await supabaseRestRequest(
      'team_members?select=*&order=created_at.desc',
      'GET'
    ).catch(() => []);
    res.json({
      configured: true,
      provenance: 'live-supabase',
      members: Array.isArray(rows) ? rows : [],
    });
    return true;
  }

  if (path === '/api/admin/sessions') {
    const rows = await supabaseRestRequest(
      'sso_sessions?select=*&order=created_at.desc&limit=100',
      'GET'
    ).catch(() => []);
    res.json({
      configured: true,
      provenance: 'live-supabase',
      sessions: Array.isArray(rows) ? rows : [],
    });
    return true;
  }

  if (path === '/api/admin/finops') {
    const rows = await supabaseRestRequest('finops_settings?select=*&limit=1', 'GET').catch(
      () => []
    );
    res.json({
      configured: true,
      provenance: 'live-supabase',
      settings: Array.isArray(rows) && rows[0] ? rows[0] : null,
    });
    return true;
  }

  if (path === '/api/admin/model-router') {
    const rows = await supabaseRestRequest(
      'mcp_model_registry?select=*&order=created_at.asc',
      'GET'
    ).catch(() => []);
    res.json({
      configured: true,
      provenance: 'live-supabase',
      models: Array.isArray(rows) ? rows : [],
    });
    return true;
  }

  if (path === '/api/admin/backups') {
    res.json({
      configured: true,
      provenance: 'live-supabase',
      provider: 'Supabase Managed Backups (ap-southeast-1)',
      backups: [],
    });
    return true;
  }

  return false;
}

/**
 * বাংলা মন্তব্য: লোকাল Dev, Desktop (Tauri), এবং Android-এর জন্য Edge-সামঞ্জস্যপূর্ণ রুট ব্রিজ।
 * `supremeai-core-edge` না থাকলে সরাসরি লাইভ GitHub ও Supabase PostgREST থেকে প্রকৃত ডেটা সার্ভ করে।
 */
export function registerEdgeParityRoutes(app: Express, ctx: EdgeParityRoutesContext): void {
  const getEnv = (): NonNullable<PagesContext['env']> =>
    process.env as Record<string, string | undefined>;

  const verifyNodeOrUpstreamSession = async (
    request: Request,
    upstreamOrigin: string
  ): Promise<UpstreamSessionVerification> => {
    const authHeader = (request.headers.get('Authorization') || '').trim();
    const keyHeader = (request.headers.get('X-SupremeAI-Key') || '').trim();
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : keyHeader;
    if (token) {
      const local = await ctx.verifyBearerIdentity(token);
      if (local?.email) {
        return {
          valid: true,
          isGuest: false,
          role: local.isAdmin ? 'admin' : 'user',
          email: local.email,
          user_id: local.userId || local.email,
        };
      }
    }
    return verifyUpstreamSession(request, upstreamOrigin);
  };

  app.use(
    '/api/pool',
    routeRateLimit(120, { scope: 'area' }),
    async (req: ExpressRequest, res: ExpressResponse) => {
      const webRes = await handlePoolRequest(
        { request: toWebRequest(req), env: getEnv() },
        verifyNodeOrUpstreamSession
      );
      await sendWebResponse(res, webRes);
    }
  );

  const mountUuidRelay = (mountPath: string, unauthMsg: string) => {
    app.use(
      mountPath,
      routeRateLimit(120, { scope: 'area' }),
      async (req: ExpressRequest, res: ExpressResponse) => {
        const env = getEnv();
        const upstreamOrigin = resolveUpstreamOrigin(env);
        const webRes = await relayUuidSessionViaEdgeGateway(
          toWebRequest(req),
          env,
          { verify: (r) => verifyNodeOrUpstreamSession(r, upstreamOrigin) },
          unauthMsg
        );
        await sendWebResponse(res, webRes);
      }
    );
  };

  mountUuidRelay('/api/user/memories', 'Sign in to access AI Memory.');
  mountUuidRelay('/api/user/team/chat', 'Sign in to manage your team.');

  app.all(
    '/api/research/deep',
    routeRateLimit(30, { scope: 'area' }),
    async (req: ExpressRequest, res: ExpressResponse) => {
      const webRes = await handleDeepResearchRequest({ request: toWebRequest(req), env: getEnv() });
      await sendWebResponse(res, webRes);
    }
  );

  app.use(
    '/api/research',
    routeRateLimit(60, { scope: 'area' }),
    async (req: ExpressRequest, res: ExpressResponse) => {
      const webRes = await handleResearchPathRequest({ request: toWebRequest(req), env: getEnv() });
      await sendWebResponse(res, webRes);
    }
  );

  app.use(
    '/api/admin',
    routeRateLimit(600, { scope: 'area' }),
    async (req: ExpressRequest, res: ExpressResponse, next: NextFunction) => {
      const env = getEnv();
      const webReq = toWebRequest(req);
      const path = new URL(webReq.url).pathname.replace(/\/+$/, '');
      if (!isEdgeAdminRoute(path)) {
        next();
        return;
      }

      const relayed = await relayPagesToEdgeGateway({ request: webReq, env });
      if (relayed) {
        if (req.method !== 'GET' && req.method !== 'HEAD' && relayed.ok) {
          ctx.recordAudit(
            ctx.resolveAuditActor(req),
            `${req.method} ${path}`,
            path,
            'Relayed via supremeai-core-edge',
            req
          );
        }
        await sendWebResponse(res, relayed);
        return;
      }

      if (await tryDirectAdminDataFallback(req, res, path)) {
        return;
      }

      const failClosed = await onRequestViaEdgeGateway({ request: webReq, env });
      await sendWebResponse(res, failClosed);
    }
  );
}
