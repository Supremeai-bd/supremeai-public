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

/** W2 hard-cut — ক্যানোনিক্যাল উৎস: `supremeai-core-edge` (`/api/mcp-tower/*`)। */
export async function onRequest(context: PagesContext): Promise<Response> {
  const sub = new URL(context.request.url).pathname.replace(/^\/api\/mcp-tower\/?/, '').trim();
  if (isPublicTowerRequest(context.request.method, sub)) {
    return onRequestViaEdgeGateway(context);
  }
  return adminRelay(context);
}
