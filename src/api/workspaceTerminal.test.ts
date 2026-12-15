// @vitest-environment node
// বাংলা মন্তব্য: #589/#1555 ফাইন্ডিং #12 (PR #609 থেকে একীভূত) — workspace terminal route-এর রিগ্রেশন ব্যাটারি।
// W3 (Issue #582): আগের Express handler-capture (`src/server/routes/workspace/terminal.test.ts`)
// এখন shared Hono route + `createNodeWorkspaceTerminalDeps` (Node shell/fs/project-run) —
// প্রতিটি it-body হুবহু; শুধু harness: fake req/res → `app.request()` + identity resolver।
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// বাংলা মন্তব্য: child_process মক — বাস্তব শেল/প্রসেস কখনো স্পিন হবে না; execFileAsync
// promisify(execFile) এর মাধ্যমে আসে, তাই node-style callback API-তে মক করা হয়।
const cp = vi.hoisted(() => ({
  execFile: vi.fn(),
  spawn: vi.fn(),
}));
vi.mock('child_process', () => ({
  execFile: cp.execFile,
  spawn: cp.spawn,
}));

import { createApiApp } from './app';
import { createNodeWorkspaceTerminalDeps } from '../server/workspaceTerminalNode';

let temp: string;
let outsideDir: string;
let currentIdentity: { email: string; isAdmin: boolean; tier: string } | null;

const buildApp = (overrides: Partial<Parameters<typeof createNodeWorkspaceTerminalDeps>[0]> = {}) =>
  createApiApp({
    terminal: createNodeWorkspaceTerminalDeps({
      ...overrides,
      mcpClusterServices: () => [
        {
          id: 'svc-a',
          name: 'a',
          displayName: 'A',
          category: 'core',
          port: 1,
          status: 'online',
          latencyMs: 3,
          cpuPercent: 1,
        },
      ],
      PORT: () => 3777,
      apiKey: () => 'k',
      resolveIdentity: () => currentIdentity,
      // W3.5: production install guard পাঠায় — pass-through দিয়ে adapter পাথ চলে।
      requireAuthMiddleware: (_req, _res, next) => next(),
    }),
  });

const postTerminal = async (command: string | undefined) =>
  buildApp().request('/api/workspace/terminal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(command === undefined ? {} : { command }),
  });

