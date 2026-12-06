// @vitest-environment node
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerMediaRoutes } from './media';
import { mountApiOnExpress } from '../../api/node';

describe('src/server/routes/media — WAF, maintenance mode & payload validation', () => {
  let blocked = false;
  let maintenanceMode = false;
  let srv: http.Server;
  let url = '';

  beforeAll(async () => {
    const app = express();
    // বাংলা মন্তব্য: transcribe ও intent এখন unified Hono route — server.ts-এর মতোই
    // express.json()-এর আগে mount (WAF ও maintenance একই closure দিয়ে)।
    mountApiOnExpress(app, {
      isBlocked: () => blocked,
      getPlatformConfig: () => ({ maintenanceMode, maintenanceMessage: 'Scheduled upgrade' }),
    });
    app.use(express.json());
    registerMediaRoutes(app, {
      isIpBlocked: () => blocked,
      get platformConfig() {
        return { maintenanceMode, maintenanceMessage: 'Scheduled upgrade' };
      },
    });
    srv = http.createServer(app);
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((r) => srv.close(() => r()));
  });

  beforeEach(() => {
    blocked = false;
    maintenanceMode = false;
    vi.unstubAllEnvs();
    vi.stubEnv('GEMINI_API_KEY', '');
    vi.stubEnv('GROQ_API_KEY', '');
    vi.stubEnv('OPENAI_API_KEY', '');
    // বাংলা মন্তব্য: intent-এর core gateway tier বন্ধ পোর্টে — দ্রুত ব্যর্থ হয়ে heuristic
    vi.stubEnv('SUPREMEAI_CORE_URL', 'http://127.0.0.1:9');
    vi.stubEnv('SUPREMEAI_API_KEY', 'test-unified-key');
  });

  it('rejects WAF-blocked requests (403) and honors maintenanceMode (503) across all 3 endpoints', async () => {
    blocked = true;
    for (const ep of ['/api/transcribe', '/api/avatar/analyze-face', '/api/intent/analyze']) {
      expect((await fetch(`${url}${ep}`, { method: 'POST' })).status).toBe(403);
    }

    blocked = false;
    maintenanceMode = true;
    for (const ep of ['/api/transcribe', '/api/avatar/analyze-face', '/api/intent/analyze']) {
      const r = await fetch(`${url}${ep}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'hi', audioData: 'abc', imageData: 'abc' }),
      });
      expect(r.status).toBe(503);
    }
  });

  it('validates empty transcribe audio (400), missing STT keys (503), face MIME/empty data URL (400), and intent heuristic fallback', async () => {
    expect(
      (
        await fetch(`${url}/api/transcribe`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ audioData: '   ' }),
        })
      ).status
    ).toBe(400);

    expect(
      (
        await fetch(`${url}/api/transcribe`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ audioData: 'AAAA' }),
        })
      ).status
    ).toBe(503);

    // Whitespace / empty data URL / non-image MIME rejected on analyze-face.
    for (const payload of [
      { imageData: '   ', mimeType: 'image/jpeg' },
      { imageData: 'data:image/jpeg;base64,', mimeType: 'image/jpeg' },
      { imageData: 'AAAA', mimeType: 'text/html' },
    ]) {
      const r = await fetch(`${url}/api/avatar/analyze-face`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      expect(r.status).toBe(400);
    }

    // Valid face payload without GEMINI_API_KEY gracefully falls back.
    const faceFallback = (await (
      await fetch(`${url}/api/avatar/analyze-face`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageData: 'AAAA', mimeType: 'image/png' }),
      })
    ).json()) as { fallback: boolean; faceFound: boolean };
    expect(faceFallback).toEqual({ fallback: true, faceFound: false });

    // Intent endpoint rejects blank prompt and tolerates null entries inside recentTurns.
    expect(
      (
        await fetch(`${url}/api/intent/analyze`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: '  ' }),
        })
      ).status
    ).toBe(400);

    const intent = (await (
      await fetch(`${url}/api/intent/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: 'hello',
          recentTurns: [null, 'bad', { role: 'user', content: 'hi' }],
        }),
      })
    ).json()) as { source: string };
    expect(intent.source).toBe('heuristic');
  });
});
