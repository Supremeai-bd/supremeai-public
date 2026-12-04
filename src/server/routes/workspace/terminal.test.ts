// @vitest-environment node
/**
 * Workspace Terminal & Files routes (#633) — sandbox policy-র unit coverage।
 * Auth middleware server.ts-এ থাকে (contract) — এখানে ctx-only যাচাই।
 */
import express from 'express';
import http from 'node:http';
import { describe, expect, it } from 'vitest';
import {
  registerWorkspaceTerminalRoutes,
  type WorkspaceTerminalContext,
} from './terminal';

const ctx: WorkspaceTerminalContext = {
  mcpClusterServices: [
    {
      id: 'svc-1',
      name: 'demo',
      displayName: 'Demo',
      category: 'test',
      port: 4600,
      status: 'up',
      latencyMs: 12,
      cpuPercent: 3,
    },
  ],
  PORT: 4600,
  apiKey: '',
};

async function withServer(
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const app = express();
  app.use(express.json());
  registerWorkspaceTerminalRoutes(app, ctx);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const post = (base: string, command: string) =>
  fetch(`${base}/api/workspace/terminal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ command }),
  });

describe('workspace terminal routes', () => {
  it('rejects an empty command with 400', async () => {
    await withServer(async (base) => {
      const res = await post(base, '   ');
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string; exitCode: number };
      expect(body.error).toMatch(/cannot be empty/i);
      expect(body.exitCode).toBe(1);
    });
  });

  it('serves builtins: help, pwd, echo, health (ctx PORT)', async () => {
    await withServer(async (base) => {
      const help = (await (await post(base, 'help')).json()) as {
        exitCode: number;
        stdout: string;
      };
      expect(help.exitCode).toBe(0);
      expect(help.stdout).toContain('Available Commands:');

      const pwd = (await (await post(base, 'pwd')).json()) as {
        exitCode: number;
        stdout: string;
      };
      expect(pwd.exitCode).toBe(0);
      expect(pwd.stdout).toBe(process.cwd());

      const echo = (await (await post(base, 'echo hello world')).json()) as {
        exitCode: number;
        stdout: string;
      };
      expect(echo.stdout).toBe('hello world');

      const health = (await (await post(base, 'health')).json()) as {
        exitCode: number;
        stdout: string;
      };
      expect(health.exitCode).toBe(0);
      expect(health.stdout).toContain('"port": 4600');
      expect(health.stdout).toContain('"status": "healthy"');
    });
  });

  it('blocks metacharacters and non-allowlisted commands (exit 126)', async () => {
    await withServer(async (base) => {
      const inject = (await (
        await post(base, 'ls; rm -rf /')
      ).json()) as { exitCode: number; stderr: string };
      expect(inject.exitCode).toBe(126);
      expect(inject.stderr).toMatch(/blocked by workspace sandbox policy/i);

      const unknown = (await (
        await post(base, 'curl http://evil.test')
      ).json()) as { exitCode: number; stderr: string };
      expect(unknown.exitCode).toBe(126);
    });
  });

  it('refuses protected files in cat and reads a safe file', async () => {
    await withServer(async (base) => {
      const envCat = (await (
        await post(base, 'cat .env')
      ).json()) as { exitCode: number; stderr: string };
      expect(envCat.exitCode).toBe(1);
      expect(envCat.stderr).toMatch(/protected environment or credential files/i);

      const pkg = (await (
        await post(base, 'cat package.json')
      ).json()) as { exitCode: number; stdout: string };
      expect(pkg.exitCode).toBe(0);
      expect(pkg.stdout).toContain('"name"');
    });
  });

  it('lists workspace files without .env* or protected dirs', async () => {
    await withServer(async (base) => {
      const res = await fetch(`${base}/api/workspace/files`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { files: string[] };
      expect(Array.isArray(body.files)).toBe(true);
      // walk depth≤3 + cap 120 → কোনো নির্দিষ্ট ফাইল অনিশ্চিত; নিরাপত্তা গুণাগুণই যাচাই।
      expect(body.files.length).toBeGreaterThan(0);
      expect(body.files.length).toBeLessThanOrEqual(120);
      expect(body.files.every((f) => /\.(?:ts|tsx|js|jsx|json|css|html|md)$/.test(f))).toBe(true);
      expect(body.files.some((f) => f.split('/').pop()?.startsWith('.env'))).toBe(false);
      expect(body.files.some((f) => f.includes('node_modules'))).toBe(false);
      expect(body.files.some((f) => f.includes('/.git/'))).toBe(false);
    });
  });

  it('GET /file: 400 missing, 403 protected/outside, 404 missing, 200 safe', async () => {
    await withServer(async (base) => {
      expect((await fetch(`${base}/api/workspace/file`)).status).toBe(400);
      expect(
        (await fetch(`${base}/api/workspace/file?path=${encodeURIComponent('.env')}`)).status
      ).toBe(403);
      expect(
        (
          await fetch(
            `${base}/api/workspace/file?path=${encodeURIComponent('../../etc/passwd')}`
          )
        ).status
      ).toBe(403);
      expect(
        (await fetch(`${base}/api/workspace/file?path=no-such-file-xyz.ts`)).status
      ).toBe(404);

      const ok = await fetch(
        `${base}/api/workspace/file?path=${encodeURIComponent('package.json')}`
      );
      expect(ok.status).toBe(200);
      const body = (await ok.json()) as { path: string; lang: string; content: string };
      expect(body.path).toBe('package.json');
      expect(body.lang).toBe('json');
      expect(body.content).toContain('"name"');
    });
  });

  it('project-run is disabled by default (403, env gate off)', async () => {
    await withServer(async (base) => {
      const res = await fetch(`${base}/api/workspace/project-run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runtime: 'node', files: [{ path: 'a.js', content: '1' }] }),
      });
      expect(res.status).toBe(403);
      const body = (await res.json()) as { error: string };
      expect(body.error).toMatch(/disabled in this environment/i);
    });
  });
});
