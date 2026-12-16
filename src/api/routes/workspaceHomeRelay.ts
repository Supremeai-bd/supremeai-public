/**
 * `/api/workspace/home-relay` — Home-IP Tunnel relay (Thin Edge Relay +
 * RLS-Scoped Fallback) — docs/HONO_MIGRATION.md; Issue #582। W4: home-relay।
 *
 * W4 সিদ্ধান্ত: এটি আগে শুধু Edge-এ ছিল (৪০৭ লাইনের একমাত্র কপি — কোনো
 * drift নয়, তাই মাইগ্রেশনের মূল উদ্দেশ্য ছিল না)। সরানোর কারণ:
 *   - Node-এ আজ federation catch-all → Pages Edge → (gateway থাকলে) core —
 *     তিন হপ। এখন `listApiPaths` mount-এ সরাসরি Node-এ চলে (এক হপ কমে);
 *     `relayPagesToEdgeGateway` + Supabase env দুই runtime-এই একই।
 *   - সব workspace route একই স্থানে (src/api/routes/) — Edge এখন one-liner।
 *
 * হ্যান্ডলার অপরিবর্তিত (একই কপি): OPTIONS/CORS → gateway relay → Supabase
 * কী/session গার্ড → status/worker_poll/worker_complete/enqueue_and_wait।
 * নিজস্ব per-user enqueue rate limit আছে; HTTP limiter দুই runtime-এ বাইরে
 * (Edge honoAdapter, Node write-flood limiter)। `onRequest(context, fetchImpl)`
 * pure function — টেস্ট সরাসরি ডাকে; Hono wrapper শুধু HTTP স্তর।
 */
/**
 * বাংলা মন্তব্য: `/api/workspace/home-relay` (Thin Edge Relay + RLS-Scoped Fallback)।
 * ১) `SUPREMEAI_EDGE_GATEWAY_URL` থাকলে সরাসরি প্রাইভেট `supremeai-core-edge` ওয়ার্কারে রিলে করে (Rule 10)।
 * ২) অন্যথায় ভেরিফায়েড ইউজার সেশনের বিপরীতে RLS-সুরক্ষিত Supabase টেবিলের মাধ্যমে Home-IP টানেল পরিবেশন করে।
 */
import { Hono } from 'hono';
import type { ApiContext, ApiEnv } from '../app';
import {
  type PagesContext,
  applyCorsHeaders,
  buildSupabaseEdgeHeaders,
  checkEdgeSlidingRateLimit,
  extractNonGuestBearer,
  handleCorsPreflight,
  isRestrictedEdgeHost,
  jsonEdgeResponse,
  relayPagesToEdgeGateway,
  resolveUpstreamOrigin,
  verifyUpstreamSession,
} from '../../../functions/_lib/edgeHelpers';
import { checkKnownThreatSafe, isKnownThreatUrlSafe } from '../../shared/urlThreatFeed';

const DEFAULT_SUPABASE_URL = 'https://xtvkltzmberxekoamala.supabase.co';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NODE_ID_RE = /^[a-zA-Z0-9._-]{3,64}$/;
const ALLOWED_RELAY_PORTS = new Set(['', '80', '443']);
const RELAY_RATE_WINDOW_MS = 60_000;
const MAX_RELAY_ENQUEUE_PER_MIN = 30;
const relayEnqueueBuckets = new Map<string, number[]>();

export function resetHomeRelayRateLimitForTests(): void {
  relayEnqueueBuckets.clear();
}

