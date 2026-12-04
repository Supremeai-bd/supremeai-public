// @vitest-environment node
/**
 * Workspace Browser Proxy (#633) — method/URL/SSRF guards + proxied fetch path।
 * `resolveAndCheckProxyTarget` আসল (shared/serverSecurity) — শুধু safeFetch mock।
 */
import express from 'express';
import http from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import {
  registerWorkspaceBrowserProxyRoutes,
  type WorkspaceBrowserProxyContext,
} from './browserProxy';

async function withServer(
  ctx: WorkspaceBrowserProxyContext,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const app = express();
  app.use(express.json());
  registerWorkspaceBrowserProxyRoutes(app, ctx);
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

const jsonCtx = (): WorkspaceBrowserProxyContext => ({
  PORT: 4601,
  safeFetchWithRedirectCheck: vi.fn(
    async () =>
      new Response(JSON.stringify({ ok: true, via: 'mock' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
  ),
});

describe('workspace browser-proxy routes', () => {
  it('rejects non-GET/POST methods with 405', async () => {
    await withServer(jsonCtx(), async (base) => {
      const res = await fetch(`${base}/api/workspace/browser-proxy?url=https://example.test`, {
        method: 'DELETE',
      });
      expect(res.status).toBe(405);
    });
  });

  it('requires a URL (400) and rejects unparseable URLs (400)', async () => {
    await withServer(jsonCtx(), async (base) => {
      const missing = await fetch(`${base}/api/workspace/browser-proxy`);
      expect(missing.status).toBe(400);
      const body = (await missing.json()) as { error: string };
      expect(body.error).toMatch(/URL query parameter is required/i);

      // `http://[` — WHATWG URL constructor এটা reject করে (host অসম্পূর্ণ)
      const bad = await fetch(`${base}/api/workspace/browser-proxy?url=${encodeURIComponent('http://[')}`);
      expect(bad.status).toBe(400);
      const badBody = (await bad.json()) as { error: string };
      expect(badBody.error).toMatch(/invalid url/i);
    });
  });

  it('blocks SSRF targets via real resolveAndCheckProxyTarget (403)', async () => {
    const ctx = jsonCtx();
    await withServer(ctx, async (base) => {
      // loopback absolute
      const loopback = await fetch(
        `${base}/api/workspace/browser-proxy?url=${encodeURIComponent('http://127.0.0.1:54321/admin')}`
      );
      expect(loopback.status).toBe(403);
      const lbBody = (await loopback.json()) as { error: string };
      expect(lbBody.error).toMatch(/restricted|private network/i);

      // link-local metadata (cloud SSRF classic)
      const metadata = await fetch(
        `${base}/api/workspace/browser-proxy?url=${encodeURIComponent('http://169.254.169.254/latest/meta-data/')}`
      );
      expect(metadata.status).toBe(403);

      // কোনোটাই upstream fetch-এ যায়নি
      expect(ctx.safeFetchWithRedirectCheck).not.toHaveBeenCalled();
    });
  });

  it('proxies a local-relative URL through ctx.safeFetch (200)', async () => {
    const ctx = jsonCtx();
    await withServer(ctx, async (base) => {
      const res = await fetch(
        `${base}/api/workspace/browser-proxy?url=${encodeURIComponent('/api/health')}`
      );
      expect(res.status).toBe(200);
      expect(ctx.safeFetchWithRedirectCheck).toHaveBeenCalledTimes(1);
      const call = (ctx.safeFetchWithRedirectCheck as ReturnType<typeof vi.fn>).mock
        .calls[0] as [URL, RequestInit | undefined, boolean | undefined];
      expect(String(call[0])).toBe('http://127.0.0.1:4601/api/health');
      expect(call[2]).toBe(true); // isLocalRelative
      // upstream JSON সাধারণত JSON-viewer HTML-এ প্যাক হয় (GET, non-rpc) —
      // তাই body নয়, অন্তর্নিহিত payload খুঁজি।
      const text = await res.text();
      expect(text).toContain('mock');
    });
  });

  it('POST body url wins over query and forwards method', async () => {
    const ctx = jsonCtx();
    await withServer(ctx, async (base) => {
      const res = await fetch(`${base}/api/workspace/browser-proxy?url=/ignored`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: '/real-target', method: 'GET' }),
      });
      expect(res.status).toBe(200);
      const call = (ctx.safeFetchWithRedirectCheck as ReturnType<typeof vi.fn>).mock
        .calls[0] as [URL, RequestInit | undefined, boolean | undefined];
      expect(String(call[0])).toBe('http://127.0.0.1:4601/real-target');
      expect((call[1] as RequestInit).method).toBe('GET');
    });
  });
});
