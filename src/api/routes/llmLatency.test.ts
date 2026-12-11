// @vitest-environment node
// বাংলা মন্তব্য (#591): unified `/api/llm-gateway/latency`। Node মাপা snapshot ইনজেক্ট করে,
// Edge (ইনজেকশন নেই) লাইভ probe চালায়; schema, 405 আর no-store দুই রানটাইমেই এক।
import { describe, expect, it, vi } from 'vitest';
import { createApiApp, listApiPaths } from '../app';
import { LLM_LATENCY_PATHS, type LlmLatencySnapshot } from './llmLatency';

const ENV = {
  SUPREMEAI_CORE_URL: 'https://core.example.test',
  SUPREMEAI_MCP_TOWER_ORIGIN: 'https://tower.example.test',
};

interface Row {
  provider: string;
  status: string;
  provenance: string;
  sampleCount: number;
  successRate: number | null;
  avgLatencyMs: number;
  httpStatus?: number;
}
interface Body {
  gatewayStatus: string;
  fetchedAt: string;
  providers: Record<string, Row>;
  list: Row[];
}

function probeFetch(handler: (url: string) => Response | Promise<Response>) {
  return vi.fn(async (input: string | URL | Request) =>
    handler(typeof input === 'string' ? input : input.toString())
  ) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

describe('/api/llm-gateway/latency — Edge probe mode (no snapshot injected)', () => {
  it('probes the configured gateway and MCP tower /health and labels rows live-probe', async () => {
    const fetchMock = probeFetch(() => new Response('{"status":"ok"}', { status: 200 }));
    const app = createApiApp({ fetch: fetchMock });
    const res = await app.request('/api/llm-gateway/latency', {}, ENV);

    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const urls = fetchMock.mock.calls.map((c) => String(c[0])).sort();
    expect(urls).toEqual(['https://core.example.test/health', 'https://tower.example.test/health']);

    const body = (await res.json()) as Body;
    expect(body.gatewayStatus).toBe('healthy');
    expect(Object.keys(body.providers).sort()).toEqual(['edge-proxy', 'mcp-tower', 'supremeai']);
    /**
     * বাংলা মন্তব্য: `edge-proxy` row আর জাল "live-probe" নয় — সে কোনো upstream request
     * করে না, তাই `provenance: 'unmeasured'` + `sampleCount: 0` (আগে ১ ও live-probe ছিল,
     * অর্থাৎ নিজেকেই মাপা upstream বলে দেখাত)।
     */
    for (const row of body.list) {
      if (row.provider === 'edge-proxy') {
        expect(row.provenance).toBe('unmeasured');
        expect(row.sampleCount).toBe(0);
        continue;
      }
      expect(row.provenance).toBe('live-probe');
      expect(row.sampleCount).toBe(1);
    }
    expect(body.providers.supremeai.httpStatus).toBe(200);
  });

  it('reports an unreachable gateway as unhealthy with 0% success, never a fake healthy row', async () => {
    const fetchMock = probeFetch((url) => {
      // hostname তুলনা (prefix নয়) — CodeQL js/incomplete-url-substring-sanitization
      if (new URL(url).hostname === 'core.example.test') throw new Error('ECONNREFUSED');
      return new Response('{}', { status: 503 });
    });
    const res = await createApiApp({ fetch: fetchMock }).request(
      '/api/llm-gateway/latency',
      {},
      ENV
    );
    const body = (await res.json()) as Body;
    expect(body.gatewayStatus).toBe('degraded');
    expect(body.providers.supremeai).toMatchObject({
      status: 'unhealthy',
      successRate: 0,
      httpStatus: 0,
    });
    // tower সাড়া দিয়েছে কিন্তু 503 → degraded (offline নয়)
    expect(body.providers['mcp-tower']).toMatchObject({ status: 'degraded', httpStatus: 503 });
  });
});

describe('/api/llm-gateway/latency — Node measured mode (snapshot injected)', () => {
  const snapshot = (over: Partial<LlmLatencySnapshot> = {}): LlmLatencySnapshot => ({
    providerMesh: [
      { provider: 'openai', displayName: 'OpenAI', status: 'healthy', latencyMs: 0 },
      { provider: 'groq', displayName: 'Groq', status: 'healthy', latencyMs: 400 },
    ],
    displayNames: { openai: 'OpenAI Upstream' },
    ...over,
  });

  it('never probes the network and never fabricates samples without traffic', async () => {
    const fetchMock = probeFetch(() => new Response('{}'));
    const app = createApiApp({ fetch: fetchMock, getLlmLatencySnapshot: () => snapshot() });
    const body = (await (await app.request('/api/llm-gateway/latency', {}, ENV)).json()) as Body;

    expect(fetchMock).not.toHaveBeenCalled();
    expect(body.providers.supremeai).toMatchObject({ sampleCount: 0, provenance: 'unmeasured' });
    expect(body.providers.openai).toMatchObject({ provenance: 'unmeasured', sampleCount: 0 });
    /**
     * বাংলা মন্তব্য: **নমুনা ছাড়া "100% success" নয়।** আগে gatewaySamples = 0 হলে
     * successRate = 100 রিপোর্ট হতো — শূন্য ডেটায় নিখুঁত স্কোর। এখন অজানা = null।
     */
    expect(body.providers.supremeai.successRate).toBeNull();
    expect(body.providers.supremeai.successRate).not.toBe(100);
    expect(body.providers.openai.successRate).toBeNull();
    // ২৫০ms-এর বেশি → degraded, মাপা মান আছে → live-probe
    expect(body.providers.groq).toMatchObject({ status: 'degraded', provenance: 'live-probe' });
  });

  it('uses real traffic tallies for the gateway row when present', async () => {
    const app = createApiApp({
      getLlmLatencySnapshot: () =>
        snapshot({
          traffic: { rpm: 30, avgLatencyMs: 1800, errorRatePercent: 6, totalRequests: 120 },
        }),
    });
    const body = (await (await app.request('/api/llm-gateway/latency', {}, ENV)).json()) as Body;
    expect(body.gatewayStatus).toBe('degraded');
    expect(body.providers.supremeai).toMatchObject({
      sampleCount: 120,
      successRate: 94,
      avgLatencyMs: 1800,
      provenance: 'live-measured',
    });
  });
});

describe('/api/llm-gateway/latency — method contract (both runtimes)', () => {
  const app = createApiApp({
    getLlmLatencySnapshot: () => ({ providerMesh: [], displayNames: {} }),
  });

  it('serves the /api/v1 alias that Node clients already call', async () => {
    const res = await app.request('/api/v1/llm-gateway/latency', {}, ENV);
    expect(res.status).toBe(200);
  });

  it('answers HEAD without a body and rejects writes with 405 + Allow', async () => {
    const head = await app.request('/api/llm-gateway/latency', { method: 'HEAD' }, ENV);
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');

    const post = await app.request('/api/llm-gateway/latency', { method: 'POST' }, ENV);
    expect(post.status).toBe(405);
    expect(post.headers.get('Allow')).toBe('GET, HEAD');
  });

  it('is part of the Node mount list, so Express never needs its own copy', () => {
    const paths = listApiPaths(createApiApp());
    for (const p of LLM_LATENCY_PATHS) expect(paths).toContain(p);
  });
});
