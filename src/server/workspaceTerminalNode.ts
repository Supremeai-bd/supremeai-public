/**
 * Node workspace terminal deps — `WorkspaceTerminalDeps` install-target
 * (docs/HONO_MIGRATION.md; Issue #582। W3: terminal + project-run।)
 *
 * আগের `src/server/routes/workspace/terminal.ts` (526) এবং `registerWorkspaceTerminalRoutes` —
 * চারটি হ্যান্ডলার এখানে যা shared রাউটে inject হয়:
 *   - `runShellCommand` — sandboxed host shell (help/pwd/whoami/date/echo/health/mcp/
 *     cat + execFile allowlist ls/node/npm/git/tsc)। প্রতিটি পাথ আগের মতোই
 *     `isProtectedWorkspaceFile` + realpath root-containment দিয়ে গার্ড করা;
 *     meta-char (`[;&|`$<>\r\n]`) → 126; exec timeout 5000ms / maxBuffer 512KB।
 *   - `listWorkspaceFiles` — depth ≤3, ১২০টি ফাইল, ignore-dirs, protected skip।
 *   - `readWorkspaceFile` — path guards (400/403/404) + 60KB truncation।
 *   - `runProject` — `ALLOW_UNSANDBOXED_PROJECT_RUN` flag + admin identity
 *     (workspace guard-এর WeakMap-captured `authIdentity`) + stdin-pipe runner
 *     (512KB cap, entry selection, 15s timeout, 256KB stdout/stderr cap)।
 *
 * identity: `resolveIdentity` default = `getGuardedAuthIdentity` —
 * `adaptExpressGuard` fake-req-এর `authIdentity`�ি WeakMap-এ রাখে, তাই
 * দ্বিতীয় একটি token verify ছাড়াই admin check পাওয়া যায়। টেস্ট override করে।
 */
import fs from 'fs';
import path from 'path';
import os from 'os';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import type { ApiContext } from '../api/app';
import type { WorkspaceTerminalDeps } from '../api/routes/workspaceTerminal';
import { isProtectedWorkspaceFile } from '../shared/serverSecurity';
import {
  adaptExpressGuard,
  getGuardedAuthIdentity,
  type ExpressGuard,
  type SafeFetchWithRedirectCheck,
} from './workspaceNodeDeps';
import { safeFetchWithRedirectCheck as defaultSafeFetchWithRedirectCheck } from './httpGuards';
import { runShellBuiltins } from '../shared/honoWorkspaceCommon';
import { getKnownThreatUrlCommandFailure } from '../shared/workspaceTerminalErrors';
import { assertNotKnownThreatUrl, checkKnownThreatSafe } from '../shared/urlThreatFeed';

const execFileAsync = promisify(execFile);

export interface McpClusterService {
  id: string;
  name: string;
  displayName: string;
  category: string;
  port: number;
  status: string;
  latencyMs: number;
  cpuPercent: number;
  [k: string]: unknown;
}

export interface TerminalAuthIdentity {
  email: string;
  isAdmin: boolean;
  tier: string;
}

export interface NodeWorkspaceTerminalOptions {
  mcpClusterServices: () => readonly McpClusterService[];
  PORT: () => number;
  apiKey: () => string;
  /**
   * W3.5 auth-fix: mount (server.ts L161) Express workspace guard (L522)-এর আগে
   * বসে → guard বাইরে থেকে কখনো চলে না; তাই terminal ও project-run-এ এটি
   * রাউটের ভেতরেই চলবে (proxy-এর মতোই)। টেস্ট optional রাখে।
   */
  requireAuthMiddleware?: ExpressGuard;
  /** test override — default: workspace guard-এর WeakMap-captured identity। */
  resolveIdentity?: (request: Request) => TerminalAuthIdentity | null;
  /** বাংলা মন্তব্য: Node terminal-এর `ping`-এ DNS-aware fetch; raw fetch fallback নেই। */
  safeFetchWithRedirectCheck?: SafeFetchWithRedirectCheck;
  isKnownThreatUrl?: (url: string | URL) => Promise<boolean>;
}

function json(body: unknown, status?: number): Response {
  return status ? Response.json(body, { status }) : Response.json(body);
}

