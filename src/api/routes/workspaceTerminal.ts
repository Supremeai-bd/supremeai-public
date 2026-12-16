/**
 * Workspace terminal routes — `/api/workspace/terminal` + `/files` + `/file` +
 * `/project-run` (docs/HONO_MIGRATION.md; Issue #582। W3: terminal + project-run।)
 *
 * WHY
 *   তিন স্বাধীন কপি ছিল: Edge Pages ফাইল দুটো (terminal 189 — edge shell;
 *   project-run 46 — সবসময় `supported:false` gate) আর Node
 *   (`src/server/routes/workspace/terminal.ts` 526 — sandboxed host shell +
 *   files/file reader + admin-gated stdin-pipe project runner)।
 *
 * সিদ্ধান্ত (superset contract + injected Node deps)
 *   - HTTP স্তর এখানে: OPTIONS → 204 + Allow; অন্য method → 405
 *     `{error:'Method not allowed', exitCode:1}` (Edge-এর শেপ canonical);
 *     `deps.authenticate` — Edge default: Bearer/X-SupremeAI-Key presence → 401
 *     `{error:'Authentication is required.', exitCode:1}`; Node: install
 *     `requireAuthMiddleware` adapter (W3.5 — mount L161 Express guard L522-এর
 *     আগে বসে, তাই guard রাউটের ভেতরেই চলে); terminal-এ empty
 *     command → 400 `{error:'Command cannot be empty.', exitCode:1}`; no-store।
 *   - `deps.runShellCommand` — Edge default: edge shell (help/pwd/whoami/date/
 *     echo/health-upstream/ping + ১২৬ fallback); Node: sandboxed host shell
 *     (cat/ls/git exec + isProtectedWorkspaceFile guards) — install inject করে।
 *   - `deps.listWorkspaceFiles` / `readWorkspaceFile` — শুধু Node (fs)। Edge-এ
 *     deps অনুপস্থিত → 404 JSON (আগেও Edge-এ ছিল না — Pages 404; drift: এখন
 *     JSON 404, client `browserService` উভয়কেই missing হিসেবেই পড়ে)।
 *   - `deps.runProject` — Edge default: guard + validation + সবসময়
 *     `{supported:false, …requires the Node.js Studio Server…}`; Node:
 *     `ALLOW_UNSANDBOXED_PROJECT_RUN` env flag + admin identity (workspace
 *     guard-এর WeakMap-captured `authIdentity`) + stdin-pipe sandbox runner।
 *     project-run-এ কোনো in-route auth নেই (দুই runtime-এই বাইরের গার্ড)।
 */
import { Hono } from 'hono';
import type { ApiContext, ApiEnv } from '../app';
import {
  fetchWithTimeout,
  resolveUpstreamOrigin,
  safeEdgeFetch,
  verifyUpstreamSession,
} from '../../../functions/_lib/edgeHelpers';
import { allowMethods, runShellBuiltins } from '../../shared/honoWorkspaceCommon';
import { getKnownThreatUrlCommandFailure } from '../../shared/workspaceTerminalErrors';
import {
  assertNotKnownThreatUrl,
  checkKnownThreatSafe,
  KnownThreatUrlError,
} from '../../shared/urlThreatFeed';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;
const METHOD_405 = { error: 'Method not allowed', exitCode: 1 } as const;

export interface ProjectRunBody {
  runtime?: string;
  entryFile?: string;
  files?: Array<{ path?: string; content?: string }>;
}

export interface WorkspaceTerminalDeps {
  /**
   * Node: কোনো যাচাই নেই — workspace middleware (`requireAuthMiddleware`)
   * চলেছে। না দিলে (Edge) presence check (পুরনো Pages ফাইলের মতো)।
   */
  authenticate?: (c: ApiContext) => Promise<Response | null>;
  /** command executor — Node: sandboxed host shell (fs/exec + সিকিউরিটি গার্ড)। */
  runShellCommand?: (c: ApiContext, rawCommand: string) => Promise<Response>;
  /** URLhaus/OpenPhish/PhishTank-এর normalized exact URL/host lookup; feed outage হলে fail-open। */
  isKnownThreatUrl?: (url: string | URL) => Promise<boolean>;
  /** file walk (Node only) — অনুপস্থিত হলে 404 (Edge)। */
  listWorkspaceFiles?: () => Response;
  /** file reader (Node only) — অনুপস্থিত হলে 404 (Edge)। */
  readWorkspaceFile?: (relPath: string) => Response;
  /**
   * project-run-এর আগে চলে (W3.5 auth-fix) — Edge default: নেই (পুরনো Pages gate
   * মতোই); Node: workspace guard (`requireAuthMiddleware`) — guard চললেই
   * WeakMap-এ identity ক্যাপচার হয়, তাই runProject দ্বিতীয় verify ছাড়াই
   * admin যাচাই করতে পারে।
   */
  authenticateProject?: (c: ApiContext) => Promise<Response | null>;
  /** project runner — Node: env flag + admin + stdin pipe; না দিলে Edge no-op gate। */
  runProject?: (request: Request, body: ProjectRunBody) => Promise<Response>;
}

