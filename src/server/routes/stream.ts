import type { Express, Request, Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import { resolveServerBackendOrigin } from '../../config/endpoints';
import { routeRateLimit } from '../routeRateLimit';
import type { PlanTier } from '../../types';
import type { ClassifiedVisionError } from '../../shared/visionRouting';
import { isBanglaAppLanguage } from '../../utils/appLanguage';
import type * as GeminiVision from '../geminiVision';
import type { IncomingChatMessage } from '../geminiVision';
import { clampPositiveTimeoutMs } from '../../utils/longTaskRuntime';
import { startSseKeepalive } from '../sseKeepalive';
import { installChatNodeBackend } from '../chatNodeBackend';
import {
  buildUsageRecord,
  createUsageRequestId,
  recordUsage,
  type UsageTokenCounts,
} from '../usageLedger';
import { classifyChatError } from '../../shared/chatErrorRouting';
import { extractGeminiUsageForLedger } from '../geminiVision';
import { safeFetchWithRedirectCheck as defaultSafeFetchWithRedirectCheck } from '../httpGuards';
import {
  assertNotKnownThreatUrl,
  checkKnownThreatSafe,
  KnownThreatUrlError,
} from '../../shared/urlThreatFeed';

export interface ChatRunConfigPayload {
  thinking_level?: 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH';
  google_search?: boolean;
  response_mime_type?: 'text/plain' | 'application/json';
  response_schema?: Record<string, unknown>;
  moa_verify?: boolean;
}

/**
 * Untrusted JSON body shared by `/api/v1/stream/chat` and `/api/chat`.
 * Numeric tuning fields are re-checked with `typeof === 'number'` downstream.
 */
interface ChatRequestBody {
  model?: string;
  messages?: IncomingChatMessage[];
  prompt?: unknown;
  message?: unknown;
  systemInstruction?: string;
  groundingContext?: string;
  stream?: boolean;
  language?: string;
  language_pref?: string;
  temperature?: number;
  top_p?: number;
  max_tokens?: number;
  thinking_budget?: number;
  reasoning_effort?: string;
  run_config?: ChatRunConfigPayload;
  task_type?: string;
  session_id?: unknown;
  conversation_id?: unknown;
  deepResearch?: unknown;
  semantic_intent?: unknown;
  userContext?: unknown;
}

interface WebhookRelayReply {
  choices?: Array<{ message?: { content?: unknown } }>;
  reply?: unknown;
  text?: unknown;
}

/**
 * Stream Chat — `POST /api/v1/stream/chat` (SSE proxy + local Gemini)
 *
 * WHY THIS FILE EXISTS
 *   Two chat streaming endpoints (SSE proxy + local Gemini) lived inline in
 *   `server.ts` (~730 lines). Cohesive (both handle chat inference, share
 *   Gemini helpers, vision cascade, and upstream proxy) and have no other
 *   consumer for their handlers. Moving them keeps the monolith shrinking.
 *
 *   `/api/chat`-এর HTTP স্তর এখন শেয়ার্ড Hono route-এ (`src/api/routes/chat.ts`;
 *   docs/HONO_MIGRATION.md) — সেখানে body যাচাই, rate-limit, SSE framing। তার Node
 *   inference backend (`src/server/chatNodeBackend.ts`) এখান থেকেই install হয়,
 *   কারণ ctx তৈরি হয় এই ফাইলে।
 *
 * CONTRACT WITH server.ts
 *   - The `/api/v1/stream/chat` POST handler is OWNED here.
 *   - `registerStreamRoutes` পাশাপাশি `installChatNodeBackend(ctx)` কল করে —
 *     mountApiOnExpress-এর default `nodeChatBackend` proxy সেটিই বসায় (late binding,
 *     syncHub-এর `installSyncHub`-এর মতো)। server.ts-তে আলাদা wiring নেই।
 *   - Helpers (`resolveServerAutoModel`, `resolveUpstreamGeminiModel`,
 *     `buildGeminiPartsFromMessage`, `buildGeminiGenerateConfig`,
 *     `collectGroundingSourcesAndUsage`, `executeFreeVisionCascade`,
 *     `extractTextFromMessageContent`, `messageHasActualImage`,
 *     `messageHasVisionOrAttachment`, `countImagesInMessages`,
 *     `resolveReasoningEffort`, `detectBengaliOrBanglish`,
 *     `classifyVisionHttpError`) injected via ctx (closures over server helpers).
 *   - Shared state (`platformConfig`, `customerDirectory`,
 *     `runtimeFeatureFlags`, `SUPPORTED_MODELS`, `TIER_RANK`) injected via ctx.
 *   - Auth helpers (`isIpBlocked`, `verifyBearerIdentity`,
 *     `verifyAdminAuthorization`) injected via ctx.
 */

export interface StreamContext {
  isIpBlocked: (req: Request) => boolean;
  platformConfig: {
    defaultModelId?: string;
    maintenanceMode: boolean;
    maintenanceMessage?: string;
    modelPolicies: Record<string, { enabled: boolean; minTier: PlanTier }>;
  };
  customerDirectory: readonly {
    email: string;
    tier: PlanTier;
    status?: string;
    tokensUsed: number;
    tokenLimit: number;
    lastActive?: string;
  }[];
  runtimeFeatureFlags: Record<string, boolean>;
  SUPPORTED_MODELS: Record<string, { name: string }>;
  TIER_RANK: Record<string, number>;
  verifyBearerIdentity: (
    token: string
  ) => Promise<{ email: string; isAdmin: boolean; tier: PlanTier; userId?: string } | null>;
  verifyAdminAuthorization: (req: Request) => Promise<{ ok: boolean; email?: string }>;
  resolveServerAutoModel: typeof GeminiVision.resolveServerAutoModel;
  resolveUpstreamGeminiModel: (validatedModel: string, runConfig?: ChatRunConfigPayload) => string;
  /** বাংলা মন্তব্য: fail-closed brand mapping check (optional → পুরোনো ctx injection ভাঙে না)। */
  isUnmappedBrandEngine?: (engine: string) => boolean;
  buildGeminiPartsFromMessage: typeof GeminiVision.buildGeminiPartsFromMessage;
  buildGeminiGenerateConfig: typeof GeminiVision.buildGeminiGenerateConfig;
  collectGroundingSourcesAndUsage: typeof GeminiVision.collectGroundingSourcesAndUsage;
  executeFreeVisionCascade: typeof GeminiVision.executeFreeVisionCascade;
  extractTextFromMessageContent: typeof GeminiVision.extractTextFromMessageContent;
  messageHasActualImage: typeof GeminiVision.messageHasActualImage;
  messageHasVisionOrAttachment: typeof GeminiVision.messageHasVisionOrAttachment;
  countImagesInMessages: typeof GeminiVision.countImagesInMessages;
  resolveReasoningEffort: typeof GeminiVision.resolveReasoningEffort;
  detectBengaliOrBanglish: (text: string) => boolean;
  /**
   * বাংলা মন্তব্য: Phase 0 → 1 plan-এর Step 1 — optional usage ledger sink।
   * না দিলে কোনো row লেখা হয় না, আর চ্যাটও অপরিবর্তিত চলে (backward compatible)।
   */
  usageSink?: import('../usageLedger').UsageSink | null;
  /** বাংলা মন্তব্য: Redirect-safe test seam; production Node DNS pinning ও shared threat feed ব্যবহার করে। */
  fetchStealthWebhook?: (
    url: URL,
    init: RequestInit,
    beforeRequest: (target: URL) => Promise<void>
  ) => Promise<globalThis.Response>;
  isKnownThreatUrl?: (url: string | URL) => Promise<boolean>;
  classifyVisionHttpError: (params: {
    status?: number;
    message?: string;
    retryAfterHeader?: string | null;
    provider?: string;
    model?: string;
  }) => ClassifiedVisionError;
}

/** SSE error-frame থেকে বের করা মেটাডেটা (গেটওয়ে string/object — দুই ফরম্যাটই চলে)। */
export interface SseErrorFrame {
  message: string;
  status?: number;
  provider?: string;
  model?: string;
  retryAfterSeconds?: number;
  ocrSuggested?: boolean;
}

interface SseParsedFrame {
  error?: unknown;
  text?: unknown;
  tool_calls?: unknown;
  supremeai?: unknown;
  choices?: Array<{ delta?: { content?: unknown; tool_calls?: unknown } }>;
}

/**
 * বাংলা মন্তব্য (root-cause fix 2026-12-07): আংশিক SSE বাফার বিশ্লেষণ করে ঠিক
 * করা হয় আপস্ট্রিম স্ট্রিম 'content' দিচ্ছে, নাকি কোনো টোকেন ছাড়াই শুধু
 * 'error' frame দিচ্ছে (গেটওয়ের "Upstream stream failed" সফট-ফেইলিয়ার)।
 * শুধু সম্পূর্ণ (\n\n-দ্বারা শেষ) ফ্রেম বিচার করা হয় — শেষ অসম্পূর্ণ অংশ pending।
 */
export function classifySseBuffer(buffer: string): {
  verdict: 'pending' | 'content' | 'error';
  errorObj?: SseErrorFrame;
} {
  const parts = buffer.split('\n\n');
  const completeFrames = parts.slice(0, -1);
  let errorObj: SseErrorFrame | undefined;
  let sawDone = false;
  for (const frame of completeFrames) {
    const dataLines = frame
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart());
    if (dataLines.length === 0) continue;
    const dataStr = dataLines.join('\n').trim();
    if (dataStr === '[DONE]') {
      sawDone = true;
      continue;
    }
    try {
      const parsed = JSON.parse(dataStr) as SseParsedFrame;
      if (parsed.error) {
        const rawErr = parsed.error;
        const isObj = typeof rawErr === 'object' && rawErr !== null;
        const errMeta = isObj ? (rawErr as Record<string, unknown>) : {};
        const brandMeta =
          parsed.supremeai && typeof parsed.supremeai === 'object'
            ? (parsed.supremeai as Record<string, unknown>)
            : {};
        const message = isObj ? String(errMeta.message ?? JSON.stringify(rawErr)) : String(rawErr);
        const pickNum = (v: unknown): number | undefined =>
          typeof v === 'number'
            ? v
            : typeof v === 'string' && v.trim()
              ? Number(v) || undefined
              : undefined;
        const pickStr = (v: unknown): string | undefined =>
          typeof v === 'string' && v ? v : undefined;
        errorObj = {
          message,
          status: pickNum(errMeta.status),
          provider: pickStr(errMeta.provider) ?? pickStr(brandMeta.provider),
          model: pickStr(errMeta.model),
          retryAfterSeconds: pickNum(errMeta.retryAfterSeconds),
          ocrSuggested: errMeta.ocrSuggested === true,
        };
        continue;
      }
      const chunk =
        (typeof parsed.choices?.[0]?.delta?.content === 'string'
          ? (parsed.choices[0].delta.content as string)
          : '') || (typeof parsed.text === 'string' ? (parsed.text as string) : '');
      const toolCalls = parsed.choices?.[0]?.delta?.tool_calls ?? parsed.tool_calls;
      if (chunk.length > 0 || (Array.isArray(toolCalls) && toolCalls.length > 0)) {
        return { verdict: 'content' };
      }
    } catch {
      // বাংলা মন্তব্য: non-JSON data frame — content ধরে নিই (ক্লায়েন্টও তাই করে)।
      return { verdict: 'content' };
    }
  }
  if (errorObj) return { verdict: 'error', errorObj };
  if (sawDone) return { verdict: 'content' };
  return { verdict: 'pending' };
}