interface RelayJobRow {
  id: string;
  status: string;
  target_url: string;
  method: string;
  cookie_header: string | null;
  content_type: string | null;
  request_body: string | null;
  response_status: number | null;
  final_url: string | null;
  response_content_type: string | null;
  response_body: string | null;
  captured_cookie_header: string | null;
  error_message: string | null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function onRequest(
  context: PagesContext,
  fetchImpl: typeof fetch = fetch,
  threatChecker: (url: string | URL) => Promise<boolean> = checkKnownThreatSafe
): Promise<Response> {
  const { request, env = {} } = context;
  if (request.method === 'OPTIONS') {
    return handleCorsPreflight(request, env);
  }

  const edgeRelayed = await relayPagesToEdgeGateway(context, fetchImpl);
  if (edgeRelayed) {
    return edgeRelayed;
  }

  const supabaseUrl = String(env.SUPABASE_URL || env.VITE_SUPABASE_URL || DEFAULT_SUPABASE_URL)
    .trim()
    .replace(/\/+$/, '');
  const serviceKey = String(env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SECRET_KEY || '').trim();
  const anonKey = String(
    env.SUPABASE_ANON_KEY || env.SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY || ''
  ).trim();
  const userJwt = extractNonGuestBearer(request);
  const apiKey = serviceKey || anonKey;
  const authBearer = serviceKey || userJwt || '';

  if (!apiKey || !authBearer) {
    return jsonEdgeResponse(
      {
        error: 'Home-IP relay authentication or Supabase key unavailable.',
        code: 'relay_unconfigured',
      },
      503,
      request,
      undefined,
      env
    );
  }

  const upstreamOrigin = resolveUpstreamOrigin(env);
  const session = await verifyUpstreamSession(request, upstreamOrigin);
  if (!session.valid || session.isGuest || !session.user_id || !UUID_RE.test(session.user_id)) {
    return jsonEdgeResponse(
      { error: 'Authenticated user session is required for Home-IP Tunnel.' },
      401,
      request,
      undefined,
      env
    );
  }
  const userId = session.user_id;

  const sbHeaders = (extra?: Record<string, string>): Record<string, string> =>
    buildSupabaseEdgeHeaders(apiKey, { Accept: 'application/json', ...(extra || {}) }, authBearer);

  const reqUrl = new URL(request.url);
  let body: Record<string, unknown> = {};
  if (request.method === 'POST') {
    body = ((await request.json().catch(() => ({}))) || {}) as Record<string, unknown>;
  }
  const action = String(body.action || reqUrl.searchParams.get('action') || 'status').trim();
  const activeCutoffIso = new Date(Date.now() - 45_000).toISOString();

  if (action === 'status') {
    const nodesRes = await fetchImpl(
      `${supabaseUrl}/rest/v1/home_ip_relay_nodes?user_id=eq.${encodeURIComponent(userId)}&enabled=is.true&last_heartbeat_at=gte.${encodeURIComponent(activeCutoffIso)}&order=last_heartbeat_at.desc&limit=5`,
      { headers: sbHeaders() }
    );
    const rows = nodesRes.ok
      ? ((await nodesRes.json().catch(() => [])) as Array<Record<string, unknown>>)
      : [];
    return jsonEdgeResponse(
      {
        online: rows.length > 0,
        nodes: rows.map((r) => ({
          nodeId: String(r.node_id || ''),
          deviceName: String(r.device_name || 'Desktop EXE'),
          os: String(r.os || 'windows'),
          lastHeartbeatAt: String(r.last_heartbeat_at || ''),
        })),
      },
      200,
      request,
      undefined,
      env
    );
  }

  if (action === 'worker_poll') {
    const rawNodeId = String(body.nodeId || 'exe-default').trim();
    const nodeId = NODE_ID_RE.test(rawNodeId) ? rawNodeId : 'exe-default';
    const deviceName = String(body.deviceName || 'SupremeAI Desktop EXE')
      .trim()
      .slice(0, 80);
    const os = String(body.os || 'windows')
      .trim()
      .slice(0, 24);
    const nowIso = new Date().toISOString();

    await fetchImpl(`${supabaseUrl}/rest/v1/home_ip_relay_nodes?on_conflict=user_id,node_id`, {
      method: 'POST',
      headers: sbHeaders({ Prefer: 'resolution=merge-duplicates,return=minimal' }),
      body: JSON.stringify({
        user_id: userId,
        node_id: nodeId,
        device_name: deviceName,
        os,
        enabled: true,
        last_heartbeat_at: nowIso,
        updated_at: nowIso,
      }),
    }).catch(() => null);

    const pendingRes = await fetchImpl(
      `${supabaseUrl}/rest/v1/home_ip_relay_jobs?user_id=eq.${encodeURIComponent(userId)}&status=eq.pending&order=created_at.asc&limit=1`,
      { headers: sbHeaders() }
    );
    const pendingRows = pendingRes.ok
      ? ((await pendingRes.json().catch(() => [])) as RelayJobRow[])
      : [];
    const candidate = pendingRows[0];
    if (!candidate) {
      return jsonEdgeResponse({ ok: true, job: null }, 200, request, undefined, env);
    }

    const claimRes = await fetchImpl(
      `${supabaseUrl}/rest/v1/home_ip_relay_jobs?id=eq.${encodeURIComponent(candidate.id)}&user_id=eq.${encodeURIComponent(userId)}&status=eq.pending`,
      {
        method: 'PATCH',
        headers: sbHeaders({ Prefer: 'return=representation' }),
        body: JSON.stringify({ status: 'claimed', node_id: nodeId, updated_at: nowIso }),
      }
    );
    const claimed = claimRes.ok ? ((await claimRes.json().catch(() => [])) as RelayJobRow[]) : [];
    const job = claimed[0];
    return jsonEdgeResponse(
      {
        ok: true,
        job: job
          ? {
              id: job.id,
              targetUrl: job.target_url,
              method: job.method || 'GET',
              cookieHeader: job.cookie_header || undefined,
              contentType: job.content_type || undefined,
              requestBody: job.request_body || undefined,
            }
          : null,
      },
      200,
      request,
      undefined,
      env
    );
  }

  if (action === 'worker_complete') {
    const jobId = String(body.jobId || '').trim();
    const rawNodeId = String(body.nodeId || 'exe-default').trim();
    if (!UUID_RE.test(jobId) || !NODE_ID_RE.test(rawNodeId)) {
      return jsonEdgeResponse({ error: 'Invalid jobId or nodeId.' }, 400, request, undefined, env);
    }
    const resObj =
      body.result && typeof body.result === 'object'
        ? (body.result as Record<string, unknown>)
        : null;
    const errMsg = typeof body.error === 'string' ? body.error.slice(0, 500) : null;
    const patchPayload = resObj
      ? {
          status: 'completed',
          response_status: Number(resObj.status) || 200,
          final_url: String(resObj.finalUrl || '').slice(0, 2048),
          response_content_type: String(resObj.contentType || 'text/html; charset=utf-8').slice(
            0,
            240
          ),
          response_body: String(resObj.body || '').slice(0, 2_000_000),
          captured_cookie_header: String(resObj.capturedCookieHeader || '').slice(0, 8192),
          updated_at: new Date().toISOString(),
        }
      : {
          status: 'failed',
          error_message: errMsg || 'Home-IP worker failed to fetch URL.',
          updated_at: new Date().toISOString(),
        };

    // Only update a claimed job belonging to the same user and node_id (#377).
    const patchRes = await fetchImpl(
      `${supabaseUrl}/rest/v1/home_ip_relay_jobs?id=eq.${encodeURIComponent(jobId)}&user_id=eq.${encodeURIComponent(userId)}&status=eq.claimed&node_id=eq.${encodeURIComponent(rawNodeId)}`,
      {
        method: 'PATCH',
        headers: sbHeaders({ Prefer: 'return=minimal' }),
        body: JSON.stringify(patchPayload),
      }
    );
    if (!patchRes.ok) {
      return jsonEdgeResponse(
        { error: 'Failed to persist Home-IP relay job completion.', status: patchRes.status },
        502,
        request,
        undefined,
        env
      );
    }
    return jsonEdgeResponse({ ok: true }, 200, request, undefined, env);
  }

  if (action === 'enqueue_and_wait') {
    const rateVerdict = checkEdgeSlidingRateLimit(
      relayEnqueueBuckets,
      userId,
      MAX_RELAY_ENQUEUE_PER_MIN,
      RELAY_RATE_WINDOW_MS,
      2048
    );
    if (!rateVerdict.allowed) {
      return jsonEdgeResponse(
        {
          error: 'Home-IP Tunnel rate limit exceeded. Please retry shortly.',
          code: 'relay_rate_limited',
        },
        429,
        request,
        { 'Retry-After': String(rateVerdict.retryAfterSec) },
        env
      );
    }

    const rawUrl = String(body.url || '').trim();
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      return jsonEdgeResponse({ error: 'Invalid URL.' }, 400, request, undefined, env);
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      return jsonEdgeResponse(
        { error: 'Only HTTP/HTTPS URLs are supported.' },
        400,
        request,
        undefined,
        env
      );
    }
    if (parsedUrl.username || parsedUrl.password) {
      return jsonEdgeResponse(
        { error: 'URLs containing embedded credentials are not permitted.' },
        400,
        request,
        undefined,
        env
      );
    }
    if (!ALLOWED_RELAY_PORTS.has(parsedUrl.port)) {
      return jsonEdgeResponse(
        { error: 'Only standard web ports (80 and 443) are permitted over Home-IP Tunnel.' },
        403,
        request,
        undefined,
        env
      );
    }
    if (isRestrictedEdgeHost(parsedUrl.hostname)) {
      return jsonEdgeResponse(
        { error: 'Private and loopback hosts are blocked.' },
        403,
        request,
        undefined,
        env
      );
    }
    if (await isKnownThreatUrlSafe(parsedUrl, threatChecker)) {
      return jsonEdgeResponse(
        {
          error: 'The requested URL is listed in a malware or phishing threat feed.',
          code: 'known_threat_url',
        },
        403,
        request,
        undefined,
        env
      );
    }

    const nodesRes = await fetchImpl(
      `${supabaseUrl}/rest/v1/home_ip_relay_nodes?user_id=eq.${encodeURIComponent(userId)}&enabled=is.true&last_heartbeat_at=gte.${encodeURIComponent(activeCutoffIso)}&limit=1`,
      { headers: sbHeaders() }
    );
    const onlineNodes = nodesRes.ok ? ((await nodesRes.json().catch(() => [])) as unknown[]) : [];
    if (onlineNodes.length === 0) {
      return jsonEdgeResponse(
        {
          error: 'No active Desktop EXE Home-IP Tunnel is online for this account.',
          code: 'home_node_offline',
        },
        503,
        request,
        undefined,
        env
      );
    }

    const method = String(body.method || 'GET')
      .trim()
      .toUpperCase()
      .slice(0, 12);
    if (!['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'].includes(method)) {
      return jsonEdgeResponse(
        { error: `Unsupported HTTP method: ${method}` },
        400,
        request,
        undefined,
        env
      );
    }
    const insertRes = await fetchImpl(`${supabaseUrl}/rest/v1/home_ip_relay_jobs`, {
      method: 'POST',
      headers: sbHeaders({ Prefer: 'return=representation' }),
      body: JSON.stringify({
        user_id: userId,
        status: 'pending',
        target_url: parsedUrl.toString(),
        method,
        cookie_header: typeof body.cookie === 'string' ? body.cookie.slice(0, 8192) : null,
        content_type: typeof body.contentType === 'string' ? body.contentType.slice(0, 240) : null,
        request_body: typeof body.body === 'string' ? body.body.slice(0, 256_000) : null,
      }),
    });
    const inserted = insertRes.ok
      ? ((await insertRes.json().catch(() => [])) as RelayJobRow[])
      : [];
    const createdJob = inserted[0];
    if (!createdJob) {
      return jsonEdgeResponse(
        { error: 'Could not enqueue Home-IP relay request.' },
        502,
        request,
        undefined,
        env
      );
    }

    const deadline = Date.now() + 14_000;
    let pollDelayMs = 200;
    while (Date.now() < deadline) {
      const remainingMs = deadline - Date.now();
      await sleep(Math.min(pollDelayMs, Math.max(remainingMs, 1)));
      pollDelayMs = Math.min(Math.round(pollDelayMs * 1.75), 1000);
      const checkRes = await fetchImpl(
        `${supabaseUrl}/rest/v1/home_ip_relay_jobs?id=eq.${encodeURIComponent(createdJob.id)}&user_id=eq.${encodeURIComponent(userId)}&limit=1`,
        { headers: sbHeaders() }
      );
      const rows = checkRes.ok ? ((await checkRes.json().catch(() => [])) as RelayJobRow[]) : [];
      const current = rows[0];
      if (!current) break;
      if (current.status === 'completed' || current.status === 'failed') {
        await fetchImpl(
          `${supabaseUrl}/rest/v1/home_ip_relay_jobs?id=eq.${encodeURIComponent(createdJob.id)}&user_id=eq.${encodeURIComponent(userId)}`,
          { method: 'DELETE', headers: sbHeaders({ Prefer: 'return=minimal' }) }
        ).catch(() => null);

        if (current.status === 'failed') {
          return jsonEdgeResponse(
            { error: current.error_message || 'Home-IP fetch failed.', code: 'home_fetch_failed' },
            502,
            request,
            undefined,
            env
          );
        }
        const headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8' });
        applyCorsHeaders(headers, request.headers.get('Origin'), reqUrl.origin, env);
        return new Response(
          JSON.stringify({
            ok: true,
            relayedVia: 'home-ip-tunnel',
            status: current.response_status || 200,
            finalUrl: current.final_url || parsedUrl.toString(),
            contentType: current.response_content_type || 'text/html; charset=utf-8',
            body: current.response_body || '',
            capturedCookieHeader: current.captured_cookie_header || '',
          }),
          { status: 200, headers }
        );
      }
    }

    return jsonEdgeResponse(
      { error: 'Timed out waiting for Home-IP Desktop Tunnel.', code: 'home_timeout' },
      504,
      request,
      undefined,
      env
    );
  }

  return jsonEdgeResponse({ error: 'Unsupported action.' }, 400, request, undefined, env);
}

/**
 * HTTP স্তর — `onRequest` pure handler কে রেজিস্ট্রি করে (Node mount ও Edge
 * honoAdapter দুটোই একই ফাইল ব্যবহার করে)। OPTIONS হ্যান্ডলার নিজেও পড়ে
 * (Node-এ honoAdapter নেই; Edge-এ adapter preflight আগে ধরে, ডুপ্লিকেট harmless)।
 */
export function createWorkspaceHomeRelayRoutes(): Hono<ApiEnv> {
  const app = new Hono<ApiEnv>();
  app.all('/api/workspace/home-relay', (c: ApiContext) =>
    onRequest({ request: c.req.raw, env: (c.env ?? {}) as Record<string, string | undefined> })
  );
  return app;
}
