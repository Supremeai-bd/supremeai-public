// বাংলা মন্তব্য: আর্কিটেকচার টপোলজি ভিউয়ের লাইভ সার্ভিস ও /api/admin/overview প্রোব অর্কেস্ট্রেটর।

import type { OverviewMeshPayload } from '../meshGraphLayout';
import {
  ECOSYSTEM_NODES,
  RENDER_7_SERVICES,
  type NodeHealth,
  type OverviewTelemetryMeta,
} from './topologyCatalog';
import { safeStorage } from '../../../utils/safeStorage';

export interface TopologyLiveProbeResult {
  now: number;
  healthMap: Record<string, NodeHealth>;
  overviewPayload: OverviewMeshPayload | null;
  overviewMeta: OverviewTelemetryMeta | null;
  okCount: number;
  probeError?: string;
}

export async function runTopologyLiveProbes(params: {
  apiBaseUrl: string;
  simulatedFailureIds: Set<string>;
}): Promise<TopologyLiveProbeResult> {
  const now = Date.now();
  const next: Record<string, NodeHealth> = {};
  const base = params.apiBaseUrl || '';
  let overviewPayload: OverviewMeshPayload | null = null;
  let overviewMeta: OverviewTelemetryMeta | null = null;

  const token =
    typeof window !== 'undefined' ? safeStorage.getItem('supremeai_access_token') : null;
  const adminToken =
    typeof sessionStorage !== 'undefined'
      ? sessionStorage.getItem('supremeai_admin_token')
      : null;
  const authHeaders: Record<string, string> = {
    Accept: 'application/json',
    ...(token ? { Authorization: `Bearer ${token}`, 'X-SupremeAI-Key': token } : {}),
    ...(adminToken ? { 'X-Admin-Token': adminToken } : {}),
  };

  const safeFetchJson = async (path: string) => {
    const t0 = performance.now();
    const res = await fetch(`${base}${path}`, {
      headers: authHeaders,
      credentials: 'same-origin',
    }).catch(() => fetch(path, { headers: authHeaders, credentials: 'same-origin' }));
    const ms = Math.round(performance.now() - t0);
    const body = res?.ok ? await res.json().catch(() => null) : null;
    return { res, ms, body };
  };

  // 1. Probe Gateway / API self
  try {
    const { res, ms } = await safeFetchJson('/api/health');
    const isOk = Boolean(res && res.ok);
    next['render-api'] = {
      id: 'render-api',
      name: 'supremeai-api',
      status: isOk ? 'healthy' : 'error',
      message: isOk
        ? '200 OK — Gateway & Auth Shield Active'
        : `HTTP ${res?.status || 500} Error`,
      response_time_ms: ms,
      statusCode: res?.status || 500,
      lastChecked: now,
    };
    next['eco-gateway'] = next['render-api'];
  } catch (err: unknown) {
    next['render-api'] = {
      id: 'render-api',
      name: 'supremeai-api',
      status: 'error',
      message: err instanceof Error ? err.message : 'Connection refused to gateway',
      statusCode: 0,
      lastChecked: now,
    };
    next['eco-gateway'] = next['render-api'];
  }

  // 2. Probe MCP Tower Services endpoint
  try {
    const { res, ms, body } = await safeFetchJson('/api/mcp-tower/services');
    const isOk = Boolean(res && res.ok);
    next['render-mcp'] = {
      id: 'render-mcp',
      name: 'supremeai-mcp-tower',
      status: isOk ? 'healthy' : 'error',
      message: isOk
        ? `200 OK — ${Array.isArray(body?.services) ? body.services.length : 0} MCP services reported`
        : `HTTP ${res?.status || 500}`,
      response_time_ms: ms,
      statusCode: res?.status || 500,
      lastChecked: now,
    };
    next['eco-mcp'] = next['render-mcp'];

    if (isOk && Array.isArray(body?.services)) {
      for (const svc of body.services) {
        const svcId = String(svc?.id || svc?.name || '').toLowerCase();
        const mappedStatus: NodeHealth['status'] =
          svc?.status === 'healthy'
            ? 'healthy'
            : svc?.status === 'degraded' || svc?.status === 'rebooting'
              ? 'warning'
              : svc?.status === 'unhealthy'
                ? 'error'
                : 'unknown';
        const entry: NodeHealth = {
          id: svcId,
          name: String(svc?.displayName || svc?.name || svcId),
          status: mappedStatus,
          message: `MCP Tower status: ${svc?.status || 'unknown'}`,
          response_time_ms: typeof svc?.latencyMs === 'number' ? svc.latencyMs : undefined,
          lastChecked: now,
        };
        if (svcId.includes('browser')) {
          next['render-browser'] = entry;
          next['eco-browser'] = entry;
        } else if (svcId.includes('core') || svcId.includes('primary')) {
          next['render-core'] = entry;
          next['eco-core'] = entry;
        } else if (svcId.includes('worker')) {
          next['render-worker'] = entry;
          next['eco-worker'] = entry;
        } else if (svcId.includes('brain')) {
          next['render-brain'] = entry;
          next['eco-brain'] = entry;
        } else if (svcId.includes('runner')) {
          next['render-runner'] = entry;
          next['eco-runner'] = entry;
        }
      }
    }
  } catch (err: unknown) {
    next['render-mcp'] = {
      id: 'render-mcp',
      name: 'supremeai-mcp-tower',
      status: 'error',
      message: err instanceof Error ? err.message : 'MCP Tower unreachable',
      statusCode: 0,
      lastChecked: now,
    };
    next['eco-mcp'] = next['render-mcp'];
  }

  // 3. Probe Multi-Key AI Providers
  try {
    const { res, ms } = await safeFetchJson('/api/platform/config');
    const isOk = Boolean(res && res.ok);
    next['eco-providers'] = {
      id: 'eco-providers',
      name: 'AI Provider Squad',
      status: isOk ? 'healthy' : 'error',
      message: isOk
        ? '200 OK — Model policy & provider config active'
        : `HTTP ${res?.status || 500}`,
      response_time_ms: ms,
      statusCode: res?.status || 500,
      lastChecked: now,
    };
  } catch (err: unknown) {
    next['eco-providers'] = {
      id: 'eco-providers',
      name: 'AI Provider Squad',
      status: 'unknown',
      message: err instanceof Error ? err.message : 'Provider config probe unavailable',
      lastChecked: now,
    };
  }

  // 4. Probe Control-Plane Service Health Collector for downstream nodes
  try {
    const { res, body } = await safeFetchJson('/api/admin/control-plane/service-health');
    const liveServices: Array<{
      id?: string;
      name?: string;
      status?: string;
      latencyMs?: number;
    }> = Array.isArray(body?.snapshot?.services) ? body.snapshot.services : [];
    if (res?.ok && liveServices.length > 0) {
      for (const s of liveServices) {
        const key = String(s?.id || s?.name || '').toLowerCase();
        const st: NodeHealth['status'] =
          s?.status === 'healthy'
            ? 'healthy'
            : s?.status === 'degraded'
              ? 'warning'
              : s?.status === 'down'
                ? 'error'
                : 'unknown';
        const h: NodeHealth = {
          id: key,
          name: String(s?.name || key),
          status: st,
          message: s?.status ? `Live collector: ${s.status}` : 'Live collector active',
          response_time_ms: typeof s?.latencyMs === 'number' ? s.latencyMs : undefined,
          lastChecked: now,
        };
        if (key.includes('supabase')) next['eco-supabase'] = h;
        if (key.includes('redis') || key.includes('upstash')) next['eco-redis'] = h;
        if (key.includes('kaggle')) next['eco-kaggle'] = h;
        if (key.includes('telegram')) next['eco-telegram'] = h;
        if (key.includes('github')) next['eco-github'] = h;
        if (key.includes('browser') && !next['render-browser']) {
          next['render-browser'] = h;
          next['eco-browser'] = h;
        }
        if (key.includes('core') && !next['render-core']) {
          next['render-core'] = h;
          next['eco-core'] = h;
        }
        if (key.includes('worker') && !next['render-worker']) {
          next['render-worker'] = h;
          next['eco-worker'] = h;
        }
        if (key.includes('brain') && !next['render-brain']) {
          next['render-brain'] = h;
          next['eco-brain'] = h;
        }
        if (key.includes('runner') && !next['render-runner']) {
          next['render-runner'] = h;
          next['eco-runner'] = h;
        }
      }
    }
  } catch {
    // Leave unprobed nodes as unknown rather than fabricating healthy metrics
  }

  // 5. Probe Infisical Secret Vault
  try {
    const { res, ms, body } = await safeFetchJson('/api/admin/infisical/vault-keys');
    if (res?.ok) {
      next['eco-infisical'] = {
        id: 'eco-infisical',
        name: 'Infisical Secret Vault',
        status:
          (body?.healthyCount ?? 0) > 0 || (body?.totalKeys ?? 0) === 0 ? 'healthy' : 'warning',
        message: `${body?.healthyCount ?? 0}/${body?.totalKeys ?? 0} vault keys healthy`,
        response_time_ms:
          typeof body?.avgVaultLatencyMs === 'number' ? body.avgVaultLatencyMs : ms,
        statusCode: res.status,
        lastChecked: now,
      };
    }
  } catch {
    // Unprobed stays unknown
  }

  // বাংলা মন্তব্য: ক্যানোনিকাল একক এন্ডপয়েন্ট /api/admin/overview থেকে লাইভ টপোলজি ও ইনসিডেন্ট ডেটা ফেচ করা হচ্ছে।
  try {
    const overviewAttempt = await safeFetchJson('/api/admin/overview');
    const { res, ms, body } = overviewAttempt;
    if (res?.ok && body && typeof body === 'object') {
      const overview = body as OverviewMeshPayload;
      overviewPayload = overview;

      const activeIncidents =
        (overview.incidents?.open ?? 0) +
        (overview.incidents?.acknowledged ?? 0) +
        (overview.incidents?.mitigated ?? 0);
      const conns = Array.isArray(overview.connections) ? overview.connections : [];
      const connectedCount = conns.filter((c) => c.status === 'connected').length;

      overviewMeta = {
        provenance: overview.provenance,
        gatewayRpm: overview.summary?.gatewayRpm,
        avgLatencyMs: overview.summary?.avgLatencyMs,
        totalUsers: overview.summary?.totalUsers,
        activeIncidents,
        criticalIncidents: overview.incidents?.criticalOpen ?? 0,
        connectedCount,
        totalConnections: conns.length,
        deployments: Array.isArray(overview.deployments) ? overview.deployments : [],
        grafanaStatus: overview.grafana?.status,
      };

      for (const svc of overview.services ?? []) {
        const svcKey = String(svc?.id || svc?.name || '').toLowerCase();
        const st: NodeHealth['status'] =
          svc?.status === 'healthy'
            ? 'healthy'
            : svc?.status === 'degraded' || svc?.status === 'rebooting'
              ? 'warning'
              : svc?.status === 'unhealthy' || svc?.status === 'down' || svc?.status === 'unreachable'
                ? 'error'
                : 'unknown';
        const entry: NodeHealth = {
          id: svcKey,
          name: String(svc?.name || svcKey),
          status: st,
          message: `/api/admin/overview: ${svc?.status || 'unknown'}`,
          response_time_ms: typeof svc?.latencyMs === 'number' ? svc.latencyMs : undefined,
          lastChecked: now,
        };
        if (svcKey.includes('mcp') && !next['render-mcp']) {
          next['render-mcp'] = entry;
          next['eco-mcp'] = entry;
        } else if ((svcKey.includes('api') || svcKey.includes('gateway')) && !next['render-api']) {
          next['render-api'] = entry;
          next['eco-gateway'] = entry;
        } else if ((svcKey.includes('core') || svcKey.includes('primary')) && !next['render-core']) {
          next['render-core'] = entry;
          next['eco-core'] = entry;
        } else if (svcKey.includes('worker') && !next['render-worker']) {
          next['render-worker'] = entry;
          next['eco-worker'] = entry;
        } else if ((svcKey.includes('browser') || svcKey.includes('scraper')) && !next['render-browser']) {
          next['render-browser'] = entry;
          next['eco-browser'] = entry;
        } else if (svcKey.includes('brain') && !next['render-brain']) {
          next['render-brain'] = entry;
          next['eco-brain'] = entry;
        }
      }

      for (const conn of conns) {
        const mapped: NodeHealth['status'] =
          conn.status === 'connected' ? 'healthy' : conn.status === 'error' ? 'error' : 'warning';
        if (conn.id === 'supabase' && !next['eco-supabase']) {
          next['eco-supabase'] = {
            id: 'eco-supabase',
            name: 'Supabase Postgres & Auth',
            status: mapped,
            message: conn.detail,
            response_time_ms: ms,
            lastChecked: now,
          };
        } else if (conn.id === 'github' && !next['eco-github']) {
          next['eco-github'] = {
            id: 'eco-github',
            name: 'GitHub CI/CD',
            status: mapped,
            message: conn.detail,
            response_time_ms: ms,
            lastChecked: now,
          };
        } else if (conn.id === 'infisical' && !next['eco-infisical']) {
          next['eco-infisical'] = {
            id: 'eco-infisical',
            name: 'Infisical Secret Vault',
            status: mapped,
            message: conn.detail,
            response_time_ms: ms,
            lastChecked: now,
          };
        }
      }

      for (const dep of overview.deployments ?? []) {
        if (dep.id === 'github-core' || dep.id === 'github-public') {
          const existing = next['eco-github'];
          const depOk = dep.status === 'success' || dep.status === 'live';
          next['eco-github'] = {
            id: 'eco-github',
            name: 'GitHub CI/CD',
            status: existing?.status === 'error' ? 'error' : depOk ? 'healthy' : 'warning',
            message: `${dep.service}: ${dep.status}${dep.commit ? ` (${dep.commit})` : ''}`,
            response_time_ms: existing?.response_time_ms ?? ms,
            lastChecked: now,
          };
        } else if (dep.id === 'cloudflare-studio' && dep.status !== 'unconfigured') {
          const cfOk = dep.status === 'success' || dep.status === 'active' || dep.status === 'live';
          next['eco-studio'] = {
            id: 'eco-studio',
            name: 'Studio UI',
            status: cfOk ? 'healthy' : 'warning',
            message: `Cloudflare Pages: ${dep.status}${dep.commit ? ` (${dep.commit})` : ''}`,
            response_time_ms: ms,
            lastChecked: now,
          };
        }
      }
    }
  } catch {
    // Direct probes remain intact even if /admin-api/overview is unavailable
  }

  // 6. Studio UI client runtime (self fallback if Cloudflare deploy check was not available)
  if (!next['eco-studio']) {
    next['eco-studio'] = {
      id: 'eco-studio',
      name: 'Studio UI',
      status: 'healthy',
      message: 'Browser SPA Active',
      lastChecked: now,
    };
  }

  // Ensure every defined node has an explicit honest state (unknown if no live collector reported it)
  for (const def of [...RENDER_7_SERVICES, ...ECOSYSTEM_NODES]) {
    if (!next[def.id]) {
      next[def.id] = {
        id: def.id,
        name: def.name,
        status: 'unknown',
        message: 'No direct health probe reported for this satellite yet.',
        lastChecked: now,
      };
    }
  }

  // Apply simulated fault overrides if user toggled test mode
  params.simulatedFailureIds.forEach((id) => {
    if (next[id]) {
      next[id] = {
        ...next[id],
        status: 'error',
        statusCode: 503,
        message: 'CRITICAL FAILURE: Simulated outage active',
      };
    }
  });

  const okCount = Object.values(next).filter((h) => h.status === 'healthy').length;
  return {
    now,
    healthMap: next,
    overviewPayload,
    overviewMeta,
    okCount,
    probeError: okCount === 0 ? 'সব প্রোব ব্যর্থ — কোনো নোডে পৌঁছানো যায়নি।' : undefined,
  };
}
