/**
 * Node ChatBackend — shared Hono `POST /api/chat` route-এর inference ও governance স্তর।
 *
 * WHY এই ফাইলটা আলাদা (Public-Thin নিয়ম: provider SDK ও অ্যাডমিন লজিক `src/server/`-এই থাকে)
 *   - `src/api/routes/chat.ts` (শেয়ার্ড) শুধু HTTP contract দেখে: body যাচাই, rate-limit,
 *     413/405, SSE framing। তার ভেতরে `ChatBackend` inject হয়।
 *   - Edge-এ backend থাকে না → core gateway relay (পুরোনো `functions/api/chat.ts` যা এখন
 *     এক-লাইনের re-export)। Node-এ `registerStreamRoutes` এই backend-টি বসায়।
 *   - এখানকার লজিক `src/server/routes/stream.ts`-এর `/api/chat` handler থেকে হুবহু
 *     সরানো: WAF বাদ (mount-স্তরে `isBlocked` সেই একই মেসেজ দেয়), Express `res` →
 *     Web `Response`/`ReadableStream`, বাকি governance (maintenance/quota/model policy/
 *     multimodal flag/RAG/token accounting), Gemini SDK পাথ, MoA critic ও offline
 *     fallback — অক্ষত। `stream` এখন কেবল স্পষ্ট `true` হলে SSE (পুরোনো Node ডিফল্ট `true`
 *     ছিল; সব ক্লায়েন্ট আগে থেকেই `stream:false` পাঠায় বা JSON আশা করে — Edge-ও সবসময় JSON)।
 */
import type { Request as ExpressRequest } from 'express';
import { GoogleGenAI } from '@google/genai';
import type { ChatBackend } from '../api/routes/chat';
import type { PlanTier } from '../types';
import {
  buildMoaCriticMessages,
  resolveMoaFinalOutput,
  shouldRunMoaVerification,
} from '../shared/moaVerifier';
import { isBanglaAppLanguage } from '../utils/appLanguage';
import { normalizeFinishReason } from '../utils/longTaskRuntime';
import type { IncomingChatMessage, VisionTokenUsage } from './geminiVision';
import { startSseKeepalive } from './sseKeepalive';
import type { ChatRunConfigPayload, StreamContext } from './routes/stream';

/** `StreamContext`-এর যেগুলো `/api/chat` ব্যবহার করে (v1 stream-এর বাকি অংশ নয়)। */
export type ChatNodeContext = Pick<
  StreamContext,
  | 'platformConfig'
  | 'customerDirectory'
  | 'runtimeFeatureFlags'
  | 'SUPPORTED_MODELS'
  | 'TIER_RANK'
  | 'verifyBearerIdentity'
  | 'verifyAdminAuthorization'
  | 'resolveServerAutoModel'
  | 'resolveUpstreamGeminiModel'
  | 'buildGeminiPartsFromMessage'
  | 'buildGeminiGenerateConfig'
  | 'collectGroundingSourcesAndUsage'
  | 'extractTextFromMessageContent'
  | 'messageHasVisionOrAttachment'
  | 'detectBengaliOrBanglish'
>;

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: NO_STORE });
}

/**
 * বাংলা মন্তব্য: `verifyAdminAuthorization` কেবল `req.headers` পড়ে
 * (authorization / x-admin-token / cookie) — Web Request থেকে headers record
 * বানিয়ে Express-সদৃশ shim দিই; implementation অক্ষত থাকে।
 */
function headersOnlyRequest(request: Request): ExpressRequest {
  const headers: Record<string, string> = {};
  request.headers.forEach((value, key) => {
    headers[key] = value;
  });
  return { headers } as unknown as ExpressRequest;
}

/** পুরোনো handler-এর catch-block-এর একই unwrapping: `{error:{message}}` হলে ভেতরের বার্তা। */
function normalizeErrorMessage(err: unknown): string {
  let errorMessage =
    err instanceof Error ? err.message : 'Unknown server error during SupremeAI inference';
  try {
    const parsed = JSON.parse(errorMessage);
    if (parsed.error?.message) {
      errorMessage = parsed.error.message;
    }
  } catch {
    // মূল বার্তাই রাখি
  }
  return errorMessage;
}

