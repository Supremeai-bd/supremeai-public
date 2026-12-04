import { Hono } from 'hono';
import type { ApiContext, ApiDeps, ApiEnv } from '../app';
import { resolveMcpTowerOrigin, resolveUpstreamOrigin } from '../../../functions/_lib/edgeHelpers';

/**
 * `GET /api/llm-gateway/latency` (+ `/api/v1/...` alias): unified Hono route.
 * See docs/HONO_MIGRATION.md (Issue #591 / #582).
 *
 * WHY
 *   দুই রানটাইমে দুটো আলাদা কপি ছিল, একই response schema কিন্তু আলাদা "সত্যের উৎস":
 *   - Node (`src/server/routes/llmLatency.ts`): প্রসেসের ভেতরের আসল ট্রাফিক টালি
 *     (`getRealGatewayTrafficSummary`) আর provider mesh থেকে মাপা সংখ্যা।
 *   - Edge (`functions/api/llm-gateway/latency.ts`): stateless isolate, তাই কোনো
 *     টালি নেই। gateway আর MCP tower-এর `/health`-এ লাইভ probe করত, এবং যেকোনো method-এ
 *     (POST-ও) 200 দিত।
 *
 * সিদ্ধান্ত ("একীভূত probe সিদ্ধান্ত", যেটা ⏳ ছিল):
 *   - এক হ্যান্ডলার, এক schema। ডেটার উৎস রানটাইম ঠিক করে: Node `getLlmLatencySnapshot`
 *     ইনজেক্ট করে (মাপা ডেটা); ইনজেকশন না থাকলে (Edge) লাইভ probe। মাপার ক্ষমতা যেখানে
 *     আছে সেখানে মাপা হয়; যেখানে নেই সেখানে ভুয়া সংখ্যা না বানিয়ে probe হয়, আর
 *     প্রতিটি সারির `provenance` (`live-measured` / `live-probe` / `unmeasured`) সেটা বলে দেয়।
 *   - কড়াটা রাখা (rule 4): GET/HEAD ছাড়া সব method-এ 405 (আগে Edge 200 দিত),
 *     দুই রানটাইমেই `Cache-Control: no-store` (লাইভ টেলিমেট্রি ক্যাশ হলে পুরনো সংখ্যা LIVE দেখাত)।
 */

export const LLM_LATENCY_PATHS = ['/api/llm-gateway/latency', '/api/v1/llm-gateway/latency'];
const PROBE_TIMEOUT_MS = 5000;

type HealthStatus = 'healthy' | 'degraded' | 'unhealthy';
type Provenance = 'live-measured' | 'live-probe' | 'unmeasured';

export interface LatencyMeshEntry {
  provider: string;
  displayName: string;
  status: string;
  latencyMs: number;
  avgLatencyMs?: number;
  p95LatencyMs?: number;
  sampleCount?: number;
  successRate?: number;
}

export interface GatewayTrafficSummary {
  rpm: number;
  avgLatencyMs: number;
  errorRatePercent: number;
  totalRequests: number;
}

/** Node-এর in-memory সত্য: provider mesh, ডিসপ্লে নাম আর (থাকলে) আসল গেটওয়ে ট্রাফিক টালি। */
export interface LlmLatencySnapshot {
  providerMesh: readonly LatencyMeshEntry[];
  displayNames: Record<string, string>;
  traffic?: GatewayTrafficSummary;
}

export interface ProviderLatency {
  provider: string;
  displayName: string;
  avgLatencyMs: number;
  p95LatencyMs: number;
  successRate: number;
  sampleCount: number;
  status: HealthStatus;
  provenance: Provenance;
  updatedAt: string;
  /** শুধু probe মোডে: upstream HTTP স্ট্যাটাস (০ = পৌঁছানো যায়নি) */
  httpStatus?: number;
}

interface LatencyBody {
  gatewayStatus: HealthStatus;
  fetchedAt: string;
  providers: Record<string, ProviderLatency>;
  list: ProviderLatency[];
}

function toBody(gatewayStatus: HealthStatus, fetchedAt: string, list: ProviderLatency[]) {
  const providers: Record<string, ProviderLatency> = {};
  for (const item of list) {
    if (!providers[item.provider]) providers[item.provider] = item;
  }
  return { gatewayStatus, fetchedAt, providers, list: Object.values(providers) };
}

/**
 * বাংলা মন্তব্য: Node-এর মাপা মোড, পুরনো Express কপির যুক্তি অপরিবর্তিত।
 * ADMIN-DATA-HONESTY: ট্রাফিক না থাকলে sampleCount 0 এবং `unmeasured`, কোনো কৃত্রিম সংখ্যা নয়।
 */