/** Reads at most maxBytes from a regular file so large/special files cannot OOM Node. */
function readBoundedRegularFile(
  filePath: string,
  maxBytes: number
): { ok: true; text: string; truncatedByBytes: boolean } | { ok: false } {
  let fd: number | null = null;
  try {
    const openFlags = fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0);
    fd = fs.openSync(filePath, openFlags);
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return { ok: false };
    const probeLen = Math.min(Math.max(st.size, 0), maxBytes + 1);
    const buf = Buffer.allocUnsafe(probeLen);
    let offset = 0;
    while (offset < probeLen) {
      const read = fs.readSync(fd, buf, offset, probeLen - offset, offset);
      if (read <= 0) break;
      offset += read;
    }
    const truncatedByBytes = offset > maxBytes || st.size > maxBytes;
    const slice = truncatedByBytes ? buf.subarray(0, maxBytes) : buf.subarray(0, offset);
    return { ok: true, text: slice.toString('utf8'), truncatedByBytes };
  } catch {
    return { ok: false };
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close errors
      }
    }
  }
}

/** sandboxed host shell — আগের terminal POST handler, Response-returning। */
async function runShellCommand(
  c: ApiContext,
  rawCommand: string,
  opts: NodeWorkspaceTerminalOptions
): Promise<Response> {
  const parts = rawCommand.split(/\s+/);
  const cmd = parts[0].toLowerCase();
  const args = parts.slice(1);

  if (cmd === 'help') {
    return json({
      exitCode: 0,
      stdout: [
        'SupremeAI Studio Interactive Shell v2.4',
        'Available Commands:',
        '  ls [dir]         List files in workspace directory',
        '  pwd              Print current workspace root',
        '  cat <file>       Read file content inside workspace',
        '  git status       Check git repository working tree',
        '  git log          Show recent git commits',
        '  node -v          Check active Node.js runtime version',
        '  npm -v           Check npm package manager version',
        '  mcp status       Inspect live MCP cluster service telemetry',
        '  health           Query local SupremeAI Studio health endpoint',
        '  ping <url>       Measure safe HTTP latency to a public target',
        '  date / whoami    Show container runtime info',
        '  clear            Clear terminal output buffer',
      ].join('\n'),
    });
  }

  const trivial = runShellBuiltins(cmd, args, {
    pwd: process.cwd(),
    whoami: 'supremeai-agent (uid=1000, role=studio-orchestrator)',
  });
  if (trivial) return trivial;

  if (cmd === 'health') {
    return json({
      exitCode: 0,
      stdout: JSON.stringify(
        {
          status: 'healthy',
          app: 'SupremeAI Studio',
          port: opts.PORT(),
          gatewayConfigured: Boolean(opts.apiKey()),
          uptimeSec: Math.round(process.uptime()),
          memoryRssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
        },
        null,
        2
      ),
    });
  }

  if (cmd === 'ping') {
    if (args.length !== 1) {
      return json({ exitCode: 1, stderr: 'ping: provide exactly one public HTTP(S) URL.' });
    }
    let target: URL;
    try {
      target = new URL(args[0]);
    } catch {
      return json({ exitCode: 1, stderr: 'ping: invalid HTTP URL.' });
    }
    if (
      (target.protocol !== 'http:' && target.protocol !== 'https:') ||
      !target.hostname ||
      target.username ||
      target.password
    ) {
      return json({
        exitCode: 1,
        stderr: 'ping: only public HTTP(S) URLs without credentials are allowed.',
      });
    }
    const threatChecker = opts.isKnownThreatUrl ?? checkKnownThreatSafe;
    const safeFetch = opts.safeFetchWithRedirectCheck ?? defaultSafeFetchWithRedirectCheck;
    const startedAt = Date.now();
    try {
      const response = await safeFetch(target, { method: 'GET' }, false, 5, (redirectTarget) =>
        assertNotKnownThreatUrl(redirectTarget, false, threatChecker)
      );
      return json({
        exitCode: 0,
        stdout: `HTTP ${response.status} ${response.statusText} · ${Date.now() - startedAt}ms · ${target.origin}`,
      });
    } catch (err: unknown) {
      const threatFailure = getKnownThreatUrlCommandFailure(err);
      if (threatFailure) return json(threatFailure.body, threatFailure.status);
      return json({ exitCode: 1, stderr: 'ping: target could not be safely reached.' });
    }
  }

  if (cmd === 'mcp') {
    const summary = opts
      .mcpClusterServices()
      .map(
        (s) =>
          `[${s.status.toUpperCase().padEnd(9)}] ${s.id.padEnd(24)} port:${s.port}  latency:${s.latencyMs}ms  cpu:${s.cpuPercent}%`
      )
      .join('\n');
    return json({ exitCode: 0, stdout: summary });
  }

  if (cmd === 'cat') {
    const targetRel = args[0];
    if (!targetRel) {
      return json({ exitCode: 1, stderr: 'cat: missing file operand (e.g. cat package.json)' });
    }
    if (isProtectedWorkspaceFile(targetRel)) {
      return json({
        exitCode: 1,
        stderr: 'Security guard: access to protected environment or credential files is denied.',
      });
    }
    const workspaceRealRoot = fs.realpathSync(process.cwd());
    const resolved = path.resolve(workspaceRealRoot, targetRel);
    if (resolved !== workspaceRealRoot && !resolved.startsWith(workspaceRealRoot + path.sep)) {
      return json({ exitCode: 1, stderr: 'Security guard: access outside workspace root denied.' });
    }
    let targetStat: fs.Stats;
    try {
      targetStat = fs.statSync(resolved);
    } catch {
      return json({ exitCode: 1, stderr: `cat: ${targetRel}: No such file` });
    }
    if (!targetStat.isFile()) {
      return json({ exitCode: 1, stderr: `cat: ${targetRel}: Not a regular file` });
    }
    let realTarget: string;
    try {
      realTarget = fs.realpathSync(resolved);
    } catch {
      return json({ exitCode: 1, stderr: `cat: ${targetRel}: Cannot resolve file` });
    }
    if (realTarget !== workspaceRealRoot && !realTarget.startsWith(workspaceRealRoot + path.sep)) {
      return json({
        exitCode: 1,
        stderr: 'Security guard: symlink escape outside workspace denied.',
      });
    }
    const resolvedRel = path.relative(workspaceRealRoot, realTarget);
    if (isProtectedWorkspaceFile(resolvedRel)) {
      return json({
        exitCode: 1,
        stderr: 'Security guard: access to protected environment or credential files is denied.',
      });
    }
    const bounded = readBoundedRegularFile(realTarget, 24_000);
    if (!bounded.ok) {
      return json({ exitCode: 1, stderr: `cat: ${targetRel}: Not a readable regular file` });
    }
    const content = bounded.text;
    const truncated = bounded.truncatedByBytes || content.length > 6000;
    return json({
      exitCode: 0,
      stdout: truncated ? content.slice(0, 6000) + '\n... [truncated]' : content,
    });
  }

  // বাংলা মন্তব্য: পুরনো \\r\\n ডাবল-এস্কেপ বাগ — এখন প্রকৃত CR/LF ব্লক হয়।
  if (/[;&|`$<>\r\n]/.test(rawCommand)) {
    return json({
      exitCode: 126,
      stderr: `Command "${rawCommand}" is blocked by workspace sandbox policy. Type "help" to view permitted commands.`,
    });
  }

  let execSpec: { bin: string; binArgs: string[] } | null = null;
  if (cmd === 'ls') {
    const workspaceRealRoot = fs.realpathSync(process.cwd());
    const safeLsArgs: string[] = [];
    for (const arg of args) {
      if (/^-[alhF1]+$/.test(arg)) {
        safeLsArgs.push(arg);
        continue;
      }
      if (arg.startsWith('-')) {
        return json({ exitCode: 126, stderr: `Unsupported ls flag "${arg}".` });
      }
      const resolved = path.resolve(workspaceRealRoot, arg);
      if (resolved !== workspaceRealRoot && !resolved.startsWith(workspaceRealRoot + path.sep)) {
        return json({
          exitCode: 1,
          stderr: 'Security guard: access outside workspace root denied.',
        });
      }
      if (fs.existsSync(resolved)) {
        const realDir = fs.realpathSync(resolved);
        if (realDir !== workspaceRealRoot && !realDir.startsWith(workspaceRealRoot + path.sep)) {
          return json({
            exitCode: 1,
            stderr: 'Security guard: symlink escape outside workspace denied.',
          });
        }
      }
      safeLsArgs.push(arg);
    }
    execSpec = { bin: 'ls', binArgs: safeLsArgs };
  } else if (rawCommand === 'node -v' || rawCommand === 'node --version') {
    execSpec = { bin: process.execPath, binArgs: ['-v'] };
  } else if (rawCommand === 'npm -v' || rawCommand === 'npm --version') {
    execSpec = { bin: 'npm', binArgs: ['-v'] };
  } else if (rawCommand === 'git status' || rawCommand === 'git status -s') {
    execSpec = {
      bin: 'git',
      binArgs: rawCommand === 'git status -s' ? ['status', '-s'] : ['status'],
    };
  } else if (rawCommand === 'git branch') {
    execSpec = { bin: 'git', binArgs: ['branch'] };
  } else if (rawCommand === 'git log' || /^git log -n [1-9]\d{0,1}$/.test(rawCommand)) {
    const n = rawCommand === 'git log' ? '10' : rawCommand.split(' ').pop() || '10';
    execSpec = { bin: 'git', binArgs: ['log', '--oneline', '-n', n] };
  } else if (rawCommand === 'git diff --stat') {
    execSpec = { bin: 'git', binArgs: ['diff', '--stat'] };
  } else if (rawCommand === 'tsc --version') {
    execSpec = { bin: 'npx', binArgs: ['tsc', '--version'] };
  }

  if (!execSpec) {
    return json({
      exitCode: 126,
      stderr: `Command "${rawCommand}" is blocked by workspace sandbox policy. Type "help" to view permitted commands.`,
    });
  }

  try {
    const { stdout, stderr } = await execFileAsync(execSpec.bin, execSpec.binArgs, {
      cwd: process.cwd(),
      timeout: 5000,
      maxBuffer: 512 * 1024,
    });
    return json({ exitCode: 0, stdout: stdout || stderr || '(no output)' });
  } catch (execErr: unknown) {
    const msg = execErr instanceof Error ? execErr.message : 'Command execution failed';
    return json({ exitCode: 1, stderr: msg });
  }
}

/** walk sanitation — আগের GET /files handler (depth ≤3, 120 cap, protected skip)। */
function listWorkspaceFiles(): Response {
  const allowedExt = new Set(['.ts', '.tsx', '.js', '.jsx', '.json', '.css', '.html', '.md']);
  const ignoreDirs = new Set([
    'node_modules',
    '.git',
    'dist',
    '.next',
    'coverage',
    '.aistudio',
    '.studio-data',
  ]);
  const collected: string[] = [];

  const walk = (dir: string, depth: number): void => {
    if (depth > 3 || collected.length >= 120) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (collected.length >= 120) break;
      if (entry.name.startsWith('.env')) continue;
      const candidateRel = path.relative(process.cwd(), path.join(dir, entry.name));
      if (isProtectedWorkspaceFile(candidateRel)) continue;
      if (entry.isDirectory()) {
        if (!ignoreDirs.has(entry.name)) {
          walk(path.join(dir, entry.name), depth + 1);
        }
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (allowedExt.has(ext)) {
          collected.push(candidateRel);
        }
      }
    }
  };

  walk(process.cwd(), 0);
  collected.sort();
  return json({ files: collected });
}

/** file reader — আগের GET /file handler (path guards + 60KB truncation)। */
function readWorkspaceFile(relPath: string): Response {
  if (!relPath) {
    return json({ error: 'File path parameter is required.' }, 400);
  }
  if (isProtectedWorkspaceFile(relPath)) {
    return json({ error: 'Access to protected environment or credential files is blocked.' }, 403);
  }
  const workspaceRealRoot = fs.realpathSync(process.cwd());
  const resolved = path.resolve(workspaceRealRoot, relPath);
  if (resolved !== workspaceRealRoot && !resolved.startsWith(workspaceRealRoot + path.sep)) {
    return json({ error: 'Security guard: path outside workspace root denied.' }, 403);
  }
  let targetStat: fs.Stats;
  try {
    targetStat = fs.statSync(resolved);
  } catch {
    return json({ error: `File not found: ${relPath}` }, 404);
  }
  if (!targetStat.isFile()) {
    return json({ error: `Not a regular file: ${relPath}` }, 400);
  }
  let realTarget: string;
  try {
    realTarget = fs.realpathSync(resolved);
  } catch {
    return json({ error: `File not found: ${relPath}` }, 404);
  }
  if (realTarget !== workspaceRealRoot && !realTarget.startsWith(workspaceRealRoot + path.sep)) {
    return json({ error: 'Security guard: symlink escape outside workspace denied.' }, 403);
  }
  if (isProtectedWorkspaceFile(path.relative(workspaceRealRoot, realTarget))) {
    return json({ error: 'Access to protected environment or credential files is blocked.' }, 403);
  }
  const bounded = readBoundedRegularFile(realTarget, 240_000);
  if (!bounded.ok) {
    return json({ error: `Not a readable regular file: ${relPath}` }, 400);
  }
  const content = bounded.text;
  const ext = path.extname(realTarget).replace(/^\./, '').toLowerCase() || 'text';
  const truncated = bounded.truncatedByBytes || content.length > 60000;
  return json({
    path: relPath,
    lang: ext,
    content: truncated ? content.slice(0, 60000) + '\n// [Truncated at 60KB]' : content,
  });
}

/**
 * fail-closed admin runner — env flag + identity + stdin-pipe স্যান্ডবক্স
 * (আনট্রাস্টেড payload কখনো হোস্ট fs-এ লেখা হয় না)।
 */
async function runProject(
  request: Request,
  body: ProjectRunBodyLike,
  opts: NodeWorkspaceTerminalOptions
): Promise<Response> {
  // W3.5: guard চালু থাকলে প্রথমেই যাচাই + WeakMap identity capture (দ্বিতীয়
  // verify ছাড়াই runProject পরে admin যাচাই করবে)। টেস্টে guard নেই → এড়িয়ে যায়।
  if (opts.requireAuthMiddleware) {
    const denied = await adaptExpressGuard(opts.requireAuthMiddleware)(request);
    if (denied) return denied;
  }
  const resolveIdentity =
    opts.resolveIdentity ??
    ((req: Request) => getGuardedAuthIdentity(req) as TerminalAuthIdentity | null);
  const callerIdentity = resolveIdentity(request);
  if (process.env.ALLOW_UNSANDBOXED_PROJECT_RUN !== 'true' || !callerIdentity?.isAdmin) {
    return json(
      {
        error:
          'Host project code execution is disabled in this environment for security isolation. Run code in the client-side browser preview or enable an isolated sandbox runner.',
      },
      403
    );
  }
  const runtime = body.runtime === 'python' ? 'python' : body.runtime === 'node' ? 'node' : null;
  if (!runtime) {
    return json({ error: 'Supported runtime must be "python" or "node".' }, 400);
  }

  const inputFiles = Array.isArray(body.files) ? body.files.slice(0, 30) : [];
  if (inputFiles.length === 0) {
    return json({ error: 'Project files array must not be empty.' }, 400);
  }

  const startedAt = Date.now();
  try {
    const normalizedFiles: Array<{ path: string; content: string }> = [];
    let totalBytes = 0;

    for (const item of inputFiles) {
      const rawRel = String(item?.path || '')
        .trim()
        .replace(/\\/g, '/')
        .replace(/^\/+/, '');
      if (!rawRel || rawRel.includes('..') || path.isAbsolute(rawRel)) continue;
      const content = typeof item?.content === 'string' ? item.content : '';
      totalBytes += Buffer.byteLength(content, 'utf-8');
      if (totalBytes > 512 * 1024) {
        return json({ error: 'Project payload exceeds 512KB sandbox execution limit.' }, 413);
      }
      normalizedFiles.push({ path: rawRel, content });
    }

    const preferredEntry = String(body.entryFile || '')
      .trim()
      .replace(/\\/g, '/')
      .replace(/^\/+/, '');
    const selected =
      normalizedFiles.find((f) => f.path === preferredEntry) ||
      normalizedFiles.find((f) =>
        runtime === 'python' ? /\.py$/i.test(f.path) : /\.(?:m?js|cjs)$/i.test(f.path)
      ) ||
      normalizedFiles[0];

    if (!selected) {
      return json({ error: 'No valid runnable entry file found in project.' }, 400);
    }

    const entryFile = selected.path;
    const bin = runtime === 'python' ? 'python3' : process.execPath;
    // বাংলা মন্তব্য: আনট্রাস্টেড HTTP পেলোড কখনোই হোস্ট ফাইলসিস্টেমে লেখা হয় না;
    // মেমোরি থেকে সরাসরি stdin পাইপের মাধ্যমে সীমিত বাফারে রান করা হয়।
    const execResult = await new Promise<{
      exitCode: number | null;
      stdout: string;
      stderr: string;
    }>((resolve) => {
      const child = spawn(bin, ['-'], {
        cwd: os.tmpdir(),
        stdio: ['pipe', 'pipe', 'pipe'],
        env: {
          PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
          LANG: 'en_US.UTF-8',
          PYTHONDONTWRITEBYTECODE: '1',
        },
      });
      let stdoutBuf = '';
      let stderrBuf = '';
      let timedOut = false;
      let settled = false;
      const finish = (result: { exitCode: number | null; stdout: string; stderr: string }) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(result);
      };
      const projectRunTimeoutMs = 15_000;
      const timer = setTimeout(() => {
        timedOut = true;
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore kill errors
        }
      }, projectRunTimeoutMs);
      child.stdout.on('data', (chunk: Buffer) => {
        if (stdoutBuf.length < 262144) {
          stdoutBuf += chunk.toString('utf8').slice(0, 262144 - stdoutBuf.length);
        }
      });
      child.stderr.on('data', (chunk: Buffer) => {
        if (stderrBuf.length < 262144) {
          stderrBuf += chunk.toString('utf8').slice(0, 262144 - stderrBuf.length);
        }
      });
      child.on('error', (error) => {
        finish({
          exitCode: 1,
          stdout: stdoutBuf,
          stderr: stderrBuf || error.message || 'Execution error',
        });
      });
      child.on('close', (code) => {
        finish({
          exitCode: timedOut ? 124 : (code ?? 0),
          stdout: stdoutBuf,
          stderr:
            timedOut && !stderrBuf
              ? `Execution timed out after ${projectRunTimeoutMs}ms.`
              : stderrBuf,
        });
      });
      child.stdin.on('error', () => {});
      child.stdin.end(selected.content, 'utf8');
    });

    return json({
      ok: execResult.exitCode === 0,
      exitCode: execResult.exitCode,
      stdout: execResult.stdout,
      stderr: execResult.stderr,
      runtime,
      entryFile,
      durationMs: Date.now() - startedAt,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Project sandbox runner failed.';
    return json(
      {
        ok: false,
        exitCode: 1,
        stdout: '',
        stderr: msg,
        runtime,
        entryFile: body.entryFile || '',
        durationMs: Date.now() - startedAt,
        error: msg,
      },
      500
    );
  }
}

interface ProjectRunBodyLike {
  runtime?: string;
  entryFile?: string;
  files?: Array<{ path?: string; content?: string }>;
}

/** Node deps — shared `createWorkspaceTerminalRoutes`-এর জন্য। */
export function createNodeWorkspaceTerminalDeps(
  opts: NodeWorkspaceTerminalOptions
): WorkspaceTerminalDeps {
  return {
    // W3.5: guard এখন রাউটের ভেতরে (mount L161 হওয়ায় L522 কখনো ছোঁয় না)।
    authenticate: (() => {
      if (!opts.requireAuthMiddleware) return async () => null;
      const guard = adaptExpressGuard(opts.requireAuthMiddleware);
      return async (c: { req: { raw: Request } }) => guard(c.req.raw);
    })(),
    authenticateProject: (() => {
      if (!opts.requireAuthMiddleware) return undefined;
      const guard = adaptExpressGuard(opts.requireAuthMiddleware);
      return async (c: { req: { raw: Request } }) => guard(c.req.raw);
    })(),
    runShellCommand: (c, rawCommand) => runShellCommand(c, rawCommand, opts),
    isKnownThreatUrl: opts.isKnownThreatUrl,
    listWorkspaceFiles,
    readWorkspaceFile,
    runProject: (request, body) => runProject(request, body, opts),
  };
}

/** install-target (server.ts mount-এর আগে fill হবে — late-bound getters)। */
export const nodeWorkspaceTerminalDeps: WorkspaceTerminalDeps = {};

export function installWorkspaceTerminalNodeDeps(
  opts: NodeWorkspaceTerminalOptions
): WorkspaceTerminalDeps {
  const installed = createNodeWorkspaceTerminalDeps(opts);
  for (const key of Object.keys(installed) as Array<keyof WorkspaceTerminalDeps>) {
    (nodeWorkspaceTerminalDeps as Record<string, unknown>)[key] = installed[key];
  }
  return nodeWorkspaceTerminalDeps;
}