/** Edge terminal auth — presence check followed by upstream `/api/v1/auth/me` verification. */
async function defaultEdgeAuthenticate(c: ApiContext): Promise<Response | null> {
  const request = c.req.raw;
  const env = (c.env ?? {}) as Record<string, string | undefined>;
  const authHeader = (request.headers.get('Authorization') || '').trim();
  const keyHeader = (request.headers.get('X-SupremeAI-Key') || '').trim();
  if (!authHeader.startsWith('Bearer ') && !keyHeader) {
    return Response.json(
      { error: 'Authentication is required.', exitCode: 1 },
      { status: 401, headers: NO_STORE }
    );
  }
  const session = await verifyUpstreamSession(request, resolveUpstreamOrigin(env));
  if (session.unavailable) {
    return Response.json(
      {
        error: 'Session check is temporarily unavailable. Please retry.',
        code: 'session_check_unavailable',
        exitCode: 1,
      },
      { status: 503, headers: NO_STORE }
    );
  }
  if (!session.valid || session.isGuest) {
    return Response.json(
      { error: 'Authentication is required.', code: 'session_unverified', exitCode: 1 },
      { status: 401, headers: NO_STORE }
    );
  }
  return null;
}

/** Edge default shell — পুরনো `functions/api/workspace/terminal.ts` থেকে হুবহু। */
async function defaultEdgeRunShellCommand(
  c: ApiContext,
  rawCommand: string,
  threatChecker: (url: string | URL) => Promise<boolean>
): Promise<Response> {
  const env = (c.env ?? {}) as Record<string, string | undefined>;
  const json = (body: unknown, status = 200): Response =>
    Response.json(body, { status, headers: NO_STORE });

  const parts = rawCommand.split(/\s+/);
  const cmd = parts[0].toLowerCase();
  const args = parts.slice(1);
  const upstreamOrigin = resolveUpstreamOrigin(env);

  if (cmd === 'help') {
    return json({
      exitCode: 0,
      runtimeEnv: 'cloudflare-pages-edge',
      stdout: [
        'SupremeAI Studio · Cloudflare Edge Shell',
        'Available Edge Commands:',
        '  help            Show supported edge commands',
        '  pwd             Print edge worker virtual root',
        '  whoami          Print active edge agent identity',
        '  date            Show current UTC timestamp',
        '  echo <text>     Print text to terminal',
        '  health / status Probe upstream SupremeAI gateway health & latency',
        '  ping <url>      Measure edge-to-target HTTP latency',
        '  clear           Clear terminal output buffer',
      ].join('\n'),
    });
  }

  const trivial = runShellBuiltins(
    cmd,
    args,
    {
      pwd: '/edge-worker/supremeai-studio',
      whoami: 'supremeai-edge (runtime=cloudflare-pages-worker)',
    },
    NO_STORE
  );
  if (trivial) return trivial;

  if (cmd === 'health' || cmd === 'status') {
    const started = Date.now();
    try {
      const probe = await fetchWithTimeout(`${upstreamOrigin}/health`, { method: 'GET' }, 4500);
      const latencyMs = Date.now() - started;
      return json({
        exitCode: 0,
        stdout: JSON.stringify(
          {
            status: probe.ok ? 'healthy' : 'degraded',
            app: 'SupremeAI Studio Edge',
            runtimeEnv: 'cloudflare-pages-edge',
            upstreamOrigin,
            upstreamStatus: probe.status,
            upstreamLatencyMs: latencyMs,
          },
          null,
          2
        ),
      });
    } catch (err: unknown) {
      return json({
        exitCode: 0,
        stdout: JSON.stringify(
          {
            status: 'degraded',
            app: 'SupremeAI Studio Edge',
            runtimeEnv: 'cloudflare-pages-edge',
            upstreamOrigin,
            error: err instanceof Error ? err.message : 'Upstream unreachable',
          },
          null,
          2
        ),
      });
    }
  }

  if (cmd === 'ping') {
    const rawTarget = args[0] || `${upstreamOrigin}/health`;
    if (!/^https?:\/\//i.test(rawTarget)) {
      return json({ exitCode: 1, stderr: `ping: invalid HTTP URL "${rawTarget}"` });
    }
    const started = Date.now();
    try {
      const res = await safeEdgeFetch(rawTarget, { method: 'GET' }, 5000, 5, (redirectTarget) =>
        assertNotKnownThreatUrl(redirectTarget, false, threatChecker)
      );
      const latencyMs = Date.now() - started;
      return json({
        exitCode: 0,
        stdout: `HTTP ${res.status} ${res.statusText} · ${latencyMs}ms · ${rawTarget}`,
      });
    } catch (err: unknown) {
      const threatFailure = getKnownThreatUrlCommandFailure(err);
      if (threatFailure) return json(threatFailure.body, threatFailure.status);
      return json({
        exitCode: 1,
        stderr: err instanceof Error ? err.message : 'Edge ping failed',
      });
    }
  }

  return json({
    exitCode: 126,
    runtimeEnv: 'cloudflare-pages-edge',
    stderr: `Command "${rawCommand}" requires the local Node.js host server. Type "help" for Edge commands.`,
  });
}

