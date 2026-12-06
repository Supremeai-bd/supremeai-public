import { Hono } from 'hono';
import type { ApiContext, ApiDeps, ApiEnv } from '../app';
import {
  buildUpstreamForwardHeaders,
  extractLlmCompletionText,
  mintOrExtractAuthHeaders,
  resolveUpstreamOrigin,
} from '../../../functions/_lib/edgeHelpers';
import {
  MAX_AUDIO_BASE64_CHARS,
  collectSttProviderKeys,
  executeSttProviderCascade,
  normalizeAudioInput,
} from '../../shared/audioTranscription';
import { createSlidingWindowRateLimiter, extractClientIp } from '../../shared/requestGuard';

/**
 * `POST /api/transcribe` ও `POST /api/intent/analyze` — unified Hono route
 * (docs/HONO_MIGRATION.md; Issue #582)।
 *
 * WHY
 *   দুই রানটাইমে দুটো করে কপি ছিল, আচরণও আলাদা হয়ে গিয়েছিল:
 *   - Node (`src/server/routes/media.ts`): intent-এ public রিপোতে বসেই `@google/genai` SDK;
 *     dashboardAction enum পুরোনো (নতুন ১০টা action — `new_chat`, `switch_lang_bn` … — Node-এ
 *     schema-তেই ছিল না, তাই Gemini সেগুলো ফেরত দিতে পারত না); Gemini কলে কোনো timeout নেই;
 *     ```json fence থাকলে JSON.parse ভেঙে heuristic-এ পড়ত।
 *   - Edge (`functions/api/{transcribe,intent/analyze}.ts`): কোনো rate-limit নেই, transcribe-এ
 *     `latencyMs` নেই, `recentTurns`-এর null/string entry ফিল্টার হতো না।
 *
 * সিদ্ধান্ত (কড়াটা রাখো):
 *   - intent: Edge-এর REST (SDK নয়) — Gemini (4.5s) → core gateway completion (2.5s) →
 *     `{ source: 'heuristic' }`। নতুন schema, fence-সহনশীল parser, Node-এর turn ফিল্টার।
 *   - transcribe: Edge-এ প্রথমে core `/api/transcribe` relay (8s), তারপর shared STT cascade।
 *     Node নিজেই সেই upstream — তাই `deps.serveSttLocally` হলে relay বাদ (নইলে নিজের কাছে loop)।
 *   - দুই রানটাইমে: প্রতি IP মিনিটে ৬০ (Node-এর আগের সীমা) → 429; body সীমা (Hono mount
 *     `express.json()`-এর আগে, তাই নিজস্ব) → 413; ভাঙা JSON → 400; JSON উত্তর no-store।
 *   - Node-এর maintenance mode (`deps.getPlatformConfig`) → 503 আগের মতোই; WAF mount-এ।
 */

export const INTENT_MAX_BODY_BYTES = 1024 * 1024;
/** বাংলা মন্তব্য: base64 অডিওর নিজস্ব সীমা (16M অক্ষর → 413) + JSON মোড়কের জায়গা। */
export const TRANSCRIBE_MAX_BODY_BYTES = MAX_AUDIO_BASE64_CHARS + 64 * 1024;
const NO_STORE = { 'Cache-Control': 'no-store' } as const;
const GEMINI_INTENT_URL =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent';

export const INTENT_SYSTEM_INSTRUCTION = `You are SupremeAI's zero-friction Intent Orchestrator. Understand English, Bengali (বাংলা), and Banglish seamlessly.
Decide what the user truly wants so they NEVER need to manually choose models, toggles, or dashboard tabs.

Rules:
1. dashboardAction: set ONLY when the user is explicitly asking to control the app UI/settings/view (e.g. "dark mode on koro" -> toggle_dark_mode, "light theme dao" -> toggle_light_mode, "show usage/plan" -> open_usage, "open settings" -> open_settings, "open knowledge/files" -> open_knowledge, "show chat history" -> open_history, "turn on voice mode" -> toggle_voice, or admin ops like "check server health" -> open_admin_health, "check ai gateway/models" -> open_admin_ai, "show customers/security" -> open_admin_security, "open github pipeline/releases" -> open_admin_releases). Otherwise "none".
2. needsClarification: set true ONLY when the user makes a very vague, underspecified build/planning request with zero concrete details (like "build an app", "ekta website banao", "make a dashboard", "ekta business plan dao") AND there is no recent context answering it AND hasAttachment is false. Keep clarificationQuestion to 1 short sentence and clarificationOptions to 3-4 crisp clickable options in the SAME language the user wrote in (Bangla/Banglish/English). For normal questions, specific requests, greetings, or dashboard actions, ALWAYS set needsClarification = false.
3. autoOpenDockTab: "preview" for UI/app/website creation, "code" for code/script tasks, "browser" for browsing a URL, "schedule" for recurring reminders/schedules, otherwise "none".
4. planSummary: short clean human phrase separated by " · " (e.g. "App Builder · Live Preview" or "Live Web Search · Fast Answer" or "Deep Reasoning · Analysis"). No emojis, no technical jargon.`;

