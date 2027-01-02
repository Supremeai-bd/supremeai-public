import { Hono } from 'hono';
import type { ApiContext, ApiDeps, ApiEnv } from '../app';
import {
  buildUpstreamForwardHeaders,
  extractLlmCompletionText,
  mintOrExtractAuthHeaders,
  resolveUpstreamOrigin,
  verifyUpstreamSession,
} from '../../../functions/_lib/edgeHelpers';
import { resolveSupabaseAdminConfig } from './adminIncidents';
import {
  MAX_AUDIO_BASE64_CHARS,
  collectSttProviderKeys,
  executeSttProviderCascade,
  normalizeAudioInput,
} from '../../shared/audioTranscription';
import {
  cleanVoiceTranscript,
  isUsableVoiceTranscript,
  resolveSttLanguageHint,
} from '../../shared/voiceIntent';
import { createSlidingWindowRateLimiter, extractClientIp } from '../../shared/requestGuard';

/**
 * `POST /api/transcribe`, `POST /api/intent/analyze` ও `POST /api/avatar/analyze-face` — unified Hono route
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
 *     Node নিজেই সেই upstream — তাই `deps.selfIsUpstream` হলে relay বাদ (নইলে নিজের কাছে loop)।
 *   - avatar: Edge-এ core relay (6s, শুধু canonical `{ faceFound: boolean }` গ্রহণযোগ্য) → Gemini
 *     Vision REST। Node-এর কড়া ইনপুট যাচাই (image/* MIME, খালি data URL → 400), Node-এর
 *     head-only prompt + responseSchema (Edge-এর prompt/schema দুর্বল ছিল); সব ব্যর্থতায়
 *     `{ fallback: true, faceFound: false }` — ক্লায়েন্ট তখন লোকাল detector চালায়।
 *   - দুই রানটাইমে: প্রতি IP মিনিটে ৬০ (Node-এর আগের সীমা) → 429; body সীমা (Hono mount
 *     `express.json()`-এর আগে, তাই নিজস্ব) → 413; ভাঙা JSON → 400; JSON উত্তর no-store।
 *   - Node-এর maintenance mode (`deps.getPlatformConfig`) → 503 আগের মতোই; WAF mount-এ।
 */

export const INTENT_MAX_BODY_BYTES = 1024 * 1024;
/** বাংলা মন্তব্য: ছবি base64 — Node-এর আগের `express.json` সীমা (15mb)। */
export const AVATAR_MAX_BODY_BYTES = 15 * 1024 * 1024;
/** বাংলা মন্তব্য: base64 অডিওর নিজস্ব সীমা (16M অক্ষর → 413) + JSON মোড়কের জায়গা। */
export const TRANSCRIBE_MAX_BODY_BYTES = MAX_AUDIO_BASE64_CHARS + 64 * 1024;
/** বাংলা মন্তব্য (OA-005): screenshot data-URL body সীমা — JSON মোড়কসহ 10MB। */
export const SCREENSHOT_MAX_BODY_BYTES = 10 * 1024 * 1024;
/** বাংলা মন্তব্য (OA-005): hosted screenshot bucket — public read, upload-এ auto-create। */
export const SCREENSHOT_BUCKET = 'chat-screenshots';
/** বাংলা মন্তব্য: ডিকোড-করা ছবির সীমা (base64-এর চেয়ে ছোট) — বেশি হলে 413। */
const SCREENSHOT_MAX_BYTES = 7 * 1024 * 1024;
const SCREENSHOT_MIME_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};
const SUPABASE_STORAGE_TIMEOUT_MS = 10_000;
const NO_STORE = { 'Cache-Control': 'no-store' } as const;
const GEMINI_PRO_URL =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent';
/** বাংলা মন্তব্য: chat থেকে ছবি তৈরির model — generateContent + responseModalities IMAGE। */
const GEMINI_IMAGE_URL =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent';
export const IMAGE_GEN_MODEL = 'gemini-2.5-flash-image';
export const IMAGE_GEN_MAX_BODY_BYTES = 64 * 1024;
const IMAGE_GEN_TIMEOUT_MS = 60_000;
const IMAGE_GEN_ASPECT_RATIOS = ['1:1', '16:9', '9:16'] as const;
type ImageGenAspectRatio = (typeof IMAGE_GEN_ASPECT_RATIOS)[number];
/** বাংলা মন্তব্য: zero-cost code-to-image (issue #7) — core-এর Tiny Brain renderer-এর model নাম। */
export const CODE_TO_IMAGE_MODEL = 'code-to-image (tiny-director-rules)';
// বাংলা (#3314 A.4): gateway-র llm-svg-author লেন bounded 40s
// (CODE_TO_IMAGE_AUTHOR_TIMEOUT_S, default 40) — রিলে ২০s-এ abort করলে
// লেনটি prod-এ কখনোই ডেলিভার করতে পারত না; 45s = author 40s + transport margin।
const CODE_TO_IMAGE_TIMEOUT_MS = 45_000;

