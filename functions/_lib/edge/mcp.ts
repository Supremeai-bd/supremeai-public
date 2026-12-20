// বাংলা মন্তব্য (#2114): MCP Tower JSON-RPC 2.0 client (Edge Web Standards) —
// origin resolver, session cache ও stale-session re-initialize সহ।
import { fetchWithTimeout, resolveUnifiedApiKey } from './http';
import { findLastSseJsonFrame } from '../../../src/shared/sseFrames';

import { DEFAULT_MCP_TOWER_ORIGIN } from './response';

export function resolveMcpTowerOrigin(env?: Record<string, string | undefined>): string {
  return (env?.SUPREMEAI_MCP_TOWER_ORIGIN || DEFAULT_MCP_TOWER_ORIGIN).replace(/\/+$/, '');
}

export function resolveMcpRpcCandidates(env?: Record<string, string | undefined>): string[] {
  const origin = resolveMcpTowerOrigin(env);
  // বাংলা মন্তব্য (#2230 1C/A6): agent key এখন শুধু config (MCP_TOWER_AGENT_KEY) থেকে —
  // 'federated_bridge_agent' hardcode default সরানো হয়েছে; key ছাড়া generic /mcp।
  const agentKey = env?.MCP_TOWER_AGENT_KEY?.trim() || '';
  if (env?.SUPREMEAI_MCP_TOWER_URL?.trim()) {
    const custom = env.SUPREMEAI_MCP_TOWER_URL.trim();
    if (!(custom.endsWith('/mcp') && !custom.includes('/agents/'))) {
      return [custom, `${origin}/mcp`];
    }
    return agentKey ? [custom, `${origin}/agents/${agentKey}/mcp`] : [custom, `${origin}/mcp`];
  }
  return agentKey ? [`${origin}/agents/${agentKey}/mcp`, `${origin}/mcp`] : [`${origin}/mcp`];
}

export function resolveMcpRpcUrl(env?: Record<string, string | undefined>): string {
  return resolveMcpRpcCandidates(env)[0];
}

// --- Lightweight MCP JSON-RPC 2.0 Client (Edge Web Standards) ---
interface McpJsonRpcEnvelope {
  error?: { message?: string } | string;
  result?: Record<string, unknown>;
}

function parseMcpSseOrJson(raw: string): McpJsonRpcEnvelope | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return JSON.parse(trimmed) as McpJsonRpcEnvelope;
    } catch {
      return null;
    }
  }
  return findLastSseJsonFrame(trimmed) as McpJsonRpcEnvelope | null;
}

const MCP_EDGE_SESSION_TTL_MS = 10 * 60 * 1000;
const mcpEdgeSessionCache = new Map<string, { sessionId: string; expiresAtMs: number }>();

export function clearMcpEdgeSessionCache(): void {
  mcpEdgeSessionCache.clear();
}

function mcpSessionCacheKey(rpcUrl: string, bearer: string): string {
  return `${rpcUrl}|${bearer ? bearer.slice(-8) : 'anon'}`;
}

function isStaleMcpSessionError(status: number, bodyText: string): boolean {
  if (status === 404 || status === 410) return true;
  if (!bodyText) return false;
  return /session[\s_-]*(?:id\s*)?(?:not[\s_-]*found|expired|invalid|unknown)|unknown\s+session/i.test(
    bodyText
  );
}

async function openMcpEdgeSession(
  rpcUrl: string,
  baseHeaders: Record<string, string>,
  cacheKey: string
): Promise<{ sessionId: string | null; status: number }> {
  const initRes = await fetchWithTimeout(
    rpcUrl,
    {
      method: 'POST',
      headers: baseHeaders,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'supremeai-pages-edge-bridge', version: '2.5.0' },
        },
      }),
    },
    6500
  );

  if (!initRes.ok) {
    return { sessionId: null, status: initRes.status };
  }

  const sid = initRes.headers.get('mcp-session-id');
  const notifyHeaders: Record<string, string> = {
    ...baseHeaders,
    ...(sid ? { 'mcp-session-id': sid } : {}),
  };

  await fetchWithTimeout(
    rpcUrl,
    {
      method: 'POST',
      headers: notifyHeaders,
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    },
    3000
  ).catch((err: unknown) => {
    console.warn(
      '[edge:mcp] notifications/initialized handshake warning:',
      err instanceof Error ? err.message : String(err)
    );
  });

  if (sid) {
    mcpEdgeSessionCache.set(cacheKey, {
      sessionId: sid,
      expiresAtMs: Date.now() + MCP_EDGE_SESSION_TTL_MS,
    });
  }
  return { sessionId: sid, status: initRes.status };
}

