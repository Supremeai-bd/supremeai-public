/**
 * Node wiring for the shared admin-control-plane Hono route (W5, #582)।
 *
 * `registerControlPlaneRoutes` (server.ts L566, listen-এর আগে) এখানে install করে —
 * auth guard adapter + durable audit + TOTP verifier + **federation defer**: Hono
 * থেকে `next()` সম্ভব নয়, তাই ঘরের বাইরের অ্যাকশন (non-probe topology) আগের
 * Express `next()`-এর বিকল্প হিসেবে সরাসরি এই forwarder দিয়ে gateway-তে যায়
 * (hop-header strip + XFF normalize + timeout — federationProxy-এর নিয়ম)।
 */
import type { ApiContext } from '../api/app';
import type { ControlPlaneDeps } from '../api/routes/adminControlPlane';
import { createPlainRequestAudit } from './plainRequestAudit';
import { adaptExpressGuard } from './workspaceNodeDeps';
import { verifyTotpToken } from './totp';
import { FEDERATION_PROXY_HOP_HEADERS } from './federationProxy';
import { normalizeClientIp } from './httpGuards';
import { isLongRunningApiPath } from '../utils/longTaskRuntime';
import { resolveBackendOrigin } from './backendOrigin';

/** startServer install করার আগে খালি — প্রতি request-ে পড়া হয় বলে দেরীতেও কাজ করে। */
export const nodeControlPlaneDeps: ControlPlaneDeps = {};

/**
 * পুরোনী Express টপোলজি non-probe `next()` → federation catch-all প্রবাহের
 * Hono সমতুল্য: web `Request` থেকে gateway-তে forward (JSON; SSE নয় — এই
 * তিনটি রাউটই JSON)। client XFF spoof বন্ধ = federationProxy-এর মতোই
 * (হপ হেডার স্ট্রিপ + normalize করা IP আবার বসানো)।
 */
export async function forwardControlPlaneToGateway(args: {
  request: Request;
  body: Record<string, unknown>;
}): Promise<globalThis.Response> {
  const { request, body } = args;
  const incomingUrl = new URL(request.url);
  const gatewayBase = (process.env.SUPREMEAI_CORE_URL?.trim() || resolveBackendOrigin()).replace(
    /\/+$/,
    ''
  );
  const targetUrl = `${gatewayBase}${incomingUrl.pathname}${incomingUrl.search}`;

  const upstreamHeaders: Record<string, string> = { Accept: 'application/json' };
  request.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (FEDERATION_PROXY_HOP_HEADERS.has(lower)) return;
    upstreamHeaders[key] = value;
  });
  if (!upstreamHeaders.accept || upstreamHeaders.accept === '*/*') {
    upstreamHeaders.accept = 'application/json';
  }
  const forwarded = String(request.headers.get('x-forwarded-for') || '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  upstreamHeaders['x-forwarded-for'] = normalizeClientIp(
    forwarded[forwarded.length - 1] || 'unknown'
  );

  const hasBody = Object.keys(body).length > 0;
  const controller = new AbortController();
  const timeoutMs = isLongRunningApiPath(incomingUrl.pathname) ? 120_000 : 25_000;
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const upstream = await fetch(targetUrl, {
      method: request.method,
      headers: upstreamHeaders,
      body: hasBody ? JSON.stringify(body) : undefined,
      signal: controller.signal,
      redirect: 'manual',
    });
    const responseHeaders = new Headers(upstream.headers);
    for (const header of [
      'content-encoding',
      'content-length',
      'transfer-encoding',
      'connection',
      'keep-alive',
      ...FEDERATION_PROXY_HOP_HEADERS,
    ]) {
      responseHeaders.delete(header);
    }
    responseHeaders.set('X-SupremeAI-Proxy', 'federation');
    const text = await upstream.text();
    return new Response(text, { status: upstream.status, headers: responseHeaders });
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    const timedOut = error instanceof Error && error.name === 'AbortError';
    return globalThis.Response.json(
      {
        success: false,
        error: timedOut ? 'Federation upstream timeout' : 'Federation upstream unreachable',
        detail,
        upstreamPath: incomingUrl.pathname,
        retryable: true,
      },
      { status: timedOut ? 504 : 502 }
    );
  } finally {
    clearTimeout(timeout);
  }
}

export function installControlPlaneNodeDeps(ctx: {
  /** prod: `requireAdminMiddleware`; হার্নেস না দিলে auth-less (পুরোনো আচরণ)। */
  guard?: Parameters<typeof adaptExpressGuard>[0];
  recordAudit: (
    actor: string,
    action: string,
    resource: string,
    details: string,
    req?: never
  ) => unknown;
}): void {
  const guard = ctx.guard ? adaptExpressGuard(ctx.guard) : undefined;
  Object.assign(nodeControlPlaneDeps, {
    authenticate: guard ? (c: ApiContext) => guard(c.req.raw) : undefined,
    recordAudit: createPlainRequestAudit(ctx.recordAudit),
    // node:crypto TOTP — Edge এটা পায় না (totp → 503), সেটাই superset নয়, runtime সীমা।
    verifyTotp: verifyTotpToken,
    onNonExecute: (args: { request: Request; body: Record<string, unknown> }) =>
      forwardControlPlaneToGateway(args),
  });
}
