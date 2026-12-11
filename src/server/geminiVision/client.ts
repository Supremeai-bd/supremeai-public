import { GoogleGenAI } from '@google/genai';
import type { Response } from 'express';
import {
  buildFreeVisionCandidates,
  classifyVisionHttpError,
  VisionCooldownRegistry,
  type ClassifiedVisionError,
  type VisionCandidate,
} from '../../shared/visionRouting';
import {
  buildGeminiGenerateConfig,
  buildGeminiPartsFromMessage,
  buildOpenAiVisionMessages,
} from './promptBuilder';
import type {
  ChatRunConfigPayload,
  IncomingChatMessage,
  OpenAiVisionMessage,
  VisionTokenUsage,
} from './promptBuilder';
import {
  extractSdkErrorMetadata,
  parseOpenAiCompatibleErrorBody,
  parseOpenAiCompatibleResponse,
} from './responseParser';
import {
  buildUsageRecord,
  collectGroundingSourcesAndUsage,
  createUsageRequestId,
  extractGeminiUsageForLedger,
  recordUsage,
} from './usageLedger';
import type { UsageSink, UsageTokenCounts } from './usageLedger';

// Local cooldown registry for free vision cascade
export const visionCooldownRegistry = new VisionCooldownRegistry();

export function writeVisionSseHeaders(
  res: Response,
  provider: string,
  modelSlot: string,
  tier: string = 'free-vision'
) {
  if (!res.headersSent) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('X-SupremeAI-Provider', provider);
    res.setHeader('X-SupremeAI-Slot', modelSlot);
    res.setHeader('X-SupremeAI-Tier', tier);
    res.flushHeaders?.();
  }
}

export async function runOpenAiCompatibleVisionRequest(params: {
  endpoint: string;
  apiKey: string;
  candidate: VisionCandidate;
  openAiMessages: OpenAiVisionMessage[];
  maxTokens?: number;
  extraHeaders?: Record<string, string>;
}): Promise<
  | { ok: true; text: string; usage?: VisionTokenUsage; usageForLedger?: UsageTokenCounts }
  | { ok: false; classified: ClassifiedVisionError }
> {
  const { endpoint, apiKey, candidate, openAiMessages, maxTokens, extraHeaders } = params;
  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        ...(extraHeaders || {}),
      },
      signal: AbortSignal.timeout(25000),
      body: JSON.stringify({
        model: candidate.model,
        messages: openAiMessages,
        stream: false,
        max_tokens:
          typeof maxTokens === 'number' && maxTokens > 0 ? Math.min(4096, maxTokens) : 1400,
      }),
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      const errMsg = parseOpenAiCompatibleErrorBody(errText, `${resp.status} ${resp.statusText}`);
      return {
        ok: false,
        classified: classifyVisionHttpError({
          status: resp.status,
          message: errMsg,
          retryAfterHeader: resp.headers.get('retry-after'),
          provider: candidate.provider,
          model: candidate.model,
        }),
      };
    }

    const parsed = parseOpenAiCompatibleResponse(await resp.json().catch(() => null));
    if (!parsed.text.trim()) {
      return {
        ok: false,
        classified: classifyVisionHttpError({
          status: 502,
          message: 'Vision provider returned an empty response.',
          provider: candidate.provider,
          model: candidate.model,
        }),
      };
    }
    return { ok: true, ...parsed };
  } catch (err) {
    const meta = extractSdkErrorMetadata(err);
    return {
      ok: false,
      classified: classifyVisionHttpError({
        status: meta.status,
        message: meta.message,
        retryAfterHeader: meta.retryAfterHeader,
        provider: candidate.provider,
        model: candidate.model,
      }),
    };
  }
}

