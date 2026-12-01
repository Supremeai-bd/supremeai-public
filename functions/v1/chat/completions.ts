/**
 * বাংলা মন্তব্য: `/v1/chat/completions` (OpenAI-compatible Edge Endpoint for VS Code VSIX & IDE Clients)।
 * পূর্বে VSIX এক্সটেনশন `https://supremeai-studio.pages.dev/v1/chat/completions`-এ POST করলে
 * স্ট্যাটিক অ্যাসেট রাউট থেকে `HTTP 405 Method Not Allowed` আসত। এখন এটি সরাসরি ভেরিফায়েড ইউজার বা
 * গেস্ট সেশন মিন্ট করে OpenAI-কম্প্যাটিবল চ্যাট কমপ্লিশন রেসপন্স প্রদান করে।
 */
import {
  type PagesContext,
  applyCorsHeaders,
  extractLlmCompletionText,
  guardEdgePostMethod,
  jsonEdgeResponse,
  mintOrExtractAuthHeaders,
  resolveEdgeGatewayOrigin,
  resolveUpstreamOrigin,
} from '../../_lib/edgeHelpers';

interface CompletionMessage {
  role?: string;
  content: string | Record<string, unknown>[];
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

export async function onRequest(
  context: PagesContext,
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  const methodErr = guardEdgePostMethod(context.request, context.env);
  if (methodErr) return methodErr;

  const env = context.env || {};
  const payload = await context.request.json().catch(() => null);
  const rawList = isRecord(payload) && Array.isArray(payload.messages) ? payload.messages : null;
  if (!rawList || rawList.length === 0) {
    return jsonEdgeResponse(
      { error: { message: 'messages array is required.', type: 'invalid_request_error' } },
      400,
      context.request,
      undefined,
      env
    );
  }

  const request = context.request;
  const body = payload as Record<string, unknown>;
  const upstreamOrigin = resolveEdgeGatewayOrigin(env) || resolveUpstreamOrigin(env);
  const authHeaders = await mintOrExtractAuthHeaders(request, upstreamOrigin, env);
  const model = (typeof body.model === 'string' && body.model.trim()) || 'supreme-spark';
  const messages = (rawList as CompletionMessage[]).map((m) => ({
    role: typeof m?.role === 'string' && m.role ? m.role : 'user',
    content:
      typeof m?.content === 'string' || Array.isArray(m?.content)
        ? m.content
        : String(m?.content ?? ''),
  }));

  try {
    // ১. প্রথমে প্রাইভেট কোর/এজ গেটওয়ের `/v1/chat/completions` চেষ্টা করা হয়
    const directRes = await fetchImpl(`${upstreamOrigin}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        ...authHeaders,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-SupremeAI-Platform': request.headers.get('X-SupremeAI-Platform') || 'vsix',
      },
      body: JSON.stringify({
        ...body,
        model,
        messages,
        stream: false,
      }),
    }).catch(() => null);

    if (directRes && directRes.ok) {
      const textBody = await directRes.text();
      const headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8' });
      applyCorsHeaders(headers, request.headers.get('Origin'), new URL(request.url).origin, env);
      return new Response(textBody, { status: 200, headers });
    }

    // ২. ফলব্যাক: ক্যানোনিকাল `extractLlmCompletionText` থেকে OpenAI রেসপন্স ফরম্যাট তৈরি
    const completionText = await extractLlmCompletionText(
      resolveUpstreamOrigin(env),
      authHeaders,
      {
        model,
        messages,
        ...(typeof body.temperature === 'number' ? { temperature: body.temperature } : {}),
        ...(typeof body.max_tokens === 'number' ? { max_tokens: body.max_tokens } : {}),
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
