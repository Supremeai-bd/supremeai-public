/**
 * বাংলা মন্তব্য: `/v1/chat/completions` (OpenAI-compatible Edge Endpoint for VS Code VSIX, SDK & IDE Clients)।
 * অডিট হার্ডেনিং (#377):
 * ১) অযাচাইকৃত বট/স্ক্যানারের কাছে সার্ভারের মাস্টার `SUPREMEAI_API_KEY` ফাঁস বা ইনজেক্ট করা সম্পূর্ণ নিষিদ্ধ — কলারের নিজস্ব ভ্যালিড Bearer / X-SupremeAI-Key / সেশন কুকি বাধ্যতামূলক।
 * ২) ব্রাউজার ক্রস-অরিজিন কল (`Origin` হেডার)-এ কঠোর CORS allowlist (`403`)।
 * ৩) পার-কলার/পার-আইপি স্লাইডিং-উইন্ডো রেট-লিমিটিং (`429` + `Retry-After`)।
 * ৪) পে-লোড সাইজ (১২৮ KB), মেসেজ সংখ্যা (৬৪), মোট ক্যারেক্টার বাজেট (১,২০,০০০) এবং `max_tokens` (`1..4096`) ক্যাপ ও ফিল্ড অ্যালাউলিস্টিং।
 */
import {
  type PagesContext,
  applyCorsHeaders,
  checkEdgeSlidingRateLimit,
  extractLlmCompletionText,
  guardEdgePostMethod,
  isAllowedEdgeOrigin,
  jsonEdgeResponse,
  resolveEdgeGatewayOrigin,
  resolveUpstreamOrigin,
} from '../../_lib/edgeHelpers';

interface CompletionMessage {
  role?: string;
  content: string | Record<string, unknown>[];
}

const MAX_BODY_BYTES = 128 * 1024;
const MAX_MESSAGES_COUNT = 64;
const MAX_TOTAL_CONTENT_CHARS = 120_000;
const DEFAULT_MAX_TOKENS = 1024;
const MAX_COMPLETION_TOKENS = 4096;
const RATE_WINDOW_MS = 60_000;
const DEFAULT_MAX_RPM = 24;
const PLACEHOLDER_KEYS = new Set(['guest', 'demo', 'public-guest', 'anonymous', 'null', 'undefined']);

const completionRateBuckets = new Map<string, number[]>();