const postProjectRun = async (body: unknown) =>
  buildApp().request('/api/workspace/project-run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

const getFile = async (query: string) =>
  buildApp().request(`/api/workspace/file${query}`, { method: 'GET' });

beforeEach(() => {
  temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-terminal-regression-'));
  outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-terminal-outside-'));
  vi.spyOn(process, 'cwd').mockReturnValue(temp);
  cp.execFile.mockReset();
  cp.spawn.mockReset();
  currentIdentity = null;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  fs.rmSync(temp, { recursive: true, force: true });
  fs.rmSync(outsideDir, { recursive: true, force: true });
});

describe('POST /api/workspace/terminal — sandbox contract', () => {
  it('empty command → 400 + exitCode 1', async () => {
    const res = await postTerminal(undefined);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual(expect.objectContaining({ exitCode: 1 }));
  });

  it('help → exitCode 0 + গাইড টেক্সট', async () => {
    const res = await postTerminal('  help  ');
    expect(await res.json()).toEqual(
      expect.objectContaining({ exitCode: 0, stdout: expect.stringContaining('Interactive Shell') })
    );
  });

  it('pwd → স্পাইড করা temp cwd', async () => {
    const res = await postTerminal('pwd');
    expect(await res.json()).toEqual({ exitCode: 0, stdout: temp });
  });

  it('shell মেটা-ক্যারেক্টার ইনজেকশন → exitCode 126 sandbox-policy ব্লক (exec-পথে)', async () => {
    const payloads = [
      'ls; rm -rf build',
      'ls | sh',
      'x\ny',
      'git status && echo done',
      'node -v | tee out',
    ];
    for (const evil of payloads) {
      const res = await postTerminal(evil);
      expect(await res.json()).toEqual(
        expect.objectContaining({
          exitCode: 126,
          stderr: expect.stringContaining('sandbox policy'),
        })
      );
    }
    expect(cp.execFile).not.toHaveBeenCalled();
  });

  it('নিরীহ বিল্ট-ইন meta-char সহ এলেও redirect হয় না — কোনো প্রসেস নয়', async () => {
    const res = await postTerminal('pwd > redirect-out.txt');
    expect(await res.json()).toEqual({ exitCode: 0, stdout: temp });
    expect(fs.existsSync(path.join(temp, 'redirect-out.txt'))).toBe(false);
  });

  it('echo নিরীহ — ব্যাকটিক সাবস্টিটিউশন কখনো এক্সিকিউট হয় না', async () => {
    const res = await postTerminal('echo `id`');
    expect(await res.json()).toEqual({ exitCode: 0, stdout: '`id`' });
  });

  it('cat-ব্রাঞ্চ শুধু args[0] নেয় — && স্মাগলিং কোনো এক্সিকিউশন দেয় না', async () => {
    const res = await postTerminal('cat x && y');
    expect(await res.json()).toEqual(
      expect.objectContaining({ exitCode: 1, stderr: expect.stringContaining('No such file') })
    );
  });

  it('অনুমোদিত-তালিকার বাইরের কমান্ড → ব্লক, allowlist ছাড়া কিছু চলবে না', async () => {
    const res = await postTerminal('openssl version');
    expect(await res.json()).toEqual(expect.objectContaining({ exitCode: 126 }));
    expect(cp.execFile).not.toHaveBeenCalled();
  });

  describe('cat — workspace sandbox guards (রিয়েল isProtectedWorkspaceFile)', () => {
    it('.env ফাইল → সিকিউরিটি গার্ড ডিনাই (exitCode 1)', async () => {
      const res = await postTerminal('cat .env.local');
      expect(await res.json()).toEqual(
        expect.objectContaining({ exitCode: 1, stderr: expect.stringContaining('Security guard') })
      );
    });

    it('workspace-রুটের বাইরে (../) → ডিনাই', async () => {
      const res = await postTerminal('cat ../escape.txt');
      expect(await res.json()).toEqual(
        expect.objectContaining({
          exitCode: 1,
          stderr: expect.stringContaining('outside workspace root'),
        })
      );
    });

    it('symlink escape (রুটের বাইরে বা .env-এ নির্দেশিত) → ডিনাই', async () => {
      const secretOutside = path.join(outsideDir, 'secret.txt');
      fs.writeFileSync(secretOutside, 'top-secret');
      fs.symlinkSync(secretOutside, path.join(temp, 'escape-link.txt'));

      const escaped = await postTerminal('cat escape-link.txt');
      expect(await escaped.json()).toEqual(
        expect.objectContaining({
          exitCode: 1,
          stderr: expect.stringContaining('symlink escape outside workspace denied'),
        })
      );

      fs.writeFileSync(path.join(temp, '.env'), 'API_KEY=123');
      fs.symlinkSync(path.join(temp, '.env'), path.join(temp, 'innocent.txt'));

      const envAlias = await postTerminal('cat innocent.txt');
      expect(await envAlias.json()).toEqual(
        expect.objectContaining({
          exitCode: 1,
          stderr: expect.stringContaining('protected environment or credential'),
        })
      );
    });

    it('অনুপস্থিত ফাইল → cat: No such file', async () => {
      const res = await postTerminal('cat missing.txt');
      expect(await res.json()).toEqual(
        expect.objectContaining({ exitCode: 1, stderr: expect.stringContaining('No such file') })
      );
    });

    it('বৈধ ফাইল → কনটেন্ট ফেরত; >6000 বাইটে ট্রাঙ্কেশন মার্কার', async () => {
      fs.writeFileSync(path.join(temp, 'ok.txt'), 'hello-workspace');
      const first = await postTerminal('cat ok.txt');
      expect(await first.json()).toEqual({ exitCode: 0, stdout: 'hello-workspace' });

      fs.writeFileSync(path.join(temp, 'big.txt'), 'x'.repeat(6100));
      const big = await postTerminal('cat big.txt');
      expect(await big.json()).toEqual(
        expect.objectContaining({
          exitCode: 0,
          stdout: expect.stringContaining('... [truncated]'),
        })
      );
    });
  });

  it('ls -la → মকড execFile থেকে stdout; unsupported flag ও ../ ব্লক', async () => {
    cp.execFile.mockImplementation(
      (
        _bin: unknown,
        _args: unknown,
        _opts: unknown,
        cb: (e: null, out: { stdout: string; stderr: string }) => void
      ) => cb(null, { stdout: 'src\npackage.json\n', stderr: '' })
    );
    const res = await postTerminal('ls -la');
    expect(cp.execFile).toHaveBeenCalledWith(
      'ls',
      ['-la'],
      expect.objectContaining({ timeout: 5000 }),
      expect.any(Function)
    );
    expect(await res.json()).toEqual({ exitCode: 0, stdout: 'src\npackage.json\n' });

    const badFlag = await postTerminal('ls --color=always');
    expect(await badFlag.json()).toEqual(
      expect.objectContaining({
        exitCode: 126,
        stderr: expect.stringContaining('Unsupported ls flag'),
      })
    );

    const escaped = await postTerminal('ls ../');
    expect(await escaped.json()).toEqual(
      expect.objectContaining({
        exitCode: 1,
        stderr: expect.stringContaining('outside workspace root'),
      })
    );
  });

  it('node -v / git status হোয়াইটলিস্ট পাথ সঠিক bin/args-এ যায়', async () => {
    cp.execFile.mockImplementation(
      (
        _bin: unknown,
        _args: unknown,
        _opts: unknown,
        cb: (e: null, out: { stdout: string; stderr: string }) => void
      ) => cb(null, { stdout: 'v24', stderr: '' })
    );
    await postTerminal('node -v');
    expect(cp.execFile).toHaveBeenCalledWith(
      process.execPath,
      ['-v'],
      expect.anything(),
      expect.any(Function)
    );
    await postTerminal('git status');
    expect(cp.execFile).toHaveBeenCalledWith(
      'git',
      ['status'],
      expect.anything(),
      expect.any(Function)
    );
  });

  it('Node ping only uses DNS-pinned fetch and checks reputation on every redirect hop', async () => {
    const threatChecker = vi.fn(async () => false);
    const safeFetchWithRedirectCheck = vi.fn(
      async (
        _url: string | URL,
        _init?: RequestInit,
        _isLocalRelative?: boolean,
        _maxRedirects?: number,
        beforeRequest?: (target: URL) => Promise<void>
      ) => {
        await beforeRequest?.(new URL('https://redirect.example.test/final'));
        return new Response('ok', { status: 200, statusText: 'OK' });
      }
    );
    const app = buildApp({ isKnownThreatUrl: threatChecker, safeFetchWithRedirectCheck });
    const response = await app.request('/api/workspace/terminal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: 'ping https://example.test/start?token=hidden' }),
    });

    expect(response.status).toBe(200);
    const payload = (await response.json()) as { exitCode: number; stdout: string };
    expect(payload).toEqual(
      expect.objectContaining({
        exitCode: 0,
        stdout: expect.stringContaining('https://example.test'),
      })
    );
    expect(safeFetchWithRedirectCheck).toHaveBeenCalledOnce();
    expect(safeFetchWithRedirectCheck).toHaveBeenCalledWith(
      new URL('https://example.test/start?token=hidden'),
      { method: 'GET' },
      false,
      5,
      expect.any(Function)
    );
    expect(threatChecker).toHaveBeenCalledWith(new URL('https://redirect.example.test/final'));
    expect(payload.stdout).not.toContain('token=hidden');
  });

  it('Node ping rejects a threat-listed URL before the fetcher runs', async () => {
    const safeFetchWithRedirectCheck = vi.fn();
    const app = buildApp({
      isKnownThreatUrl: async () => true,
      safeFetchWithRedirectCheck: safeFetchWithRedirectCheck as never,
    });
    const response = await app.request('/api/workspace/terminal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: 'ping https://phish.example.test/login' }),
    });
    expect(response.status).toBe(403);
    expect(safeFetchWithRedirectCheck).not.toHaveBeenCalled();
  });

  it('execFile ব্যর্থ → exitCode 1 + stderr বার্তা', async () => {
    cp.execFile.mockImplementation(
      (_bin: unknown, _args: unknown, _opts: unknown, cb: (e: Error) => void) =>
        cb(new Error('boom'))
    );
    const res = await postTerminal('git branch');
    expect(await res.json()).toEqual(expect.objectContaining({ exitCode: 1, stderr: 'boom' }));
  });
});

