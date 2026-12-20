import { describe, expect, it } from 'vitest';
import { onRequest } from './project-run';

describe('Edge project-run (Node: no-op gate)', () => {
  it('returns supported:false with a Node-server stderr hint for a valid project', async () => {
    const res = await onRequest({
      request: new Request('https://supremeai-studio.pages.dev/api/workspace/project-run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          runtime: 'node',
          entryFile: 'main.js',
          files: [{ path: 'main.js', content: 'console.log(1)' }],
        }),
      }),
      env: {},
    } as never);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      supported: boolean;
      runtime: string;
      entryFile: string;
      stderr: string;
      runtimeEnv: string;
    };
    expect(body.supported).toBe(false);
    expect(body.runtime).toBe('node');
    expect(body.entryFile).toBe('main.js');
    expect(body.runtimeEnv).toBe('cloudflare-pages-edge');
    expect(body.stderr).toContain('Node.js Studio Server');
  });

  it('maps an unparseable body to the runtime validation 400 (catch path)', async () => {
    const res = await onRequest({
      request: new Request('https://supremeai-studio.pages.dev/api/workspace/project-run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{not-json',
      }),
      env: {},
    } as never);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('Supported runtime must be "python" or "node".');
  });
});