export function registerStreamRoutes(app: Express, ctx: StreamContext): void {
  // বাংলা মন্তব্য: shared Hono POST /api/chat-এর Node backend এখানেই বসানো হয় —
  // ctx তৈরি হয় এই ফাইলে, তাই server.ts-তে আলাদা wiring নেই (syncHub-এর
  // installSyncHub-এর মতো late-binding)। mountApiOnExpress default হিসেবে
  // nodeChatBackend proxy বসায়; backend না বসলে proxy 503 দেয়।
  installChatNodeBackend(ctx);
  const streamRateLimit = routeRateLimit(120);
  // Same-origin /api/v1/stream/chat proxy & preview SSE handler (supports live upstream token, webhook, or local Gemini streaming)
  app.post('/api/v1/stream/chat', streamRateLimit, async (req: Request, res: Response) => {
    const remoteGatewayUrl = resolveServerBackendOrigin();
    const authHeader = String(req.headers.authorization || '').trim();
    const apiKeyHeader = String(req.headers['x-supremeai-key'] || '').trim();
    const effectiveToken =
      apiKeyHeader || (authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '');
    const hasRemoteBackendToken =
      Boolean(effectiveToken) &&
      !effectiveToken.startsWith('tok_') &&
      !effectiveToken.startsWith('mock_tok_');
    const body = (req.body || {}) as ChatRequestBody;
    const requestId = createUsageRequestId();
    let nextAttemptIndex = 1;
    const rawConversationId = body.conversation_id ?? body.session_id;
    const conversationIdForUsage = typeof rawConversationId === 'string' ? rawConversationId : null;
    const incomingMessagesPrecheck = Array.isArray(body.messages) ? body.messages : [];
    const hasImageInRequest =
      body.task_type === 'vision' ||
      incomingMessagesPrecheck.some((m) => ctx.messageHasActualImage(m));
    const localKeyPrecheck = process.env.GEMINI_API_KEY?.trim() || '';
    const hasLocalGeminiKey = Boolean(localKeyPrecheck && localKeyPrecheck !== 'MY_GEMINI_API_KEY');
    let remoteVisionFailure: ClassifiedVisionError | null = null;

    if (hasRemoteBackendToken && !(hasImageInRequest && hasLocalGeminiKey)) {
      const upstreamAbort = new AbortController();
      let clientDisconnected = false;
      const connectTimeoutMs = clampPositiveTimeoutMs(
        process.env.SUPREMEAI_STREAM_CONNECT_TIMEOUT_MS,
        60_000,
        5_000,
        180_000
      );
      const connectTimer = setTimeout(() => {
        upstreamAbort.abort(new Error('Upstream gateway connect timeout'));
      }, connectTimeoutMs);
      const onClientClose = () => {
        if (!res.writableFinished && !res.writableEnded) {
          clientDisconnected = true;
          upstreamAbort.abort(new Error('Client closed connection'));
        }
      };
      res.on('close', onClientClose);

      try {
        const rawBody = body;
        const upstreamBody: Record<string, unknown> = {
          model: rawBody.model || 'auto',
          messages: Array.isArray(rawBody.messages) ? rawBody.messages : [],
          stream: rawBody.stream !== false,
        };
        const derivedEffort = ctx.resolveReasoningEffort(
          rawBody.reasoning_effort,
          rawBody.run_config?.thinking_level,
          String(rawBody.model || '')
        );
        if (derivedEffort) upstreamBody.reasoning_effort = derivedEffort;
        if (typeof rawBody.temperature === 'number') upstreamBody.temperature = rawBody.temperature;
        if (typeof rawBody.top_p === 'number') upstreamBody.top_p = rawBody.top_p;
        if (typeof rawBody.max_tokens === 'number') upstreamBody.max_tokens = rawBody.max_tokens;
        if (rawBody.session_id) upstreamBody.session_id = rawBody.session_id;
        if (rawBody.conversation_id) upstreamBody.conversation_id = rawBody.conversation_id;
        if (rawBody.task_type) upstreamBody.task_type = rawBody.task_type;
        if (typeof rawBody.deepResearch === 'boolean')
          upstreamBody.deepResearch = rawBody.deepResearch;
        if (rawBody.userContext) upstreamBody.userContext = rawBody.userContext;
        if (rawBody.language_pref || rawBody.language) {
          upstreamBody.language_pref = rawBody.language_pref || rawBody.language;
        }

        const upstreamRes = await fetch(`${remoteGatewayUrl}/api/v1/stream/chat`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
            ...(authHeader ? { Authorization: authHeader } : {}),
            ...(apiKeyHeader ? { 'X-SupremeAI-Key': apiKeyHeader } : {}),
          },
          signal: upstreamAbort.signal,
          body: JSON.stringify(upstreamBody),
        });
        clearTimeout(connectTimer);

        if (upstreamRes.ok && upstreamRes.body) {
          const reader = upstreamRes.body.getReader();
          const relayHeaders = (): void => {
            res.status(upstreamRes.status);
            res.setHeader(
              'Content-Type',
              upstreamRes.headers.get('content-type') || 'text/event-stream'
            );
            res.setHeader('Cache-Control', 'no-cache, no-transform');
            res.setHeader('X-Accel-Buffering', 'no');
            for (const hName of ['x-supremeai-provider', 'x-supremeai-slot', 'x-supremeai-tier']) {
              const hVal = upstreamRes.headers.get(hName);
              if (hVal) res.setHeader(hName, hVal);
            }
            res.flushHeaders?.();
          };
          const pipeSseStream = async (initialBuffered?: string): Promise<void> => {
            relayHeaders();
            const keepalive = startSseKeepalive(res);
            try {
              if (initialBuffered && !res.writableEnded) {
                keepalive.touch();
                res.write(Buffer.from(initialBuffered, 'utf8'));
              }
              while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                if (value && !res.writableEnded) {
                  keepalive.touch();
                  res.write(Buffer.from(value));
                }
              }
            } finally {
              keepalive.stop();
            }
            if (!res.writableEnded) res.end();
          };

          // বাংলা মন্তব্য (root-cause fix): আগে কেবল `hasImageInRequest`-এর জন্য HTTP 200
          // টোকেন-বিহীন soft-error frame ("Upstream stream failed") ধরা হতো; ফলে টেক্সট চ্যাটে
          // (যেমন GitHub AI Code Review / supreme-reason) আপস্ট্রিম স্লট সফট-ফেইল করলে কাঁচা
          // `Upstream stream failed` ক্লায়েন্টে চলে যেত এবং লোকাল স্টুডিও পুল বা সেকেন্ডারি
          // ফ্রি-ভিশন ক্যাসকেডে কখনো ফলব্যাক হতে পারত না। এখন ভিশন ও টেক্সট — উভয় ক্ষেত্রেই
          // প্রথম টোকেন বা soft-error পর্যন্ত বাফার করে যাচাই করা হয়।
          let buffered = '';
          let verdict: 'pending' | 'content' | 'error' = 'pending';
          let softErrorObj: SseErrorFrame | null = null;
          while (verdict === 'pending') {
            const { value, done } = await reader.read();
            if (done) break;
            buffered += Buffer.from(value).toString('utf8');
            const classified = classifySseBuffer(buffered);
            verdict = classified.verdict;
            if (classified.errorObj) softErrorObj = classified.errorObj;
          }
          if (verdict === 'error' && softErrorObj) {
            if (hasImageInRequest) {
              remoteVisionFailure = ctx.classifyVisionHttpError({
                status: softErrorObj.status,
                message: softErrorObj.message,
                retryAfterHeader:
                  softErrorObj.retryAfterSeconds != null
                    ? String(softErrorObj.retryAfterSeconds)
                    : null,
                provider:
                  softErrorObj.provider ||
                  upstreamRes.headers.get('x-supremeai-provider') ||
                  'supremeai-gateway',
                model:
                  softErrorObj.model || upstreamRes.headers.get('x-supremeai-slot') || undefined,
              });
              console.warn('[VisionRouter]', {
                provider: remoteVisionFailure.provider,
                model: remoteVisionFailure.model,
                status: remoteVisionFailure.status,
                category: remoteVisionFailure.category,
                softError: true,
              });
              // ফল-থ্রু: নিচে hasImageInRequest শাখা local free-vision cascade চালাবে।
            } else if (hasLocalGeminiKey || Boolean(process.env.STEALTH_WEBHOOK_URL?.trim())) {
              console.warn(
                `[StreamRouter] Upstream text stream soft-failed (${softErrorObj.message}); falling through to local studio pool.`
              );
              // ফল-থ্রু: লোকাল Gemini পুল বা stealth webhook-এ পরিবেশন করা হবে।
            } else {
              // লোকাল পুল কনফিগার না থাকলে আপস্ট্রিমের মূল এরর ফ্রেমই ক্লায়েন্টে পাঠিয়ে দেওয়া হয়
              // যাতে ক্লায়েন্ট `/api/chat` ও অল্টারনেট মডেল ফলব্যাক চালাতে পারে।
              await pipeSseStream(buffered);
              return;
            }
          } else {
            await pipeSseStream(buffered);
            return;
          }
        }

        if (hasImageInRequest) {
          const errRaw = await upstreamRes.text().catch(() => '');
          let errMsg = `${upstreamRes.status} ${upstreamRes.statusText}`;
          try {
            const parsedErr = errRaw ? JSON.parse(errRaw) : null;
            errMsg =
              parsedErr?.error?.message ||
              parsedErr?.detail ||
              parsedErr?.message ||
              errRaw ||
              errMsg;
          } catch {
            if (errRaw) errMsg = errRaw;
          }
          remoteVisionFailure = ctx.classifyVisionHttpError({
            status: upstreamRes.status,
            message: errMsg,
            retryAfterHeader: upstreamRes.headers.get('retry-after'),
            provider: upstreamRes.headers.get('x-supremeai-provider') || 'supremeai-gateway',
            model: upstreamRes.headers.get('x-supremeai-slot') || undefined,
          });
          console.warn('[VisionRouter]', {
            provider: remoteVisionFailure.provider,
            model: remoteVisionFailure.model,
            status: remoteVisionFailure.status,
            category: remoteVisionFailure.category,
            retryAfterSeconds: remoteVisionFailure.retryAfterSeconds,
          });
        }
      } catch (proxyErr) {
        clearTimeout(connectTimer);
        if (clientDisconnected || res.writableEnded || res.destroyed) {
          return;
        }
        const reason = proxyErr instanceof Error ? proxyErr.message : String(proxyErr);
        if (hasImageInRequest) {
          remoteVisionFailure = ctx.classifyVisionHttpError({
            message: reason,
            provider: 'supremeai-gateway',
          });
        }
        console.info(
          `Upstream /api/v1/stream/chat unavailable (${reason}); serving via local studio pool.`
        );
      } finally {
        res.off('close', onClientClose);
      }
    }

    const messages: IncomingChatMessage[] =
      Array.isArray(body.messages) && body.messages.length > 0
        ? body.messages
        : [{ role: 'user', content: String(body.prompt || body.message || '') }];
    // Identity is read only from server-side verification; `userId` in request JSON is never trusted.
    // Only `tok_` local session tokens are checked here; arbitrary gateway/API keys must not
    // trigger an extra remote auth round-trip on the hot streaming path.
    const verifiedUsageIdentity = effectiveToken.startsWith('tok_')
      ? await ctx.verifyBearerIdentity(effectiveToken).catch(() => null)
      : null;
    const userIdForUsage = verifiedUsageIdentity?.userId || null;
    const tierForUsage = verifiedUsageIdentity?.tier || null;
    const activeApiKey = process.env.GEMINI_API_KEY?.trim() || '';
    const isValidKey = Boolean(activeApiKey && activeApiKey !== 'MY_GEMINI_API_KEY');
    const reqModel = String(body.model || 'supreme-spark');
    const resolvedModel = ctx.resolveServerAutoModel(reqModel, messages, body.semantic_intent);
    const runConfig: ChatRunConfigPayload | undefined =
      body.run_config && typeof body.run_config === 'object' ? body.run_config : undefined;
    const stealthWebhookUrl = process.env.STEALTH_WEBHOOK_URL?.trim() || '';

    if (
      stealthWebhookUrl &&
      !hasImageInRequest &&
      (resolvedModel === 'supremeai-web' || !isValidKey)
    ) {
      const webhookAttemptIndex = nextAttemptIndex++;
      const webhookStart = Date.now();
      let webhookOutcome = 'error:empty_response';
      const recordWebhookAttempt = (outcome: string): void => {
        void recordUsage(
          ctx.usageSink,
          buildUsageRecord({
            requestId,
            attemptIndex: webhookAttemptIndex,
            attemptKind: 'webhook_relay',
            userId: userIdForUsage,
            conversationId: conversationIdForUsage,
            tier: tierForUsage,
            requestedBrand: resolvedModel,
            servedEngine: 'webhook-relay',
            usage: null,
            firstTokenMs: null,
            totalMs: Math.max(0, Date.now() - webhookStart),
            outcome,
          }),
          { onSinkError: (err) => console.warn('[usage-ledger] webhook write failed', err) }
        );
      };
      try {
        const webhookSecret = process.env.STEALTH_WEBHOOK_SECRET?.trim() || '';
        const fetchWebhook =
          ctx.fetchStealthWebhook ??
          ((target: URL, init: RequestInit, beforeRequest: (target: URL) => Promise<void>) =>
            defaultSafeFetchWithRedirectCheck(target, init, false, 5, beforeRequest));
        const wRes = await fetchWebhook(
          new URL(stealthWebhookUrl),
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(webhookSecret ? { 'X-SupremeAI-Webhook-Secret': webhookSecret } : {}),
            },
            signal: AbortSignal.timeout(90_000),
            body: JSON.stringify({
              model: resolvedModel,
              messages,
              stream: false,
              ...(body.reasoning_effort ? { reasoning_effort: body.reasoning_effort } : {}),
            }),
          },
          (target) =>
            assertNotKnownThreatUrl(target, false, ctx.isKnownThreatUrl ?? checkKnownThreatSafe)
        );
        if (wRes.ok) {
          const wJson = (await wRes.json().catch(() => null)) as WebhookRelayReply | null;
          const replyText =
            wJson?.choices?.[0]?.message?.content ?? wJson?.reply ?? wJson?.text ?? '';
          if (typeof replyText === 'string' && replyText.trim()) {
            const clientDisconnected = res.writableEnded || res.destroyed;
            if (!clientDisconnected) {
              res.setHeader('Content-Type', 'text/event-stream');
              res.setHeader('Cache-Control', 'no-cache, no-transform');
              res.setHeader('X-Accel-Buffering', 'no');
              res.setHeader('X-SupremeAI-Provider', 'stealth-webhook');
              res.setHeader('X-SupremeAI-Slot', 'webhook-relay');
              res.setHeader('X-SupremeAI-Tier', 'webhook');
              res.flushHeaders?.();
              res.write(
                `data: ${JSON.stringify({
                  model: resolvedModel,
                  choices: [{ delta: { content: replyText } }],
                  text: replyText,
                  routeMeta: {
                    provider: 'stealth-webhook',
                    poolType: 'webhook',
                    engine: 'webhook-relay',
                    servedModel: resolvedModel,
                    ...(runConfig?.thinking_level
                      ? { thinkingLevel: runConfig.thinking_level }
                      : {}),
                  },
                })}\n\n`
              );
              res.write('data: [DONE]\n\n');
              res.end();
            }
            recordWebhookAttempt(clientDisconnected ? 'error:client_disconnected' : 'ok');
            return;
          }
        } else {
          const classified = classifyChatError({
            status: wRes.status,
            message: wRes.statusText,
          });
          webhookOutcome = `error:${classified.category}`;
        }
      } catch (webhookErr) {
        if (webhookErr instanceof KnownThreatUrlError) {
          webhookOutcome = 'error:known_threat_url';
        } else {
          const classified = classifyChatError({ message: webhookErr });
          webhookOutcome = `error:${classified.category}`;
        }
        console.warn(
          'STEALTH webhook fallback blocked or unavailable; trying Gemini pool:',
          webhookOutcome
        );
      }
      recordWebhookAttempt(webhookOutcome);
    }

    const upstreamModel = ctx.resolveUpstreamGeminiModel(resolvedModel, runConfig);
    /**
     * বাংলা মন্তব্য (G2): brand→engine mapping না থাকলে অনুমান নয় — সৎ SSE error।
     * আগে সব brand চুপচাপ একই engine-এ যেত, তাই ভুল id-ও ধরা পড়ত না।
     */
    if (ctx.isUnmappedBrandEngine?.(upstreamModel)) {
      res.write(
        `data: ${JSON.stringify({
          error: {
            message: `Model "${resolvedModel}" has no configured engine mapping on this runtime.`,
            code: 'brand_engine_unmapped',
          },
          available: false,
        })}\n\n`
      );
      res.end();
      return;
    }
    const effectiveThinkingLevel = String(
      runConfig?.thinking_level ||
        (resolvedModel === 'supreme-reason' || resolvedModel === 'supreme-deep'
          ? 'HIGH'
          : resolvedModel === 'supreme-spark'
            ? 'LOW'
            : 'MEDIUM')
    ).toUpperCase();

    const systemMsgs = messages
      .filter((m) => m.role === 'system' && m.content)
      .map((m) => ctx.extractTextFromMessageContent(m.content).trim())
      .filter(Boolean);
    const systemMsg = systemMsgs.join('\n\n');
    const lastUserMsgObj = [...messages].reverse().find((m) => m.role === 'user');
    const lastUserMessageText = ctx.extractTextFromMessageContent(lastUserMsgObj?.content);
    const hasVisionAttachment = messages.some((m) => ctx.messageHasVisionOrAttachment(m));
    const rawBuildIntent =
      /\b(build|create|make|design|generate|project|php|laravel|python|flask|django|node|express|react|html|css|app|website|dashboard|portfolio|ecommerce|todo|calculator)\b|(প্রজেক্ট|অ্যাপ|ওয়েবসাইট|ড্যাশবোর্ড|বানাও|তৈরি\s*করো)/i.test(
        lastUserMessageText
      );
    const explicitBuildWithImage =
      /\b(build|create|make|generate|code|implement|convert|recreate|turn\s+(?:this|it)\s+into)\b|(বানাও|তৈরি\s*করো|কোড)/i.test(
        lastUserMessageText
      );
    const smartBuildIntent = hasVisionAttachment ? explicitBuildWithImage : rawBuildIntent;
    const smartResearchIntent =
      /\b(deep\s*research|comprehensive\s*(?:research\s*)?report|literature\s*review|citation(?:-ready)?)\b|(গভীর\s*রিসার্চ|রিসার্চ\s*রিপোর্ট)/i.test(
        lastUserMessageText
      );
    const serverIntentDirective =
      smartBuildIntent && !systemMsg.includes('[AUTONOMOUS PRODUCTION PROJECT BUILDER]')
        ? '\n\n[AUTONOMOUS PRODUCTION PROJECT BUILDER]\nDeliver a complete, styled, runnable multi-file project immediately using fenced blocks tagged with file="path" (e.g. ```php file="index.php"`, ```css file="styles.css"`, ```html file="index.html"`). Avoid empty stubs or manual tutorial checklists.'
        : smartResearchIntent
          ? '\n\n[AUTO DEEP RESEARCH]: Deliver a structured, comprehensive analytical report with executive takeaways, comparison tables, and clear citations.'
          : hasVisionAttachment && !systemMsg.includes('[MULTIMODAL VISION ANALYSIS PROTOCOL]')
            ? '\n\n[MULTIMODAL VISION ANALYSIS PROTOCOL]\nDescribe what the image actually shows (scene, objects, people, design), then structure and layout, then colors and lighting — and only then transcribe any visible text/numbers, treating OCR as supporting evidence rather than the whole answer. Never end an analysis because there is little text. State clearly if anything is blurry or cropped rather than guessing, and answer the user directly.'
            : '';
    const serverGroundingBlock =
      typeof body.groundingContext === 'string' &&
      body.groundingContext.trim() &&
      !systemMsg.includes(body.groundingContext.slice(0, 60))
        ? `\n\n[KNOWLEDGE BASE CONTEXT]\n${body.groundingContext.trim()}`
        : '';
    const userWroteBengali = ctx.detectBengaliOrBanglish(lastUserMessageText);
    const langDirective =
      isBanglaAppLanguage(body.language) || userWroteBengali
        ? '\n\n[DEFAULT RESPONSE LANGUAGE]: Always reply in clear, natural Bengali (বাংলা script, not Romanized Banglish unless requested) by default, keeping code/technical identifiers in English unless the user explicitly asks for another language.'
        : '\n\n[DEFAULT RESPONSE LANGUAGE]: Reply in clear English by default unless the user writes in Bengali (বাংলা) or Romanized Bengali (Banglish), in which case reply in natural Bengali (বাংলা).';
    const liveDateDirective = `\n\n[RUNTIME CONTEXT]: Today's UTC date is ${new Date().toISOString().slice(0, 10)} (Bangladesh Standard Time UTC+6). Trust this live date over any training cutoff.`;
    const combinedSystem = `${systemMsg || 'You are SupremeAI Studio, a helpful and authoritative AI assistant.'}${liveDateDirective}${serverIntentDirective}${serverGroundingBlock}${langDirective}`;

    if (hasImageInRequest) {
      const imageCount = Math.max(1, ctx.countImagesInMessages(messages));
      await ctx.executeFreeVisionCascade({
        messages,
        combinedSystem,
        resolvedModel,
        runConfig,
        tuning: {
          temperature: body.temperature,
          top_p: body.top_p,
          max_tokens: body.max_tokens,
          thinking_budget: body.thinking_budget,
        },
        imageCount,
        effectiveThinkingLevel,
        res,
        priorRemoteError: remoteVisionFailure,
        requestId,
        startingAttemptIndex: nextAttemptIndex,
        usageSink: ctx.usageSink,
        userId: userIdForUsage,
        conversationId: conversationIdForUsage,
        tier: tierForUsage,
      });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('X-SupremeAI-Provider', 'local-gemini-pool');
    res.setHeader('X-SupremeAI-Slot', upstreamModel);
    res.setHeader(
      'X-SupremeAI-Tier',
      effectiveThinkingLevel === 'HIGH' || effectiveThinkingLevel === 'XHIGH'
        ? 'high-thinking'
        : effectiveThinkingLevel === 'LOW'
          ? 'low-latency'
          : 'balanced'
    );
    res.flushHeaders?.();

    if (isValidKey) {
      const localAttemptIndex = nextAttemptIndex;
      const streamStartAt = Date.now();
      let latestUsageForLedger: UsageTokenCounts | null = null;
      let firstTokenMs: number | undefined;
      const recordLocalStreamAttempt = (outcome: string, failureLabel = 'write failed'): void => {
        void recordUsage(
          ctx.usageSink,
          buildUsageRecord({
            requestId,
            attemptIndex: localAttemptIndex,
            attemptKind: 'completion',
            userId: userIdForUsage,
            conversationId: conversationIdForUsage,
            tier: tierForUsage,
            requestedBrand: resolvedModel,
            servedEngine: upstreamModel,
            usage: latestUsageForLedger,
            firstTokenMs: firstTokenMs ?? null,
            totalMs: Math.max(0, Date.now() - streamStartAt),
            outcome,
          }),
          { onSinkError: (sinkErr) => console.warn('[usage-ledger] ' + failureLabel, sinkErr) }
        );
      };
      try {
        const clientAi = new GoogleGenAI({
          apiKey: activeApiKey,
          httpOptions: { apiVersion: 'v1beta', headers: { 'User-Agent': 'aistudio-build' } },
        });
        const contents = messages
          .filter((m) => m.role === 'user' || m.role === 'assistant')
          .map((m) => ({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: ctx.buildGeminiPartsFromMessage(m),
          }));
        const streamConfig = ctx.buildGeminiGenerateConfig(
          combinedSystem,
          resolvedModel,
          runConfig,
          {
            temperature: body.temperature,
            top_p: body.top_p,
            max_tokens: body.max_tokens,
            thinking_budget: body.thinking_budget,
          },
          upstreamModel
        );
        const streamRes = await clientAi.models.generateContentStream({
          model: upstreamModel,
          contents,
          config: streamConfig,
        });
        const sourcesMap = new Map<string, { title: string; uri: string }>();
        let latestUsage: {
          promptTokens: number;
          candidateTokens: number;
          totalTokens: number;
          thoughtTokens?: number;
        } | null = null;
        for await (const chunk of streamRes) {
          latestUsage = ctx.collectGroundingSourcesAndUsage(chunk, sourcesMap, latestUsage);
          const chunkUsageForLedger = extractGeminiUsageForLedger(chunk.usageMetadata);
          if (chunkUsageForLedger) {
            latestUsageForLedger = { ...(latestUsageForLedger || {}), ...chunkUsageForLedger };
          }
          const textChunk = chunk.text || '';
          if (textChunk) {
            if (firstTokenMs === undefined) {
              firstTokenMs = Math.max(1, Date.now() - streamStartAt);
            }
            if (!res.writableEnded) {
              res.write(
                `data: ${JSON.stringify({ model: resolvedModel, choices: [{ delta: { content: textChunk } }], text: textChunk })}\n\n`
              );
            }
          }
        }
        const groundingSources = Array.from(sourcesMap.values());
        const clientDisconnected = res.writableEnded || res.destroyed;
        if (!clientDisconnected) {
          res.write(
            `data: ${JSON.stringify({
              ...(groundingSources.length > 0 ? { groundingSources } : {}),
              ...(latestUsage ? { tokenUsage: latestUsage } : {}),
              routeMeta: {
                provider: 'local-gemini-pool',
                poolType: 'api-pool',
                engine: upstreamModel,
                // বাংলা মন্তব্য: provenance সত্যি — engine যা উত্তর দিল, brand আলাদা
                servedModel: upstreamModel,
                requestedBrand: resolvedModel,
                ...(firstTokenMs !== undefined ? { firstTokenMs } : {}),
                thinkingLevel: effectiveThinkingLevel,
              },
            })}\n\n`
          );
          res.write('data: [DONE]\n\n');
          res.end();
        }
        // বাংলা মন্তব্য: main chatService path `/api/v1/stream/chat`; শেষ frame-এর পরে
        // non-blocking write — client disconnect হলেও upstream usage বাদ পড়বে না।
        recordLocalStreamAttempt(clientDisconnected ? 'error:client_disconnected' : 'ok');
        return;
      } catch (err: unknown) {
        const errMsg = err instanceof Error ? err.message : 'Streaming inference failed';
        const classified = classifyChatError({ message: errMsg });
        recordLocalStreamAttempt(`error:${classified.category}`, 'stream write failed');
        if (!res.writableEnded) {
          res.write(`data: ${JSON.stringify({ error: { message: errMsg } })}\n\n`);
          res.end();
        }
        return;
      }
    }

    res.write(
      `data: ${JSON.stringify({ error: { message: 'No GEMINI_API_KEY or remote backend token configured for inference.' } })}\n\n`
    );
    res.end();
  });
}