describe('GET /api/workspace/files — walk স্যানিটেশন', () => {
  it('node_modules/.git/.env/protected বাদ; শুধু allowlist এক্সটেনশন', async () => {
    fs.writeFileSync(path.join(temp, 'app.ts'), 'export {}');
    fs.writeFileSync(path.join(temp, 'notes.md'), '# n');
    fs.writeFileSync(path.join(temp, 'binary.bin'), 'x');
    fs.writeFileSync(path.join(temp, '.env.production'), 'SECRET=1');
    fs.writeFileSync(path.join(temp, 'secret.pem'), 'k');
    fs.mkdirSync(path.join(temp, 'node_modules'));
    fs.writeFileSync(path.join(temp, 'node_modules', 'dep.ts'), 'export {}');
    fs.mkdirSync(path.join(temp, 'sub'));
    fs.writeFileSync(path.join(temp, 'sub', 'inner.json'), '{}');

    const res = await buildApp().request('/api/workspace/files', { method: 'GET' });
    const payload = (await res.json()) as { files: string[] };
    expect(payload.files).toEqual(
      expect.arrayContaining(['app.ts', 'notes.md', path.join('sub', 'inner.json')])
    );
    expect(payload.files.some((f) => f.includes('node_modules'))).toBe(false);
    expect(payload.files.some((f) => f.includes('.env'))).toBe(false);
    expect(payload.files).not.toContain('secret.pem');
    expect(payload.files).not.toContain('binary.bin');
  });
});

