import {
  AppLanguage,
  ChatAttachment,
  ChatMessage,
  ChatRouteMeta,
  GroundingSource,
  ModelDetail,
  TokenUsageSummary,
  WorkbenchRunSettings,
} from '../types';
import { SUPREMEAI_MODELS } from '../data/models';
import { env, resolveApiUrl } from '../config/env';
import { DEFAULT_BACKEND_ORIGIN } from '../config/platformEndpoints';
import { nativeOrBrowserFetch } from '../bridge/platform';
import { apiClient } from './apiClient';
import { responseLanguageInstructionFor, isBanglaAppLanguage } from '../utils/appLanguage';
import { detectBengaliOrBanglish } from '../utils/speechUtils';
import { authService } from './authService';
import {
  decodeBase64AttachmentText,
  isTextReadableMimeOrFilename,
  validateJsonSchemaInput,
} from '../utils/workbenchUtils';
import {
  getMessageAttachments,
  isAudioAttachment,
  isImageAttachment,
} from '../utils/imageAttachmentUtils';
import { classifyVisionHttpError, type ClassifiedVisionError } from '../shared/visionRouting';
import { buildAudioAnalysisPrompt, buildVisionAnalysisPrompt } from '../shared/imageAnalysis';
import { getMeasuredImageFacts } from '../utils/imageVisualAnalysis';
import { buildVoiceContextNote } from '../shared/voiceIntent';

export class VisionRequestError extends Error {
  meta: ClassifiedVisionError;
  constructor(message: string, meta: ClassifiedVisionError) {
    super(message);
    this.name = 'VisionRequestError';
    this.meta = meta;
  }
}
import { resolveThinkingParams } from '../utils/chatAutoIntent';
import {
  WEB_RELAY_FALLBACK_MODEL,
  WEB_RELAY_MODEL,
  isWebRelayDown,
  isWebRelayFailure,
  markWebRelayDown,
  recordChatLaneOutcome,
} from './webRelayHealth';
import { safeStorage } from '../utils/safeStorage';
import {
  compactMessagesForContextWindow,
  normalizeFinishReason,
  STREAM_IDLE_TIMEOUT_MS,
} from '../utils/longTaskRuntime';

export function prepareConversationMessagesForGateway(messages: ChatMessage[]): {
  preparedMessages: ChatMessage[];
  hasImageAttachment: boolean;
} {
  let lastUserIndex = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') {
      lastUserIndex = i;
      break;
    }
  }

  const preparedMessages = messages.map((m, idx) => {
    if (m.role !== 'user' || idx >= lastUserIndex) {
      return m;
    }
    const atts = getMessageAttachments(m);
    const hadImages = atts.some((att) => isImageAttachment(att));
    if (!hadImages) return m;

    let hasImmediateAssistantReply = false;
    for (let j = idx + 1; j < messages.length; j++) {
      if (messages[j].role === 'assistant') {
        hasImmediateAssistantReply = true;
        break;
      }
      if (messages[j].role === 'user') {
        break;
      }
    }
    if (hasImmediateAssistantReply) return m;

    const nonImageAttachments = atts.filter((att) => !isImageAttachment(att));
    const stripped: ChatMessage = {
      ...m,
      content: m.content?.trim()
        ? m.content
        : '[Previous image upload skipped after vision failure]',
    };
    delete stripped.attachment;
    delete stripped.attachments;
    if (nonImageAttachments.length > 0) {
      stripped.attachment = nonImageAttachments[0];
      if (nonImageAttachments.length > 1) {
        stripped.attachments = nonImageAttachments;
      }
    }
    return stripped;
  });

  const hasImageAttachment = preparedMessages.some((m) =>
    getMessageAttachments(m).some((att) => isImageAttachment(att))
  );

  return { preparedMessages, hasImageAttachment };
}

export interface ChatStreamMeta {
  groundingSources?: GroundingSource[];
  tokenUsage?: TokenUsageSummary;
  routeMeta?: ChatRouteMeta;
  finishReason?: 'stop' | 'length' | 'other';
  /** (#owner-mismatch) identity বদলে fresh session-এ retry হলে নতুন session id —
   *  store এটা দেখে active conversation পুনর্নির্দেশ করে। */
  newSessionId?: string;
  contextCompacted?: {
    compactedCount: number;
    estimatedCharsBefore: number;
    estimatedCharsAfter: number;
  };
}

function inferRoutePoolType(
  provider?: string,
  badge?: string,
  requestedModel?: string
): ChatRouteMeta['poolType'] {
  const combined = `${provider || ''} ${badge || ''} ${requestedModel || ''}`.toLowerCase();
  if (
    combined.includes('stealth') ||
    combined.includes('webhook') ||
    combined.includes('ghost') ||
    combined.includes('web relay') ||
    requestedModel === 'supremeai-web'
  ) {
    return 'webhook';
  }
  if (
    combined.includes('local-gemini') ||
    combined.includes('local_gemini') ||
    combined.includes('studio-fallback')
  ) {
    return 'local';
  }
  if (
    combined.includes('squad') ||
    combined.includes('api-pool') ||
    combined.includes('api pool') ||
    combined.includes('groq') ||
    combined.includes('openrouter') ||
    combined.includes('cerebras') ||
    combined.includes('adaptive') ||
    requestedModel === 'supremeai-api'
  ) {
    return 'api-pool';
  }
  return undefined;
}