export const INTENT_SYSTEM_INSTRUCTION = `You are SupremeAI's zero-friction Intent Orchestrator. Understand English, Bengali (বাংলা), and Banglish seamlessly.
Decide what the user truly wants so they NEVER need to manually choose models, toggles, or dashboard tabs.

Rules:
1. dashboardAction: set ONLY when the user is explicitly asking to control the app UI/settings/view (e.g. "dark mode on koro" -> toggle_dark_mode, "light theme dao" -> toggle_light_mode, "show usage/plan" -> open_usage, "open settings" -> open_settings, "open knowledge/files" -> open_knowledge, "show chat history" -> open_history, "turn on voice mode" -> toggle_voice, or admin ops like "check server health" -> open_admin_health, "check ai gateway/models" -> open_admin_ai, "show customers/security" -> open_admin_security, "open github pipeline/releases" -> open_admin_releases, or chat-triggered AI Lab features like "animate this image" / "AI Lab-এ deep research করো" / "smart search করো" -> open_ai_lab, or video creation requests like "make a reels video for my cafe" / "ভিডিও বানাও" / "video studio kholo" -> open_video_studio). Otherwise "none".
2. needsClarification: set true ONLY when the user makes a very vague, underspecified build/planning request with zero concrete details (like "build an app", "ekta website banao", "make a dashboard", "ekta business plan dao") AND there is no recent context answering it AND hasAttachment is false. Keep clarificationQuestion to 1 short sentence and clarificationOptions to 3-4 crisp clickable options in the SAME language the user wrote in (Bangla/Banglish/English). For normal questions, specific requests, greetings, or dashboard actions, ALWAYS set needsClarification = false.
3. autoOpenDockTab: "preview" for UI/app/website creation, "code" for code/script tasks, "browser" for browsing a URL, "schedule" for recurring reminders/schedules, otherwise "none".
4. planSummary: short clean human phrase separated by " · " (e.g. "App Builder · Live Preview" or "Live Web Search · Fast Answer" or "Deep Reasoning · Analysis"). No emojis, no technical jargon.
5. answerSources: which of the user's own in-app knowledge stores likely hold (part of) the answer — "memories" (facts/preferences saved or learned about the user), "profile" (learned language/response style/recent topics), "history" (previous conversations), "projects" (the user's saved projects), "web" (current or external information needed). Think about WHERE the answer lives BEFORE deciding: a question about the user themself -> memories/profile; about something discussed earlier -> history; about a named project -> projects; about today's weather/news/prices/scores -> web. Include EVERY store that plausibly holds part of the answer; use an empty array when the answer is general knowledge that needs no store.
6. generate_image: set primaryGoal to "generate_image" ONLY when the user explicitly asks to CREATE a brand-new image/picture/photo/illustration/artwork (e.g. "create a image of flower", "draw a sunset", "একটা ফুলের ছবি বানাও"). NOT when editing or animating an attached image (use open_ai_lab), NOT for questions ABOUT images, NOT for video (use open_video_studio). When primaryGoal is generate_image, ALSO set actionPayload to a JSON string like {"prompt":"<clean visual prompt without create-verbs>","aspectRatio":"16:9"} — include aspectRatio only when the user hints landscape/youtube (16:9), portrait/reels/story (9:16), or square (1:1); omit it otherwise.
7. actionPayload: a JSON string the app uses to CONTINUE the action. For open_ai_lab: {"section":"deep-research|smart-search|animate-image|web-search|code-to-image","seed":"<the user's topic or request>"}. For open_video_studio: {"idea":"<the user's video idea>"} plus "aspectRatio":"16:9" or "9:16" only when hinted. For set_live_theme: just the theme id. For every other goal/action, leave actionPayload empty.
8. Semantic contract v2 (for the Tiny Brain): also return brainGoal (one short goal identifier in lowercase snake_case describing the user's goal, e.g. "generate_image", "ai_lab.animate_image", "create_video", "open_browser", "create_schedule", "dashboard_control", "theme_style", "general"; use dot notation for a feature inside a surface), confidence (0..1, your calibrated confidence in the whole decision — be honest; use a low value when unsure), abstain (true only when confidence is below 0.35 or no listed goal fits), semanticFeatures (identifiers of concrete in-app features the request needs, chosen from: generate_image, edit_image, animate_image, deep_research, smart_search, create_video, open_browser, create_schedule, dashboard_control, theme_style, run_last_code, citation_search; empty array when none clearly apply), and preferredCapabilities (capability/tool names the request likely needs, if you know them; empty array otherwise). These fields describe MEANING only — never invent URLs, cron expressions, counts, or file paths; structural details are extracted by validators downstream. When abstain is true, keep the other fields at their safest defaults and prefer needsClarification over guessing.
9. preferredResponseStyle: set "concise" when the user asks for a brief/short/quick answer in ANY language or phrasing ("short answer", "in a nutshell", "just the gist", "tl;dr", Bengali/Banglish equivalents such as "সংক্ষেপে বলো"); set "detailed" when the user asks for depth or step-by-step treatment ("explain in detail", "deep dive", "বিস্তারিত বলো"); omit the field otherwise. This records the user's preferred ANSWER LENGTH from now on, not the length of this one reply.`;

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
      'generate_image',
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
      'open_ai_lab',
      'open_video_studio',
    ]),
    needsClarification: { type: 'BOOLEAN' },
    clarificationQuestion: { type: 'STRING' },
    clarificationOptions: { type: 'ARRAY', items: { type: 'STRING' } },
    planSummary: { type: 'STRING' },
    inferredLanguage: stringEnum(['en', 'bn', 'banglish']),
    inferredTopic: { type: 'STRING' },
    actionPayload: { type: 'STRING' },
    answerSources: {
      type: 'ARRAY',
      items: stringEnum(['memories', 'profile', 'history', 'projects', 'web']),
    },
    // Semantic contract v2 (Tiny Brain): meaning-only fields. Optional in the
    // schema on purpose — Gateway free-form JSON may omit them; the route
    // normalizes whatever is present and never injects absent defaults.
    brainGoal: { type: 'STRING' },
    confidence: { type: 'NUMBER' },
    abstain: { type: 'BOOLEAN' },
    semanticFeatures: { type: 'ARRAY', items: { type: 'STRING' } },
    preferredCapabilities: { type: 'ARRAY', items: { type: 'STRING' } },
    preferredResponseStyle: stringEnum(['concise', 'detailed']),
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

