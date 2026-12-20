// বাংলা মন্তব্য (#2114): outbound edge HTTP primitives — env origin/key
// resolver, SSRF/host guard, timeout fetch, rate-limiter ও LLM completion
// collector। সব কলার আগের মতো `../edgeHelpers` (barrel) থেকেই পায়।
import { isPrivateOrReservedIpLiteral } from '../../../src/shared/ipClassifier';
import { stripSensitiveHeadersOnCrossOriginRedirect } from '../../../src/shared/redirectRequestHeaders';

import { DEFAULT_UPSTREAM_ORIGIN } from './response';

export { isPrivateOrReservedIpLiteral };

export function resolveUpstreamOrigin(env?: Record<string, string | undefined>): string {
  return (env?.SUPREMEAI_CORE_URL || env?.SUPREMEAI_BACKEND_URL || DEFAULT_UPSTREAM_ORIGIN)
    .trim()
    .replace(/\/+$/, '');
}

export type BlueGreenBackendRole = 'api' | 'worker' | 'mcp';

const BLUE_GREEN_KV_KEYS: Record<BlueGreenBackendRole, string> = {
  api: 'ACTIVE_API_BACKEND',
  worker: 'ACTIVE_WORKER_BACKEND',
  mcp: 'ACTIVE_MCP_BACKEND',
};

interface KvNamespaceLike {
  get(key: string): Promise<string | null>;
}

/**
 * Resolve active Blue/Green backend origin from Cloudflare KV (`SUPREMEAI_KV` or `BLUE_GREEN_KV`),
 * falling back to environment variables / `DEFAULT_UPSTREAM_ORIGIN`.
 */
export async function resolveActiveBackendOrigin(
  env: Record<string, unknown> | undefined,
  role: BlueGreenBackendRole = 'api'
): Promise<string> {
  const kv = (env?.SUPREMEAI_KV || env?.BLUE_GREEN_KV) as KvNamespaceLike | undefined;
  if (kv && typeof kv.get === 'function') {
    try {
      const val = await kv.get(BLUE_GREEN_KV_KEYS[role]);
      if (val && /^https:\/\/[a-z0-9.-]+$/i.test(val.trim())) {
        return val.trim().replace(/\/+$/, '');
      }
    } catch {
      // KV unavailable: fall back to static env/default
    }
  }
  const strEnv = env as Record<string, string | undefined> | undefined;
  if (role === 'worker') {
    return (strEnv?.SUPREMEAI_WORKER_URL || resolveUpstreamOrigin(strEnv)).trim().replace(/\/+$/, '');
  }
  if (role === 'mcp') {
    return (strEnv?.MCP_TOWER_URL || resolveUpstreamOrigin(strEnv)).trim().replace(/\/+$/, '');
  }
  return resolveUpstreamOrigin(strEnv);
}

export function resolveUnifiedApiKey(env?: Record<string, string | undefined>): string {
  return String(env?.SUPREMEAI_API_KEY || env?.SUPREMEAI_API_TOKEN || '').trim();
}

export function resolveEdgeGatewayOrigin(env?: Record<string, string | undefined>): string {
  return (env?.SUPREMEAI_EDGE_GATEWAY_URL || '').trim().replace(/\/+$/, '');
}

export { isSafeGitHubRepoSlug } from '../../../src/shared/githubRepoSlug';

export function validateEdgeGitLabHost(
  rawHost: string | null | undefined,
  configuredHost?: string
): { valid: true; origin: string } | { valid: false; reason: string } {
  const fallback = (configuredHost || 'https://gitlab.com').trim().replace(/\/+$/, '');
  const candidate = (rawHost || '').trim().replace(/\/+$/, '') || fallback;

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { valid: false, reason: 'Invalid GitLab host URL.' };
  }

  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    return { valid: false, reason: 'GitLab host must be a valid https:// origin.' };
  }
  if (parsed.pathname !== '/' && parsed.pathname !== '') {
    return { valid: false, reason: 'GitLab host must not include a path.' };
  }

  const allowedOrigins = new Set<string>(['https://gitlab.com']);
  if (configuredHost?.trim()) {
    try {
      const cfg = new URL(configuredHost.trim());
      if (cfg.protocol === 'https:') allowedOrigins.add(cfg.origin);
    } catch {
      // ignore invalid env value
    }
  }

  if (!allowedOrigins.has(parsed.origin)) {
    return {
      valid: false,
      reason:
        'Untrusted GitLab host. Only https://gitlab.com or configured GITLAB_HOST is permitted.',
    };
  }
  return { valid: true, origin: parsed.origin };
}

export function isRestrictedEdgeHost(hostname: string): boolean {
  const host = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === 'metadata.google.internal' ||
    host === 'metadata' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    return true;
  }
  // Audit 2026-11-24 (item 3.1): parse IP literals properly instead of the old
  // blanket startsWith('fc')/'fd')/'fe80:' checks, which wrongly blocked public
  // domains like fcbarcelona.com / fdroid.org while missing shorthand IPv4
  // literals ("127.1", "2130706433"). ULA fc00::/7, link-local fe80::/10,
  // multicast ff00::/8, NAT64 64:ff9b::/96 and IPv4-mapped forms are handled by
  // the literal parser below; DNS-rebinding resolution checks remain a
  // deployment-level concern (the Edge runtime cannot resolve DNS).
  const literal = isPrivateOrReservedIpLiteral(host);
  if (literal !== null) return literal;
  return false;
}