const stringEnum = (values: string[]) => ({ type: 'STRING', enum: values });

const INTENT_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    primaryGoal: stringEnum([
      'chat',
      'build_app',
      'deep_research',
      'live_web',
      'file_analysis',
      'schedule_task',
      'dashboard_action',
    ]),
    recommendedModelId: stringEnum([
      'supreme-spark',
      'supreme-core',
      'supreme-deep',
      'supreme-reason',
      'supremeai-web',
    ]),
    recommendedThinkingLevel: stringEnum(['LOW', 'MEDIUM', 'HIGH', 'XHIGH']),
    enableSearchGrounding: { type: 'BOOLEAN' },
    enableDeepResearch: { type: 'BOOLEAN' },
    enableProjectBuilder: { type: 'BOOLEAN' },
    autoOpenDockTab: stringEnum(['none', 'preview', 'code', 'browser', 'schedule']),
    dashboardAction: stringEnum([
      'none',
      'toggle_dark_mode',
      'toggle_light_mode',
      'switch_lang_bn',
      'switch_lang_en',
      'set_live_theme',
      'toggle_theme_motion',
      'new_chat',
      'open_projects',
      'open_workspace_dock',
      'enable_dev_mode',
      'disable_dev_mode',
      'disable_jarvis',
      'open_usage',
      'open_settings',
      'open_knowledge',
      'open_history',
      'open_admin_health',
      'open_admin_ai',
      'open_admin_security',
      'open_admin_releases',
      'toggle_voice',
    ]),
    needsClarification: { type: 'BOOLEAN' },
    clarificationQuestion: { type: 'STRING' },
    clarificationOptions: { type: 'ARRAY', items: { type: 'STRING' } },
    planSummary: { type: 'STRING' },
    inferredLanguage: stringEnum(['en', 'bn', 'banglish']),
    inferredTopic: { type: 'STRING' },
  },
  required: [
    'primaryGoal',
    'recommendedModelId',
    'recommendedThinkingLevel',
    'enableSearchGrounding',
    'enableDeepResearch',
    'enableProjectBuilder',
    'autoOpenDockTab',
    'dashboardAction',
    'needsClarification',
    'planSummary',
    'inferredLanguage',
  ],
};

