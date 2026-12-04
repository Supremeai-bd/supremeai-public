import { Hono } from 'hono';
import type { ApiContext, ApiDeps, ApiEnv } from '../app';
import {
  mintOrExtractAuthHeaders,
  resolveUpstreamOrigin,
} from '../../../functions/_lib/edgeHelpers';

/**
 * `POST /api/chat/title` — unified Hono route (docs/HONO_MIGRATION.md; Issue #591 / #582).
 *
 * WHY
 *   দুই রানটাইমে দুটো আলাদা কপি ছিল এবং আচরণ ভিন্ন হয়ে গিয়েছিল:
 *   - Node (`src/server/routes/media.ts`): public রিপোতে বসেই `@google/genai` SDK দিয়ে
 *     সরাসরি Gemini কল (server-side provider key) — Public-Thin নিয়মের বিরুদ্ধে AI provider লজিক;
 *     ইনপুট খালি হলে 400, attachment-aware fallback, কড়া sanitizer।
 *   - Edge (`functions/api/chat/title.ts`): core gateway-এর OpenAI-compatible
 *     `/v1/chat/completions`-এ রিলে; কোনো ইনপুট ভ্যালিডেশন নেই, দুর্বল sanitizer।
 *
 * সিদ্ধান্ত (rule 4 — "কড়াটা রাখো"):
 *   - ইনপুট ভ্যালিডেশন, attachment fallback ও sanitizer → Node কপির কড়া সংস্করণ।
 *   - LLM → Edge কপির thin relay (core gateway; provider key public-এ নয়)। ফলে Node-ও এখন
 *     core gateway ব্যবহার করে; gateway অনুপলব্ধ হলে deterministic heuristic।
 *   - body সীমা 64 KiB (Hono mount `express.json()`-এর আগে, তাই নিজস্ব সীমা দরকার)।
 *   - পুরো LLM ধাপ একটি deadline-এ আবদ্ধ যাতে ক্লায়েন্টের 5.5s abort-এর আগেই উত্তর যায়।
 *   - Response contract অপরিবর্তিত: `{ title, source }`।
 */

export const CHAT_TITLE_MAX_BODY_BYTES = 64 * 1024;
const LLM_DEADLINE_MS = 4000;
const NO_STORE = { 'Cache-Control': 'no-store' } as const;

const TITLE_SYSTEM_PROMPT =
  'Return ONLY a concise 2 to 5 word conversation title (max 42 characters) matching the language of the user message (Bengali or English). No quotes, no markdown, no emojis, no trailing punctuation.';

interface ChatTitleBody {
  message?: unknown;
  attachmentName?: unknown;
  attachmentMimeType?: unknown;
  messages?: Array<{
    role?: string;
    content?: string | Array<{ type?: string; text?: string }>;
  }>;
}

function stripEdgeChars(value: string, chars: string, leading: boolean, trailing: boolean) {
  let start = 0;
  let end = value.length;
  if (leading) while (start < end && chars.includes(value[start])) start++;
  if (trailing) while (end > start && chars.includes(value[end - 1])) end--;
  return value.slice(start, end);
}