export interface ChatStreamOptions {
  model: string;
  messages: ChatMessage[];
  sessionId?: string;
  systemInstruction?: string;
  groundingContext?: string;
  deepResearch?: boolean;
  stream?: boolean;
  language?: AppLanguage;
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  thinkingBudget?: number;
  runConfig?: WorkbenchRunSettings;
  /** Tiny Brain semantic contract v2: advisory meaning hint from the intent
   *  analyzer (built by toBrainSemanticIntentHint). Forwarded verbatim to the
   *  Gateway, which validates again; absent = legacy brain path. */
  semanticIntent?: Record<string, unknown> | null;
  /** Tiny Brain planner mode forwarded with the hint (e.g. 'shadow'). */
  brainPlannerMode?: string;
  userContext?: {
    email?: string;
    role?: 'admin' | 'user';
    tier?: 'Free' | 'Pro' | 'Enterprise';
  };
  signal?: AbortSignal;
  /** Optional override for per-chunk SSE idle stall watchdog (defaults to 90s). */
  idleTimeoutMs?: number;
  onChunk: (text: string) => void;
  onMeta?: (meta: ChatStreamMeta) => void;
  onDone: (fullText: string) => void;
  onError: (err: Error) => void;
  /** (#owner-mismatch) পুরোনো session অন্য identity-র মালিকানায় থাকলে gateway
   *  403 "Conversation access denied" দেয়; chatService নীরবে fresh session-এ
   *  retry করে এবং নতুন id-টা store-কে জানিয়ে দেয় যেন পরের মেসেজও সঠিক
   *  conversation-এ যায়। */
  onSessionRotated?: (newSessionId: string) => void;
  /** internal: ownership-mismatch retry একবারই — recursion loop guard. */
  _ownershipRetried?: boolean;
}

export type OpenAIContentPart =
  { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };

export interface FormattedGatewayMessage {
  role: string;
  content: string | OpenAIContentPart[];
  attachment?: ChatAttachment;
  parts?: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>;
}

