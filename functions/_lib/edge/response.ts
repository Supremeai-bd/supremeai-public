// বাংলা মন্তব্য (#2114): edge contract surface — shared types, canonical
// constants আর JSON/error response builders। কোনো importer-এর import
// বদলানো হয়নি: সবাই আগের মতো `../edgeHelpers` (barrel) থেকেই পায়।
import {
  DEFAULT_BACKEND_ORIGIN as CANONICAL_BACKEND_ORIGIN,
  DEFAULT_MCP_TOWER_ORIGIN as CANONICAL_MCP_TOWER_ORIGIN,
} from '../../../src/config/platformEndpoints';

import { applyCorsHeaders, handleCorsPreflight } from './cors';

export type EdgeBindings = Record<string, string | undefined>;

export interface PagesContext {
  env?: EdgeBindings;
  params?: Record<string, string | string[] | undefined>;
  waitUntil?: (promise: Promise<unknown>) => void;
  request: Request;
}

export const DEFAULT_UPSTREAM_ORIGIN = CANONICAL_BACKEND_ORIGIN;
export const DEFAULT_MCP_TOWER_ORIGIN = CANONICAL_MCP_TOWER_ORIGIN;

export function guardEdgePostMethod(request: Request, env?: EdgeBindings): Response | null {
  if (request.method === 'OPTIONS') return handleCorsPreflight(request, env);
  if (request.method !== 'POST') {
    return jsonEdgeResponse({ error: 'Method not allowed' }, 405, request, undefined, env);
  }
  return null;
}

export function jsonEdgeResponse(
  data: unknown,
  status: number,
  request: Request,
  extraHeaders?: Record<string, string>,
  env?: Record<string, string | undefined>
): Response {
  const incomingUrl = new URL(request.url);
  const requestOrigin = request.headers.get('Origin');
  const headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8' });
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      headers.set(k, v);
    }
  }
  applyCorsHeaders(headers, requestOrigin, incomingUrl.origin, env);
  return new Response(JSON.stringify(data), { status, headers });
}
