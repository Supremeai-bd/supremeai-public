// @vitest-environment node
// à¦¬à¦¾à¦‚à¦²à¦¾ à¦®à¦¨à§à¦¤à¦¬à§à¦¯ (#2093): mcpTowerRoutes à¦—à§à¦°à§à¦ªà§‡à¦° à¦ªà§à¦°à¦¥à¦® à¦Ÿà§‡à¦¸à§à¦Ÿ à¦«à¦¾à¦‡à¦² â€”
// (à§§) /probe à¦…à§à¦¯à¦¾à¦¡à¦®à¦¿à¦¨-à¦—à¦¾à¦°à§à¦¡ (reboot-à¦à¦° à¦¸à¦¾à¦¥à§‡ à¦ªà§à¦¯à¦¾à¦°à¦¿à¦Ÿà¦¿), (à§¨) /stream à¦¶à§‡à¦¯à¦¼à¦¾à¦°à§à¦¡ à¦¸à¦¿à¦™à§à¦—à¦²-à¦Ÿà¦¿à¦•à¦¾à¦°
// (à¦ªà§à¦°à¦¤à¦¿-à¦•à¦¾à¦¨à§‡à¦•à¦¶à¦¨ à¦ªà§à¦°à§‹à¦¬-à¦…à§à¦¯à¦¾à¦®à¦ªà§à¦²à¦¿à¦«à¦¿à¦•à§‡à¦¶à¦¨ à¦¬à¦¨à§à¦§ â€” N à¦•à¦¾à¦¨à§‡à¦•à¦¶à¦¨à§‡à¦“ à¦†à¦ªà¦¸à§à¦Ÿà§à¦°à¦¿à¦® à¦ªà§à¦°à§‹à¦¬ à¦§à§à¦°à§à¦¬à¦•)à¥¤
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express, { type Request } from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerMcpTowerRoutes } from './mcpTowerRoutes';
import { getLiveMcpTowerServices } from '../mcpHealthCollector';

vi.mock('../mcpHealthCollector', () => ({
  getLiveMcpTowerServices: vi.fn(async () => [{ id: 'svc-1', status: 'healthy', latencyMs: 12 }]),
}));

const probeMock = vi.mocked(getLiveMcpTowerServices);