export async function callMcpTowerRpc(
  env: Record<string, string | undefined> | undefined,
  method: 'tools/list' | 'tools/call' | 'resources/list' | 'resources/read',
  params: Record<string, unknown> = {},
  timeoutMs: number = 8500
): Promise<Record<string, unknown>> {
  const candidates = resolveMcpRpcCandidates(env);
  const baseHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };
  const towerBearer = env?.SUPREMEAI_TOWER_TOKEN?.trim() || resolveUnifiedApiKey(env);
  if (towerBearer) {
    baseHeaders['Authorization'] = `Bearer ${towerBearer}`;
  }

  let lastError: Error | null = null;
  for (const rpcUrl of candidates) {
    try {
      const cacheKey = mcpSessionCacheKey(rpcUrl, towerBearer);
      const cached = mcpEdgeSessionCache.get(cacheKey);
      let sid: string | null = null;
      let usedCachedSession = false;

      if (cached && Date.now() < cached.expiresAtMs) {
        sid = cached.sessionId;
        usedCachedSession = true;
      } else {
        mcpEdgeSessionCache.delete(cacheKey);
        const opened = await openMcpEdgeSession(rpcUrl, baseHeaders, cacheKey);
        if (opened.status < 200 || opened.status >= 300) {
          if (opened.status === 404 || opened.status === 403) {
            lastError = new Error(`MCP initialize returned HTTP ${opened.status}`);
            continue;
          }
          throw new Error(`MCP initialize returned HTTP ${opened.status}`);
        }
        sid = opened.sessionId;
      }

      const invokeMethod = async (activeSid: string | null) =>
        fetchWithTimeout(
          rpcUrl,
          {
            method: 'POST',
            headers: {
              ...baseHeaders,
              ...(activeSid ? { 'mcp-session-id': activeSid } : {}),
            },
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: Date.now(),
              method,
              params,
            }),
          },
          timeoutMs
        );

      let rpcRes = await invokeMethod(sid);
      let rawText = await rpcRes.text();

      // বাংলা মন্তব্য (#364 / supremeai#1063): Render hibernate/deploy-এর কারণে ক্যাশড MCP সেশন
      // মারা গেলে (HTTP 404/410 বা session_not_found) একবার স্বয়ংক্রিয় re-initialize করে পুনরায় কল করা হয়।
      if (
        usedCachedSession &&
        (!rpcRes.ok || rawText.includes('"error"')) &&
        isStaleMcpSessionError(rpcRes.status, rawText)
      ) {
        mcpEdgeSessionCache.delete(cacheKey);
        const reopened = await openMcpEdgeSession(rpcUrl, baseHeaders, cacheKey);
        if (reopened.status < 200 || reopened.status >= 300) {
          throw new Error(`MCP re-initialize returned HTTP ${reopened.status}`);
        }
        sid = reopened.sessionId;
        rpcRes = await invokeMethod(sid);
        rawText = await rpcRes.text();
      }

      if (!rpcRes.ok) {
        throw new Error(`MCP ${method} failed with HTTP ${rpcRes.status}`);
      }

      const parsed = parseMcpSseOrJson(rawText);
      if (!parsed) {
        throw new Error(`Unparseable MCP payload for ${method}`);
      }
      if (parsed.error) {
        const errMsg =
          typeof parsed.error === 'object' && parsed.error
            ? parsed.error.message || JSON.stringify(parsed.error)
            : String(parsed.error);
        throw new Error(errMsg);
      }
      return parsed.result ?? {};
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  throw lastError || new Error('All MCP Tower RPC endpoints unreachable');
}