/** বাংলা মন্তব্য: work promise-কে deadline-এর সাথে race; টাইমআউটে পুরোনো বার্তা-শৈলীর error। */
function raceTimeout<T>(work: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s`)),
      timeoutMs
    );
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/**
 * বাংলা মন্তব্য: দুই stream path-এর অভিন্ন SSE ফ্রেমিং — abort/cancel/close/headers
 * একই জায়গায়। headers যাওয়ার পর `run`-এর সব error লেখার ফাংশন দিয়ে SSE error event হয়।
 */
function sseResponse(
  request: Request,
  run: (write: (chunk: string) => void, isClosed: () => boolean) => Promise<void>,
  extraHeaders: Record<string, string> = {}
): Response {
  const encoder = new TextEncoder();
  let closed = false;
  const onAbort = (): void => {
    closed = true;
  };
  request.signal.addEventListener('abort', onAbort);
  const body = new ReadableStream<Uint8Array>({
    start: async (controller) => {
      const write = (chunk: string): void => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          closed = true;
        }
      };
      try {
        await run(write, () => closed);
      } finally {
        request.signal.removeEventListener('abort', onAbort);
        closed = true;
        try {
          controller.close();
        } catch {
          // cancel-এর পরে এখান থেকেই বন্ধ
        }
      }
    },
    cancel: () => {
      closed = true;
    },
  });
  return new Response(body, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
      ...extraHeaders,
    },
  });
}

export function createChatNodeBackend(ctx: ChatNodeContext): ChatBackend {
  return {
    async complete(body, request): Promise<Response> {
      try {
        const {
          model = ctx.platformConfig.defaultModelId || 'supreme-spark',
          messages: rawMessages = [],
          systemInstruction,
          groundingContext,
          stream,
          language,
          temperature,
          top_p,
          max_tokens,
          thinking_budget,
          run_config: runConfigRaw,
        } = body;
        const runConfig = runConfigRaw as ChatRunConfigPayload | undefined;
        // বাংলা মন্তব্য: shared validation-পরবর্তী payload — helper-গুলো আগের মতোই
        // loose JSON shape ধরে চলে, তাই একটাই boundary cast (পুরোনো Express-ও এভাবেই পাঠাত)।
        const messages = rawMessages as unknown as IncomingChatMessage[];

        const authHeader = String(request.headers.get('authorization') || '').trim();
        const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
        const verifiedIdentity = await ctx.verifyBearerIdentity(bearerToken);
        const adminAuth = verifiedIdentity?.isAdmin
          ? null
          : await ctx.verifyAdminAuthorization(headersOnlyRequest(request));
        const isVerifiedAdmin = Boolean(verifiedIdentity?.isAdmin || adminAuth?.ok);

        const callerRole = isVerifiedAdmin ? 'admin' : 'user';
        const callerEmail = verifiedIdentity?.email || (adminAuth?.ok ? adminAuth.email : '');
        const matchedCustomer = callerEmail
          ? ctx.customerDirectory.find((c) => c.email.toLowerCase() === callerEmail)
          : undefined;
        const callerTier: PlanTier =
          (matchedCustomer?.tier as PlanTier) || (verifiedIdentity?.tier as PlanTier) || 'Free';

        if (ctx.platformConfig.maintenanceMode && callerRole !== 'admin') {
          return json(
            {
              error:
                ctx.platformConfig.maintenanceMessage ||
                'Platform is currently in maintenance mode.',
            },
            503
          );
        }

        if (matchedCustomer && callerRole !== 'admin') {
          if (matchedCustomer.status === 'suspended') {
            return json(
              {
                error: 'Your workspace account is currently suspended. Contact your administrator.',
              },
              403
            );
          }
          if (matchedCustomer.tokensUsed >= matchedCustomer.tokenLimit) {
            return json(
              { error: 'Monthly token quota exhausted. Top up credits in Plan & Usage.' },
              429
            );
          }
        }

        if (!messages || messages.length === 0) {
          return json({ error: 'Messages array is required and must not be empty.' }, 400);
        }

        const resolvedModel = ctx.resolveServerAutoModel(model, messages);
        const validatedModel = ctx.SUPPORTED_MODELS[resolvedModel]
          ? resolvedModel
          : 'supreme-spark';
        const upstreamModel = ctx.resolveUpstreamGeminiModel(validatedModel, runConfig);

        const modelPolicy = ctx.platformConfig.modelPolicies[validatedModel];
        if (modelPolicy) {
          if (!modelPolicy.enabled) {
            return json(
              {
                error: `Model "${ctx.SUPPORTED_MODELS[validatedModel]?.name || validatedModel}" is currently disabled by administrator policy.`,
              },
              403
            );
          }
          if (
            callerRole !== 'admin' &&
            ctx.TIER_RANK[callerTier] < ctx.TIER_RANK[modelPolicy.minTier]
          ) {
            return json(
              {
                error: `Model "${ctx.SUPPORTED_MODELS[validatedModel]?.name || validatedModel}" requires a ${modelPolicy.minTier} plan or higher.`,
              },
              403
            );
          }
        }

        const hasAttachment = messages.some((m) => ctx.messageHasVisionOrAttachment(m));
        if (hasAttachment && !ctx.runtimeFeatureFlags.enable_multimodal_vision) {
          return json(
            {
              error:
                'Multimodal image & file attachments are currently disabled by platform feature flags.',
            },
            403
          );
        }

        const activeApiKey = process.env.GEMINI_API_KEY?.trim() || '';
        const isValidKey = activeApiKey && activeApiKey !== 'MY_GEMINI_API_KEY';

        const effectiveGrounding = ctx.runtimeFeatureFlags.enable_rag_grounding
          ? groundingContext
          : undefined;

        if (matchedCustomer) {
          const promptChars =
            ctx.extractTextFromMessageContent(messages[messages.length - 1]?.content).length || 120;
          matchedCustomer.tokensUsed += Math.max(120, Math.ceil(promptChars / 3) + 180);
          matchedCustomer.lastActive = 'Just now';
        }

        const defaultSystemInstruction =
          'You are SupremeAI, the premier intelligent AI engineering partner created by Supremeai-bd. You provide sharp, concise, authoritative code solutions, architectural insight, and deep reasoning with clean formatting.';

        let activeSystemInstruction = (systemInstruction || '').trim() || defaultSystemInstruction;

        const lastChatUserText = ctx.extractTextFromMessageContent(
          [...messages].reverse().find((m) => m.role === 'user')?.content
        );
        if (isBanglaAppLanguage(language) || ctx.detectBengaliOrBanglish(lastChatUserText)) {
          activeSystemInstruction +=
            '\n\n[DEFAULT RESPONSE LANGUAGE]: Respond naturally and fluently in Bengali (বাংলা script, not Romanized Banglish unless requested) by default, keeping code/technical identifiers in English unless the user explicitly asks for another language.';
        } else {
          activeSystemInstruction +=
            '\n\n[DEFAULT RESPONSE LANGUAGE]: Respond in clear English by default unless the user writes in Bengali (বাংলা) or Romanized Bengali (Banglish), in which case respond in natural Bengali (বাংলা).';
        }

        if (effectiveGrounding && effectiveGrounding.trim()) {
          activeSystemInstruction += `\n\n[RETRIEVED KNOWLEDGE BASE CONTEXT (RAG)]:\n${effectiveGrounding.trim()}\n\nUse the above engineering knowledge context as primary truth and reference when answering.`;
        }

        if (isValidKey) {
          const clientAi = new GoogleGenAI({
            apiKey: activeApiKey,
            httpOptions: {
              apiVersion: 'v1beta',
              headers: {
                'User-Agent': 'aistudio-build',
              },
            },
          });

          const contents = messages
            .filter((msg) => msg.role === 'user' || msg.role === 'assistant')
            .map((msg) => ({
              role: msg.role === 'assistant' ? 'model' : 'user',
              parts: ctx.buildGeminiPartsFromMessage(msg),
            }));

          if (contents.length === 0) {
            return json({ error: 'No user or assistant messages found.' }, 400);
          }

          const generateConfig = ctx.buildGeminiGenerateConfig(
            activeSystemInstruction,
            validatedModel,
            runConfig,
            { temperature, top_p, max_tokens, thinking_budget },
            upstreamModel
          );

          const isDeepChatThinking =
            runConfig?.thinking_level === 'HIGH' ||
            runConfig?.thinking_level === 'XHIGH' ||
            validatedModel === 'supreme-reason' ||
            validatedModel === 'supreme-deep';
          const chatTimeoutMs = hasAttachment ? 120_000 : isDeepChatThinking ? 120_000 : 60_000;

          if (stream === true) {
            // বাংলা মন্তব্য: headers আগেই যায় (পুরোনো flushHeaders-এর মতো), তাই stream-এর
            // ভেতরকার সব error পুরোনো "headersSent" ব্রাঞ্চের মতো SSE error event হিসেবে যায়।
            return sseResponse(
              request,
              async (write, isClosed) => {
                const sink = {
                  write,
                  get writableEnded() {
                    return isClosed();
                  },
                  get destroyed() {
                    return isClosed();
                  },
                };
                const keepalive = startSseKeepalive(sink);
                try {
                  const responseStream = await raceTimeout(
                    clientAi.models.generateContentStream({
                      model: upstreamModel,
                      contents,
                      config: generateConfig,
                    }),
                    chatTimeoutMs,
                    'Stream request'
                  );

                  const sourcesMap = new Map<string, { title: string; uri: string }>();
                  let latestUsage: VisionTokenUsage | null = null;
                  let latestFinishReason: string | undefined;
                  for await (const chunk of responseStream) {
                    if (isClosed()) break;
                    latestUsage = ctx.collectGroundingSourcesAndUsage(
                      chunk,
                      sourcesMap,
                      latestUsage
                    );
                    const candidateFinish = normalizeFinishReason(
                      (chunk as { candidates?: Array<{ finishReason?: unknown }> })?.candidates?.[0]
                        ?.finishReason
                    );
                    if (candidateFinish) latestFinishReason = candidateFinish;
                    const textChunk = chunk.text || '';
                    if (textChunk) {
                      keepalive.touch();
                      write(`data: ${JSON.stringify({ text: textChunk })}\n\n`);
                    }
                  }
                  const groundingSources = Array.from(sourcesMap.values());
                  if (groundingSources.length > 0 || latestUsage || latestFinishReason) {
                    write(
                      `data: ${JSON.stringify({
                        ...(groundingSources.length > 0 ? { groundingSources } : {}),
                        ...(latestUsage ? { tokenUsage: latestUsage } : {}),
                        ...(latestFinishReason ? { finish_reason: latestFinishReason } : {}),
                      })}\n\n`
                    );
                  }

                  if (!isClosed()) {
                    write('data: [DONE]\n\n');
                  }
                } catch (err) {
                  const errorMessage = normalizeErrorMessage(err);
                  console.error('Error in /api/chat:', err);
                  write(`data: ${JSON.stringify({ error: errorMessage })}\n\n`);
                } finally {
                  keepalive.stop();
                }
              },
              {
                'X-SupremeAI-Provider': 'local-gemini-pool',
                'X-SupremeAI-Slot': upstreamModel,
              }
            );
          }

          const chatStartAt = Date.now();
          const response = await raceTimeout(
            clientAi.models.generateContent({
              model: upstreamModel,
              contents,
              config: generateConfig,
            }),
            chatTimeoutMs,
            'Inference request'
          );

          const sourcesMap = new Map<string, { title: string; uri: string }>();
          const tokenUsage = ctx.collectGroundingSourcesAndUsage(response, sourcesMap, null);
          const groundingSources = Array.from(sourcesMap.values());
          let finalText = response.text ?? '';
          let moaVerified = false;

          if (
            finalText.trim() &&
            !hasAttachment &&
            shouldRunMoaVerification(
              validatedModel,
              runConfig as Record<string, unknown> | undefined
            )
          ) {
            try {
              const lastPrompt = ctx.extractTextFromMessageContent(
                [...messages].reverse().find((m) => m.role === 'user')?.content
              );
              const criticMsgs = buildMoaCriticMessages({
                userQuestion: lastPrompt,
                draftAnswer: finalText,
                language: body.language || body.language_pref || 'en',
              });
              const criticRes = await clientAi.models.generateContent({
                model: 'gemini-2.5-pro',
                contents: [
                  {
                    role: 'user',
                    parts: [{ text: `${criticMsgs[0].content}\n\n${criticMsgs[1].content}` }],
                  },
                ],
              });
              if (criticRes.text) {
                const resolved = resolveMoaFinalOutput(finalText, criticRes.text);
                finalText = resolved.finalText;
                moaVerified = true;
              }
            } catch {
              // Keep primary draft if critic times out or fails
            }
          }

          return json({
            text: finalText,
            model: validatedModel,
            routeMeta: {
              provider: 'local-gemini-pool',
              poolType: 'api-pool',
              engine: upstreamModel,
              servedModel: validatedModel,
              firstTokenMs: Math.max(1, Date.now() - chatStartAt),
              ...(moaVerified ? { badge: 'MoA Verified' } : {}),
              ...(runConfig?.thinking_level ? { thinkingLevel: runConfig.thinking_level } : {}),
            },
            ...(groundingSources.length > 0 ? { groundingSources } : {}),
            ...(tokenUsage ? { tokenUsage } : {}),
          });
        }

        const lastUserMessage =
          [...messages].reverse().find((m) => m.role === 'user')?.content || 'Inquiry';
        const fallbackResponse = `### SupremeAI Studio Intelligence Engine\n\n**Model**: \`${validatedModel}\` · **Role**: Active Persona\n\nReceived prompt:\n> ${lastUserMessage}\n\n#### Architectural Insight\nSupremeAI Studio has processed your request through the ${validatedModel} pipeline. Here is the recommended technical approach for your \`supremeai-studio\` frontend and \`supremeai\` architecture:\n\n\`\`\`typescript\n// SupremeAI Core Pipeline Invariant\nexport interface StudioOrchestrator {\n  model: '${validatedModel}';\n  systemInstruction: string;\n  status: 'active';\n  latencyMode: 'low-latency';\n}\n\`\`\`\n\n*Note: To stream live inference directly, ensure your gateway connection is active.*`;

        if (stream === true) {
          return sseResponse(request, async (write, isClosed) => {
            try {
              const words = fallbackResponse.split(' ');
              for (let i = 0; i < words.length; i += 3) {
                if (isClosed()) break;
                const chunk = words.slice(i, i + 3).join(' ') + ' ';
                write(`data: ${JSON.stringify({ text: chunk })}\n\n`);
                await new Promise((r) => setTimeout(r, 40));
              }
              if (!isClosed()) write('data: [DONE]\n\n');
            } catch (err) {
              console.error('Error in /api/chat:', err);
              write(`data: ${JSON.stringify({ error: normalizeErrorMessage(err) })}\n\n`);
            }
          });
        }

        return json({
          text: fallbackResponse,
          model: validatedModel,
        });
      } catch (err: unknown) {
        console.error('Error in /api/chat:', err);
        const errorMessage = normalizeErrorMessage(err);
        return json(
          {
            error: errorMessage,
            hint: errorMessage.includes('API_KEY')
              ? 'Please ensure your gateway credentials are configured in the environment.'
              : errorMessage.includes('demand')
                ? 'Model is under temporary high demand. Try SupremeAI Spark for faster throughput.'
                : 'SupremeAI inference failed.',
          },
          500
        );
      }
    },
  };
}

// ————— late-binding (syncHub-এর `installSyncHub` প্যাটার্ন) —————
// `server.ts` mount-টি `registerStreamRoutes`-এর অনেক আগে করে; ctx সেখানেই তৈরি হয়।
// তাই mount পায় proxy, আর registerStreamRoutes আসল backend বসায় — server.ts অক্ষত।

let installedBackend: ChatBackend | null = null;

/** বাংলা মন্তব্য: `registerStreamRoutes` এটি কল করে — ctx তৈরির একমাত্র স্থান সেখানেই। */
export function installChatNodeBackend(ctx: ChatNodeContext): void {
  installedBackend = createChatNodeBackend(ctx);
}

/** Node-এর default `chatBackend` — hub না বসলে 503 (নীরবে Edge-রেলে পড়ে নয়; governance বাধ্যতামূলক)। */
export const nodeChatBackend: ChatBackend = {
  complete: (body, request) => {
    if (!installedBackend) {
      return Promise.resolve(json({ error: 'Chat backend is not initialised yet.' }, 503));
    }
    return installedBackend.complete(body, request);
  },
};
