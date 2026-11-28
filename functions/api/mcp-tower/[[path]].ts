import {
  PagesContext,
  handleCorsPreflight,
  jsonEdgeResponse,
  resolveUpstreamOrigin,
  resolveMcpTowerOrigin,
  fetchWithTimeout,
  callMcpTowerRpc,
  authorizeAdminRequest,
} from '../../_lib/edgeHelpers';
import { withAdminAudit, type AdminAuditContext } from '../../_lib/adminAudit';
import { fetchPlatformDeployments } from '../../_lib/githubPullActions';

/**
 * বাংলা মন্তব্য: শুধু-পড়ার (GET) এই সাব-পাথগুলো সবার জন্য খোলা — Express ডেভ সার্ভারের মতোই।
 * বাকি সব (probe, reboot, reboot-all, এবং টাওয়ারে ফরোয়ার্ড হওয়া অন্য যেকোনো পাথ) অ্যাডমিন ছাড়া চলবে না।
 * আগে এই রাউটে কোনো যাচাই ছিল না — যে কেউ reboot/probe চালাতে বা টাওয়ারের যেকোনো পাথে
 * যেকোনো মেথডে অনুরোধ পাঠাতে পারত।
 */
const PUBLIC_READ_ONLY = new Set(['health', 'services', 'deployments', 'stream', 'release']);

export function isPublicTowerRequest(method: string, sub: string): boolean {
  return (method === 'GET' || method === 'HEAD') && PUBLIC_READ_ONLY.has(sub);
}

async function probeTargetHealth(
  id: string,
  name: string,
  displayName: string,
  category: string,
  url: string
) {
  const started = Date.now();
  try {
    const res = await fetchWithTimeout(
      url,
      { method: 'GET', headers: { Accept: 'application/json' } },
      5000
    );
    const latencyMs = Date.now() - started;
    const ok = res.ok;
    return {
      id,
      name,
      displayName,
      category,
      port: 443,
      status: ok ? (latencyMs > 2500 ? 'degraded' : 'healthy') : 'degraded',
      // বাংলা মন্তব্য: edge থেকে রিমোট সার্ভিসের CPU/মেমরি/আপটাইম মাপা যায় না — আগে বানানো সংখ্যা
      // (4.2%, 192MB, 99.9%) দেখাত; এখন সৎভাবে "মাপা হয়নি" (null / '—')।
      uptime: '—',
      latencyMs,
      cpuPercent: null,
      memoryMb: null,
      lastChecked: new Date().toISOString(),
      version: 'live',
      endpoint: url,
      errorCount: ok ? 0 : 1,
      logs: [`HTTP ${res.status} from ${url} in ${latencyMs}ms`],
    };
  } catch (err: unknown) {
    return {
      id,
      name,
      displayName,
      category,
      port: 443,
      status: 'down',
      uptime: '—',
      latencyMs: Date.now() - started,
      cpuPercent: null,
      memoryMb: null,
      lastChecked: new Date().toISOString(),
      version: 'unreachable',
      endpoint: url,
      errorCount: 1,
      logs: [err instanceof Error ? err.message : 'Probe timed out'],
    };
  }
}

export async function onRequest(context: PagesContext): Promise<Response> {
  if (context.request.method === 'OPTIONS') return handleCorsPreflight(context.request);
  // বাংলা মন্তব্য (Admin Step 1): অ্যাডমিন-only টাওয়ার write অডিট হয়; পাবলিক রিড নয়।
  return withAdminAudit(context, (audit) => handleTowerRequest(context, audit));
}