/** বাংলা মন্তব্য: মডেল আউটপুট থেকে ```json fence ছেঁটে শুধু JSON object নেয়। */
export function parseIntentJson(raw: string): Record<string, unknown> | null {
  const cleaned = raw
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  if (!cleaned) return null;
  try {
    const parsed: unknown = JSON.parse(cleaned);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

type Env = Record<string, string | undefined>;
type JsonBody = Record<string, unknown>;

/** বাংলা মন্তব্য: সীমিত body পড়ে JSON object বানায়; সীমা ছাড়ালে 413, ভাঙা JSON হলে 400। */
async function readJsonBody(
  c: ApiContext,
  maxBytes: number
): Promise<{ ok: true; body: JsonBody } | { ok: false; response: Response }> {
  const tooLarge = () => ({
    ok: false as const,
    response: c.json({ error: 'Payload too large.' }, 413, NO_STORE),
  });
  if (Number(c.req.header('Content-Length') || 0) > maxBytes) return tooLarge();
  const raw = await c.req.arrayBuffer();
  if (raw.byteLength > maxBytes) return tooLarge();
  try {
    const parsed: unknown = raw.byteLength ? JSON.parse(new TextDecoder().decode(raw)) : {};
    const body = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    return { ok: true, body: body as JsonBody };
  } catch {
    return {
      ok: false,
      response: c.json({ error: 'Invalid JSON request body.' }, 400, NO_STORE),
    };
  }
}

function buildIntentUserContent(body: JsonBody, prompt: string): string {
  // বাংলা মন্তব্য: null/string turn বাদ (Node-এর ফিল্টার) — Edge আগে এগুলোকে "user: " বানাত।
  const recentContext = Array.isArray(body.recentTurns)
    ? body.recentTurns
        .slice(-4)
        .filter((t): t is { role?: unknown; content?: unknown } =>
          Boolean(t && typeof t === 'object')
        )
        .map((t) => `${String(t.role || 'user')}: ${String(t.content || '').slice(0, 220)}`)
        .join('\n')
    : '';
  const memorySummary =
    typeof body.memorySummary === 'string' ? body.memorySummary.slice(0, 400) : '';
  return [
    memorySummary ? `User Profile Memory:\n${memorySummary}` : '',
    recentContext ? `Recent Conversation:\n${recentContext}` : '',
    `Has Attachment: ${body.hasAttachment ? 'yes' : 'no'}`,
    `User Is Admin: ${body.isAdmin ? 'yes' : 'no'}`,
    `Current User Request:\n${prompt.slice(0, 1200)}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

async function analyzeWithGemini(
  send: typeof fetch,
  apiKey: string,
  userContent: string
): Promise<Record<string, unknown> | null> {
  const res = await send(GEMINI_INTENT_URL, {
    method: 'POST',
    signal: AbortSignal.timeout(4500),
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'aistudio-build',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: INTENT_SYSTEM_INSTRUCTION }] },
      contents: [{ role: 'user', parts: [{ text: userContent }] }],
      generationConfig: {
        thinkingConfig: { thinkingBudget: 128 },
        responseMimeType: 'application/json',
        responseSchema: INTENT_RESPONSE_SCHEMA,
      },
    }),
  });
  if (!res.ok) return null;
  const json = (await res.json().catch(() => null)) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  } | null;
  return parseIntentJson(json?.candidates?.[0]?.content?.parts?.[0]?.text || '');
}

async function analyzeWithGateway(
  request: Request,
  env: Env,
  userContent: string
): Promise<Record<string, unknown> | null> {
  const origin = resolveUpstreamOrigin(env);
  const authHeaders = await mintOrExtractAuthHeaders(request, origin, env);
  const completion = await extractLlmCompletionText(
    origin,
    authHeaders,
    {
      model: 'supreme-spark',
      messages: [
        {
          role: 'system',
          content: `${INTENT_SYSTEM_INSTRUCTION}\n\nReturn ONLY raw JSON matching keys: ${Object.keys(INTENT_RESPONSE_SCHEMA.properties).join(', ')}.`,
        },
        { role: 'user', content: userContent },
      ],
    },
    2500
  );
  return parseIntentJson(completion);
}

/** বাংলা মন্তব্য: Edge-এর tier 1 — core gateway-এর `/api/transcribe`; ব্যর্থ হলে null। */
async function relayTranscription(
  send: typeof fetch,
  request: Request,
  env: Env,
  payload: { audioData: string; mimeType: string; language?: string }
): Promise<{ transcript: string; model: string; source: string } | null> {
  const origin = resolveUpstreamOrigin(env);
  const headers = buildUpstreamForwardHeaders(request, new URL(request.url));
  headers.set('Content-Type', 'application/json');
  const authHeaders = await mintOrExtractAuthHeaders(request, origin, env);
  for (const [k, v] of Object.entries(authHeaders)) if (v) headers.set(k, v);
  const res = await send(`${origin}/api/transcribe`, {
    method: 'POST',
    headers,
    signal: AbortSignal.timeout(8000),
    body: JSON.stringify(payload),
  });
  if (!res.ok) return null;
  const data = (await res.json().catch(() => null)) as {
    transcript?: string;
    text?: string;
    model?: string;
    source?: string;
  } | null;
  const transcript = String(data?.transcript || data?.text || '').trim();
  if (!transcript) return null;
  return {
    transcript,
    model: data?.model || 'upstream-stt',
    source: data?.source || 'upstream',
  };
}

export function createMediaRoutes(deps: ApiDeps = {}): Hono<ApiEnv> {
  const app = new Hono<ApiEnv>();
  const now = deps.now ?? Date.now;
  // বাংলা মন্তব্য: প্রতি endpoint-এ আলাদা বাকেট — আগে Node-এ প্রতিটি route-এর নিজস্ব ৬০/মিনিট ছিল।
  const limiters = {
    transcribe: createSlidingWindowRateLimiter({ maxEvents: 60, windowMs: 60_000 }),
    intent: createSlidingWindowRateLimiter({ maxEvents: 60, windowMs: 60_000 }),
  };

  const guard = (c: ApiContext, bucket: keyof typeof limiters): Response | null => {
    const limit = limiters[bucket](extractClientIp(c.req.raw.headers));
    if (!limit.allowed) {
      return c.json({ error: 'Rate limit exceeded. Please retry shortly.' }, 429, {
        ...NO_STORE,
        'Retry-After': String(limit.retryAfterSec),
      });
    }
    const config = deps.getPlatformConfig?.();
    if (config?.maintenanceMode === true) {
      const message =
        typeof config.maintenanceMessage === 'string' && config.maintenanceMessage
          ? config.maintenanceMessage
          : 'Platform is currently in maintenance mode.';
      return c.json({ error: message }, 503, NO_STORE);
    }
    return null;
  };

  const methodNotAllowed = (c: ApiContext) =>
    c.json({ error: 'Method not allowed. Use POST.' }, 405, { ...NO_STORE, Allow: 'POST' });

  app.post('/api/transcribe', async (c) => {
    const blocked = guard(c, 'transcribe');
    if (blocked) return blocked;
    const parsed = await readJsonBody(c, TRANSCRIBE_MAX_BODY_BYTES);
    if (!parsed.ok) return parsed.response;
    const { body } = parsed;

    const normalized = normalizeAudioInput(body.audioData, body.mimeType);
    if (!normalized.ok) {
      return c.json({ error: normalized.error }, normalized.status as 400 | 413, NO_STORE);
    }
    const language = typeof body.language === 'string' ? body.language.trim() : undefined;
    const env = (c.env ?? {}) as Env;
    const send = deps.fetch ?? fetch;
    const startMs = now();

    if (!deps.serveSttLocally) {
      try {
        const relayed = await relayTranscription(send, c.req.raw, env, {
          audioData: normalized.value.base64Data,
          mimeType: normalized.value.mimeType,
          ...(language ? { language } : {}),
        });
        if (relayed) return c.json({ ...relayed, latencyMs: now() - startMs }, 200, NO_STORE);
      } catch {
        // বাংলা মন্তব্য: upstream অনুপলব্ধ — নিচের লোকাল STT cascade-এ পড়ে যাও
      }
    }

    // বাংলা মন্তব্য: placeholder key (`MY_GEMINI_API_KEY`) আসল key নয় — Node আগেও বাদ দিত।
    const keys = collectSttProviderKeys(
      env.GEMINI_API_KEY === 'MY_GEMINI_API_KEY' ? { ...env, GEMINI_API_KEY: undefined } : env
    );
    try {
      const outcome = await executeSttProviderCascade({
        audio: normalized.value,
        keys,
        language,
        fetchImpl: send,
      });
      if (!outcome.ok) {
        return c.json({ error: outcome.error }, outcome.status as 502 | 503, NO_STORE);
      }
      return c.json(
        {
          transcript: outcome.transcript,
          model: outcome.model,
          source: outcome.source,
          latencyMs: now() - startMs,
        },
        200,
        NO_STORE
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Audio transcription failed.';
      return c.json({ error: message }, 502, NO_STORE);
    }
  });

  app.post('/api/intent/analyze', async (c) => {
    const blocked = guard(c, 'intent');
    if (blocked) return blocked;
    const parsed = await readJsonBody(c, INTENT_MAX_BODY_BYTES);
    if (!parsed.ok) return parsed.response;
    const { body } = parsed;

    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt) return c.json({ error: 'prompt is required' }, 400, NO_STORE);

    const env = (c.env ?? {}) as Env;
    const userContent = buildIntentUserContent(body, prompt);
    const geminiKey = env.GEMINI_API_KEY?.trim();
    const attempts: Array<() => Promise<Record<string, unknown> | null>> = [
      ...(geminiKey && geminiKey !== 'MY_GEMINI_API_KEY'
        ? [() => analyzeWithGemini(deps.fetch ?? fetch, geminiKey, userContent)]
        : []),
      () => analyzeWithGateway(c.req.raw, env, userContent),
    ];
    for (const attempt of attempts) {
      try {
        const intent = await attempt();
        if (intent) return c.json({ source: 'gemini', intent }, 200, NO_STORE);
      } catch {
        // বাংলা মন্তব্য: পরের tier-এ যাও; শেষে ক্লায়েন্টের নিজস্ব heuristic
      }
    }
    return c.json({ source: 'heuristic' }, 200, NO_STORE);
  });

  app.all('/api/transcribe', methodNotAllowed);
  app.all('/api/intent/analyze', methodNotAllowed);
  return app;
}
