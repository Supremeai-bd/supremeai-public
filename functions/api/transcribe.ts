import {
  buildUpstreamForwardHeaders,
  guardEdgePostMethod,
  jsonEdgeResponse,
  mintOrExtractAuthHeaders,
  type PagesContext,
  resolveUpstreamOrigin,
} from '../_lib/edgeHelpers';
import {
  collectSttProviderKeys,
  executeSttProviderCascade,
  normalizeAudioInput,
} from '../../src/shared/audioTranscription';

/**
 * Cloudflare Pages Edge Function: POST /api/transcribe
 *
 * বাংলা মন্তব্য: Android APK, Windows Desktop EXE, Web এবং VS Code থেকে আসা ভয়েস মেসেজ
 * প্রথমে upstream গেটওয়েতে স্যানিটাইজড হেডারসহ ফরোয়ার্ড করে; অনুপলব্ধ থাকলে সরাসরি
 * Groq Whisper (`whisper-large-v3-turbo`) -> OpenAI Whisper (`whisper-1`) -> Gemini Flash
 * (`gemini-2.5-flash` / `gemini-2.0-flash`) ক্যাসকেডে ট্রান্সক্রিপশন সম্পন্ন করে।
 */
export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env = {} } = context;

  const methodGuard = guardEdgePostMethod(request, env);
  if (methodGuard) return methodGuard;

  let body: { audioData?: unknown; mimeType?: unknown; language?: unknown };
  try {
    body = (await request.json()) as {
      audioData?: unknown;
      mimeType?: unknown;
      language?: unknown;
    };
  } catch {
    return jsonEdgeResponse({ error: 'Invalid JSON request body.' }, 400, request, undefined, env);
  }

  const normalized = normalizeAudioInput(body?.audioData, body?.mimeType);
  if (!normalized.ok) {
    return jsonEdgeResponse(
      { error: normalized.error },
      normalized.status,
      request,
      undefined,
      env
    );
  }

  const language = typeof body?.language === 'string' ? body.language.trim() : undefined;
  const incomingUrl = new URL(request.url);
  const upstreamOrigin = resolveUpstreamOrigin(env);

  // Tier 1: Forward to Core Gateway /api/transcribe with WAF-safe server-to-server headers
  try {
    const forwardedHeaders = buildUpstreamForwardHeaders(request, incomingUrl);
    forwardedHeaders.set('Content-Type', 'application/json');
    const authHeaders = await mintOrExtractAuthHeaders(request, upstreamOrigin, env);
    for (const [k, v] of Object.entries(authHeaders)) {
      if (v) forwardedHeaders.set(k, v);
    }

    // Issue #1321: this had no timeout at all, so a sleeping Render instance's
    // 30-50s cold start blew through the client's entire 20s AbortSignal.timeout()
    // before Tier 2 (Groq/OpenAI/Gemini direct cascade) ever got a chance to run.
    // Fail fast here and fall through to Tier 2 well inside the client budget.
    const upstreamRes = await fetch(`${upstreamOrigin}/api/transcribe`, {
      method: 'POST',
      headers: forwardedHeaders,
      signal: AbortSignal.timeout(8_000),
      body: JSON.stringify({
        audioData: normalized.value.base64Data,
        mimeType: normalized.value.mimeType,
        ...(language ? { language } : {}),
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (upstreamRes.ok) {
      const data = (await upstreamRes.json().catch(() => null)) as {
        transcript?: string;
        text?: string;
        model?: string;
        source?: string;
      } | null;
      const transcript = String(data?.transcript || data?.text || '').trim();
      if (transcript) {
        return jsonEdgeResponse(
          {
            transcript,
            model: data?.model || 'upstream-stt',
            source: data?.source || 'upstream',
          },
          200,
          request,
          undefined,
          env
        );
      }
    }
  } catch {
    // Fall through to Edge STT provider cascade
  }

  // Tier 2: Edge STT Provider Cascade (Groq Whisper -> OpenAI Whisper -> Gemini 2.5/2.0 Flash)
  const keys = collectSttProviderKeys(env);
  const outcome = await executeSttProviderCascade({
    audio: normalized.value,
    keys,
    language,
  });

  if (outcome.ok) {
    return jsonEdgeResponse(
      {
        transcript: outcome.transcript,
        model: outcome.model,
        source: outcome.source,
      },
      200,
      request,
      undefined,
      env
    );
  }

  return jsonEdgeResponse({ error: outcome.error }, outcome.status, request, undefined, env);
}
