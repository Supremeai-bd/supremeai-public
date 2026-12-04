// @vitest-environment node
/**
 * server.ts boot smoke (#633) — root entry (`npm start`) আসলে উঠে দাঁড়ায় কিনা।
 *
 * কেন subprocess: `startServer()` import-time-এ চলে ও `listen` করে —
 * in-process import করলে vitest worker-এ permanent server বসে যায়।
 * NODE_ENV=production দিলে mountFrontend static/404 দেয় (vite dev spawn হয় না)।
 */
import { describe, expect, it } from 'vitest';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function waitForHealth(
  child: ChildProcessWithoutNullStreams,
  port: number,
  deadlineMs: number
): Promise<Response | null> {
  const started = Date.now();
  return (async () => {
    while (Date.now() - started < deadlineMs) {
      if (child.exitCode !== null) return null;
      try {
        return await fetch(`http://127.0.0.1:${port}/api/health`);
      } catch {
        await new Promise((r) => setTimeout(r, 400));
      }
    }
    return null;
  })();
}

describe('server.ts boot (root entry)', () => {
  it('spawns, serves GET /api/health 200, and exits on SIGTERM', async () => {
    const port = 32000 + ((process.pid * 7 + Date.now()) % 20000);
    const tsx = path.join(repoRoot, 'node_modules', '.bin', 'tsx');
    const child = spawn(tsx, [path.join(repoRoot, 'server.ts')], {
      cwd: repoRoot,
      env: {
        ...process.env,
        PORT: String(port),
        NODE_ENV: 'production',
        // ইচ্ছাকৃতভাবে সব secret ছাড়া: boot-এর জন্য default যথেষ্ট হওয়া উচিত।
        GEMINI_API_KEY: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let output = '';
    child.stdout.on('data', (d: Buffer) => {
      output += d.toString();
    });
    child.stderr.on('data', (d: Buffer) => {
      output += d.toString();
    });

    // সাক্সেস ও assert-failure — উভয় ক্ষেত্রেই child terminate হবে; তাই
    // try/catch + sequential shutdown (finally-এ throw নয় — eslint no-unsafe-finally)।
    let assertionError: unknown = null;
    try {
      const res = await waitForHealth(child, port, 75_000);
      expect(
        child.exitCode,
        `server exited before health (code=${child.exitCode})\n--- output ---\n${output}`
      ).toBeNull();
      expect(res, `no health response in time\n--- output ---\n${output}`).not.toBeNull();
      expect(res!.status, `health body/output:\n${output}`).toBe(200);
      const body = (await res!.json()) as Record<string, unknown>;
      expect(body.status).toBe('healthy');
      expect(body.app).toBe('SupremeAI Studio');
      expect(String(body.version)).toMatch(/^v\d+/);
    } catch (err) {
      assertionError = err;
    }

    const exited = new Promise<number | null>((resolve) => {
      if (child.exitCode !== null) {
        resolve(child.exitCode);
        return;
      }
      child.once('exit', (code) => resolve(code));
    });
    child.kill('SIGTERM');
    const exitCode = await Promise.race([
      exited,
      new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), 15_000)),
    ]);
    if (exitCode === 'timeout') {
      child.kill('SIGKILL');
      if (assertionError) throw assertionError;
      expect.fail(`SIGTERM graceful exit timeout\n--- output ---\n${output}`);
    }
    if (assertionError) throw assertionError;
    // graceful shutdown hook (server.ts) → exit 0
    expect(exitCode, `unexpected exit code\n--- output ---\n${output}`).toBe(0);
  }, 95_000);
});
