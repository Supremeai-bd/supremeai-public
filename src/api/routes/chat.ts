import { Hono } from 'hono';
import type { ApiContext, ApiDeps, ApiEnv } from '../app';
import {
  extractLlmCompletionText,
  mintOrExtractAuthHeaders,
  resolveUpstreamOrigin,
} from '../../../functions/_lib/edgeHelpers';
import {
  buildMoaCriticMessages,
  resolveMoaFinalOutput,
  selectMoaCriticModel,
  shouldRunMoaVerification,
} from '../../shared/moaVerifier';
import {
  dialectInstructionFor,
  isSupportedAppLanguage,
  normalizeSupportedLanguage,
} from '../../utils/appLanguage';
import { createSlidingWindowRateLimiter, extractClientIp } from '../../shared/requestGuard';

/**
 * `POST /api/chat` — unified Hono route (docs/HONO_MIGRATION.md; Issue #582)।
 *
 * WHY
 *   দুই রানটাইমে দুটো স্বাধীন কপি ছিল, contract-ও আলাদা হয়ে গিয়েছিল:
 *   - Node (`src/server/routes/stream.ts`): admin governance (quota, model policy, maintenance,
 *     feature flag) + Gemini SDK; body-র কোনো যাচাই নেই; `stream` না দিলে ডিফল্ট **SSE**।
 *   - Edge (`functions/api/chat.ts`): কড়া যাচাই + core gateway relay + MoA critic; সবসময় JSON;
 *     কোনো rate-limit নেই।
 *   VS Code-এর fallback (`gatewayAuth.ts`) `stream` ছাড়াই `/api/chat` ডেকে JSON আশা করে — Edge-এ
 *   চলত, Node-এ SSE পেয়ে `.json()` ভেঙে fallback নিঃশব্দে ব্যর্থ হতো।
 *
 * সিদ্ধান্ত
 *   - HTTP contract এখানে একবার: কড়া body যাচাই (Edge-এর) → 400, body 15 MiB (attachment) → 413,
 *     প্রতি IP মিনিটে ৬০ → 429, অন্য method → 405। `stream` শুধু স্পষ্ট `true` হলে SSE, নইলে JSON
 *     (সব ক্লায়েন্ট আগে থেকেই `stream:false` পাঠায় বা JSON আশা করে)।
 *   - Inference inject হয় `ChatBackend` দিয়ে (sync-এর মতো): Node-এ governance + Gemini SDK
 *     `src/server/chatNodeBackend.ts`-এই থাকে (Public-Thin — শেয়ার্ড কোডে provider SDK/অ্যাডমিন
 *     লজিক নয়); না দিলে (Edge) core gateway relay + MoA (আগের `functions/api/chat.ts`)।
 *   - `/api/v1/stream/chat` এখানে নয়: Edge-এ সেটা generic proxy (`functions/api/[[path]].ts`)
 *     দিয়ে Node-এই যায় — ইমপ্লিমেন্টেশন একটাই, তাই একীকরণের কিছু নেই।
 */

export const CHAT_MAX_BODY_BYTES = 15 * 1024 * 1024;
const NO_STORE = { 'Cache-Control': 'no-store' } as const;
export const EMPTY_MESSAGES_ERROR = 'Messages array is required and must not be empty.';
const INVALID_CHAT_ERROR =
  'Invalid chat request: expected a non-empty array of valid messages and valid chat options.';

export type ChatAttachment = {
  name?: string;
  mimeType?: string;
  data?: string;
  extractedText?: string;
  /** ছবির পিক্সেল থেকে মাপা তথ্য (ক্লায়েন্টে আপলোডের সময় গণনা করা)। */
  visualFacts?: string;
};

export interface ChatMessagePayload {
  role?: string;
  content: string | Record<string, unknown>[];
  attachment?: ChatAttachment;
  attachments?: ChatAttachment[];
  parts?: unknown[];
}