async function handleTowerRequest(
  context: PagesContext,
  audit: AdminAuditContext
): Promise<Response> {
  const { request, env } = context;

  const incomingUrl = new URL(request.url);
  const sub = incomingUrl.pathname.replace(/^\/api\/mcp-tower\/?/, '').trim();
  const upstreamOrigin = resolveUpstreamOrigin(env);
  const mcpOrigin = resolveMcpTowerOrigin(env);

  if (isPublicTowerRequest(request.method, sub)) {
    audit.skip = true;
  } else {
    const auth = await authorizeAdminRequest(request, env, upstreamOrigin);
    if (auth.actor) audit.actor = auth.actor;
    if (!auth.isAdmin) {
      return jsonEdgeResponse(
        {
          error: auth.hasToken
            ? 'Administrator elevation is required.'
            : 'Administrator authentication is required.',
        },
        auth.hasToken ? 403 : 401,
        request
      );
    }
  }

  if (sub === 'health') {
    const towerProbe = await probeTargetHealth(
      'mcp-tower',
      'supremeai-mcp-tower',
      'SupremeAI MCP Control Tower',
      'control-plane',
      `${mcpOrigin}/health`
    );
    return jsonEdgeResponse(
      {
        status: towerProbe.status === 'healthy' ? 'ok' : towerProbe.status,
        latencyMs: towerProbe.latencyMs,
        endpoint: mcpOrigin,
        checkedAt: new Date().toISOString(),
      },
      200,
      request
    );
  }

  if (sub === 'deployments') {
    const payload = await fetchPlatformDeployments(env, mcpOrigin, upstreamOrigin);
    return jsonEdgeResponse(payload, 200, request);
  }

  if (sub === 'services' || sub === 'probe' || sub === 'reboot-all') {
    const [gatewaySvc, towerSvc, studioSvc, mcpToolsResult] = await Promise.all([
      probeTargetHealth(
        'api',
        'supremeai-api',
        'SupremeAI Federation Gateway',
        'gateway',
        `${upstreamOrigin}/health`
      ),
      probeTargetHealth(
        'mcp-tower',
        'supremeai-mcp-tower',
        'MCP Control Tower',
        'control-plane',
        `${mcpOrigin}/health`
      ),
      probeTargetHealth(
        'studio-edge',
        'supremeai-studio',
        'Studio Cloudflare Edge',
        'frontend',
        `${incomingUrl.origin}/`
      ),
      callMcpTowerRpc(env, 'tools/list', {}, 6000).catch(() => null),
    ]);

    const toolCount = Array.isArray(mcpToolsResult?.tools) ? mcpToolsResult.tools.length : 0;
    if (toolCount > 0) {
      towerSvc.logs.push(`Discovered ${toolCount} live MCP tools via JSON-RPC 2.0`);
      towerSvc.version = `${toolCount} tools live`;
    }

    return jsonEdgeResponse(
      {
        services: [gatewaySvc, towerSvc, studioSvc],
        probedAt: new Date().toISOString(),
        source: 'edge-live-probe',
      },
      200,
      request
    );
  }

  if (sub === 'reboot' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as { serviceId?: string };
    const serviceId = body.serviceId || 'api';
    await callMcpTowerRpc(
      env,
      'tools/call',
      {
        name: 'status',
        arguments: {},
      },
      5500
    ).catch(() => null);
    const refreshed = await probeTargetHealth(
      serviceId,
      serviceId,
      serviceId,
      'gateway',
      serviceId === 'mcp-tower' ? `${mcpOrigin}/health` : `${upstreamOrigin}/health`
    );
    return jsonEdgeResponse({ service: refreshed, source: 'edge-live-probe' }, 200, request);
  }

  // Forward unknown sub-paths directly to MCP Tower origin
  try {
    const res = await fetchWithTimeout(`${mcpOrigin}/${sub}${incomingUrl.search}`, {
      method: request.method,
      headers: { Accept: request.headers.get('Accept') || 'application/json' },
    });
    const text = await res.text();
    return new Response(text, {
      status: res.status,
      headers: {
        'Content-Type': res.headers.get('content-type') || 'application/json',
        'Access-Control-Allow-Origin': request.headers.get('Origin') || '*',
      },
    });
  } catch (err: unknown) {
    return jsonEdgeResponse(
      { error: err instanceof Error ? err.message : 'MCP Tower unreachable' },
      502,
      request
    );
  }
}