export function buildMeasuredLatency(snapshot: LlmLatencySnapshot, updatedAt: string): LatencyBody {
  const traffic = snapshot.traffic;
  const gatewaySamples = Math.max(0, traffic?.totalRequests ?? 0);
  const gatewayAvgLatency = Math.max(0, Math.round(traffic?.avgLatencyMs ?? 0));
  const gatewayErrorPct = Math.min(100, Math.max(0, traffic?.errorRatePercent ?? 0));
  const gatewaySuccessRate = gatewaySamples > 0 ? Number((100 - gatewayErrorPct).toFixed(2)) : 100;
  const gatewayHealth: HealthStatus =
    gatewayErrorPct >= 25
      ? 'unhealthy'
      : gatewayErrorPct >= 5 || gatewayAvgLatency > 1500
        ? 'degraded'
        : 'healthy';

  const list: ProviderLatency[] = [
    {
      provider: 'supremeai',
      displayName: 'SupremeAI Gateway Mesh',
      avgLatencyMs: gatewayAvgLatency,
      p95LatencyMs: gatewayAvgLatency,
      successRate: gatewaySuccessRate,
      sampleCount: gatewaySamples,
      status: gatewayHealth,
      provenance: gatewaySamples > 0 ? 'live-measured' : 'unmeasured',
      updatedAt,
    },
  ];

  for (const p of snapshot.providerMesh) {
    const avg = Math.max(0, Math.round(p.avgLatencyMs ?? p.latencyMs ?? 0));
    const p95 = Math.max(avg, Math.round(p.p95LatencyMs ?? avg));
    const status: HealthStatus =
      p.status === 'unhealthy'
        ? 'unhealthy'
        : p.status === 'degraded' || avg > 250
          ? 'degraded'
          : 'healthy';
    const sampleCount = Math.max(0, Math.floor(p.sampleCount ?? (avg > 0 ? 1 : 0)));
    const successRate =
      typeof p.successRate === 'number' ? p.successRate : status === 'unhealthy' ? 0 : 100;
    list.push({
      provider: p.provider,
      displayName: snapshot.displayNames[p.provider] || p.displayName,
      avgLatencyMs: avg,
      p95LatencyMs: p95,
      successRate,
      sampleCount,
      status,
      provenance: avg > 0 || sampleCount > 0 ? 'live-probe' : 'unmeasured',
      updatedAt,
    });
  }

  return toBody(gatewayHealth, updatedAt, list);
}

interface ProbeResult {
  status: 'online' | 'degraded' | 'offline';
  latencyMs: number;
  httpStatus: number;
}

async function probe(
  fetchImpl: typeof fetch,
  url: string,
  now: () => number
): Promise<ProbeResult> {
  const started = now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    const latencyMs = Math.max(0, now() - started);
    return {
      status: res.ok ? (latencyMs > 2200 ? 'degraded' : 'online') : 'degraded',
      latencyMs,
      httpStatus: res.status,
    };
  } catch {
    return { status: 'offline', latencyMs: Math.max(0, now() - started), httpStatus: 0 };
  } finally {
    clearTimeout(timer);
  }
}

function probeRow(
  provider: string,
  displayName: string,
  result: ProbeResult,
  updatedAt: string
): ProviderLatency {
  const status: HealthStatus =
    result.status === 'online'
      ? 'healthy'
      : result.status === 'degraded'
        ? 'degraded'
        : 'unhealthy';
  return {
    provider,
    displayName,
    avgLatencyMs: result.latencyMs,
    p95LatencyMs: result.latencyMs,
    successRate: result.status === 'offline' ? 0 : 100,
    sampleCount: 1,
    status,
    provenance: 'live-probe',
    updatedAt,
    httpStatus: result.httpStatus,
  };
}

/** বাংলা মন্তব্য: Edge-এর probe মোড: gateway আর MCP tower-এর `/health`, প্রতিটি সর্বোচ্চ ৫ সেকেন্ড। */
async function buildProbedLatency(c: ApiContext, deps: ApiDeps): Promise<LatencyBody> {
  const env = (c.env ?? {}) as Record<string, string | undefined>;
  const fetchImpl = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  const started = now();
  const [gateway, tower] = await Promise.all([
    probe(fetchImpl, `${resolveUpstreamOrigin(env)}/health`, now),
    probe(fetchImpl, `${resolveMcpTowerOrigin(env)}/health`, now),
  ]);
  const updatedAt = new Date(now()).toISOString();
  const edgeElapsedMs = Math.max(0, now() - started);
  return toBody(gateway.status === 'online' ? 'healthy' : 'degraded', updatedAt, [
    probeRow('supremeai', 'SupremeAI Federation Gateway', gateway, updatedAt),
    probeRow('mcp-tower', 'SupremeAI MCP Tower', tower, updatedAt),
    probeRow(
      'edge-proxy',
      'Cloudflare Pages Edge Runtime',
      { status: 'online', latencyMs: edgeElapsedMs, httpStatus: 200 },
      updatedAt
    ),
  ]);
}

export function createLlmLatencyRoutes(deps: ApiDeps = {}): Hono<ApiEnv> {
  const routes = new Hono<ApiEnv>();
  for (const path of LLM_LATENCY_PATHS) {
    routes.get(path, async (c) => {
      const snapshot = deps.getLlmLatencySnapshot?.();
      const body = snapshot
        ? buildMeasuredLatency(snapshot, new Date((deps.now ?? Date.now)()).toISOString())
        : await buildProbedLatency(c, deps);
      return c.json(body, 200, { 'Cache-Control': 'no-store' });
    });
    // বাংলা মন্তব্য: Hono GET থেকে HEAD সামলায়; বাকি method-এ 405 (আগে Edge POST-এও probe চালাত)
    routes.all(path, (c) => c.json({ error: 'Method not allowed' }, 405, { Allow: 'GET, HEAD' }));
  }
  return routes;
}
