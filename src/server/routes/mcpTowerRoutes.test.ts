// @vitest-environment node
// বাংলা মন্তব্য (#2093): mcpTowerRoutes গ্রুপের প্রথম টেস্ট ফাইল —
// (১) /probe অ্যাডমিন-গার্ড (reboot-এর সাথে প্যারিটি), (২) /stream শেয়ার্ড সিঙ্গল-টিকার
// (প্রতি-কানেকশন প্রোব-অ্যামপ্লিফিকেশন বন্ধ — N কানেকশনেও আপস্ট্রিম প্রোব ধ্রুবক)।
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

describe('src/server/routes/mcpTowerRoutes — probe admin guard & shared SSE ticker (#2093)', () => {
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
    // বাংলা মন্তব্য: গার্ড ব্যর্থ হলে আপস্ট্রিম ফোর্স-সোয়েপ আদৌ চলবে না।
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
    // বাংলা মন্তব্য: ২টি অ্যানিমাস কানেকশন — init ২টি (প্রতি-সাবস্ক্রাইবার, ক্যাশ-সম্মত),
    // কিন্তু ৬ সেকেন্ডের শেয়ার্ড টিক মাত্র ১টি আপস্ট্রিম প্রোব করবে (আগের আচরণে হতো ২টি)।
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
    // বাংলা মন্তব্য: প্রতি কানেকশনের নিজস্ব init টিক পাওয়া যাচাই।
    await consume(readerA, (t) => (textA += t));
    await consume(readerB, (t) => (textB += t));
    expect(textA).toContain('"type":"init"');
    expect(textB).toContain('"type":"init"');
    expect(probeMock).toHaveBeenCalledTimes(2);

    // বাংলা মন্তব্য: ৬-সেকেন্ড শেয়ার্ড টিক অবধি অপেক্ষা → দুজনেই একই live_tick পাবে।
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
    // বাংলা মন্তব্য: কাঠামোগত প্রমাণ — ২ init + ১ শেয়ার্ড টিক = ৩ আপস্ট্রিম প্রোব মাত্র।
    expect(probeMock).toHaveBeenCalledTimes(3);

    acA.abort();
    acB.abort();
  }, 20000);

  it('stream ticker stops completely once every subscriber disconnects', async () => {
    // বাংলা মন্তব্য: স্বয়ংসম্পূর্ণ প্রমাণ — একমাত্র সাবস্ক্রাইবার খুলে তৎক্ষণাৎ বন্ধ করা হলো;
    // টিকার বাঁচিয়ে থাকলে ৭+ সেকেন্ডে live_tick-প্রোব যোগ হয়ে কাউন্ট ২ হতো।
    const ac = new AbortController();
    await fetch(`${baseUrl}/api/mcp-tower/stream`, { signal: ac.signal });
    ac.abort();
    await new Promise((resolve) => setTimeout(resolve, 7200));
    expect(probeMock).toHaveBeenCalledTimes(1);
  }, 20000);
});