export const chatService = {
  /**
   * বাংলা মন্তব্য: supremeai-web (relay-only) লেনে relay ডাউন হলে ব্যবহারকারী হার্ড এরর
   * না দেখে — কোনো টোকেন আসার আগেই ব্যর্থ হলে একবার স্বয়ংক্রিয়ভাবে API pool
   * (supremeai-api)-এ আবার চেষ্টা হয়, আর ৫ মিনিট relay এড়ানো হয় (webRelayHealth)।
   */
  async streamChat(options: ChatStreamOptions): Promise<void> {
    if (options.model !== WEB_RELAY_MODEL) {
      return chatService.streamChatOnce(options);
    }
    const toApiPool = () => {
      options.onMeta?.({
        routeMeta: { poolType: 'api-pool', servedModel: WEB_RELAY_FALLBACK_MODEL },
      });
      return chatService.streamChatOnce({ ...options, model: WEB_RELAY_FALLBACK_MODEL });
    };
    if (isWebRelayDown()) {
      return toApiPool();
    }
    let emitted = false;
    let relayFailure: Error | null = null;
    const startedAt = Date.now();
    await chatService.streamChatOnce({
      ...options,
      onChunk: (chunk) => {
        if (chunk && !emitted) {
          emitted = true;
          recordChatLaneOutcome(WEB_RELAY_MODEL, { ok: true, latencyMs: Date.now() - startedAt });
        }
        options.onChunk(chunk);
      },
      onError: (err) => {
        if (!emitted && !options.signal?.aborted && isWebRelayFailure(err?.message)) {
          relayFailure = err;
          return;
        }
        recordChatLaneOutcome(WEB_RELAY_MODEL, { ok: false });
        options.onError(err);
      },
    });
    if (relayFailure) {
      markWebRelayDown();
      return toApiPool();
    }
  },

  async streamChatOnce(options: ChatStreamOptions): Promise<void> {
    const {
      model,
      messages,
      sessionId,
      systemInstruction,
      groundingContext,
      deepResearch = false,
      stream = true,
      language,
      temperature,
      topP,
      maxTokens,
      thinkingBudget,
      runConfig,
      semanticIntent,
      brainPlannerMode,
      userContext,
      signal,
      idleTimeoutMs = STREAM_IDLE_TIMEOUT_MS,
      onChunk,
      onMeta,
      onDone,
      onError,
    } = options;

    let emittedAnyChunk = false;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    };
    const formattedMessages: FormattedGatewayMessage[] = [];
    let serializedRunConfig:
      | {
          thinking_level: string;
          google_search: boolean;
          response_mime_type: string;
          response_schema?: Record<string, unknown>;
        }
      | undefined;
    const resolveBackendModel = (id: string): string => {
      switch (id) {
        case 'supremeai-web':
          return 'supremeai-web';
        case 'supremeai-api':
          return 'supremeai-api';
        case 'supreme-spark':
          return 'supreme-spark';
        case 'supreme-reason':
          return 'supreme-reason';
        case 'supreme-deep':
          return 'supreme-deep';
        case 'supreme-core':
          return 'supreme-core';
        default:
          return 'auto';
      }
    };
    const backendModel = resolveBackendModel(model);
    const derivedThinking = runConfig ? resolveThinkingParams(runConfig.thinkingLevel) : undefined;
    const effectiveThinkingBudget =
      thinkingBudget !== undefined ? thinkingBudget : derivedThinking?.defaultThinkingBudget;
    const reasoningEffort = derivedThinking?.reasoningEffort;

    try {
      const userToken = safeStorage.getItem('supremeai_access_token');
      let activeToken = userToken || authService.getCachedGuestToken();
      if (!activeToken) {
        const pendingGuest = authService.getInFlightGuestTokenPromise();
        if (pendingGuest) {
          activeToken = await pendingGuest.catch(() => null);
        }
      }
      if (activeToken) {
        headers['Authorization'] = `Bearer ${activeToken}`;
        headers['X-SupremeAI-Key'] = activeToken;
      }

      if (systemInstruction?.trim()) {
        formattedMessages.push({ role: 'system', content: systemInstruction.trim() });
      }
      if (groundingContext?.trim()) {
        formattedMessages.push({
          role: 'system',
          content: `Grounding Knowledge Context:\n${groundingContext.trim()}`,
        });
      }
      const lastUserText = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
      // বাংলা মন্তব্য: explicit selected locale-এ text detection দিয়ে English/Bangla চাপাব না।
      formattedMessages.push({
        role: 'system',
        content: responseLanguageInstructionFor(
          language || (detectBengaliOrBanglish(lastUserText) ? 'bn' : 'en')
        ),
      });
      const compaction = compactMessagesForContextWindow(messages);
      if (compaction.compactedCount > 0) {
        onMeta?.({
          contextCompacted: {
            compactedCount: compaction.compactedCount,
            estimatedCharsBefore: compaction.estimatedCharsBefore,
            estimatedCharsAfter: compaction.estimatedCharsAfter,
          },
        });
      }
      const { preparedMessages, hasImageAttachment } = prepareConversationMessagesForGateway(
        compaction.messages
      );

      for (const m of preparedMessages) {
        let messageContent = m.content || '';
        const msgAttachments = getMessageAttachments(m);
        const imageParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];
        const audioParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];
        const imageNames: string[] = [];

        for (const att of msgAttachments) {
          if (att.extractedText?.trim() && !messageContent.includes(att.extractedText.trim())) {
            messageContent = `${messageContent ? `${messageContent}\n\n` : ''}[Attached Content: ${att.name} (${att.mimeType})]:\n${att.extractedText.trim()}`;
          }
          if (!att.data) continue;
          if (isImageAttachment(att)) {
            const rawBase64 = att.data.includes(',') ? att.data.split(',')[1] : att.data;
            if (!rawBase64) continue;
            const mimeType = att.mimeType || 'image/png';
            imageNames.push(att.name || 'image');
            imageParts.push({
              inlineData: {
                mimeType,
                data: rawBase64,
              },
            });
            // বাংলা মন্তব্য (root-fix): ছবির *পিক্সেল-তথ্য* এখন প্রম্পটে যায়। আগে মডেলকে
            // শুধু base64 ছবি দেওয়া হতো আর প্রম্পট বলত "লেখা পড়ো" — রঙ/উজ্জ্বলতা/লেআউট
            // কোনো মাপা তথ্যই যেত না। ফ্যাক্ট আপলোডের সময়ই গণনা হয় (canvas warm), তাই
            // এখানে কোনো ডিকোড/await নেই — টার্ন লেটেন্সি অপরিবর্তিত।
            const visualNote = getMeasuredImageFacts(att);
            if (visualNote && !messageContent.includes('[MEASURED IMAGE FACTS')) {
              messageContent = `${messageContent ? `${messageContent}\n\n` : ''}${visualNote}`;
            }
          } else if (isAudioAttachment(att) && att.extractedText?.trim()) {
            // বাংলা মন্তব্য: ভয়েস-মেসেজের ট্রান্সক্রিপ্ট থাকলে আমরা ইতিমধ্যেই `[Attached Content]`-এ
            // পাঠিয়ে দিয়েছি — সাথে ছোট ভয়েস-প্রসঙ্গ নোট, যাতে মডেল আক্ষরিক না হয়ে উদ্দেশ্য বোঝে।
            messageContent = `${messageContent}\n\n${buildVoiceContextNote(att.extractedText)}`;
          } else if (isAudioAttachment(att) && !att.extractedText?.trim()) {
            // বাংলা মন্তব্য: OpenAI/Groq/OpenRouter/DeepSeek-এ `audio/*` কখনোই `image_url` হিসেবে পাঠানো যাবে না (#438);
            // কেবল Gemini নেটিভ `parts`-এর জন্য আলাদা `audioParts`-এ রাখা হয় এবং টেক্সট ফলব্যাক নোট যুক্ত করা হয়।
            const rawBase64 = att.data.includes(',') ? att.data.split(',')[1] : att.data;
            if (rawBase64) {
              audioParts.push({
                inlineData: {
                  mimeType: (att.mimeType || 'audio/webm').split(';')[0].trim(),
                  data: rawBase64,
                },
              });
              messageContent = `${messageContent ? `${messageContent}\n\n` : ''}[Voice message attached: ${att.name || 'voice-message'} — transcription unavailable. If audio input is unsupported, ask the user to retry transcription or provide text; do not guess its contents.]`;
            }
          } else if (isTextReadableMimeOrFilename(att.mimeType, att.name)) {
            const decodedText = decodeBase64AttachmentText(att.data, 18000);
            if (decodedText) {
              messageContent = `${messageContent ? `${messageContent}\n\n` : ''}[Attached Document: ${att.name} (${att.mimeType})]:\n${decodedText}`;
            }
          }
        }

        let parts: FormattedGatewayMessage['parts'];
        let formattedContent: FormattedGatewayMessage['content'] = messageContent;
        if (imageParts.length > 0) {
          // বাংলা মন্তব্য (root-fix): আগের ডিফল্ট প্রম্পট "transcribe visible text ... explaining"
          // দিয়ে শুরু হতো — ফলে লেখা-কম ছবিতে মডেল OCR-মতো উত্তর দিত, দৃশ্য/বস্তু/লেআউট বাদ
          // পড়ত। এখন ক্রম: দৃশ্য → গঠন/লেআউট → রঙ/আলো → *তারপর* লেখা (থাকলে)।
          const promptText = messageContent.trim() || buildVisionAnalysisPrompt({});
          formattedContent = [
            { type: 'text', text: promptText },
            ...imageParts.map((ip) => ({
              type: 'image_url' as const,
              image_url: {
                url: `data:${ip.inlineData.mimeType};base64,${ip.inlineData.data}`,
              },
            })),
          ];
        }
        if (imageParts.length > 0 || audioParts.length > 0) {
          // বাংলা মন্তব্য: Gemini-নেটিভ `parts` পথেও একই scene-first প্রম্পট (ছবি থাকলে) —
          // আগে এখানে generic "analyze the attached media" ছিল, যা দৃশ্য-বর্ণনার দিকেই
          // ঠেলে দিত না এবং ছবি/অডিও একসাথে থাকলে আলাদা করতও না।
          const mediaFallbackText =
            imageParts.length > 0 ? buildVisionAnalysisPrompt({}) : buildAudioAnalysisPrompt({});
          parts = [
            {
              text: messageContent.trim() || mediaFallbackText,
            },
            ...imageParts,
            ...audioParts,
          ];
        }

        const entry: FormattedGatewayMessage = {
          role: m.role,
          content: formattedContent,
        };
        if (msgAttachments.length > 0) {
          entry.attachment = msgAttachments[0];
          if (msgAttachments.length > 1) {
            (entry as FormattedGatewayMessage & { attachments?: ChatAttachment[] }).attachments =
              msgAttachments;
          }
        }
        if (parts) {
          entry.parts = parts;
        }
        formattedMessages.push(entry);
      }

      const schemaCheck = runConfig?.jsonSchemaText
        ? validateJsonSchemaInput(runConfig.jsonSchemaText)
        : { valid: true };
      serializedRunConfig = runConfig
        ? {
            thinking_level: runConfig.thinkingLevel,
            google_search:
              runConfig.responseMimeType === 'application/json'
                ? false
                : Boolean(runConfig.enableSearchGrounding),
            response_mime_type: runConfig.responseMimeType,
            ...(typeof runConfig.moaVerify === 'boolean'
              ? { moa_verify: runConfig.moaVerify }
              : {}),
            ...(runConfig.responseMimeType === 'application/json' &&
            schemaCheck.valid &&
            schemaCheck.parsed
              ? { response_schema: schemaCheck.parsed }
              : {}),
          }
        : undefined;

      const streamEndpoint = resolveApiUrl('/api/v1/stream/chat');

      const payloadBody = JSON.stringify({
        session_id: sessionId,
        model: backendModel,
        task_type: deepResearch ? 'deep_research' : hasImageAttachment ? 'vision' : 'chat',
        messages: formattedMessages,
        stream,
        deepResearch,
        language,
        language_pref: language,
        ...(temperature !== undefined ? { temperature } : {}),
        ...(topP !== undefined ? { top_p: topP } : {}),
        ...(maxTokens !== undefined ? { max_tokens: maxTokens } : {}),
        ...(reasoningEffort !== undefined ? { reasoning_effort: reasoningEffort } : {}),
        ...(effectiveThinkingBudget !== undefined
          ? { thinking_budget: effectiveThinkingBudget }
          : {}),
        ...(serializedRunConfig ? { run_config: serializedRunConfig } : {}),
        ...(semanticIntent ? { semantic_intent: semanticIntent } : {}),
        ...(brainPlannerMode ? { brain_planner_mode: brainPlannerMode } : {}),
        userContext,
      });

      const requestStartedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();

      // Live backend route on deployed gateway: /api/v1/stream/chat (strict OpenAI messages schema)
      let response = await fetch(streamEndpoint, {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        signal,
        body: payloadBody,
      });

      // If in Guest Mode (!userToken) and backend requires a fresh guest trial token (401), obtain one and retry once
      if (response.status === 401 && !userToken) {
        const freshGuestToken = await authService.ensureGuestToken(true);
        if (freshGuestToken) {
          headers['Authorization'] = `Bearer ${freshGuestToken}`;
          headers['X-SupremeAI-Key'] = freshGuestToken;
          response = await fetch(streamEndpoint, {
            method: 'POST',
            headers,
            credentials: 'same-origin',
            signal,
            body: payloadBody,
          });
        }
      }

      // বাংলা মন্তব্য: Cloudflare Pages -> Render প্রক্সিতে 403/429 চ্যালেঞ্জ বা 500/502/503/504 হলে
      // ব্রাউজার থেকে সরাসরি Render গেটওয়েতে স্ট্রিমিং ও সিঙ্ক্রোনাস চ্যাট ফেইলওভার করা হচ্ছে।
      // 500 আগে failover list-এ ছিল না — একটা transient upstream 500 সরাসরি হার্ড এরর হয়ে যেত।
      if (
        !response.ok &&
        !env.apiBaseUrl &&
        (response.status === 403 ||
          response.status === 429 ||
          response.status === 500 ||
          response.status === 502 ||
          response.status === 503 ||
          response.status === 504)
      ) {
        try {
          if (!headers['Authorization'] && !userToken) {
            const guestTok = await authService.ensureGuestToken();
            if (guestTok) {
              headers['Authorization'] = `Bearer ${guestTok}`;
              headers['X-SupremeAI-Key'] = guestTok;
            }
          }
          const directStreamRes = await fetch(`${DEFAULT_BACKEND_ORIGIN}/api/v1/stream/chat`, {
            method: 'POST',
            headers,
            credentials: 'omit',
            signal,
            body: payloadBody,
          });
          if (directStreamRes.ok) {
            response = directStreamRes;
          } else {
            const syncFallbackRes = await nativeOrBrowserFetch(resolveApiUrl('/api/chat'), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...(headers['Authorization'] ? { Authorization: headers['Authorization'] } : {}),
                ...(headers['X-SupremeAI-Key']
                  ? { 'X-SupremeAI-Key': headers['X-SupremeAI-Key'] }
                  : {}),
              },
              credentials: 'same-origin',
              signal,
              body: JSON.stringify({
                model: backendModel,
                messages: formattedMessages,
                systemInstruction,
                groundingContext,
                stream: false,
                language,
                ...(temperature !== undefined ? { temperature } : {}),
                ...(topP !== undefined ? { top_p: topP } : {}),
                ...(maxTokens !== undefined ? { max_tokens: maxTokens } : {}),
                ...(reasoningEffort !== undefined ? { reasoning_effort: reasoningEffort } : {}),
                ...(effectiveThinkingBudget !== undefined
                  ? { thinking_budget: effectiveThinkingBudget }
                  : {}),
                ...(serializedRunConfig ? { run_config: serializedRunConfig } : {}),
                userContext,
              }),
            });
            if (syncFallbackRes.ok) {
              const syncData = await syncFallbackRes.json().catch(() => null);
              const syncText = String(syncData?.text || '');
              if (syncText) {
                onChunk(syncText);
                onDone(syncText);
                return;
              }
            }
          }
        } catch {
          // Fall through to standard error handling if direct retry also fails
        }
      }

      if (!response.ok) {
        const rawErrText = await response.text().catch(() => '');
        // বাংলা মন্তব্য (#owner-mismatch, live audit 2027-01-01): identity বদলালে
        // (guest → sign-in বা উল্টোটা) পুরোনো session gateway-র দৃষ্টিতে অন্য
        // user_id-র মালিকানায় থেকে যায় → stream/chat-ও 403 "Conversation access
        // denied" দেয়। ইউজার তখন ভুলভাবে "Vision API Key Error" ব্যানার দেখত
        // (plain-text মেসেজেও)। এখানে একবারই fresh session দিয়ে একই মেসেজ
        // নীরবে retry হয় — কারণ হারায় না, আর ভুল ব্যানারও আর আসে না।
        if (
          response.status === 403 &&
          !options._ownershipRetried &&
          !hasImageAttachment &&
          /conversation access denied/i.test(rawErrText)
        ) {
          const freshSessionId = `session_${Date.now()}`;
          try {
            options.onSessionRotated?.(freshSessionId);
            options.onMeta?.({ newSessionId: freshSessionId });
          } catch {
            // বাংলা: store-কে জানাতে ব্যর্থ হলেও retry চলবে — এই টার্নের উত্তর তো আসবেই।
          }
          return chatService.streamChatOnce({
            ...options,
            sessionId: freshSessionId,
            _ownershipRetried: true,
          });
        }
        let errorData: {
          error?: { message?: string } | string;
          detail?: string;
          message?: string;
          status?: number | string;
          retryAfterSeconds?: number | string;
          provider?: string;
          model?: string;
          [k: string]: unknown;
        } = {};
        try {
          errorData = rawErrText ? JSON.parse(rawErrText) : {};
        } catch {
          errorData = {};
        }
        const rawErrField = errorData.error;
        const extractedMsg =
          errorData.detail ||
          (typeof rawErrField === 'object' && rawErrField ? rawErrField.message : rawErrField) ||
          errorData.message ||
          (rawErrText && rawErrText.length < 240 ? rawErrText.trim() : '');
        const errorMsg =
          response.status === 500
            ? isBanglaAppLanguage(language)
              ? `AI সার্ভিসে সাময়িক ত্রুটি হয়েছে (HTTP 500${extractedMsg ? `: ${extractedMsg}` : ''})। আপনার মেসেজ চ্যাটে আছে — একটু পর আবার চেষ্টা করুন।`
              : `The AI service hit a temporary error (HTTP 500${extractedMsg ? `: ${extractedMsg}` : ''}). Your message is saved in this chat — please try again in a moment.`
            : response.status === 429
              ? extractedMsg ||
                (isBanglaAppLanguage(language)
                  ? 'সার্ভার অতিরিক্ত অনুরোধ পেয়েছে (429 Rate Limit)। কিছুক্ষণ পর পুনরায় চেষ্টা করুন বা সাইন-ইন করুন।'
                  : 'Server is temporarily rate-limited (429). Please retry shortly or sign in.')
              : extractedMsg || `Server error: ${response.status} ${response.statusText}`.trim();

        if (hasImageAttachment) {
          const classified = classifyVisionHttpError({
            status: Number(errorData?.status) || response.status,
            message: errorMsg,
            retryAfterHeader:
              response.headers?.get?.('Retry-After') ||
              (errorData?.retryAfterSeconds ? String(errorData.retryAfterSeconds) : null),
            provider:
              errorData?.provider || response.headers?.get?.('X-SupremeAI-Provider') || undefined,
            model: errorData?.model || response.headers?.get?.('X-SupremeAI-Slot') || undefined,
          });
          throw new VisionRequestError(classified.safeSummary, classified);
        }
        throw new Error(errorMsg);
      }

      if (!response.body) {
        throw new Error('No readable response body received from SupremeAI inference gateway.');
      }

      const headerProvider = response.headers?.get?.('X-SupremeAI-Provider') || '';
      const headerSlot = response.headers?.get?.('X-SupremeAI-Slot') || '';
      const headerTier = response.headers?.get?.('X-SupremeAI-Tier') || '';
      let activeRouteMeta: ChatRouteMeta = {
        ...(headerProvider ? { provider: headerProvider } : {}),
        ...(headerSlot ? { engine: headerSlot } : {}),
        ...(headerTier ? { badge: headerTier } : {}),
        poolType: inferRoutePoolType(headerProvider, headerTier, backendModel),
        servedModel: backendModel,
        ...(runConfig?.thinkingLevel ? { thinkingLevel: runConfig.thinkingLevel } : {}),
        ...(reasoningEffort ? { reasoningEffort } : {}),
      };
      if (headerProvider || headerSlot || headerTier) {
        onMeta?.({ routeMeta: activeRouteMeta });
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let accumulatedText = '';
      let buffer = '';
      let firstTokenMs: number | undefined;
      let latestFinishReason: 'stop' | 'length' | 'other' | undefined;

      const readNextChunk = async () => {
        if (!Number.isFinite(idleTimeoutMs) || idleTimeoutMs <= 0) {
          return reader.read();
        }
        let stallTimer: ReturnType<typeof setTimeout> | undefined;
        let stalled = false;
        try {
          const result = await Promise.race([
            reader.read(),
            new Promise<never>((_, reject) => {
              stallTimer = setTimeout(() => {
                stalled = true;
                reject(
                  new Error(
                    `Stream stalled with no data for ${Math.round(idleTimeoutMs / 1000)}s. Partial output preserved.`
                  )
                );
                void reader.cancel('Stream idle timeout').catch(() => {});
              }, idleTimeoutMs);
            }),
          ]);
          if (stalled) {
            throw new Error(
              `Stream stalled with no data for ${Math.round(idleTimeoutMs / 1000)}s. Partial output preserved.`
            );
          }
          return result;
        } finally {
          clearTimeout(stallTimer);
        }
      };

      while (true) {
        const { value, done } = await readNextChunk();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (trimmed.startsWith('data: ')) {
            const dataStr = trimmed.slice(6).trim();
            if (dataStr === '[DONE]') break;
            let frameError: string | null = null;
            let frameErrorObj: {
              provider?: string;
              model?: string;
              status?: number | string;
              retryAfterSeconds?: number | string;
              [k: string]: unknown;
            } | null = null;
            try {
              const parsed = JSON.parse(dataStr);
              if (parsed.error) {
                frameErrorObj = typeof parsed.error === 'object' ? parsed.error : null;
                frameError =
                  typeof parsed.error === 'object'
                    ? parsed.error.message || JSON.stringify(parsed.error)
                    : String(parsed.error);
              } else {
                const chunk = parsed.choices?.[0]?.delta?.content ?? parsed.text ?? '';
                if (chunk && firstTokenMs === undefined) {
                  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
                  firstTokenMs = Math.max(1, Math.round(now - requestStartedAt));
                }

                const supremeBranding =
                  parsed.supremeai && typeof parsed.supremeai === 'object'
                    ? parsed.supremeai
                    : null;
                const frameRouteMeta =
                  parsed.routeMeta && typeof parsed.routeMeta === 'object'
                    ? parsed.routeMeta
                    : null;

                let routeMetaChanged = false;
                if (
                  supremeBranding ||
                  frameRouteMeta ||
                  (chunk && activeRouteMeta.firstTokenMs !== firstTokenMs)
                ) {
                  const nextProvider =
                    frameRouteMeta?.provider ||
                    supremeBranding?.provider ||
                    activeRouteMeta.provider;
                  const nextEngine =
                    frameRouteMeta?.engine || supremeBranding?.engine || activeRouteMeta.engine;
                  const nextBadge =
                    frameRouteMeta?.badge || supremeBranding?.badge || activeRouteMeta.badge;
                  const nextServedModel =
                    frameRouteMeta?.servedModel ||
                    (typeof parsed.model === 'string' && parsed.model.trim()
                      ? parsed.model.trim()
                      : undefined) ||
                    activeRouteMeta.servedModel;
                  const nextPoolType =
                    frameRouteMeta?.poolType ||
                    inferRoutePoolType(nextProvider, nextBadge, nextServedModel || backendModel) ||
                    activeRouteMeta.poolType;
                  const nextFirstTokenMs =
                    typeof frameRouteMeta?.firstTokenMs === 'number'
                      ? frameRouteMeta.firstTokenMs
                      : firstTokenMs;

                  activeRouteMeta = {
                    ...activeRouteMeta,
                    ...(nextProvider ? { provider: nextProvider } : {}),
                    ...(nextEngine ? { engine: nextEngine } : {}),
                    ...(nextBadge ? { badge: nextBadge } : {}),
                    ...(nextServedModel ? { servedModel: nextServedModel } : {}),
                    ...(nextPoolType ? { poolType: nextPoolType } : {}),
                    ...(nextFirstTokenMs !== undefined ? { firstTokenMs: nextFirstTokenMs } : {}),
                  };
                  routeMetaChanged = true;
                }

                const frameFinish = normalizeFinishReason(
                  parsed.choices?.[0]?.finish_reason ??
                    parsed.finish_reason ??
                    parsed.candidates?.[0]?.finishReason
                );
                if (frameFinish && frameFinish !== latestFinishReason) {
                  latestFinishReason = frameFinish;
                }

                if (
                  Array.isArray(parsed.groundingSources) ||
                  (parsed.tokenUsage && typeof parsed.tokenUsage === 'object') ||
                  routeMetaChanged ||
                  Boolean(frameFinish)
                ) {
                  onMeta?.({
                    ...(Array.isArray(parsed.groundingSources)
                      ? { groundingSources: parsed.groundingSources }
                      : {}),
                    ...(parsed.tokenUsage && typeof parsed.tokenUsage === 'object'
                      ? { tokenUsage: parsed.tokenUsage }
                      : {}),
                    ...(routeMetaChanged ? { routeMeta: activeRouteMeta } : {}),
                    ...(frameFinish ? { finishReason: frameFinish } : {}),
                  });
                }
                // Standard OpenAI/Gateway SSE delta chunk: parsed.choices[0].delta.content
                // Fallback legacy proxy chunk: parsed.text
                if (chunk) {
                  emittedAnyChunk = true;
                  accumulatedText += chunk;
                  onChunk(chunk);
                }
              }
            } catch {
              // Non-json SSE data frame ignored safely
            }
            if (frameError) {
              if (hasImageAttachment || frameErrorObj?.ocrSuggested || /vision/i.test(frameError)) {
                const classified = classifyVisionHttpError({
                  status:
                    typeof frameErrorObj?.status === 'number' ? frameErrorObj.status : undefined,
                  message: frameError,
                  retryAfterHeader: frameErrorObj?.retryAfterSeconds
                    ? String(frameErrorObj.retryAfterSeconds)
                    : null,
                  provider: frameErrorObj?.provider || activeRouteMeta.provider,
                  model: frameErrorObj?.model || activeRouteMeta.engine,
                });
                throw new VisionRequestError(classified.safeSummary, classified);
              }
              throw new Error(frameError);
            }
          }
        }
      }

      onDone(accumulatedText);
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') {
        // Stream aborted by user
        return;
      }

      const errMsg = err instanceof Error ? err.message : String(err);
      const isFetchNetworkFailure =
        /failed to fetch|networkerror|load failed|err_blocked_by_client|network error|http2/i.test(
          errMsg
        ) ||
        (err instanceof TypeError && /fetch|network|stream|body/i.test(errMsg));
      // বাংলা মন্তব্য (root-cause fix): আপস্ট্রিম গেটওয়ে অনেক সময় HTTP 200 SSE স্ট্রিমের ভেতরে
      // কোনো টোকেন ছাড়াই সফট-এরর ফ্রেম (`data: {"error":"Upstream stream failed"}`) পাঠায়।
      // সেক্ষেত্রে `isFetchNetworkFailure` false হওয়ায় আগে `/api/chat` বা বিকল্প মডেল স্লটে
      // কোনো অটো-রিকভারি হতো না এবং ইউজার সরাসরি "Model Inference Notice: Upstream stream failed"
      // দেখতেন। এখন `!emittedAnyChunk && !hasImageAttachment` অবস্থায় সফট-স্ট্রিমিং ফেইলিউরেও
      // `/api/chat` সিঙ্ক্রোনাস ও মাল্টি-মডেল ফলব্যাক চালানো হচ্ছে।
      const isRecoverableUpstreamStreamSoftFailure =
        !emittedAnyChunk &&
        !(err instanceof VisionRequestError) &&
        /upstream stream failed|streaming inference failed|upstream gateway|temporarily unavailable|bad gateway|service unavailable|gateway timeout|overloaded|model_not_found|no configured engine|empty completion/i.test(
          errMsg
        );

      if ((isFetchNetworkFailure || isRecoverableUpstreamStreamSoftFailure) && !emittedAnyChunk) {
        let sameOriginHealthy: boolean;
        let isLocalStudioServer = false;
        if (isRecoverableUpstreamStreamSoftFailure) {
          sameOriginHealthy = true;
        } else {
          const probeCtrl = new AbortController();
          const probeTimer = setTimeout(() => probeCtrl.abort(), 2500);
          try {
            const probeRes = await nativeOrBrowserFetch(resolveApiUrl('/api/health'), {
              method: 'GET',
              cache: 'no-store',
              signal: probeCtrl.signal,
            });
            sameOriginHealthy = probeRes.ok;
            if (probeRes.ok) {
              const probeJson = await probeRes.json().catch(() => null);
              isLocalStudioServer = probeJson?.app === 'SupremeAI Studio';
            }
          } catch {
            sameOriginHealthy = false;
          } finally {
            clearTimeout(probeTimer);
          }
        }

        // If same-origin /api proxy is reachable and SSE transport dropped or soft-failed before first token, fall back to Edge/Express JSON /api/chat (trying alternate slot if primary model slot failed)
        if (sameOriginHealthy || isLocalStudioServer) {
          try {
            const fallbackHeaders: Record<string, string> = {
              'Content-Type': 'application/json',
            };
            if (headers['Authorization'])
              fallbackHeaders['Authorization'] = headers['Authorization'];
            if (headers['X-SupremeAI-Key'])
              fallbackHeaders['X-SupremeAI-Key'] = headers['X-SupremeAI-Key'];

            const candidateModels = Array.from(
              new Set(
                isRecoverableUpstreamStreamSoftFailure
                  ? [backendModel, 'supreme-core', 'supreme-spark']
                  : [backendModel]
              )
            );
            let last503Body: { error?: string; errorCode?: string } | null = null;
            for (const candidateModel of candidateModels) {
              const fallbackRes = await nativeOrBrowserFetch(resolveApiUrl('/api/chat'), {
                method: 'POST',
                headers: fallbackHeaders,
                credentials: 'same-origin',
                signal,
                body: JSON.stringify({
                  model: candidateModel,
                  messages: formattedMessages,
                  systemInstruction,
                  groundingContext,
                  stream: false,
                  language,
                  ...(temperature !== undefined ? { temperature } : {}),
                  ...(topP !== undefined ? { top_p: topP } : {}),
                  ...(maxTokens !== undefined ? { max_tokens: maxTokens } : {}),
                  ...(reasoningEffort !== undefined ? { reasoning_effort: reasoningEffort } : {}),
                  ...(effectiveThinkingBudget !== undefined
                    ? { thinking_budget: effectiveThinkingBudget }
                    : {}),
                  ...(serializedRunConfig ? { run_config: serializedRunConfig } : {}),
                  ...(semanticIntent ? { semantic_intent: semanticIntent } : {}),
                  ...(brainPlannerMode ? { brain_planner_mode: brainPlannerMode } : {}),
                  userContext,
                }),
              });
              if (fallbackRes.ok) {
                const fallbackData = await fallbackRes.json();
                const text = String(fallbackData?.text || '');
                const fallbackMeta: ChatRouteMeta | undefined =
                  fallbackData?.routeMeta || fallbackData?.model
                    ? {
                        ...(fallbackData.routeMeta || {}),
                        servedModel:
                          fallbackData?.routeMeta?.servedModel ||
                          fallbackData?.model ||
                          candidateModel,
                        poolType:
                          fallbackData?.routeMeta?.poolType ||
                          inferRoutePoolType(
                            fallbackData?.source,
                            '',
                            fallbackData?.model || candidateModel
                          ),
                        ...(runConfig?.thinkingLevel
                          ? { thinkingLevel: runConfig.thinkingLevel }
                          : {}),
                        ...(reasoningEffort ? { reasoningEffort } : {}),
                      }
                    : undefined;
                if (
                  Array.isArray(fallbackData?.groundingSources) ||
                  (fallbackData?.tokenUsage && typeof fallbackData.tokenUsage === 'object') ||
                  fallbackMeta
                ) {
                  onMeta?.({
                    ...(Array.isArray(fallbackData.groundingSources)
                      ? { groundingSources: fallbackData.groundingSources }
                      : {}),
                    ...(fallbackData.tokenUsage && typeof fallbackData.tokenUsage === 'object'
                      ? { tokenUsage: fallbackData.tokenUsage }
                      : {}),
                    ...(fallbackMeta ? { routeMeta: fallbackMeta } : {}),
                  });
                }
                if (text) {
                  onChunk(text);
                  onDone(text);
                  return;
                }
              } else if (fallbackRes.status === 503) {
                last503Body = (await fallbackRes.json().catch(() => null)) as {
                  error?: string;
                  errorCode?: string;
                } | null;
                if (last503Body?.errorCode === 'provider_not_configured') {
                  break;
                }
              }
            }
            if (last503Body) {
              /**
               * বাংলা মন্তব্য: সার্ভারে কোনো provider কনফিগার নেই — এটা "network/transport
               * error" নয়। আগে এই 503-ও নিচের জেনেরিক "Streaming transport error" বানিয়ে
               * দেখাত, যা ভুল diagnóstico। এখন আসল কারণটাই বলা হয়।
               */
              onError(
                new Error(
                  last503Body?.errorCode === 'provider_not_configured'
                    ? 'No AI engine is connected yet, so no answer was generated. Connect a provider API key in the server environment.'
                    : last503Body?.error ||
                        'The AI engine is temporarily unavailable (HTTP 503). No answer was generated.'
                )
              );
              return;
            }
          } catch {
            // Fall through to accurate diagnostic message below
          }
        }

        if (!isFetchNetworkFailure) {
          onError(err instanceof Error ? err : new Error('Chat streaming failed'));
          return;
        }

        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          onError(
            new Error('Network offline. Please check your internet connection and try again.')
          );
          return;
        }

        const wasCrossOriginBlocked =
          !sameOriginHealthy ||
          /err_blocked_by_client/i.test(errMsg) ||
          Boolean(
            env.apiBaseUrl &&
            typeof window !== 'undefined' &&
            !env.apiBaseUrl.startsWith(window.location.origin)
          );

        if (wasCrossOriginBlocked) {
          onError(
            new Error(
              'Network request blocked. If you are using an Ad-blocker or Privacy extension, please pause it for this site.'
            )
          );
          return;
        }

        onError(
          new Error(
            `Streaming transport error on /api/v1/stream/chat (${errMsg || 'connection reset'}). Same-origin /api/health is reachable.`
          )
        );
        return;
      }

      onError(err instanceof Error ? err : new Error('Chat streaming failed'));
    }
  },

  async fetchModels(): Promise<ModelDetail[]> {
    if (env.isMockEnabled) {
      return SUPREMEAI_MODELS;
    }
    try {
      const res = await apiClient.get<{ models?: Record<string, Record<string, unknown>> }>(
        '/api/models'
      );
      if (res?.models && typeof res.models === 'object') {
        const list = Object.entries(res.models)
          .filter(([id]) => id !== 'auto')
          .map(([id, m]): ModelDetail => {
            return {
              id,
              name: String(m.name || id),
              alias: String(m.alias || m.category || 'Standard'),
              badge: String(m.badge || 'Live'),
              tagline: String(m.tagline || m.description || ''),
              description: String(m.description || ''),
              idealFor: String(m.idealFor || 'General reasoning & coding'),
              latencyRating:
                m.latencyRating === 'Deep-Compute' || m.latencyRating === 'Heavy Compute'
                  ? 'Deep-Compute'
                  : m.latencyRating === 'Balanced'
                    ? 'Balanced'
                    : 'Ultra-Fast',
              contextTokens: String(m.contextTokens || '1,000,000+'),
              reasoningCapability:
                m.reasoningCapability === 'Extreme'
                  ? 'Extreme'
                  : m.reasoningCapability === 'Standard'
                    ? 'Standard'
                    : 'High',
              tier: m.tier === 'advanced' ? 'advanced' : 'standard',
            };
          });
        if (list.length > 0) return list;
      }
      return SUPREMEAI_MODELS;
    } catch {
      return SUPREMEAI_MODELS;
    }
  },
};