describe('GET /api/workspace/file — path guards', () => {
  it('path প্যারাম ছাড়া → 400', async () => {
    const res = await getFile('');
    expect(res.status).toBe(400);
  });

  it('.env টার্গেট → 403 সিকিউরিটি গার্ড', async () => {
    const res = await getFile('?path=.env');
    expect(res.status).toBe(403);
  });

  it('অনুপস্থিত ফাইল → 404', async () => {
    const res = await getFile('?path=nope.ts');
    expect(res.status).toBe(404);
  });

  it('বৈধ ফাইল → lang + কনটেন্ট; বাইরের পাথ ও symlink escape → 403', async () => {
    fs.writeFileSync(path.join(temp, 'widget.tsx'), 'export const A = 1;');
    const res = await getFile('?path=widget.tsx');
    expect(await res.json()).toEqual(
      expect.objectContaining({ path: 'widget.tsx', lang: 'tsx', content: 'export const A = 1;' })
    );

    const traversal = await getFile('?path=../outside.ts');
    expect(traversal.status).toBe(403);

    const outsideFile = path.join(outsideDir, 'leak.ts');
    fs.writeFileSync(outsideFile, 'export const SECRET = true;');
    fs.symlinkSync(outsideFile, path.join(temp, 'link-out.ts'));

    const symlinkEscape = await getFile('?path=link-out.ts');
    expect(symlinkEscape.status).toBe(403);
    expect(await symlinkEscape.json()).toEqual(
      expect.objectContaining({ error: expect.stringContaining('symlink escape') })
    );
  });
});

