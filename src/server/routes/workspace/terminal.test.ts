// @vitest-environment node
// বাংলা মন্তব্য: #589/#1555 ফাইন্ডিং #12 (PR #609 থেকে একীভূত) — workspace terminal route-এর রিগ্রেশন ব্যাটারি।
// হাউজ-স্টাইল handler-capture প্যাটার্ন, node env; রিয়েল isProtectedWorkspaceFile + temp fs।
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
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

import { registerWorkspaceTerminalRoutes } from './terminal';

type Handler = (req: Request, res: Response) => Promise<void> | void;

let temp: string;
let outsideDir: string;
let handlers: Record<string, Handler>;

const makeRes = () => ({ json: vi.fn(), status: vi.fn().mockReturnThis() }) as unknown as Response;

const registerRoutes = () => {
  handlers = {};
  const capture =
    (method: string) =>
    (routePath: string, ...cbs: Handler[]) => {
      handlers[`${method}:${routePath}`] = cbs.at(-1)!;
    };
  const app = { get: capture('get'), post: capture('post') } as unknown as Express;
  registerWorkspaceTerminalRoutes(app, {
    mcpClusterServices: [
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
    PORT: 3777,
    apiKey: 'k',
  });
};

const postTerminal = async (command: string | undefined) => {
  const res = makeRes();
  await handlers['post:/api/workspace/terminal']({ body: { command } } as unknown as Request, res);
  return res;
};

beforeEach(() => {
  temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-terminal-regression-'));
  outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-terminal-outside-'));
  vi.spyOn(process, 'cwd').mockReturnValue(temp);
  cp.execFile.mockReset();
  cp.spawn.mockReset();
  registerRoutes();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  fs.rmSync(temp, { recursive: true, force: true });
  fs.rmSync(outsideDir, { recursive: true, force: true });
});

describe('POST /api/workspace/terminal — sandbox contract', () => {
  it('empty command → 400 + exitCode 1', async () => {
    const res = makeRes();
    await handlers['post:/api/workspace/terminal']({ body: {} } as unknown as Request, res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ exitCode: 1 }));
  });

  it('help → exitCode 0 + গাইড টেক্সট', async () => {
    const res = await postTerminal('  help  ');
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ exitCode: 0, stdout: expect.stringContaining('Interactive Shell') })
    );
  });

  it('pwd → স্পাইড করা temp cwd', async () => {
    const res = await postTerminal('pwd');
    expect(res.json).toHaveBeenCalledWith({ exitCode: 0, stdout: temp });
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
      expect(res.json).toHaveBeenCalledWith(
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
    expect(res.json).toHaveBeenCalledWith({ exitCode: 0, stdout: temp });
    expect(fs.existsSync(path.join(temp, 'redirect-out.txt'))).toBe(false);
  });

  it('echo নিরীহ — ব্যাকটিক সাবস্টিটিউশন কখনো এক্সিকিউট হয় না', async () => {
    const res = await postTerminal('echo `id`');
    expect(res.json).toHaveBeenCalledWith({ exitCode: 0, stdout: '`id`' });
  });

  it('cat-ব্রাঞ্চ শুধু args[0] নেয় — && স্মাগলিং কোনো এক্সিকিউশন দেয় না', async () => {
    const res = await postTerminal('cat x && y');
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ exitCode: 1, stderr: expect.stringContaining('No such file') })
    );
  });

  it('অনুমোদিত-তালিকার বাইরের কমান্ড → ব্লক, allowlist ছাড়া কিছু চলবে না', async () => {
    const res = await postTerminal('openssl version');
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ exitCode: 126 }));
    expect(cp.execFile).not.toHaveBeenCalled();
  });

  describe('cat — workspace sandbox guards (রিয়েল isProtectedWorkspaceFile)', () => {
    it('.env ফাইল → সিকিউরিটি গার্ড ডিনাই (exitCode 1)', async () => {
      const res = await postTerminal('cat .env.local');
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ exitCode: 1, stderr: expect.stringContaining('Security guard') })
      );
    });

    it('workspace-রুটের বাইরে (../) → ডিনাই', async () => {
      const res = await postTerminal('cat ../escape.txt');
      expect(res.json).toHaveBeenCalledWith(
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
      expect(escaped.json).toHaveBeenCalledWith(
        expect.objectContaining({
          exitCode: 1,
          stderr: expect.stringContaining('symlink escape outside workspace denied'),
        })
      );

      fs.writeFileSync(path.join(temp, '.env'), 'API_KEY=123');
      fs.symlinkSync(path.join(temp, '.env'), path.join(temp, 'innocent.txt'));

      const envAlias = await postTerminal('cat innocent.txt');
      expect(envAlias.json).toHaveBeenCalledWith(
        expect.objectContaining({
          exitCode: 1,
          stderr: expect.stringContaining('protected environment or credential'),
        })
      );
    });

    it('অনুপস্থিত ফাইল → cat: No such file', async () => {
      const res = await postTerminal('cat missing.txt');
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ exitCode: 1, stderr: expect.stringContaining('No such file') })
      );
    });

    it('বৈধ ফাইল → কনটেন্ট ফেরত; >6000 বাইটে ট্রাঙ্কেশন মার্কার', async () => {
      fs.writeFileSync(path.join(temp, 'ok.txt'), 'hello-workspace');
      const first = await postTerminal('cat ok.txt');
      expect(first.json).toHaveBeenCalledWith({ exitCode: 0, stdout: 'hello-workspace' });

      fs.writeFileSync(path.join(temp, 'big.txt'), 'x'.repeat(6100));
      const big = await postTerminal('cat big.txt');
      expect(big.json).toHaveBeenCalledWith(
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
    expect(res.json).toHaveBeenCalledWith({ exitCode: 0, stdout: 'src\npackage.json\n' });

    const badFlag = await postTerminal('ls --color=always');
    expect(badFlag.json).toHaveBeenCalledWith(
      expect.objectContaining({
        exitCode: 126,
        stderr: expect.stringContaining('Unsupported ls flag'),
      })
    );

    const escaped = await postTerminal('ls ../');
    expect(escaped.json).toHaveBeenCalledWith(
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

  it('execFile ব্যর্থ → exitCode 1 + stderr বার্তা', async () => {
    cp.execFile.mockImplementation(
      (_bin: unknown, _args: unknown, _opts: unknown, cb: (e: Error) => void) =>
        cb(new Error('boom'))
    );
    const res = await postTerminal('git branch');
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ exitCode: 1, stderr: 'boom' }));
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

    const res = makeRes();
    await handlers['get:/api/workspace/files']({} as unknown as Request, res);
    const payload = (res.json as ReturnType<typeof vi.fn>).mock.calls[0][0] as { files: string[] };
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
    const res = makeRes();
    await handlers['get:/api/workspace/file']({ query: {} } as unknown as Request, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it('.env টার্গেট → 403 সিকিউরিটি গার্ড', async () => {
    const res = makeRes();
    await handlers['get:/api/workspace/file'](
      { query: { path: '.env' } } as unknown as Request,
      res
    );
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it('অনুপস্থিত ফাইল → 404', async () => {
    const res = makeRes();
    await handlers['get:/api/workspace/file'](
      { query: { path: 'nope.ts' } } as unknown as Request,
      res
    );
    expect(res.status).toHaveBeenCalledWith(404);
  });

  it('বৈধ ফাইল → lang + কনটেন্ট; বাইরের পাথ ও symlink escape → 403', async () => {
    fs.writeFileSync(path.join(temp, 'widget.tsx'), 'export const A = 1;');
    const res = makeRes();
    await handlers['get:/api/workspace/file'](
      { query: { path: 'widget.tsx' } } as unknown as Request,
      res
    );
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'widget.tsx', lang: 'tsx', content: 'export const A = 1;' })
    );

    const traversal = makeRes();
    await handlers['get:/api/workspace/file'](
      { query: { path: '../outside.ts' } } as unknown as Request,
      traversal
    );
    expect(traversal.status).toHaveBeenCalledWith(403);

    const outsideFile = path.join(outsideDir, 'leak.ts');
    fs.writeFileSync(outsideFile, 'export const SECRET = true;');
    fs.symlinkSync(outsideFile, path.join(temp, 'link-out.ts'));

    const symlinkEscape = makeRes();
    await handlers['get:/api/workspace/file'](
      { query: { path: 'link-out.ts' } } as unknown as Request,
      symlinkEscape
    );
    expect(symlinkEscape.status).toHaveBeenCalledWith(403);
    expect(symlinkEscape.json).toHaveBeenCalledWith(
      expect.objectContaining({ error: expect.stringContaining('symlink escape') })
    );
  });
});

describe('POST /api/workspace/project-run — fail-closed sandbox runner', () => {
  it('ডিফল্ট (env flag নেই) → 403 নিরাপত্তা বিচ্ছিন্নতা', async () => {
    const res = makeRes();
    await handlers['post:/api/workspace/project-run'](
      { body: { runtime: 'node' } } as unknown as Request,
      res
    );
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ error: expect.stringContaining('disabled') })
    );
  });

  it('flag চালু কিন্তু নন-অ্যাডমিন → 403', async () => {
    vi.stubEnv('ALLOW_UNSANDBOXED_PROJECT_RUN', 'true');
    const res = makeRes();
    await handlers['post:/api/workspace/project-run'](
      {
        body: { runtime: 'node' },
        authIdentity: { email: 'a@b.test', isAdmin: false, tier: 'pro' },
      } as unknown as Request,
      res
    );
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it('অ্যাডমিন + অবৈধ runtime → 400', async () => {
    vi.stubEnv('ALLOW_UNSANDBOXED_PROJECT_RUN', 'true');
    const res = makeRes();
    await handlers['post:/api/workspace/project-run'](
      {
        body: { runtime: 'bash' },
        authIdentity: { email: 'a@b.test', isAdmin: true, tier: 'pro' },
      } as unknown as Request,
      res
    );
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it('অ্যাডমিন + node প্রজেক্ট → ফাইলসিস্টেমে না লিখে stdin-পাইপে রান; stdout ফেরত', async () => {
    vi.stubEnv('ALLOW_UNSANDBOXED_PROJECT_RUN', 'true');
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

    const res = makeRes();
    await handlers['post:/api/workspace/project-run'](
      {
        body: {
          runtime: 'node',
          entryFile: 'main.js',
          files: [{ path: 'main.js', content: 'console.log(1)' }],
        },
        authIdentity: { email: 'a@b.test', isAdmin: true, tier: 'pro' },
      } as unknown as Request,
      res
    );

    expect(pipedSource).toBe('console.log(1)');
    expect(res.json).toHaveBeenCalledWith(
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