export function resetV1ChatRateLimitForTests(): void {
  completionRateBuckets.clear();
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

// বাংলা মন্তব্য: প্লেসহোল্ডার ("guest", "demo") প্রত্যাখ্যান করে কেবল কলারের প্রকৃত টোকেন বা সেশন কুকি বের করে
function extractCallerAuthHeaders(request: Request): {
  headers: Record<string, string>;
  callerIdentity: string;
} | null {
  const rawAuth = (request.headers.get('Authorization') || '').trim();
  const bearer = rawAuth.toLowerCase().startsWith('bearer ') ? rawAuth.slice(7).trim() : '';
  const apiKey = (
    request.headers.get('X-SupremeAI-Key') ||
    request.headers.get('X-API-Key') ||
    ''
  ).trim();
  const cookie = (request.headers.get('Cookie') || '').trim();

  const cleanBearer =
    bearer && !PLACEHOLDER_KEYS.has(bearer.toLowerCase()) && bearer.length <= 2048 ? bearer : '';
  const cleanKey =
    apiKey && !PLACEHOLDER_KEYS.has(apiKey.toLowerCase()) && apiKey.length <= 2048 ? apiKey : '';

  if (!cleanBearer && !cleanKey && !cookie) {
    return null;
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (cleanBearer) {
    headers['Authorization'] = `Bearer ${cleanBearer}`;
  } else if (cleanKey) {
    headers['Authorization'] = `Bearer ${cleanKey}`;
  }
  if (cleanKey) {
    headers['X-SupremeAI-Key'] = cleanKey;
  }
  if (cookie) {
    headers['Cookie'] = cookie;
  }

  const tokenSeed = cleanBearer || cleanKey || cookie.slice(0, 96);
  return {
    headers,
    callerIdentity: `tok:${tokenSeed.slice(0, 48)}`,
  };
}

function clampNumber(val: unknown, min: number, max: number): number | undefined {
  if (typeof val !== 'number' || !Number.isFinite(val)) return undefined;
  return Math.min(max, Math.max(min, val));
}

export async function onRequest(
  context: PagesContext,
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  const methodErr = guardEdgePostMethod(context.request, context.env);
  if (methodErr) return methodErr;

  const request = context.request;
  const env = context.env || {};
  const incomingUrl = new URL(request.url);
  const requestOrigin = request.headers.get('Origin');

  // বাংলা মন্তব্য: ব্রাউজার থেকে অবিশ্বস্ত থার্ড-পার্টি অরিজিনের ক্রস-অরিজিন কল হার্ড-ব্লক করা হচ্ছে
  if (requestOrigin && !isAllowedEdgeOrigin(requestOrigin, incomingUrl.origin, env)) {
    return jsonEdgeResponse(
      {
        error: {
          message: 'Origin is not permitted for /v1/chat/completions.',
          type: 'permission_error',
          code: 'forbidden_origin',
        },
      },
      403,
      request,
      undefined,
      env
    );
  }

  const callerAuth = extractCallerAuthHeaders(request);
  if (!callerAuth) {
    return jsonEdgeResponse(
      {
        error: {
          message:
            'Authentication required. Provide a valid Bearer token or X-SupremeAI-Key header.',
          type: 'authentication_error',
          code: 'missing_api_key',
        },
      },
      401,
      request,
      undefined,
      env
    );
  }

  const clientIp = (
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0] ||
    'unknown'
  ).trim();
  const maxRpm = Math.max(1, Number(env.V1_CHAT_MAX_RPM) || DEFAULT_MAX_RPM);
  const rateVerdict = checkEdgeSlidingRateLimit(
    completionRateBuckets,
    `${clientIp}|${callerAuth.callerIdentity}`,
    maxRpm,
    RATE_WINDOW_MS
  );
  if (!rateVerdict.allowed) {
    return jsonEdgeResponse(
      {
        error: {
          message: 'Rate limit exceeded for /v1/chat/completions. Please retry shortly.',
          type: 'rate_limit_error',
          code: 'rate_limit_exceeded',
        },
      },
      429,
      request,
      { 'Retry-After': String(rateVerdict.retryAfterSec) },
      env
    );
  }

  const rawBodyText = await request.text().catch(() => '');
  if (!rawBodyText) {
    return jsonEdgeResponse(
      { error: { message: 'Request JSON body is required.', type: 'invalid_request_error' } },
      400,
      request,
      undefined,
      env
    );
  }
  if (new TextEncoder().encode(rawBodyText).byteLength > MAX_BODY_BYTES) {
    return jsonEdgeResponse(
      {
        error: {
          message: 'Request payload exceeds the 128 KB limit.',
          type: 'invalid_request_error',
          code: 'request_too_large',
        },
      },
      413,
      request,
      undefined,
      env
    );
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBodyText);
  } catch {
    payload = null;
  }

  const rawList = isRecord(payload) && Array.isArray(payload.messages) ? payload.messages : null;
  if (!rawList || rawList.length === 0) {
    return jsonEdgeResponse(
      { error: { message: 'messages array is required.', type: 'invalid_request_error' } },
      400,
      request,
      undefined,
      env
    );
  }
  if (rawList.length > MAX_MESSAGES_COUNT) {
    return jsonEdgeResponse(
      {
        error: {
          message: `messages array cannot exceed ${MAX_MESSAGES_COUNT} items.`,
          type: 'invalid_request_error',
          code: 'too_many_messages',
        },
      },
      400,
      request,
      undefined,
      env
    );
  }

  const body = payload as Record<string, unknown>;
  let totalChars = 0;
  const messages = (rawList as CompletionMessage[]).map((m) => {
    const role = typeof m?.role === 'string' && m.role ? m.role.slice(0, 32) : 'user';
    const content =
      typeof m?.content === 'string' || Array.isArray(m?.content)
        ? m.content
        : String(m?.content ?? '');
    totalChars += typeof content === 'string' ? content.length : JSON.stringify(content).length;
    return { role, content };
  });

  if (totalChars > MAX_TOTAL_CONTENT_CHARS) {
    return jsonEdgeResponse(
      {
        error: {
          message: 'Combined message content exceeds maximum token budget.',
          type: 'invalid_request_error',
          code: 'context_length_exceeded',
        },
      },
      400,
      request,
      undefined,
      env
    );
  }

  const upstreamOrigin = resolveEdgeGatewayOrigin(env) || resolveUpstreamOrigin(env);
  const model = (typeof body.model === 'string' && body.model.trim().slice(0, 80)) || 'supreme-spark';
  const rawMaxTokens =
    typeof body.max_tokens === 'number'
      ? body.max_tokens
      : typeof body.max_completion_tokens === 'number'
        ? body.max_completion_tokens
        : DEFAULT_MAX_TOKENS;
  const maxTokens = Math.min(
    MAX_COMPLETION_TOKENS,
    Math.max(1, Math.floor(Number.isFinite(rawMaxTokens) ? rawMaxTokens : DEFAULT_MAX_TOKENS))
  );
  const temperature = clampNumber(body.temperature, 0, 2);
  const topP = clampNumber(body.top_p, 0, 1);
  const stop =
    typeof body.stop === 'string'
      ? body.stop.slice(0, 128)
      : Array.isArray(body.stop)
        ? body.stop
            .filter((s): s is string => typeof s === 'string')
            .slice(0, 4)
            .map((s) => s.slice(0, 128))
        : undefined;

  const sanitizedUpstreamBody: Record<string, unknown> = {
    model,
    messages,
    max_tokens: maxTokens,
    stream: false,
    ...(temperature !== undefined ? { temperature } : {}),
    ...(topP !== undefined ? { top_p: topP } : {}),
    ...(stop !== undefined ? { stop } : {}),
  };

  try {
    // ১. প্রথমে প্রাইভেট কোর/এজ গেটওয়ের `/v1/chat/completions` চেষ্টা করা হয়
    const directRes = await fetchImpl(`${upstreamOrigin}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        ...callerAuth.headers,
        'X-SupremeAI-Platform': request.headers.get('X-SupremeAI-Platform') || 'vsix',
      },
      body: JSON.stringify(sanitizedUpstreamBody),
    }).catch(() => null);

    if (directRes && directRes.ok) {
      const textBody = await directRes.text();
      const headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8' });
      applyCorsHeaders(headers, requestOrigin, incomingUrl.origin, env);
      return new Response(textBody, { status: 200, headers });
    }

    if (directRes && (directRes.status === 401 || directRes.status === 403 || directRes.status === 429)) {
      const errText = await directRes.text().catch(() => '');
      const headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8' });
      applyCorsHeaders(headers, requestOrigin, incomingUrl.origin, env);
      return new Response(
        errText ||
          JSON.stringify({
            error: {
              message: `Upstream rejected request (${directRes.status}).`,
              type: directRes.status === 429 ? 'rate_limit_error' : 'authentication_error',
            },
          }),
        { status: directRes.status, headers }
      );
    }

    // ২. ফলব্যাক: ক্যানোনিকাল `extractLlmCompletionText` থেকে OpenAI রেসপন্স ফরম্যাট তৈরি
    const completionText = await extractLlmCompletionText(
      resolveUpstreamOrigin(env),
      callerAuth.headers,
      {
        model,
        messages,
        max_tokens: maxTokens,
        ...(temperature !== undefined ? { temperature } : {}),
        ...(isRecord(body.runConfig) ? { run_config: body.runConfig } : {}),
      },
      22000
    );

    if (!completionText) {
      return jsonEdgeResponse(
        { error: { message: 'Upstream gateway returned empty completion.', type: 'api_error' } },
        502,
        request,
        undefined,
        env
      );
    }

    return jsonEdgeResponse(
      {
        id: `chatcmpl-${Date.now()}`,
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model,
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: completionText },
            finish_reason: 'stop',
          },
        ],
      },
      200,
      request,
      undefined,
      env
    );
  } catch (err: unknown) {
    return jsonEdgeResponse(
      {
        error: {
          message: err instanceof Error ? err.message : 'Chat completion failed.',
          type: 'api_error',
        },
      },
      502,
      request,
      undefined,
      env
    );
  }
}
