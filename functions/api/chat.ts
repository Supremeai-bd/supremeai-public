import {
  PagesContext,
  guardEdgePostMethod,
  jsonEdgeResponse,
  resolveUpstreamOrigin,
  mintOrExtractAuthHeaders,
  extractLlmCompletionText,
} from '../_lib/edgeHelpers';
import {
  buildMoaCriticMessages,
  resolveMoaFinalOutput,
  selectMoaCriticModel,
  shouldRunMoaVerification,
} from '../../src/shared/moaVerifier';
import {
  dialectInstructionFor,
  isSupportedAppLanguage,
  normalizeSupportedLanguage,
} from '../../src/utils/appLanguage';

type Attachment = { name?: string; mimeType?: string; data?: string; extractedText?: string };
interface ChatMessage {
  role?: string;
  content: string | Record<string, unknown>[];
  attachment?: Attachment;
  attachments?: Attachment[];
  parts?: unknown[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isAttachment(value: unknown): value is Attachment {
  return (
    isRecord(value) &&
    ['name', 'mimeType', 'data', 'extractedText'].every(
      (key) => value[key] === undefined || typeof value[key] === 'string'
    )
  );
}

function isChatMessage(value: unknown): value is ChatMessage {
  return (
    isRecord(value) &&
    (value.role === undefined || typeof value.role === 'string') &&
    (typeof value.content === 'string' ||
      (Array.isArray(value.content) && value.content.every(isRecord))) &&
    (value.attachment === undefined || isAttachment(value.attachment)) &&
    (value.attachments === undefined ||
      (Array.isArray(value.attachments) && value.attachments.every(isAttachment))) &&
    (value.parts === undefined || Array.isArray(value.parts))
  );
}

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  const methodResponse = guardEdgePostMethod(request, env);
  if (methodResponse) return methodResponse;

  const body: unknown = await request.json().catch(() => null);
  if (
    !isRecord(body) ||
    !Array.isArray(body.messages) ||
    !body.messages.length ||
    !body.messages.every(isChatMessage) ||
    !['model', 'systemInstruction', 'groundingContext'].every(
      (key) => body[key] === undefined || typeof body[key] === 'string'
    ) ||
    // বাংলা মন্তব্য: আঞ্চলিক বাংলা ডায়ালেক্ট (bn-raj, bn-ctg…) এবং আন্তর্জাতিক ভাষা (hi, ar, es…) সমর্থন (Issue #304)।
    (body.language !== undefined && !isSupportedAppLanguage(body.language)) ||
    !['temperature', 'top_p', 'max_tokens', 'thinking_budget'].every(
      (key) => body[key] === undefined || Number.isFinite(body[key])
    ) ||
    (body.run_config !== undefined && !isRecord(body.run_config))
  ) {
    return jsonEdgeResponse(
      {
        error:
          'Invalid chat request: expected a non-empty array of valid messages and valid chat options.',
      },
      400,
      request,
      undefined,
      env
    );
  }
  const rawMessages = body.messages as ChatMessage[];
  const resolvedLanguage = normalizeSupportedLanguage(body.language, 'en');
  const systemInstruction =
    typeof body.systemInstruction === 'string' ? body.systemInstruction.trim() : '';
  const dialectBlock = systemInstruction.includes('[DIALECT-VOICE')
    ? ''
    : dialectInstructionFor(resolvedLanguage);
  const groundingContext =
    typeof body.groundingContext === 'string' ? body.groundingContext.trim() : '';
  const model = (typeof body.model === 'string' && body.model) || 'supreme-spark';

  const upstreamMessages: ChatMessage[] = [];
  const todayUtc = new Date().toISOString().slice(0, 10);
  const runtimeTemporalContext = `[RUNTIME CONTEXT] Today's UTC date is ${todayUtc} (Bangladesh Standard Time UTC+6). Trust this live date over any training cutoff. Understand English, বাংলা (Bengali), and romanized Banglish seamlessly.`;
  upstreamMessages.push({
    role: 'system',
    content: systemInstruction
      ? `${systemInstruction}${dialectBlock}\n\n${runtimeTemporalContext}`
      : `${runtimeTemporalContext}${dialectBlock}`,
  });

  const extractedAttachmentDocs: string[] = [];
  for (const msg of rawMessages) {
    const atts = [...(msg.attachments || []), ...(msg.attachment ? [msg.attachment] : [])];
    for (const att of atts) {
      if (att?.extractedText?.trim()) {
        extractedAttachmentDocs.push(
          `[ATTACHED FILE: "${att.name || 'document'}"]\n${att.extractedText.trim().slice(0, 12000)}`
        );
      }
    }
  }
  const combinedGrounding = [groundingContext, ...extractedAttachmentDocs]
    .filter(Boolean)
    .join('\n\n');

  if (combinedGrounding) {
    upstreamMessages.push({ role: 'system', content: `Grounding Context:\n${combinedGrounding}` });
  }
  for (const { role, content, attachment, attachments, parts } of rawMessages) {
    upstreamMessages.push({ role: role || 'user', content, attachment, attachments, parts });
  }

  try {
    const upstreamOrigin = resolveUpstreamOrigin(env);
    const authHeaders = await mintOrExtractAuthHeaders(request, upstreamOrigin, env);
    const draftText = await extractLlmCompletionText(
      upstreamOrigin,
      authHeaders,
      {
        model,
        messages: upstreamMessages,
        language: resolvedLanguage,
        ...(typeof body.temperature === 'number' ? { temperature: body.temperature } : {}),
        ...(typeof body.top_p === 'number' ? { top_p: body.top_p } : {}),
        ...(typeof body.max_tokens === 'number' ? { max_tokens: body.max_tokens } : {}),
        ...(typeof body.thinking_budget === 'number'
          ? { thinking_budget: body.thinking_budget }
          : {}),
        ...(body.run_config ? { run_config: body.run_config } : {}),
      },
      18000
    );

    if (!draftText) {
      return jsonEdgeResponse(
        { error: 'Upstream gateway returned an empty completion response.' },
        502,
        request,
        undefined,
        env
      );
    }

    let text = draftText;
    let moaVerified = false;
    const runConfigObj = isRecord(body.run_config) ? body.run_config : undefined;
    if (shouldRunMoaVerification(model, runConfigObj)) {
      const lastUserMsg = [...rawMessages].reverse().find((m) => (m.role || 'user') === 'user');
      const userQuestion =
        typeof lastUserMsg?.content === 'string'
          ? lastUserMsg.content
          : JSON.stringify(lastUserMsg?.content || '');
      const criticRaw = await extractLlmCompletionText(
        upstreamOrigin,
        authHeaders,
        {
          model: selectMoaCriticModel(model),
          messages: buildMoaCriticMessages({
            userQuestion,
            draftAnswer: draftText,
            language: resolvedLanguage,
          }),
          language: resolvedLanguage,
          temperature: 0.2,
        },
        12000
      ).catch(() => '');

      const outcome = resolveMoaFinalOutput(draftText, criticRaw);
      text = outcome.finalText;
      moaVerified = outcome.refinedByCritic || Boolean(criticRaw);
    }

    return jsonEdgeResponse(
      { text, model, source: 'edge-chat', ...(moaVerified ? { moaVerified: true } : {}) },
      200,
      request,
      undefined,
      env
    );
  } catch (err: unknown) {
    return jsonEdgeResponse(
      { error: err instanceof Error ? err.message : 'Synchronous chat fallback failed.' },
      502,
      request,
      undefined,
      env
    );
  }
}
