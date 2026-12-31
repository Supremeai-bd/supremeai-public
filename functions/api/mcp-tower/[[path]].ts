import {
  createAdminPagesRelay,
  onRequestViaEdgeGateway,
  type PagesContext,
} from '../../_lib/edgeHelpers';

const PUBLIC_READ_ONLY = new Set(['health', 'services', 'deployments', 'stream', 'release']);
const adminRelay = createAdminPagesRelay();

export function isPublicTowerRequest(method: string, sub: string): boolean {
  return (method === 'GET' || method === 'HEAD') && PUBLIC_READ_ONLY.has(sub);
}

/**
 * বাংলা মন্তব্য: `/api/mcp-tower/stream` (SSE) — `supremeai-core-edge`-এ stream
 * হ্যান্ডলার না থাকায় আগে 404 দিত এবং Service Health পেজে "Connecting Stream..."
 * আটকে থাকত। এখন `/api/mcp-tower/services` থেকে লাইভ স্ন্যাপশট নিয়ে বৈধ SSE
 * `init` ইভেন্ট পাঠায়।
 */
async function handleTowerStream(context: PagesContext): Promise<Response> {
  const servicesUrl = new URL(context.request.url);
  servicesUrl.pathname = '/api/mcp-tower/services';
  const servicesReq = new Request(servicesUrl.toString(), {
    method: 'GET',
    headers: context.request.headers,
  });

  let services: unknown[] = [];
  try {
    const res = await onRequestViaEdgeGateway({ ...context, request: servicesReq });
    if (res.ok) {
      const data = (await res.json()) as { services?: unknown[] };
      if (Array.isArray(data?.services)) {
        services = data.services;
      }
    }
  } catch {
    // fail-open: heartbeat/init with empty services so UI does not hang on 404
  }

  const payload = JSON.stringify({
    type: 'init',
    timestamp: Date.now(),
    services,
  });
  const body = `data: ${payload}\n\n`;
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}

/** W2 hard-cut — ক্যানোনিক্যাল উৎস: `supremeai-core-edge` (`/api/mcp-tower/*`)। */
export async function onRequest(context: PagesContext): Promise<Response> {
  const sub = new URL(context.request.url).pathname.replace(/^\/api\/mcp-tower\/?/, '').trim();
  if (sub === 'stream' && context.request.method === 'GET') {
    return handleTowerStream(context);
  }
  if (isPublicTowerRequest(context.request.method, sub)) {
    return onRequestViaEdgeGateway(context);
  }
  return adminRelay(context);
}
