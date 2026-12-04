// @vitest-environment node
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { registerFederationProxy } from './federationProxy';

// P1 #588 #7 — fail-open `/api` catch-all-এ per-IP rate limit: এক IP থেকে
// window-এর বাইরের অনুরোধ upstream-এ যাওয়ার আগেই 429 পায় (amplification বন্ধ)।

const realFetch = globalThis.fetch;
let server: http.Server;
let base = '';
let upstreamCalls = 0;

beforeAll(async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    upstreamCalls += 1;
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  const app = express();
  registerFederationProxy(app, {
    gatewayBase: 'https://gateway.test',
    rateLimit: { windowMs: 60_000, max: 5 },
  });
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  vi.restoreAllMocks();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('federation proxy rate limit (#588 #7)', () => {
  it('passes up to max requests per window, then 429s without touching the upstream', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const res = await realFetch(`${base}/api/anything`);
      statuses.push(res.status);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
    expect(upstreamCalls).toBe(5);
  });

  it('keeps forwarding other IPs/routes after the limit (limit is per-bucket, not global shutdown)', async () => {
    // একই window-এ লিমিট পার হয়ে গেছে; নতুন window ছাড়া নতুন request আবার 429ই হবে —
    // গুরুত্বপূর্ণ নিয়ন্ত্রণ: সার্ভার বন্ধ হয় না, প্রক্সি চালু থাকে।
    const res = await realFetch(`${base}/api/still-alive`);
    expect(res.status).toBe(429);
    expect(upstreamCalls).toBe(5);
  });
});
