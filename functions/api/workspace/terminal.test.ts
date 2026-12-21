import { describe, expect, it } from 'vitest';
import { onRequest } from './terminal';

describe('Edge terminal handler (coverage: catch path)', () => {
  it('falls back to an empty command when the JSON body is unparseable (400)', async () => {
    const res = await onRequest({
      request: new Request('https://supremeai-studio.pages.dev/api/workspace/terminal', {
        method: 'POST',
        headers: { Authorization: 'Bearer test-key' },
        body: '{broken-json',
      }),
    } as never);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string; exitCode: number };
    expect(body.error).toBe('Command cannot be empty.');
    expect(body.exitCode).toBe(1);
  });

  it('answers help with the edge shell banner (valid JSON path)', async () => {
    const res = await onRequest({
      request: new Request('https://supremeai-studio.pages.dev/api/workspace/terminal', {
        method: 'POST',
        headers: { Authorization: 'Bearer test-key', 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: 'help' }),
      }),
      env: {},
    } as never);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { exitCode: number; stdout: string };
    expect(body.exitCode).toBe(0);
    expect(body.stdout).toContain('Cloudflare Edge Shell');
  });
});