/** বাংলা মন্তব্য: যাচাই-পরবর্তী body — অচেনা অতিরিক্ত ফিল্ড (userContext, reasoning_effort…) অক্ষত থাকে। */
export interface ChatRequestPayload extends Record<string, unknown> {
  messages: ChatMessagePayload[];
  model?: string;
  systemInstruction?: string;
  groundingContext?: string;
  language?: string;
  /** chatService দুটোই পাঠায়; Node backend MoA critic-এর ভাষা এটা থেকেও পড়ে। */
  language_pref?: string;
  stream?: boolean;
  temperature?: number;
  top_p?: number;
  max_tokens?: number;
  thinking_budget?: number;
  run_config?: Record<string, unknown>;
}

/** Node-এর governance + inference; Edge-এ অনুপস্থিত। */
export interface ChatBackend {
  complete(body: ChatRequestPayload, request: Request): Promise<Response>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isAttachment(value: unknown): value is ChatAttachment {
  return (
    isRecord(value) &&
    ['name', 'mimeType', 'data', 'extractedText', 'visualFacts'].every(
      (key) => value[key] === undefined || typeof value[key] === 'string'
    )
  );
}

function isChatMessage(value: unknown): value is ChatMessagePayload {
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

/** বাংলা মন্তব্য: দুই রানটাইমের একক body যাচাই — খালি তালিকায় Node-এর পুরোনো বার্তা অক্ষুণ্ণ। */
export function validateChatBody(
  body: unknown
): { ok: true; body: ChatRequestPayload } | { ok: false; error: string } {
  if (!isRecord(body)) return { ok: false, error: INVALID_CHAT_ERROR };
  if (body.messages === undefined || (Array.isArray(body.messages) && !body.messages.length)) {
    return { ok: false, error: EMPTY_MESSAGES_ERROR };
  }
  const valid =
    Array.isArray(body.messages) &&
    body.messages.every(isChatMessage) &&
    ['model', 'systemInstruction', 'groundingContext'].every(
      (key) => body[key] === undefined || typeof body[key] === 'string'
    ) &&
    // বাংলা মন্তব্য: আঞ্চলিক বাংলা ডায়ালেক্ট (bn-raj, bn-ctg…) ও আন্তর্জাতিক ভাষা (Issue #304)।
    (body.language === undefined || isSupportedAppLanguage(body.language)) &&
    ['temperature', 'top_p', 'max_tokens', 'thinking_budget'].every(
      (key) => body[key] === undefined || Number.isFinite(body[key])
    ) &&
    (body.stream === undefined || typeof body.stream === 'boolean') &&
    (body.run_config === undefined || isRecord(body.run_config));
  return valid
    ? { ok: true, body: body as ChatRequestPayload }
    : { ok: false, error: INVALID_CHAT_ERROR };
}

function buildUpstreamMessages(body: ChatRequestPayload, language: string): ChatMessagePayload[] {
  const systemInstruction = body.systemInstruction?.trim() || '';
  const dialectBlock = systemInstruction.includes('[DIALECT-VOICE')
    ? ''
    : dialectInstructionFor(language);
  const todayUtc = new Date().toISOString().slice(0, 10);
  const runtimeContext = `[RUNTIME CONTEXT] Today's UTC date is ${todayUtc} (Bangladesh Standard Time UTC+6). Trust this live date over any training cutoff. Understand English, বাংলা (Bengali), and romanized Banglish seamlessly.`;
  const out: ChatMessagePayload[] = [
    {
      role: 'system',
      content: systemInstruction
        ? `${systemInstruction}${dialectBlock}\n\n${runtimeContext}`
        : `${runtimeContext}${dialectBlock}`,
    },
  ];

  const attachmentDocs: string[] = [];
  for (const msg of body.messages) {
    for (const att of [...(msg.attachments || []), ...(msg.attachment ? [msg.attachment] : [])]) {
      if (att?.extractedText?.trim()) {
        attachmentDocs.push(
          `[ATTACHED FILE: "${att.name || 'document'}"]\n${att.extractedText.trim().slice(0, 12000)}`
        );
      }
    }
  }
  const grounding = [body.groundingContext?.trim() || '', ...attachmentDocs]
    .filter(Boolean)
    .join('\n\n');
  if (grounding) out.push({ role: 'system', content: `Grounding Context:\n${grounding}` });
  for (const { role, content, attachment, attachments, parts } of body.messages) {
    out.push({ role: role || 'user', content, attachment, attachments, parts });
  }
  return out;
}

/** বাংলা মন্তব্য: Edge — core gateway-এ non-stream completion, প্রয়োজনে MoA critic যাচাই। */
async function relayChatToGateway(c: ApiContext, body: ChatRequestPayload): Promise<Response> {
  const env = (c.env ?? {}) as Record<string, string | undefined>;
  const language = normalizeSupportedLanguage(body.language, 'en');
  const model = body.model || 'supreme-spark';
  try {
    const origin = resolveUpstreamOrigin(env);
    const authHeaders = await mintOrExtractAuthHeaders(c.req.raw, origin, env);
    const draftText = await extractLlmCompletionText(
      origin,
      authHeaders,
      {
        model,
        messages: buildUpstreamMessages(body, language),
        language,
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
      return c.json(
        { error: 'Upstream gateway returned an empty completion response.' },
        502,
        NO_STORE
      );
    }

    let text = draftText;
    let moaVerified = false;
    if (shouldRunMoaVerification(model, body.run_config)) {
      const lastUser = [...body.messages].reverse().find((m) => (m.role || 'user') === 'user');
      const userQuestion =
        typeof lastUser?.content === 'string'
          ? lastUser.content
          : JSON.stringify(lastUser?.content || '');
      const criticRaw = await extractLlmCompletionText(
        origin,
        authHeaders,
        {
          model: selectMoaCriticModel(model),
          messages: buildMoaCriticMessages({ userQuestion, draftAnswer: draftText, language }),
          language,
          temperature: 0.2,
        },
        12000
      ).catch(() => '');
      const outcome = resolveMoaFinalOutput(draftText, criticRaw);
      text = outcome.finalText;
      moaVerified = outcome.refinedByCritic || Boolean(criticRaw);
    }

    return c.json(
      { text, model, source: 'edge-chat', ...(moaVerified ? { moaVerified: true } : {}) },
      200,
      NO_STORE
    );
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : 'Synchronous chat fallback failed.' },
      502,
      NO_STORE
    );
  }
}

export function createChatRoutes(deps: ApiDeps = {}): Hono<ApiEnv> {
  const app = new Hono<ApiEnv>();
  // বাংলা মন্তব্য: Node-এ আগের Express `makeRateLimit(60_000, 60)`-এর সমান; Edge-এ নতুন।
  const limiter = createSlidingWindowRateLimiter({ maxEvents: 60, windowMs: 60_000 });

  app.post('/api/chat', async (c) => {
    const limit = limiter(extractClientIp(c.req.raw.headers));
    if (!limit.allowed) {
      return c.json({ error: 'Too many chat requests. Please retry shortly.' }, 429, {
        ...NO_STORE,
        'Retry-After': String(limit.retryAfterSec),
      });
    }
    if (Number(c.req.header('Content-Length') || 0) > CHAT_MAX_BODY_BYTES) {
      return c.json({ error: 'Payload too large.' }, 413, NO_STORE);
    }
    const raw = await c.req.arrayBuffer();
    if (raw.byteLength > CHAT_MAX_BODY_BYTES) {
      return c.json({ error: 'Payload too large.' }, 413, NO_STORE);
    }
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(new TextDecoder().decode(raw));
    } catch {
      // broken JSON → parsed থাকে null, validateChatBody সেটাকেই 400 বানায়
    }
    const validated = validateChatBody(parsed);
    if (!validated.ok) return c.json({ error: validated.error }, 400, NO_STORE);

    if (deps.chatBackend) {
      try {
        return await deps.chatBackend.complete(validated.body, c.req.raw);
      } catch (err) {
        return c.json(
          { error: err instanceof Error ? err.message : 'Chat service unavailable.' },
          503,
          NO_STORE
        );
      }
    }
    return relayChatToGateway(c, validated.body);
  });

  app.all('/api/chat', (c) =>
    c.json({ error: 'Method not allowed' }, 405, { ...NO_STORE, Allow: 'POST' })
  );
  return app;
}