describe('src/server/routes/mcpTowerRoutes â€” probe admin guard & shared SSE ticker (#2093)', () => {
  let server: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    registerMcpTowerRoutes(app, {
      mcpClusterServices: [],
      resolveAuditActor: () => 'test-agent',
      recordAudit: () => undefined,
      verifyAdminAuthorization: async (req: Request) => {
        if (req.header('x-test-admin') === 'yes') return { ok: true, email: 'admin@test.local' };
        return { ok: false, status: 403, error: 'Admin authorization required.' };
      },
    });
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    probeMock.mockClear();
  });

  it('probe rejects unauthenticated callers before any upstream sweep (parity with /reboot)', async () => {
    const res = await fetch(`${baseUrl}/api/mcp-tower/probe`, { method: 'POST' });
    expect(res.status).toBe(403);
    // à¦¬à¦¾à¦‚à¦²à¦¾ à¦®à¦¨à§à¦¤à¦¬à§à¦¯: à¦—à¦¾à¦°à§à¦¡ à¦¬à§à¦¯à¦°à§à¦¥ à¦¹à¦²à§‡ à¦†à¦ªà¦¸à§à¦Ÿà§à¦°à¦¿à¦® à¦«à§‹à¦°à§à¦¸-à¦¸à§‹à¦¯à¦¼à§‡à¦ª à¦†à¦¦à§Œ à¦šà¦²à¦¬à§‡ à¦¨à¦¾à¥¤
    expect(probeMock).not.toHaveBeenCalled();
  });

  it('probe serves the live sweep to authorized admins', async () => {
    const res = await fetch(`${baseUrl}/api/mcp-tower/probe`, {
      method: 'POST',
      headers: { 'x-test-admin': 'yes' },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean; services: Array<{ id: string }> };
    expect(body.success).toBe(true);
    expect(body.services[0]?.id).toBe('svc-1');
    expect(probeMock).toHaveBeenCalledTimes(1);
  });

  it('stream shares ONE upstream probe across multiple SSE subscribers (no per-connection amplification)', async () => {
    // à¦¬à¦¾à¦‚à¦²à¦¾ à¦®à¦¨à§à¦¤à¦¬à§à¦¯: à§¨à¦Ÿà¦¿ à¦…à§à¦¯à¦¾à¦¨à¦¿à¦®à¦¾à¦¸ à¦•à¦¾à¦¨à§‡à¦•à¦¶à¦¨ â€” init à§¨à¦Ÿà¦¿ (à¦ªà§à¦°à¦¤à¦¿-à¦¸à¦¾à¦¬à¦¸à§à¦•à§à¦°à¦¾à¦‡à¦¬à¦¾à¦°, à¦•à§à¦¯à¦¾à¦¶-à¦¸à¦®à§à¦®à¦¤),
    // à¦•à¦¿à¦¨à§à¦¤à§ à§¬ à¦¸à§‡à¦•à§‡à¦¨à§à¦¡à§‡à¦° à¦¶à§‡à¦¯à¦¼à¦¾à¦°à§à¦¡ à¦Ÿà¦¿à¦• à¦®à¦¾à¦¤à§à¦° à§§à¦Ÿà¦¿ à¦†à¦ªà¦¸à§à¦Ÿà§à¦°à¦¿à¦® à¦ªà§à¦°à§‹à¦¬ à¦•à¦°à¦¬à§‡ (à¦†à¦—à§‡à¦° à¦†à¦šà¦°à¦£à§‡ à¦¹à¦¤à§‹ à§¨à¦Ÿà¦¿)à¥¤
    const acA = new AbortController();
    const acB = new AbortController();
    const resA = await fetch(`${baseUrl}/api/mcp-tower/stream`, { signal: acA.signal });
    const resB = await fetch(`${baseUrl}/api/mcp-tower/stream`, { signal: acB.signal });
    const readerA = resA.body!.getReader();
    const readerB = resB.body!.getReader();

    let textA = '';
    let textB = '';
    const consume = async (
      reader: ReadableStreamDefaultReader<Uint8Array>,
      sink: (chunkText: string) => void
    ) => {
      const chunk = await reader.read();
      if (!chunk.done) sink(new TextDecoder().decode(chunk.value));
    };
    // à¦¬à¦¾à¦‚à¦²à¦¾ à¦®à¦¨à§à¦¤à¦¬à§à¦¯: à¦ªà§à¦°à¦¤à¦¿ à¦•à¦¾à¦¨à§‡à¦•à¦¶à¦¨à§‡à¦° à¦¨à¦¿à¦œà¦¸à§à¦¬ init à¦Ÿà¦¿à¦• à¦ªà¦¾à¦“à¦¯à¦¼à¦¾ à¦¯à¦¾à¦šà¦¾à¦‡à¥¤
    await consume(readerA, (t) => (textA += t));
    await consume(readerB, (t) => (textB += t));
    expect(textA).toContain('"type":"init"');
    expect(textB).toContain('"type":"init"');
    expect(probeMock).toHaveBeenCalledTimes(2);

    // à¦¬à¦¾à¦‚à¦²à¦¾ à¦®à¦¨à§à¦¤à¦¬à§à¦¯: à§¬-à¦¸à§‡à¦•à§‡à¦¨à§à¦¡ à¦¶à§‡à¦¯à¦¼à¦¾à¦°à§à¦¡ à¦Ÿà¦¿à¦• à¦…à¦¬à¦§à¦¿ à¦…à¦ªà§‡à¦•à§à¦·à¦¾ â†’ à¦¦à§à¦œà¦¨à§‡à¦‡ à¦à¦•à¦‡ live_tick à¦ªà¦¾à¦¬à§‡à¥¤
    await new Promise((resolve) => setTimeout(resolve, 7200));
    let textATick = '';
    for (;;) {
      const chunk = await readerA.read();
      if (chunk.done) break;
      textATick += new TextDecoder().decode(chunk.value);
      if (textATick.includes('"type":"live_tick"')) break;
    }
    let textBTick = '';
    for (;;) {
      const chunk = await readerB.read();
      if (chunk.done) break;
      textBTick += new TextDecoder().decode(chunk.value);
      if (textBTick.includes('"type":"live_tick"')) break;
    }
    expect(textATick).toContain('"type":"live_tick"');
    expect(textBTick).toContain('"type":"live_tick"');
    // à¦¬à¦¾à¦‚à¦²à¦¾ à¦®à¦¨à§à¦¤à¦¬à§à¦¯: à¦•à¦¾à¦ à¦¾à¦®à§‹à¦—à¦¤ à¦ªà§à¦°à¦®à¦¾à¦£ â€” à§¨ init + à§§ à¦¶à§‡à¦¯à¦¼à¦¾à¦°à§à¦¡ à¦Ÿà¦¿à¦• = à§© à¦†à¦ªà¦¸à§à¦Ÿà§à¦°à¦¿à¦® à¦ªà§à¦°à§‹à¦¬ à¦®à¦¾à¦¤à§à¦°à¥¤
    expect(probeMock).toHaveBeenCalledTimes(3);

    acA.abort();
    acB.abort();
  }, 20000);

  it('stream ticker stops completely once every subscriber disconnects', async () => {
    // à¦¬à¦¾à¦‚à¦²à¦¾ à¦®à¦¨à§à¦¤à¦¬à§à¦¯: à¦¸à§à¦¬à¦¯à¦¼à¦‚à¦¸à¦®à§à¦ªà§‚à¦°à§à¦£ à¦ªà§à¦°à¦®à¦¾à¦£ â€” à¦à¦•à¦®à¦¾à¦¤à§à¦° à¦¸à¦¾à¦¬à¦¸à§à¦•à§à¦°à¦¾à¦‡à¦¬à¦¾à¦° à¦–à§à¦²à§‡ à¦¤à§Žà¦•à§à¦·à¦£à¦¾à§Ž à¦¬à¦¨à§à¦§ à¦•à¦°à¦¾ à¦¹à¦²à§‹;
    // à¦Ÿà¦¿à¦•à¦¾à¦° à¦¬à¦¾à¦à¦šà¦¿à¦¯à¦¼à§‡ à¦¥à¦¾à¦•à¦²à§‡ à§­+ à¦¸à§‡à¦•à§‡à¦¨à§à¦¡à§‡ live_tick-à¦ªà§à¦°à§‹à¦¬ à¦¯à§‹à¦— à¦¹à¦¯à¦¼à§‡ à¦•à¦¾à¦‰à¦¨à§à¦Ÿ à§¨ à¦¹à¦¤à§‹à¥¤
    const ac = new AbortController();
    await fetch(`${baseUrl}/api/mcp-tower/stream`, { signal: ac.signal });
    ac.abort();
    await new Promise((resolve) => setTimeout(resolve, 7200));
    expect(probeMock).toHaveBeenCalledTimes(1);
  }, 20000);
});