describe('POST /api/workspace/project-run — fail-closed sandbox runner', () => {
  it('ডিফল্ট (env flag নেই) → 403 নিরাপত্তা বিচ্ছিন্নতা', async () => {
    const res = await postProjectRun({ runtime: 'node' });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual(
      expect.objectContaining({ error: expect.stringContaining('disabled') })
    );
  });

  it('flag চালু কিন্তু নন-অ্যাডমিন → 403', async () => {
    vi.stubEnv('ALLOW_UNSANDBOXED_PROJECT_RUN', 'true');
    currentIdentity = { email: 'a@b.test', isAdmin: false, tier: 'pro' };
    const res = await postProjectRun({ runtime: 'node' });
    expect(res.status).toBe(403);
  });

  it('অ্যাডমিন + অবৈধ runtime → 400', async () => {
    vi.stubEnv('ALLOW_UNSANDBOXED_PROJECT_RUN', 'true');
    currentIdentity = { email: 'a@b.test', isAdmin: true, tier: 'pro' };
    const res = await postProjectRun({ runtime: 'bash' });
    expect(res.status).toBe(400);
  });

  it('অ্যাডমিন + node প্রজেক্ট → ফাইলসিস্টেমে না লিখে stdin-পাইপে রান; stdout ফেরত', async () => {
    vi.stubEnv('ALLOW_UNSANDBOXED_PROJECT_RUN', 'true');
    currentIdentity = { email: 'a@b.test', isAdmin: true, tier: 'pro' };
    let pipedSource = '';
    cp.spawn.mockImplementation(() => {
      const child = new EventEmitter() as EventEmitter & {
        stdout: EventEmitter;
        stderr: EventEmitter;
        stdin: { on: ReturnType<typeof vi.fn>; end: (data: string) => void };
        kill: ReturnType<typeof vi.fn>;
      };
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = vi.fn();
      child.stdin = {
        on: vi.fn(),
        end: (data: string) => {
          pipedSource = data;
          process.nextTick(() => {
            child.stdout.emit('data', Buffer.from('sandbox-stdout-ok'));
            child.emit('close', 0);
          });
        },
      };
      return child;
    });

    const res = await postProjectRun({
      runtime: 'node',
      entryFile: 'main.js',
      files: [{ path: 'main.js', content: 'console.log(1)' }],
    });

    expect(pipedSource).toBe('console.log(1)');
    expect(await res.json()).toEqual(
      expect.objectContaining({
        ok: true,
        exitCode: 0,
        stdout: 'sandbox-stdout-ok',
        runtime: 'node',
        entryFile: 'main.js',
      })
    );
    expect(cp.spawn).toHaveBeenCalledWith(
      process.execPath,
      ['-'],
      expect.objectContaining({ cwd: os.tmpdir() })
    );
  });
});

describe('W3.5 auth-fix — injected workspace guard on terminal + project-run', () => {
  const denyingGuard = (
    _req: unknown,
    res: { status: (code: number) => { json: (body: unknown) => void } },
    _next: (err?: unknown) => void
  ): void => {
    res.status(401).json({ error: 'Authentication is required.' });
  };

  const buildGuardedApp = (identity: { email: string; isAdmin: boolean; tier: string } | null) =>
    createApiApp({
      terminal: createNodeWorkspaceTerminalDeps({
        mcpClusterServices: () => [],
        PORT: () => 3777,
        apiKey: () => 'k',
        resolveIdentity: () => identity,
        requireAuthMiddleware: denyingGuard,
      }),
    });

  it('terminal: guard denial → 401, sandbox never runs', async () => {
    const res = await buildGuardedApp(null).request('/api/workspace/terminal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: 'pwd' }),
    });
    expect(res.status).toBe(401);
    expect(cp.execFile).not.toHaveBeenCalled();
  });

  it('project-run: authenticateProject guard denial → 401 before env-flag 403', async () => {
    vi.stubEnv('ALLOW_UNSANDBOXED_PROJECT_RUN', 'true');
    const res = await buildGuardedApp({ email: 'a@b.test', isAdmin: true, tier: 'pro' }).request(
      '/api/workspace/project-run',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runtime: 'node', files: [{ path: 'main.js', content: '1' }] }),
      }
    );
    expect(res.status).toBe(401);
    expect(cp.spawn).not.toHaveBeenCalled();
  });

  it('files: guard denial → 401 on Node', async () => {
    const res = await buildGuardedApp(null).request('/api/workspace/files');
    expect(res.status).toBe(401);
  });

  it('file: guard denial → 401 on Node', async () => {
    const res = await buildGuardedApp(null).request('/api/workspace/file?path=package.json');
    expect(res.status).toBe(401);
  });
});