/**
 * Structural feature registry for semantic contract v2. These IDs are the
 * dispatch surface a client may act on — they are NOT intent wordlists: the
 * analyzer chooses among them by meaning, and unknown IDs are dropped here
 * (and again client-side) so a hallucinated feature can never dispatch.
 * Keep in sync with SEMANTIC_FEATURE_IDS in src/services/intentOrchestrator.ts.
 */
export const SEMANTIC_FEATURE_IDS = [
  'generate_image',
  'edit_image',
  'animate_image',
  'deep_research',
  'smart_search',
  'create_video',
  'open_browser',
  'create_schedule',
  'dashboard_control',
  'theme_style',
  'run_last_code',
  'citation_search',
] as const;
export type SemanticFeatureId = (typeof SEMANTIC_FEATURE_IDS)[number];

const SEMANTIC_FEATURE_SET = new Set<string>(SEMANTIC_FEATURE_IDS);
const BRAIN_GOAL_RE = /^[A-Za-z0-9][A-Za-z0-9:_.-]{0,63}$/;
const CAPABILITY_NAME_RE = /^[A-Za-z0-9_-]{1,96}$/;

/**
 * Validate/normalize ONLY the v2 fields that are present (absent stays absent,
 * so legacy exact-shape responses are unchanged). Confidence is clamped,
 * identifiers must match the bounded patterns, features must be in the
 * structural registry, duplicates are removed. This is a safety/shape
 * validator — it contains no intent vocabulary.
 */
export function normalizeSemanticIntentV2(
  intent: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...intent };

  if ('confidence' in out) {
    const value = out.confidence;
    if (typeof value === 'number' && Number.isFinite(value)) {
      out.confidence = Math.min(1, Math.max(0, value));
    } else {
      delete out.confidence;
    }
  }
  if ('abstain' in out && typeof out.abstain !== 'boolean') {
    delete out.abstain;
  }
  if ('brainGoal' in out) {
    const value = out.brainGoal;
    if (typeof value === 'string' && BRAIN_GOAL_RE.test(value.trim())) {
      out.brainGoal = value.trim();
    } else {
      delete out.brainGoal;
    }
  }
  if ('semanticFeatures' in out) {
    const raw = Array.isArray(out.semanticFeatures) ? out.semanticFeatures : [];
    const seen = new Set<string>();
    const features: string[] = [];
    for (const item of raw) {
      if (typeof item !== 'string') continue;
      const clean = item.trim();
      if (SEMANTIC_FEATURE_SET.has(clean) && !seen.has(clean)) {
        seen.add(clean);
        features.push(clean);
        if (features.length >= 8) break;
      }
    }
    out.semanticFeatures = features;
  }
  if ('preferredCapabilities' in out) {
    const raw = Array.isArray(out.preferredCapabilities) ? out.preferredCapabilities : [];
    const seen = new Set<string>();
    const names: string[] = [];
    for (const item of raw) {
      if (typeof item !== 'string') continue;
      const clean = item.trim();
      if (CAPABILITY_NAME_RE.test(clean) && !seen.has(clean)) {
        seen.add(clean);
        names.push(clean);
        if (names.length >= 12) break;
      }
    }
    out.preferredCapabilities = names;
  }
  return out;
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

/**
 * বাংলা মন্তব্য (OA-005): `data:image/…;base64,…` → bytes। শুধু png/jpeg/webp
 * গ্রহণযোগ্য (satellite frame/ব্রাউজার capture); ভাঙা base64 → 400, সীমাবেশি → 413।
 */
type DecodedScreenshot =
  | { ok: true; mimeType: string; bytes: Uint8Array<ArrayBuffer> }
  | { ok: false; status: 400 | 413; error: string };