export async function executeFreeVisionCascade(params: {
  messages: IncomingChatMessage[];
  combinedSystem: string;
  resolvedModel: string;
  runConfig?: ChatRunConfigPayload;
  tuning: {
    temperature?: number;
    top_p?: number;
    max_tokens?: number;
    thinking_budget?: number;
  };
  imageCount: number;
  effectiveThinkingLevel: string;
  res: Response;
  priorRemoteError?: ClassifiedVisionError | null;
  requestId?: string;
  startingAttemptIndex?: number;
  usageSink?: UsageSink | null;
  userId?: string | null;
  conversationId?: string | null;
  tier?: string | null;
}): Promise<void> {
  const {
    messages,
    combinedSystem,
    resolvedModel,
    runConfig,
    tuning,
    imageCount,
    effectiveThinkingLevel,
    res,
    priorRemoteError,
    usageSink,
    userId,
    conversationId,
    tier,
  } = params;
  const requestId = createUsageRequestId(params.requestId);
  let nextAttemptIndex = params.startingAttemptIndex || 1;

  const candidates = buildFreeVisionCandidates(
    {
      geminiApiKey: process.env.GEMINI_API_KEY,
      geminiVisionModel: process.env.GEMINI_VISION_MODEL,
      geminiFallbackVisionModel: process.env.GEMINI_FALLBACK_VISION_MODEL,
      groqApiKey: process.env.GROQ_API_KEY,
      groqVisionModel: process.env.GROQ_VISION_MODEL,
      openrouterApiKey: process.env.OPENROUTER_API_KEY,
      openrouterVisionModel: process.env.OPENROUTER_VISION_MODEL,
      cloudflareAccountId: process.env.CLOUDFLARE_ACCOUNT_ID,
      cloudflareApiToken: process.env.CLOUDFLARE_API_TOKEN,
      cloudflareVisionModel: process.env.CLOUDFLARE_VISION_MODEL,
    },
    imageCount
  );

  let lastError: ClassifiedVisionError | null = priorRemoteError || null;
  let maxCooldownSec = 0;
  let hadCoolingCandidate = false;

  const contents = messages
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: buildGeminiPartsFromMessage(m),
    }));
  const openAiMessages = buildOpenAiVisionMessages(messages, combinedSystem);

  for (const candidate of candidates) {
    if (visionCooldownRegistry.isCoolingDown(candidate.id)) {
      hadCoolingCandidate = true;
      const rem = visionCooldownRegistry.getRemainingSeconds(candidate.id);
      if (rem > maxCooldownSec) maxCooldownSec = rem;
      continue;
    }

    const attemptIndex = nextAttemptIndex++;
    const startedAt = Date.now();

    if (candidate.provider === 'gemini') {
      const apiKey = (process.env.GEMINI_API_KEY || '').trim();
      let emittedChunk = false;
      let latestUsageForLedger: UsageTokenCounts | null = null;
      try {
        const clientAi = new GoogleGenAI({
          apiKey,
          httpOptions: { apiVersion: 'v1beta', headers: { 'User-Agent': 'aistudio-build' } },
        });
        const streamConfig = buildGeminiGenerateConfig(
          combinedSystem,
          resolvedModel,
          runConfig,
          tuning,
          candidate.model
        );
        const streamRes = await clientAi.models.generateContentStream({
          model: candidate.model,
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
        let firstTokenMs: number | undefined;

        for await (const chunk of streamRes) {
          latestUsage = collectGroundingSourcesAndUsage(chunk, sourcesMap, latestUsage);
          const chunkUsage = extractGeminiUsageForLedger(chunk.usageMetadata);
          if (chunkUsage) latestUsageForLedger = { ...(latestUsageForLedger || {}), ...chunkUsage };
          const textChunk = chunk.text || '';
          if (textChunk) {
            if (!emittedChunk) {
              emittedChunk = true;
              firstTokenMs = Math.max(1, Date.now() - startedAt);
              writeVisionSseHeaders(res, 'local-gemini-pool', candidate.model, 'free-vision');
            }
            if (!res.writableEnded) {
              res.write(
                `data: ${JSON.stringify({
                  model: resolvedModel,
                  choices: [{ delta: { content: textChunk } }],
                  text: textChunk,
                })}\n\n`
              );
            }
          }
        }

        if (emittedChunk) {
          const clientDisconnected = res.writableEnded || res.destroyed;
          if (!clientDisconnected) {
            const groundingSources = Array.from(sourcesMap.values());
            res.write(
              `data: ${JSON.stringify({
                ...(groundingSources.length > 0 ? { groundingSources } : {}),
                ...(latestUsage ? { tokenUsage: latestUsage } : {}),
                routeMeta: {
                  provider: 'local-gemini-pool',
                  poolType: 'api-pool',
                  engine: candidate.model,
                  servedModel: resolvedModel,
                  ...(firstTokenMs !== undefined ? { firstTokenMs } : {}),
                  thinkingLevel: effectiveThinkingLevel,
                },
              })}\n\n`
            );
            res.write('data: [DONE]\n\n');
            res.end();
          }
          void recordUsage(
            usageSink,
            buildUsageRecord({
              requestId,
              attemptIndex,
              attemptKind: 'vision_candidate',
              userId,
              conversationId,
              tier,
              requestedBrand: resolvedModel,
              servedEngine: candidate.model,
              usage: latestUsageForLedger,
              firstTokenMs: firstTokenMs ?? null,
              totalMs: Math.max(0, Date.now() - startedAt),
              outcome: clientDisconnected ? 'error:client_disconnected' : 'ok',
            }),
            { onSinkError: (err) => console.warn('[usage-ledger] vision write failed', err) }
          );
          return;
        }
        if (!emittedChunk) {
          throw new Error('Gemini vision stream produced no text chunks.');
        }
        return;
      } catch (err) {
        const meta = extractSdkErrorMetadata(err);
        const classified = classifyVisionHttpError({
          status: meta.status,
          message: meta.message,
          retryAfterHeader: meta.retryAfterHeader,
          provider: candidate.provider,
          model: candidate.model,
        });
        const cdSec = visionCooldownRegistry.markFailure(candidate.id, classified);
        console.warn('[VisionRouter]', {
          provider: candidate.provider,
          model: candidate.model,
          status: classified.status,
          category: classified.category,
          retryAfterSeconds: classified.retryAfterSeconds ?? cdSec,
          imageCount,
        });
        lastError = classified;
        void recordUsage(
          usageSink,
          buildUsageRecord({
            requestId,
            attemptIndex,
            attemptKind: 'vision_candidate',
            userId,
            conversationId,
            tier,
            requestedBrand: resolvedModel,
            servedEngine: candidate.model,
            usage: latestUsageForLedger,
            totalMs: Math.max(0, Date.now() - startedAt),
            outcome: `error:${classified.category}`,
          }),
          { onSinkError: (sinkErr) => console.warn('[usage-ledger] vision write failed', sinkErr) }
        );
        if (emittedChunk && !res.writableEnded) {
          res.write(
            `data: ${JSON.stringify({
              error: {
                message: classified.safeSummary,
                category: classified.category,
                status: classified.status,
                retryAfterSeconds: classified.retryAfterSeconds,
                provider: classified.provider,
                model: classified.model,
                ocrSuggested: true,
              },
            })}\n\n`
          );
          res.write('data: [DONE]\n\n');
          res.end();
          return;
        }
        continue;
      }
    }

    let openAiResult:
      | { ok: true; text: string; usage?: VisionTokenUsage; usageForLedger?: UsageTokenCounts }
      | { ok: false; classified: ClassifiedVisionError }
      | null = null;

    if (candidate.provider === 'groq') {
      const groqKey = (process.env.GROQ_API_KEY || '').trim();
      openAiResult = await runOpenAiCompatibleVisionRequest({
        endpoint: 'https://api.groq.com/openai/v1/chat/completions',
        apiKey: groqKey,
        candidate,
        openAiMessages,
        maxTokens: tuning.max_tokens,
      });
    } else if (candidate.provider === 'openrouter') {
      const orKey = (process.env.OPENROUTER_API_KEY || '').trim();
      openAiResult = await runOpenAiCompatibleVisionRequest({
        endpoint: 'https://openrouter.ai/api/v1/chat/completions',
        apiKey: orKey,
        candidate,
        openAiMessages,
        maxTokens: tuning.max_tokens,
        extraHeaders: {
          'HTTP-Referer': 'https://supremeai.studio',
          'X-Title': 'SupremeAI Studio',
        },
      });
    } else if (candidate.provider === 'cloudflare') {
      const cfAcct = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
      const cfToken = (process.env.CLOUDFLARE_API_TOKEN || '').trim();
      openAiResult = await runOpenAiCompatibleVisionRequest({
        endpoint: `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cfAcct)}/ai/v1/chat/completions`,
        apiKey: cfToken,
        candidate,
        openAiMessages,
        maxTokens: tuning.max_tokens,
      });
    }

    if (openAiResult?.ok) {
      const firstTokenMs = Math.max(1, Date.now() - startedAt);
      const providerLabel = `free-${candidate.provider}-vision`;
      writeVisionSseHeaders(res, providerLabel, candidate.model, 'free-vision');
      if (!res.writableEnded) {
        res.write(
          `data: ${JSON.stringify({
            model: resolvedModel,
            choices: [{ delta: { content: openAiResult.text } }],
            text: openAiResult.text,
            ...(openAiResult.usage ? { tokenUsage: openAiResult.usage } : {}),
            routeMeta: {
              provider: providerLabel,
              poolType: 'api-pool',
              engine: candidate.model,
              servedModel: resolvedModel,
              firstTokenMs,
              thinkingLevel: effectiveThinkingLevel,
            },
          })}\n\n`
        );
        res.write('data: [DONE]\n\n');
        res.end();
      }
      void recordUsage(
        usageSink,
        buildUsageRecord({
          requestId,
          attemptIndex,
          attemptKind: 'vision_candidate',
          userId,
          conversationId,
          tier,
          requestedBrand: resolvedModel,
          servedEngine: candidate.model,
          usage: openAiResult.usageForLedger ?? null,
          firstTokenMs: null,
          totalMs: Math.max(0, Date.now() - startedAt),
          outcome: 'ok',
        }),
        { onSinkError: (err) => console.warn('[usage-ledger] vision write failed', err) }
      );
      return;
    }

    if (openAiResult && !openAiResult.ok) {
      const cdSec = visionCooldownRegistry.markFailure(candidate.id, openAiResult.classified);
      console.warn('[VisionRouter]', {
        provider: candidate.provider,
        model: candidate.model,
        status: openAiResult.classified.status,
        category: openAiResult.classified.category,
        retryAfterSeconds: openAiResult.classified.retryAfterSeconds ?? cdSec,
        imageCount,
      });
      lastError = openAiResult.classified;
      void recordUsage(
        usageSink,
        buildUsageRecord({
          requestId,
          attemptIndex,
          attemptKind: 'vision_candidate',
          userId,
          conversationId,
          tier,
          requestedBrand: resolvedModel,
          servedEngine: candidate.model,
          totalMs: Math.max(0, Date.now() - startedAt),
          outcome: `error:${openAiResult.classified.category}`,
        }),
        { onSinkError: (err) => console.warn('[usage-ledger] vision write failed', err) }
      );
    }
  }

  writeVisionSseHeaders(res, 'vision-router', 'unavailable', 'free-vision');
  const finalErr: ClassifiedVisionError = lastError || {
    category: hadCoolingCandidate ? 'quota_rate_limit' : 'gateway_unavailable',
    ...(hadCoolingCandidate && maxCooldownSec > 0 ? { retryAfterSeconds: maxCooldownSec } : {}),
    safeSummary: hadCoolingCandidate
      ? 'Free-tier vision models are temporarily cooling down after rate limits. Use browser OCR below or retry shortly.'
      : 'No free-tier vision provider is currently configured or available. Use browser OCR below.',
    ocrSuggested: true,
  };
  if (!res.writableEnded) {
    res.write(
      `data: ${JSON.stringify({
        error: {
          message: finalErr.safeSummary,
          category: finalErr.category,
          status: finalErr.status,
          retryAfterSeconds: finalErr.retryAfterSeconds,
          provider: finalErr.provider,
          model: finalErr.model,
          ocrSuggested: true,
        },
      })}\n\n`
    );
    res.write('data: [DONE]\n\n');
    res.end();
  }
}