/** Edge default project-run — কখনো execute করে না; Node server-এ পাঠায় (পুরনো gate হুবহু)। */
async function defaultEdgeRunProject(_request: Request, body: ProjectRunBody): Promise<Response> {
  const runtime = body.runtime === 'python' ? 'python' : body.runtime === 'node' ? 'node' : null;
  if (!runtime) {
    return Response.json(
      { error: 'Supported runtime must be "python" or "node".' },
      { status: 400, headers: NO_STORE }
    );
  }
  const files = Array.isArray(body.files) ? body.files : [];
  if (files.length === 0) {
    return Response.json(
      { error: 'Project files array must not be empty.' },
      { status: 400, headers: NO_STORE }
    );
  }
  return Response.json(
    {
      supported: false,
      runtimeEnv: 'cloudflare-pages-edge',
      runtime,
      entryFile: body.entryFile || files[0]?.path || '',
      exitCode: null,
      stdout: '',
      stderr:
        'OS subprocess execution requires the Node.js Studio Server. Browser HTML/CSS/React/JS projects run directly in Preview & Sandbox.',
      durationMs: 0,
    },
    { status: 200, headers: NO_STORE }
  );
}

export function createWorkspaceTerminalRoutes(deps: WorkspaceTerminalDeps = {}): Hono<ApiEnv> {
  const app = new Hono<ApiEnv>();
  const authenticate = deps.authenticate ?? defaultEdgeAuthenticate;
  const threatChecker = deps.isKnownThreatUrl ?? checkKnownThreatSafe;
  const runShellCommand =
    deps.runShellCommand ??
    ((c, rawCommand) => defaultEdgeRunShellCommand(c, rawCommand, threatChecker));
  const runProject = deps.runProject ?? defaultEdgeRunProject;

  // ─── POST /api/workspace/terminal ────────────────────────────────────────
  const terminalPath = '/api/workspace/terminal';
  app.post(terminalPath, async (c) => {
    const denied = await authenticate(c);
    if (denied) return denied;
    let body: { command?: unknown };
    try {
      body = (await c.req.json()) as { command?: unknown };
    } catch {
      body = {};
    }
    const rawCommand = String(body.command || '').trim();
    if (!rawCommand) {
      return c.json({ error: 'Command cannot be empty.', exitCode: 1 }, 400, NO_STORE);
    }
    const [command, target] = rawCommand.split(/\s+/);
    if (command?.toLowerCase() === 'ping' && /^https?:\/\//i.test(target || '')) {
      try {
        await assertNotKnownThreatUrl(new URL(target), false, threatChecker);
      } catch (error) {
        if (error instanceof KnownThreatUrlError) {
          return c.json({ exitCode: 1, stderr: error.message, code: error.code }, 403, NO_STORE);
        }
        throw error;
      }
    }
    return runShellCommand(c, rawCommand);
  });
  allowMethods(app, terminalPath, 'POST', METHOD_405);

  // ─── GET /api/workspace/files (Node only; Edge → 404) ────────────────────
  const filesPath = '/api/workspace/files';
  app.get(filesPath, async (c) => {
    if (!deps.listWorkspaceFiles) return c.json({ error: 'Not found.' }, 404, NO_STORE);
    const denied = await authenticate(c);
    if (denied) return denied;
    return deps.listWorkspaceFiles();
  });
  allowMethods(app, filesPath, 'GET', { error: 'Method not allowed' });

  // ─── GET /api/workspace/file (Node only; Edge → 404) ─────────────────────
  const filePath = '/api/workspace/file';
  app.get(filePath, async (c) => {
    if (!deps.readWorkspaceFile) return c.json({ error: 'Not found.' }, 404, NO_STORE);
    const denied = await authenticate(c);
    if (denied) return denied;
    return deps.readWorkspaceFile(String(c.req.query('path') || '').trim());
  });
  allowMethods(app, filePath, 'GET', { error: 'Method not allowed' });

  // ─── POST /api/workspace/project-run ─────────────────────────────────────
  const projectRunPath = '/api/workspace/project-run';
  app.post(projectRunPath, async (c) => {
    if (deps.authenticateProject) {
      const denied = await deps.authenticateProject(c);
      if (denied) return denied;
    }
    let body: ProjectRunBody;
    try {
      body = (await c.req.json()) as ProjectRunBody;
    } catch {
      body = {};
    }
    return runProject(c.req.raw, body);
  });
  allowMethods(app, projectRunPath, 'POST', { error: 'Method not allowed' });

  return app;
}