function decodeScreenshotDataUrl(dataUrl: string): DecodedScreenshot {
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([\s\S]+)$/.exec(dataUrl.trim());
  if (!match) {
    return {
      ok: false,
      status: 400,
      error: 'dataUrl must be a base64 data:image/png, data:image/jpeg or data:image/webp URL.',
    };
  }
  let binary: string;
  try {
    binary = atob(match[2].replace(/\s+/g, ''));
  } catch {
    return { ok: false, status: 400, error: 'dataUrl contains invalid base64.' };
  }
  if (binary.length > SCREENSHOT_MAX_BYTES) {
    const limitMb = Math.floor(SCREENSHOT_MAX_BYTES / (1024 * 1024));
    return { ok: false, status: 413, error: `Screenshot exceeds the ${limitMb} MB limit.` };
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return { ok: true, mimeType: match[1], bytes };
}

type HostedScreenshot =
  | { ok: true; url: string; path: string; bucket: string; bytes: number; mimeType: string }
  | { ok: false; status: 502 | 503; error: string };

/**
 * বাংলা মন্তব্য (OA-005): Supabase Storage-এ screenshot — bucket auto-create
 * (409 = আগে থেকেই আছে), তারপর object upload → public read URL। প্রতি upload-এ
 * ensure-একটি extra round-trip (v1 — isolate-cache নয়, টেস্ট-ডিটারমিনিস্টিক)।
 */
async function hostScreenshot(
  cfg: { url: string; key: string },
  image: {
    mimeType: string;
    ext: string;
    bytes: Uint8Array<ArrayBuffer>;
    pageUrl?: string;
    source?: string;
  },
  send: typeof fetch
): Promise<HostedScreenshot> {
  const bucket = SCREENSHOT_BUCKET;
  const auth = { Authorization: `Bearer ${cfg.key}` };
  try {
    const ensured = await send(`${cfg.url}/storage/v1/bucket`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: bucket,
        name: 'Chat screenshots',
        public: true,
        file_size_limit: SCREENSHOT_MAX_BYTES,
        allowed_mime_types: Object.keys(SCREENSHOT_MIME_EXT),
      }),
      signal: AbortSignal.timeout(SUPABASE_STORAGE_TIMEOUT_MS),
    });
    if (!ensured.ok && ensured.status !== 409) {
      return { ok: false, status: 502, error: 'Screenshot bucket setup failed.' };
    }
    const path = `session/${new Date().toISOString().slice(0, 10)}/shot-${Date.now()}-${crypto
      .randomUUID()
      .slice(0, 8)}.${image.ext}`;
    const metadata: Record<string, string> = {};
    if (image.pageUrl) metadata.page_url = image.pageUrl;
    if (image.source) metadata.source = image.source;
    const uploaded = await send(`${cfg.url}/storage/v1/object/${bucket}/${path}`, {
      method: 'POST',
      headers: {
        ...auth,
        'Content-Type': image.mimeType,
        ...(Object.keys(metadata).length ? { 'x-metadata': JSON.stringify(metadata) } : {}),
      },
      body: image.bytes,
      signal: AbortSignal.timeout(SUPABASE_STORAGE_TIMEOUT_MS),
    });
    if (!uploaded.ok) return { ok: false, status: 502, error: 'Screenshot upload failed.' };
    return {
      ok: true,
      url: `${cfg.url}/storage/v1/object/public/${bucket}/${path}`,
      path: `${bucket}/${path}`,
      bucket,
      bytes: image.bytes.length,
      mimeType: image.mimeType,
    };
  } catch {
    return { ok: false, status: 502, error: 'Screenshot storage unreachable.' };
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
  const voiceNote = body.voice === true ? buildVoiceIntentHint(prompt) : '';
  const languageHint =
    typeof body.language === 'string' && body.language.trim()
      ? `App Language: ${resolveSttLanguageHint(body.language)}`
      : '';
  return [
    memorySummary ? `User Profile Memory:\n${memorySummary}` : '',
    recentContext ? `Recent Conversation:\n${recentContext}` : '',
    languageHint,
    `Has Attachment: ${body.hasAttachment ? 'yes' : 'no'}`,
    `User Is Admin: ${body.isAdmin ? 'yes' : 'no'}`,
    voiceNote,
    `Current User Request:\n${prompt.slice(0, 1200)}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

/**
 * বাংলা মন্তব্য: ভয়েস-উৎসের অনুরোধ মডেলকে "উদারভাবে" বুঝতে বলে — STT-তে যুক্তাক্ষর ভাঙা,
 * হয়তো বাক্য শেষ হয়নি, বা বাংলিশ-প্রত্যয় থাকতে পারে; literal নয়, intent (উদ্দেশ্য) ধরতে হবে।
 * আলাদা মডেল-হিন্ট ব্লক, তাই টেক্সট-চ্যাটের আচরণ অপরিবর্তিত থাকে।
 */
function buildVoiceIntentHint(prompt: string): string {
  const hasBengali = /[\u0980-\u09FF]/.test(prompt);
  const hasLatin = /[A-Za-z]{2,}/.test(prompt);
  const parts = [
    'Input Source: SPEECH (transcribed by STT — may contain minor spelling/spacing noise or be an unfinished sentence).',
    'Interpret the user INTENT generously; do not treat transcription artifacts as the request itself.',
  ];
  if (hasBengali && hasLatin) parts.push('Likely Banglish / mixed script.');
  else if (hasBengali) parts.push('Likely Bengali (বাংলা or a regional dialect).');
  return parts.join(' ');
}

/**
 * বাংলা মন্তব্য: Gemini 2.5 Pro REST-এ JSON-mode কল (intent ও avatar দুটোরই একই কাঠামো:
 * header auth, thinkingBudget 128, responseSchema) — উত্তরের প্রথম text part parse করে।
 */
async function generateGeminiJson(
  send: typeof fetch,
  apiKey: string,
  request: { contents: unknown; systemInstruction?: unknown; schema: unknown; timeoutMs: number }
): Promise<{ ok: false } | { ok: true; parsed: Record<string, unknown> | null }> {
  const res = await send(GEMINI_PRO_URL, {
    method: 'POST',
    signal: AbortSignal.timeout(request.timeoutMs),
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'aistudio-build',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      ...(request.systemInstruction ? { systemInstruction: request.systemInstruction } : {}),
      contents: request.contents,
      generationConfig: {
        thinkingConfig: { thinkingBudget: 128 },
        responseMimeType: 'application/json',
        responseSchema: request.schema,
      },
    }),
  });
  if (!res.ok) return { ok: false };
  const json = (await res.json().catch(() => null)) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  } | null;
  return {
    ok: true,
    parsed: parseIntentJson(json?.candidates?.[0]?.content?.parts?.[0]?.text || ''),
  };
}

async function analyzeWithGemini(
  send: typeof fetch,
  apiKey: string,
  userContent: string
): Promise<Record<string, unknown> | null> {
  const result = await generateGeminiJson(send, apiKey, {
    systemInstruction: { parts: [{ text: INTENT_SYSTEM_INSTRUCTION }] },
    contents: [{ role: 'user', parts: [{ text: userContent }] }],
    schema: INTENT_RESPONSE_SCHEMA,
    timeoutMs: 4500,
  });
  return result.ok ? result.parsed : null;
}

/**
 * বাংলা মন্তব্য: Gemini flash-image REST — প্রথম inlineData part base64 ছবি।
 * upstream fail / ছবি না এলে null (route 502 দেয়, ভুয়া সাফল্য নয়)।
 */
async function generateImageWithGemini(
  send: typeof fetch,
  apiKey: string,
  prompt: string,
  aspectRatio?: ImageGenAspectRatio
): Promise<{ dataUrl: string; mimeType: string } | null> {
  const res = await send(GEMINI_IMAGE_URL, {
    method: 'POST',
    signal: AbortSignal.timeout(IMAGE_GEN_TIMEOUT_MS),
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'aistudio-build',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        responseModalities: ['IMAGE'],
        ...(aspectRatio ? { imageConfig: { aspectRatio } } : {}),
      },
    }),
  });
  if (!res.ok) return null;
  const json = (await res.json().catch(() => null)) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }>;
      };
    }>;
  } | null;
  const inline = json?.candidates?.[0]?.content?.parts?.find(
    (part) => part.inlineData?.data
  )?.inlineData;
  if (!inline?.data) return null;
  const mimeType = inline.mimeType || 'image/png';
  return { dataUrl: `data:${mimeType};base64,${inline.data}`, mimeType };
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

/**
 * বাংলা মন্তব্য: ভয়েস-বুদ্ধিমত্তার রুট-লেভেল post-processing — এক জায়গায় হলে সব ক্লায়েন্ট
 * (Web/Android/Desktop/VS Code) স্বয়ংক্রিয়ভাবে উপকৃত হয়।
 *   - হ্যালুসিনেশন/filler পরিষ্কার (shared voiceIntent.cleanVoiceTranscript),
 *   - ব্যবহারযোগ্য কিনা যাচাই — খালি হলে `noSpeech: true` (ক্লায়েন্ট "কিছু শোনা যায়নি"
 *     বার্তা দেখাবে, ফাঁকা টার্ন পাঠাবে না),
 *   - STT ভাষা-হিন্ট নরমালাইজ (bn-ctg → bn) যাতে চাটগাঁইয়া/সিলেটি অডিওও ঠিক লেখা হয়।
 * প্রতি-প্রোভাইডার ব্যর্থতা খোঁজার বদলে রেসপন্স-শেপ এক রাখা হয়: `transcript`, `model`,
 * `source`, `latencyMs`, `cleaned`, `noSpeech`।
 */
function finalizeTranscription(
  result: { transcript: string; model: string; source: string },
  startMs: number,
  now: () => number
): Record<string, unknown> {
  const cleaned = cleanVoiceTranscript(result.transcript);
  const usable = isUsableVoiceTranscript(cleaned);
  return {
    transcript: cleaned,
    model: result.model,
    source: result.source,
    latencyMs: now() - startMs,
    cleaned: cleaned !== result.transcript.trim(),
    noSpeech: !usable,
  };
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

const FACE_PROMPT =
  'Locate the primary human face in this image (even if full-body or wide shot). Return normalized 0..1 bounding box coordinates covering ONLY the head/face from top of forehead/hairline to bottom of chin and ear-to-ear (exclude torso, legs, and background). Also extract natural skin hex, hair hex, eye iris hex, lip hex, gender silhouette cue (female or male), hair length style (short, medium, or long), and whether eyeglasses are worn.';

const FACE_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    faceFound: { type: 'BOOLEAN' },
    faceBox: {
      type: 'OBJECT',
      properties: {
        x: { type: 'NUMBER' },
        y: { type: 'NUMBER' },
        width: { type: 'NUMBER' },
        height: { type: 'NUMBER' },
      },
    },
    skinHex: { type: 'STRING' },
    hairHex: { type: 'STRING' },
    eyeHex: { type: 'STRING' },
    lipHex: { type: 'STRING' },
    genderCue: { type: 'STRING' },
    hairStyle: { type: 'STRING' },
    hasGlasses: { type: 'BOOLEAN' },
  },
};

const FACE_FALLBACK = { fallback: true, faceFound: false } as const;

/** বাংলা মন্তব্য: মডেলের কাঁচা JSON থেকে ক্লায়েন্টের স্থির face contract। */
export function toFaceTraits(parsed: Record<string, unknown>): Record<string, unknown> {
  const hex = (v: unknown) => (typeof v === 'string' ? v : undefined);
  return {
    fallback: false,
    faceFound: Boolean(parsed.faceFound),
    faceBox: parsed.faceBox || null,
    skinHex: hex(parsed.skinHex),
    hairHex: hex(parsed.hairHex),
    eyeHex: hex(parsed.eyeHex),
    lipHex: hex(parsed.lipHex),
    genderCue: parsed.genderCue === 'female' ? 'female' : 'male',
    hairStyle:
      parsed.hairStyle === 'long' || parsed.hairStyle === 'medium' ? parsed.hairStyle : 'short',
    hasGlasses: Boolean(parsed.hasGlasses),
  };
}

/** বাংলা মন্তব্য: Edge-এর tier 1 — core-এর face analyzer; canonical contract না হলে null। */
async function relayFaceAnalysis(
  send: typeof fetch,
  request: Request,
  env: Env,
  payload: { imageData: string; mimeType: string }
): Promise<Record<string, unknown> | null> {
  const authHeader = request.headers.get('Authorization');
  const res = await send(`${resolveUpstreamOrigin(env)}/api/avatar/analyze-face`, {
    method: 'POST',
    signal: AbortSignal.timeout(6000),
    headers: {
      'Content-Type': 'application/json',
      ...(authHeader ? { Authorization: authHeader } : {}),
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) return null;
  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  return data && typeof data.faceFound === 'boolean' ? data : null;
}

/**
 * বাংলা মন্তব্য: ছবি-তৈরির দুই route-এর (Gemini + code-to-image) অভিন্ন body
 * validation — prompt বাধ্যতামূলক ও ≤1000 chars, aspect শুধু hint হলে চলে।
 * এক জায়গায় রাখলে দুই route-এর contract drift করতে পারে না।
 */
type ImageGenBodyParse =
  | { ok: true; prompt: string; aspectRatio?: ImageGenAspectRatio }
  | { ok: false; status: 400; message: string };

function parseImageGenBody(body: JsonBody): ImageGenBodyParse {
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  if (!prompt) return { ok: false, status: 400, message: 'prompt is required.' };
  if (prompt.length > 1000) return { ok: false, status: 400, message: 'prompt is too long.' };
  const aspectRatio = (IMAGE_GEN_ASPECT_RATIOS as readonly unknown[]).includes(body.aspectRatio)
    ? (body.aspectRatio as ImageGenAspectRatio)
    : undefined;
  return { ok: true, prompt, aspectRatio };
}

async function analyzeFaceWithGemini(
  send: typeof fetch,
  apiKey: string,
  image: { data: string; mimeType: string }
): Promise<Record<string, unknown> | null> {
  const result = await generateGeminiJson(send, apiKey, {
    contents: [{ parts: [{ inlineData: image }, { text: FACE_PROMPT }] }],
    schema: FACE_RESPONSE_SCHEMA,
    timeoutMs: 10_000,
  });
  // বাংলা মন্তব্য: অপার্স্য উত্তর = মুখ পাওয়া যায়নি (আগের দুই কপির আচরণ)
  return result.ok ? toFaceTraits(result.parsed ?? {}) : null;
}

export function createMediaRoutes(deps: ApiDeps = {}): Hono<ApiEnv> {
  const app = new Hono<ApiEnv>();
  const now = deps.now ?? Date.now;
  // বাংলা মন্তব্য: প্রতি endpoint-এ আলাদা বাকেট — আগে Node-এ প্রতিটি route-এর নিজস্ব ৬০/মিনিট ছিল।
  const limiters = {
    transcribe: createSlidingWindowRateLimiter({ maxEvents: 60, windowMs: 60_000 }),
    intent: createSlidingWindowRateLimiter({ maxEvents: 60, windowMs: 60_000 }),
    avatar: createSlidingWindowRateLimiter({ maxEvents: 60, windowMs: 60_000 }),
    screenshots: createSlidingWindowRateLimiter({ maxEvents: 30, windowMs: 60_000 }),
    // বাংলা মন্তব্য: ছবি তৈরি ধীর ও ব্যয়বহুল — intent-এর 60/মিনিটের বদলে 10/মিনিট।
    imagegen: createSlidingWindowRateLimiter({ maxEvents: 10, windowMs: 60_000 }),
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

  // বাংলা মন্তব্য (#1453): ছবি-route-গুলোর অভিন্ন request-prelude (guard-এর ভেতরে closure)।
  /**
   * বাংলা মন্তব্য (#1453): ছবি-route-গুলোর অভিন্ন request-prelude — rate-limit guard →
   * size-capped body read → shared prompt/aspect validation। দুই handler-এ হুবহু লেখা
   * ডুপ্লিকেট ছিল (duplicate-regression guard-এ ধরা পড়েছিল) — এখন একটাই বাস্তবায়ন।
   */
  type ImageGenRequestParse =
    | { ok: true; prompt: string; aspectRatio?: ImageGenAspectRatio }
    | { ok: false; response: Response };

  async function parseImageGenRequest(c: ApiContext): Promise<ImageGenRequestParse> {
    const blocked = guard(c, 'imagegen');
    if (blocked) return { ok: false, response: blocked };
    const parsed = await readJsonBody(c, IMAGE_GEN_MAX_BODY_BYTES);
    if (!parsed.ok) return { ok: false, response: parsed.response };
    const parsedBody = parseImageGenBody(parsed.body);
    if (!parsedBody.ok) {
      return {
        ok: false,
        response: c.json({ error: parsedBody.message }, parsedBody.status, NO_STORE),
      };
    }
    return { ok: true, prompt: parsedBody.prompt, aspectRatio: parsedBody.aspectRatio };
  }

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
    // বাংলা মন্তব্য: ডায়ালেক্ট কোড (bn-ctg/bn-syl/…) প্রোভাইডার ভাষা-হিন্টে ভেঙে যায়;
    // shared resolver একে প্রমিত base code-এ নামায় (bn-ctg → bn), অজানা মান → নিরাপদ ডিফল্ট।
    const language = resolveSttLanguageHint(
      typeof body.language === 'string' && body.language.trim() ? body.language.trim() : undefined
    );
    const env = (c.env ?? {}) as Env;
    const send = deps.fetch ?? fetch;
    const startMs = now();

    if (!deps.selfIsUpstream) {
      try {
        const relayed = await relayTranscription(send, c.req.raw, env, {
          audioData: normalized.value.base64Data,
          mimeType: normalized.value.mimeType,
          ...(language ? { language } : {}),
        });
        if (relayed) {
          // বাংলা মন্তব্য: upstream-ই ইতিমধ্যে পরিষ্কার ধরে নেওয়া হয় না — একই শেপ চালু থাকে।
          return c.json(finalizeTranscription(relayed, startMs, now), 200, NO_STORE);
        }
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
        finalizeTranscription(
          { transcript: outcome.transcript, model: outcome.model, source: outcome.source },
          startMs,
          now
        ),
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

    // বাংলা মন্তব্য: ভয়েস থেকে আসা প্রম্পট হলে আগে একই cleaner চালানো হয় — তাই intent
    // মডেল filler/স্টটার/হ্যালুসিনেশন দেখে বিভ্রান্ত হয় না (টেক্সট-চ্যাট অপরিবর্তিত)।
    const isVoice = body.voice === true;
    const rawPrompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    const prompt = isVoice ? cleanVoiceTranscript(rawPrompt) : rawPrompt;
    if (!prompt) {
      return isVoice
        ? c.json({ source: 'heuristic', noSpeech: true }, 200, NO_STORE)
        : c.json({ error: 'prompt is required' }, 400, NO_STORE);
    }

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
        if (intent) {
          return c.json(
            { source: 'gemini', intent: normalizeSemanticIntentV2(intent) },
            200,
            NO_STORE
          );
        }
      } catch {
        // বাংলা মন্তব্য: পরের tier-এ যাও; শেষে ক্লায়েন্টের নিজস্ব heuristic
      }
    }
    return c.json({ source: 'heuristic' }, 200, NO_STORE);
  });

  app.post('/api/avatar/analyze-face', async (c) => {
    const blocked = guard(c, 'avatar');
    if (blocked) return blocked;
    const parsed = await readJsonBody(c, AVATAR_MAX_BODY_BYTES);
    if (!parsed.ok) return parsed.response;
    const { body } = parsed;

    const rawData = typeof body.imageData === 'string' ? body.imageData.trim() : '';
    const rawMime =
      typeof body.mimeType === 'string' && body.mimeType.trim() ? body.mimeType.trim() : '';
    const base64Image = (rawData.includes(',') ? rawData.split(',')[1] : rawData).trim();
    const cleanMime = (rawMime.split(';')[0].trim() || 'image/jpeg').toLowerCase();
    if (!base64Image) return c.json({ error: 'imageData is required.' }, 400, NO_STORE);
    if (!cleanMime.startsWith('image/')) {
      return c.json({ error: 'mimeType must be an image/* type.' }, 400, NO_STORE);
    }

    const env = (c.env ?? {}) as Env;
    const send = deps.fetch ?? fetch;
    if (!deps.selfIsUpstream) {
      try {
        const relayed = await relayFaceAnalysis(send, c.req.raw, env, {
          imageData: rawData,
          mimeType: rawMime || 'image/jpeg',
        });
        if (relayed) return c.json(relayed, 200, NO_STORE);
      } catch {
        // বাংলা মন্তব্য: core অনুপলব্ধ — Gemini Vision-এ পড়ে যাও
      }
    }

    const geminiKey = env.GEMINI_API_KEY?.trim();
    if (!geminiKey || geminiKey === 'MY_GEMINI_API_KEY')
      return c.json(FACE_FALLBACK, 200, NO_STORE);
    try {
      const traits = await analyzeFaceWithGemini(send, geminiKey, {
        mimeType: cleanMime,
        data: base64Image,
      });
      return c.json(traits ?? FACE_FALLBACK, 200, NO_STORE);
    } catch {
      return c.json(FACE_FALLBACK, 200, NO_STORE);
    }
  });

  /**
   * OA-005 — browser-satellite screenshot hosting: signed-in session যাচাই
   * (verifyUpstreamSession — Node ও Edge একই, guest 401) → base64 frame
   * decode → Supabase Storage `chat-screenshots` → public URL ফেরত।
   */
  app.post('/api/media/screenshots', async (c) => {
    const blocked = guard(c, 'screenshots');
    if (blocked) return blocked;

    const env = (c.env ?? {}) as Env;
    const session = await verifyUpstreamSession(c.req.raw, resolveUpstreamOrigin(env));
    if (!session.valid) {
      return c.json(
        {
          error: session.unavailable
            ? 'Session verification is temporarily unavailable.'
            : 'A signed-in user session is required to upload screenshots.',
        },
        session.unavailable ? 503 : 401,
        NO_STORE
      );
    }
    if (session.isGuest) {
      return c.json({ error: 'Guest sessions cannot upload screenshots.' }, 401, NO_STORE);
    }

    const parsed = await readJsonBody(c, SCREENSHOT_MAX_BODY_BYTES);
    if (!parsed.ok) return parsed.response;
    const decoded = decodeScreenshotDataUrl(
      typeof parsed.body.dataUrl === 'string' ? parsed.body.dataUrl.trim() : ''
    );
    if (!decoded.ok) return c.json({ error: decoded.error }, decoded.status, NO_STORE);

    const cfg = resolveSupabaseAdminConfig(env);
    if (!cfg) {
      return c.json(
        {
          error: 'Screenshot hosting is not configured (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).',
        },
        503,
        NO_STORE
      );
    }
    const pageUrl = typeof parsed.body.pageUrl === 'string' ? parsed.body.pageUrl.trim() : '';
    const source = typeof parsed.body.source === 'string' ? parsed.body.source.trim() : '';
    const hosted = await hostScreenshot(
      cfg,
      {
        mimeType: decoded.mimeType,
        ext: SCREENSHOT_MIME_EXT[decoded.mimeType],
        bytes: decoded.bytes,
        ...(pageUrl ? { pageUrl: pageUrl.slice(0, 2048) } : {}),
        ...(source ? { source: source.slice(0, 64) } : {}),
      },
      deps.fetch ?? fetch
    );
    if (!hosted.ok) return c.json({ error: hosted.error }, hosted.status, NO_STORE);
    const { url, path, bucket, bytes, mimeType } = hosted;
    return c.json({ url, path, bucket, bytes, mimeType }, 200, NO_STORE);
  });

  /**
   * বাংলা মন্তব্য: chat image generation — prompt (+ aspect hint) → Gemini
   * flash-image → data URL। Key না থাকলে সৎ 503 (client local SVG fallback নেয়)।
   */
  app.post('/api/media/generate-image', async (c) => {
    const req = await parseImageGenRequest(c);
    if (!req.ok) return req.response;
    const { prompt, aspectRatio } = req;

    const env = (c.env ?? {}) as Env;
    const geminiKey = env.GEMINI_API_KEY?.trim();
    if (!geminiKey || geminiKey === 'MY_GEMINI_API_KEY') {
      return c.json({ error: 'Image generation is not configured on the server.' }, 503, NO_STORE);
    }
    try {
      const generated = await generateImageWithGemini(
        deps.fetch ?? fetch,
        geminiKey,
        prompt,
        aspectRatio
      );
      if (!generated) {
        return c.json({ error: 'Image provider did not return an image.' }, 502, NO_STORE);
      }
      return c.json({ ...generated, model: IMAGE_GEN_MODEL }, 200, NO_STORE);
    } catch {
      return c.json({ error: 'Image generation request failed.' }, 502, NO_STORE);
    }
  });

  /**
   * বাংলা মন্তব্য: zero-cost code-to-image (issue #7) — prompt → core-এর Tiny
   * Brain SceneRecipe renderer (deterministic SVG/HTML code → PNG/SVG)।
   * কোনো API key লাগে না; Gemini tier অconfigured হলে chat-এর tier-2 এটাই —
   * Pollinations-এর আগেই আসল (কোড-আঁকা) ছবি মেলে, text-card fallback শেষ ভরসা।
   */
  app.post('/api/media/code-to-image', async (c) => {
    const req = await parseImageGenRequest(c);
    if (!req.ok) return req.response;

    const env = (c.env ?? {}) as Env;
    const origin = resolveUpstreamOrigin(env);
    try {
      const headers = buildUpstreamForwardHeaders(c.req.raw, new URL(c.req.url));
      headers.set('Content-Type', 'application/json');
      const authHeaders = await mintOrExtractAuthHeaders(c.req.raw, origin, env);
      for (const [k, v] of Object.entries(authHeaders)) {
        if (v) headers.set(k, v);
      }
      const res = await (deps.fetch ?? fetch)(`${origin}/api/v1/media/code-to-image`, {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(CODE_TO_IMAGE_TIMEOUT_MS),
        body: JSON.stringify({
          prompt: req.prompt,
          ...(req.aspectRatio ? { aspectRatio: req.aspectRatio } : {}),
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        dataUrl?: unknown;
        mimeType?: unknown;
      } | null;
      if (!res.ok || typeof data?.dataUrl !== 'string' || !data.dataUrl) {
        return c.json({ error: 'Code-to-image renderer did not return an image.' }, 502, NO_STORE);
      }
      return c.json(
        {
          dataUrl: data.dataUrl,
          mimeType: typeof data.mimeType === 'string' ? data.mimeType : 'image/png',
          model: CODE_TO_IMAGE_MODEL,
        },
        200,
        NO_STORE
      );
    } catch {
      return c.json({ error: 'Code-to-image request failed.' }, 502, NO_STORE);
    }
  });

  app.all('/api/transcribe', methodNotAllowed);
  app.all('/api/intent/analyze', methodNotAllowed);
  app.all('/api/avatar/analyze-face', methodNotAllowed);
  app.all('/api/media/screenshots', methodNotAllowed);
  app.all('/api/media/generate-image', methodNotAllowed);
  app.all('/api/media/code-to-image', methodNotAllowed);
  return app;
}