export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs: number = 8500
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function safeEdgeFetch(
  initialUrl: string | URL,
  init: RequestInit = {},
  timeoutMs: number = 10000,
  maxRedirects: number = 5,
  beforeRequest?: (target: URL) => Promise<void>
): Promise<Response> {
  let currentUrl = typeof initialUrl === 'string' ? new URL(initialUrl) : initialUrl;
  let currentInit: RequestInit = { ...init, redirect: 'manual' };

  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (currentUrl.protocol !== 'http:' && currentUrl.protocol !== 'https:') {
      throw new Error('Only http:// and https:// URLs are permitted.');
    }
    if (isRestrictedEdgeHost(currentUrl.hostname)) {
      throw new Error('Access to private network or metadata addresses is restricted.');
    }
    await beforeRequest?.(currentUrl);

    const res = await fetchWithTimeout(currentUrl.toString(), currentInit, timeoutMs);
    if (
      res.status === 301 ||
      res.status === 302 ||
      res.status === 303 ||
      res.status === 307 ||
      res.status === 308
    ) {
      const location = res.headers.get('location');
      if (!location) return res;
      if (hop === maxRedirects) {
        throw new Error('Too many redirects.');
      }
      const previousOrigin = currentUrl.origin;
      currentUrl = new URL(location, currentUrl);
      // Audit 2026-11-24 (item 1.2): never leak session credentials to a new origin.
      currentInit = stripSensitiveHeadersOnCrossOriginRedirect(
        currentInit,
        previousOrigin,
        currentUrl.origin
      );
      if (
        res.status === 303 ||
        ((res.status === 301 || res.status === 302) &&
          currentInit.method &&
          currentInit.method.toUpperCase() === 'POST')
      ) {
        currentInit = { ...currentInit, method: 'GET', body: undefined };
      }
      continue;
    }
    return res;
  }

  throw new Error('Redirect limit exceeded.');
}

export async function extractLlmCompletionText(
  upstreamOrigin: string,
  authHeaders: Record<string, string>,
  payload: Record<string, unknown>,
  timeoutMs: number = 14000
): Promise<string> {
  const trySingleModel = async (candidateModel: unknown): Promise<string> => {
    const reqPayload =
      typeof candidateModel === 'string' && candidateModel
        ? { ...payload, model: candidateModel }
        : payload;

    // 1. Try OpenAI-compatible non-streaming /v1/chat/completions
    const nonStreamRes = await fetchWithTimeout(
      `${upstreamOrigin}/v1/chat/completions`,
      {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ ...reqPayload, stream: false }),
      },
      timeoutMs
    ).catch(() => null);

    if (nonStreamRes?.ok) {
      const json = (await nonStreamRes.json().catch(() => null)) as {
        choices?: Array<{ message?: { content?: string }; text?: string }>;
        text?: string;
        error?: unknown;
      } | null;
      const text =
        json?.choices?.[0]?.message?.content ?? json?.choices?.[0]?.text ?? json?.text ?? '';
      if (typeof text === 'string' && text.trim()) {
        return text.trim();
      }
    }

    // 2. Fallback to collecting SSE from /api/v1/stream/chat
    const streamRes = await fetchWithTimeout(
      `${upstreamOrigin}/api/v1/stream/chat`,
      {
        method: 'POST',
        headers: {
          ...authHeaders,
          Accept: 'text/event-stream',
        },
        body: JSON.stringify({ ...reqPayload, stream: true }),
      },
      timeoutMs
    ).catch(() => null);

    if (!streamRes?.ok || !streamRes.body) return '';
    const reader = streamRes.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let collected = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const dataStr = trimmed.slice(5).trim();
        if (dataStr === '[DONE]') break;
        try {
          const parsed = JSON.parse(dataStr);
          if (parsed?.error && !collected) {
            return '';
          }
          const chunk = parsed?.choices?.[0]?.delta?.content ?? parsed?.text ?? '';
          if (typeof chunk === 'string') collected += chunk;
        } catch {
          // Ignore partial frames
        }
      }
    }

    return collected.trim();
  };

  const primaryModel = typeof payload.model === 'string' ? payload.model.trim() : '';
  const firstText = await trySingleModel(primaryModel || undefined);
  if (firstText) return firstText;

  // বাংলা মন্তব্য: নির্দিষ্ট স্লট (যেমন supreme-reason / supreme-deep) আপস্ট্রিমে "Upstream stream failed"
  // দিলে স্বয়ংক্রিয়ভাবে ক্রমান্বয়ে `supreme-core` → `supreme-spark`-এ রুট করে উত্তর নিশ্চিত করা হয়।
  const fallbackChain = ['supreme-core', 'supreme-spark'].filter(
    (m) => m !== primaryModel && primaryModel !== ''
  );
  for (const fallbackModel of fallbackChain) {
    const recovered = await trySingleModel(fallbackModel);
    if (recovered) return recovered;
  }

  return '';
}

/**
 * বাংলা মন্তব্য: সমস্ত এজ এন্ডপয়েন্টের জন্য অভিন্ন স্লাইডিং-উইন্ডো রেট-লিমিটার (SSOT — #377)।
 */
export function checkEdgeSlidingRateLimit(
  buckets: Map<string, number[]>,
  bucketKey: string,
  maxRequests: number,
  windowMs: number = 60_000,
  maxBuckets: number = 4096
): { allowed: true } | { allowed: false; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  const recent = (buckets.get(bucketKey) || []).filter((ts) => ts > cutoff);
  if (recent.length >= maxRequests) {
    const oldest = recent[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    buckets.set(bucketKey, recent);
    return { allowed: false, retryAfterSec };
  }
  recent.push(now);
  if (!buckets.has(bucketKey) && buckets.size >= maxBuckets) {
    const firstKey = buckets.keys().next().value;
    if (firstKey !== undefined) buckets.delete(firstKey);
  }
  buckets.set(bucketKey, recent);
  return { allowed: true };
}
