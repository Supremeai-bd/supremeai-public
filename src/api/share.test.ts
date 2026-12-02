// @vitest-environment node
// বাংলা মন্তব্য: W3 hard-cut — `/api/share/*` এখন Hono, Express ও Cloudflare Pages থেকে সরাসরি প্রাইভেট এজ গেটওয়েতে রিলে হয়।
import express from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiApp } from './app';
import { mountApiOnExpress } from './node';
import { onRequest as shareEdge } from '../../functions/api/share/[[path]]';
import { onRequest as artifactEdge } from '../../functions/api/share/artifact';

const ORIGIN = 'https://supremeai-studio.pages.dev';
const GW_ENV = { SUPREMEAI_EDGE_GATEWAY_URL: 'https://gw.example.workers.dev' };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('একীভূত share routes (W3 Edge Gateway Relay)', () => {
  it('fails closed with 503 when SUPREMEAI_EDGE_GATEWAY_URL is unset across Hono and Pages adapters', async () => {
    const app = createApiApp();
    const res1 = await app.request(
      `${ORIGIN}/api/share/generate`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
      {}
    );
    expect(res1.status).toBe(503);

    const res2 = await shareEdge({
      request: new Request(`${ORIGIN}/api/share/tok_1`),
      env: {},
    });
    expect(res2.status).toBe(503);

    const res3 = await artifactEdge({
      request: new Request(`${ORIGIN}/api/share/artifact`, { method: 'POST', body: '{}' }),
      env: {},
    });
    expect(res3.status).toBe(503);
  });

  it('relays /api/share/generate, /api/share/:id, and /api/share/artifact verbatim to supremeai-core-edge', async () => {
    const mockGateway = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      expect(url.origin).toBe('https://gw.example.workers.dev');
      if (url.pathname === '/api/share/generate' && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            id: 'sh_1',
            share_url: `${ORIGIN}/?share=sh_1#chat`,
            mode: 'edge-stateless',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }
        );
      }
      if (url.pathname === '/api/share/sh_1') {
        return Response.json({ id: 'sh_1', title: 'আলাপ', status: 'ok' });
      }
      if (url.pathname === '/api/share/artifact') {
        return new Response(null, { status: 413 });
      }
      return new Response('not found', { status: 404 });
    });

    const app = createApiApp({ fetch: mockGateway as unknown as typeof fetch });
    const genRes = await app.request(
      `${ORIGIN}/api/share/generate`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'আলাপ', content: 'হ্যালো 🌏' }),
      },
      GW_ENV
    );
    expect(genRes.status).toBe(200);
    expect(genRes.headers.get('cache-control')).toBe('no-store');
    expect(await genRes.json()).toMatchObject({ id: 'sh_1', mode: 'edge-stateless' });

    const readRes = await app.request(`${ORIGIN}/api/share/sh_1`, {}, GW_ENV);
    expect(readRes.status).toBe(200);
    expect(await readRes.json()).toMatchObject({ id: 'sh_1', title: 'আলাপ' });

    const tooLarge = await app.request(
      `${ORIGIN}/api/share/artifact`,
      { method: 'POST', body: '{"html":"<h1>x</h1>"}' },
      GW_ENV
    );
    expect(tooLarge.status).toBe(413);
  });

  it('preserves Express mount parity and returns 502 on gateway socket failure', async () => {
    const brokenFetch: typeof fetch = vi.fn(async () => {
      throw new TypeError('socket hang up');
    }) as unknown as typeof fetch;

    const app = express();
    mountApiOnExpress(app, { env: GW_ENV, fetch: brokenFetch });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/share/sh_1`);
      expect(res.status).toBe(502);
      expect(await res.json()).toEqual({ error: 'Edge gateway unreachable.' });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