/** বাংলা মন্তব্য: মডেল/heuristic আউটপুট থেকে এক লাইনের পরিষ্কার শিরোনাম (≤46 অক্ষর, শব্দ-সীমায় কাটা)। */
export function sanitizeChatTitle(raw: string): string {
  const line =
    raw
      .slice(0, 400)
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0) || '';
  // বাংলা মন্তব্য: আগে Node কপি prefix-কে markdown marker-এর আগে কাটত ("# Topic: X" টিকে যেত)
  // এবং `[\d.)]` দিয়ে আসল শুরুর সংখ্যাও খেয়ে ফেলত ("2026 Budget Plan" → "Budget Plan")।
  // এখন: আগে markdown/list marker (শুধু "1. " / "1) " ধাঁচের), তারপর emphasis, তারপর prefix।
  let cleaned = line
    .replace(/^(?:[#>*-]+\s*|\d+[.)]\s+)+/, '')
    .replace(/[`*_~"]/g, '')
    .replace(/^(?:title|topic|subject|summary|chat\s*title)\s*[:\-–—]\s*/i, '');
  // বাংলা মন্তব্য: শেষ প্রান্তে quote ও punctuation একসাথে ছাঁটা — নইলে `“X”!!`-এ `”` টিকে যেত।
  cleaned = stripEdgeChars(cleaned, "'‘’“”", true, false).replace(/\s+/g, ' ');
  cleaned = stripEdgeChars(cleaned.trim(), "'‘’“”.?!:;,-–—", false, true).trim();
  if (cleaned.length > 46) {
    const sliced = cleaned.slice(0, 46);
    const lastSpace = sliced.lastIndexOf(' ');
    cleaned = stripEdgeChars(
      lastSpace >= 24 ? sliced.slice(0, lastSpace) : sliced,
      '.?!:;,-–—',
      false,
      true
    ).trim();
  }
  return cleaned;
}

/** বাংলা মন্তব্য: নেটওয়ার্ক ছাড়া deterministic শিরোনাম — attachment-only বার্তাও সামলায়। */
export function buildHeuristicChatTitle(
  message: string,
  attachmentName = '',
  attachmentMimeType = ''
): string {
  if (!message && attachmentName) {
    const base = attachmentName
      .replace(/\.[^/.]+$/, '')
      .replace(/[_-]+/g, ' ')
      .trim();
    const prefix = attachmentMimeType.startsWith('image/') ? 'Image' : 'File';
    return sanitizeChatTitle(`${prefix}: ${base || attachmentName}`) || 'File Analysis';
  }
  const cleanedText = message
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/https?:\/\/([^\s/]+)[^\s]*/gi, (_m, host: string) => host.replace(/^www\./i, ''))
    .replace(
      /^(?:hey|hi|hello|please|can you|could you|help me|how do i|what is|tell me|explain)\s+/i,
      ''
    )
    .replace(/\s+/g, ' ')
    .trim();
  const words = cleanedText.split(/\s+/).filter(Boolean).slice(0, 6);
  return sanitizeChatTitle(words.join(' ')) || 'New Conversation';
}

function asTrimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** বাংলা মন্তব্য: OpenAI-ধাঁচের `messages[]` (Edge কপি এটা গ্রহণ করত) থেকে শেষ বার্তার টেক্সট। */
function lastMessageText(messages: ChatTitleBody['messages']): string {
  if (!Array.isArray(messages) || messages.length === 0) return '';
  const content = messages[messages.length - 1]?.content;
  if (Array.isArray(content)) {
    return content
      .map((p) => (p?.type === 'text' && typeof p.text === 'string' ? p.text : ''))
      .filter(Boolean)
      .join(' ')
      .trim();
  }
  return typeof content === 'string' ? content.trim() : '';
}

async function requestLlmTitle(
  c: ApiContext,
  deps: ApiDeps,
  message: string,
  attachmentName: string,
  attachmentMimeType: string
): Promise<string> {
  const env = (c.env ?? {}) as Record<string, string | undefined>;
  const origin = resolveUpstreamOrigin(env);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LLM_DEADLINE_MS);
  try {
    const headers = await mintOrExtractAuthHeaders(c.req.raw, origin, env);
    const snippet = message.slice(0, 600);
    const userContent = attachmentName
      ? `User message: "${snippet || '(No text)'}"\nAttachment: ${attachmentName} (${attachmentMimeType || 'file'})`
      : snippet;
    const send = deps.fetch ?? fetch;
    const res = await send(`${origin}/v1/chat/completions`, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model: 'supreme-spark',
        max_tokens: 24,
        temperature: 0.2,
        stream: false,
        messages: [
          { role: 'system', content: TITLE_SYSTEM_PROMPT },
          { role: 'user', content: userContent },
        ],
      }),
    });
    if (!res.ok) return '';
    const json = (await res.json().catch(() => null)) as {
      choices?: Array<{ message?: { content?: string }; text?: string }>;
      text?: string;
    } | null;
    const text = json?.choices?.[0]?.message?.content ?? json?.choices?.[0]?.text ?? json?.text;
    return typeof text === 'string' ? sanitizeChatTitle(text) : '';
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

export function createChatTitleRoutes(deps: ApiDeps = {}): Hono<ApiEnv> {
  const routes = new Hono<ApiEnv>();

  routes.post('/api/chat/title', async (c) => {
    const declared = Number(c.req.header('Content-Length') || 0);
    if (declared > CHAT_TITLE_MAX_BODY_BYTES) {
      return c.json({ error: 'Payload too large.' }, 413, NO_STORE);
    }
    const raw = await c.req.arrayBuffer();
    if (raw.byteLength > CHAT_TITLE_MAX_BODY_BYTES) {
      return c.json({ error: 'Payload too large.' }, 413, NO_STORE);
    }

    let body: ChatTitleBody;
    try {
      const parsed: unknown = raw.byteLength ? JSON.parse(new TextDecoder().decode(raw)) : {};
      body = parsed && typeof parsed === 'object' ? (parsed as ChatTitleBody) : {};
    } catch {
      return c.json({ error: 'Invalid JSON body.' }, 400, NO_STORE);
    }

    const message = asTrimmedString(body.message) || lastMessageText(body.messages);
    const attachmentName = asTrimmedString(body.attachmentName).slice(0, 200);
    const attachmentMimeType = asTrimmedString(body.attachmentMimeType).slice(0, 100);
    if (!message && !attachmentName) {
      return c.json({ error: 'message or attachmentName is required.' }, 400, NO_STORE);
    }

    const llmTitle = await requestLlmTitle(c, deps, message, attachmentName, attachmentMimeType);
    if (llmTitle.length >= 3) {
      return c.json({ title: llmTitle, source: 'llm' }, 200, NO_STORE);
    }
    return c.json(
      {
        title: buildHeuristicChatTitle(message, attachmentName, attachmentMimeType),
        source: 'heuristic',
      },
      200,
      NO_STORE
    );
  });

  routes.all('/api/chat/title', (c) =>
    c.json({ error: 'Method not allowed' }, 405, { ...NO_STORE, Allow: 'POST' })
  );

  return routes;
}
