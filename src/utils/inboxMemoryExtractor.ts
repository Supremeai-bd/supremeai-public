import type { MemoryKind, SavedMemory } from '../services/userMemoryService';
import { parseMemoryText } from '../constants/memorySources';

export interface ExtractedMemoryCandidate {
  content: string;
  kind: MemoryKind;
  sourceRef: string | null;
}

const TASK_KEYWORDS_RE =
  /\b(deadline|due\b|by\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|tonight|eod)|meeting|schedule|submit|deliver|follow[\s-]?up|action\s+item|todo|please\s+(?:send|review|share|complete|confirm))\b|(?:আগামী|মধ্যে|পাঠাতে\s+হবে|জমা\s+দিতে|মিটিং|ডেডলাইন|কল\s+করবেন|জানাবেন|পাঠাবেন|রিভিউ\s+করুন)/iu;

const DECISION_KEYWORDS_RE =
  /\b(decided|approved|confirmed|agreed|finalized|signed\s+off|budget\s+is|we\s+will\s+use|going\s+with)\b|(?:সিদ্ধান্ত|ফাইনাল|অনুমোদিত|চূড়ান্ত|চূড়ান্ত|বাজেট|ঠিক\s+হয়েছে|ঠিক\s+হয়েছে)/iu;

const PREFERENCE_KEYWORDS_RE =
  /\b(i\s+prefer|we\s+prefer|always\s+use|please\s+always|never\s+send|best\s+way\s+to\s+reach)\b|(?:পছন্দ\s+করি|সবসময়|সবসময়|মনে\s+রেখো|মনে\s+রাখবে)/iu;

const INBOX_MEMORY_KINDS: ReadonlySet<string> = new Set([
  'fact',
  'task',
  'decision',
  'preference',
  'contact',
]);

function appendCandidate(
  results: ExtractedMemoryCandidate[],
  seen: Set<string>,
  existingKeys: Set<string>,
  sourceRef: string,
  content: string,
  kind: MemoryKind
): boolean {
  const trimmed = content.replace(/\s+/g, ' ').trim().slice(0, 420);
  if (trimmed.length < 10) return false;
  const key = normalizeKey(trimmed);
  if (!key || existingKeys.has(key) || seen.has(key)) return false;
  seen.add(key);
  results.push({ content: trimmed, kind, sourceRef });
  return true;
}

function cleanInboxMessageFields(params: { channel: string; sender: string; subject?: string }): {
  channelLabel: string;
  cleanSender: string;
  cleanSubject: string;
} {
  return {
    channelLabel: String(params.channel || 'inbox').trim(),
    cleanSender: String(params.sender || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120),
    cleanSubject: String(params.subject || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 140),
  };
}

function buildCandidateAccumulator(params: InboxMessageParams): {
  results: ExtractedMemoryCandidate[];
  seen: Set<string>;
  existingKeys: Set<string>;
} {
  return {
    results: [],
    seen: new Set<string>(),
    existingKeys: new Set((params.existingMemories || []).map((m) => normalizeKey(m.content))),
  };
}

function inboxSourceRef(params: { channel: string; sender: string; messageId?: string }): string {
  const { channelLabel, cleanSender } = cleanInboxMessageFields(params);
  return params.messageId
    ? `${channelLabel}:${params.messageId}`
    : `${channelLabel}:${cleanSender || 'message'}`;
}

function parseLlmInboxCandidates(raw: string): Array<{ content: string; kind: MemoryKind }> {
  const text = String(raw || '');
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start < 0 || end <= start) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: Array<{ content: string; kind: MemoryKind }> = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const record = item as { content?: unknown; kind?: unknown };
    if (typeof record.content !== 'string') continue;
    const kind = typeof record.kind === 'string' ? record.kind.toLowerCase() : '';
    if (!INBOX_MEMORY_KINDS.has(kind)) continue;
    out.push({ content: record.content, kind: kind as MemoryKind });
    if (out.length >= 4) break;
  }
  return out;
}

function normalizeKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[.!?।\s]+$/u, '')
    .trim();
}

function splitCandidateSentences(raw: string): string[] {
  const capped = String(raw || '').slice(0, 3500);
  const parts = capped
    .split(/\r?\n|(?<=[.!?।])\s+/u)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line.length >= 12 && line.length <= 280);
  return parts.slice(0, 24);
}

/**
 * বাংলা মন্তব্য: Universal Inbox (Gmail, Telegram, WhatsApp, Messenger, Instagram) বার্তা থেকে
 * গুরুত্বপূর্ণ ফ্যাক্ট, টাস্ক, সিদ্ধান্ত, কন্টাক্ট ও প্রেফারেন্স বের করে AI Memory ক্যান্ডিডেট তৈরি করে।
 */
export interface InboxMessageParams {
  channel: string;
  sender: string;
  subject?: string;
  body: string;
  messageId?: string;
  existingMemories?: SavedMemory[];
}

export function extractMemoriesFromInboxMessage(
  params: InboxMessageParams
): ExtractedMemoryCandidate[] {
  const { channelLabel, cleanSender, cleanSubject } = cleanInboxMessageFields(params);
  const sourceRef = inboxSourceRef(params);

  const { results, seen, existingKeys } = buildCandidateAccumulator(params);

  const pushCandidate = (content: string, kind: MemoryKind) =>
    appendCandidate(results, seen, existingKeys, sourceRef, content, kind);

  if (cleanSender && !/^unknown\b|^no-?reply\b|^noreply@/i.test(cleanSender)) {
    const contactLine = cleanSubject
      ? `Contact (${channelLabel}): ${cleanSender} — topic: ${cleanSubject}`
      : `Contact (${channelLabel}): ${cleanSender}`;
    pushCandidate(contactLine, 'contact');
  }

  const sentences = splitCandidateSentences(params.body);
  for (const sentence of sentences) {
    if (results.length >= 5) break;
    const attributed = cleanSender ? `${cleanSender}: ${sentence}` : sentence;
    if (TASK_KEYWORDS_RE.test(sentence)) {
      pushCandidate(attributed, 'task');
    } else if (DECISION_KEYWORDS_RE.test(sentence)) {
      pushCandidate(attributed, 'decision');
    } else if (PREFERENCE_KEYWORDS_RE.test(sentence)) {
      pushCandidate(attributed, 'preference');
    }
  }

  if (results.length <= 1 && sentences.length > 0) {
    const firstSummary = cleanSubject
      ? `[${channelLabel}] ${cleanSender ? `${cleanSender} — ` : ''}${cleanSubject}: ${sentences[0]}`
      : `[${channelLabel}] ${cleanSender ? `${cleanSender}: ` : ''}${sentences[0]}`;
    pushCandidate(firstSummary, 'fact');
  }

  return results.slice(0, 5);
}

/**
 * বাংলা মন্তব্য: Virtual Browser / Home-IP Relay পেজের শিরোনাম ও টেক্সট প্রিভিউ থেকে
 * রিসার্চ নোট (`doc_chunk`) তৈরি করে যাতে পরবর্তীতে চ্যাটে তাৎক্ষণিক রেফারেন্স পাওয়া যায়।
 */
export interface InboxAiClassifierInput {
  system: string;
  user: string;
}

/**
 * বাংলা মন্তব্য: LLM-first inbox extraction — sync keyword path-এর উপরে
 * semantic classification। Classifier transport injection-এ panel নিজের
 * gateway fetch দেয়; classifier অনুপস্থিত/ব্যর্থ/empty হলে sync keyword
 * extraction-ই ফিরে আসে (আগের আচরণ হুবহু)। Deterministic contact line
 * LLM result-এর আগেই থাকে, বাকি dedupe/cap sync path-এর নিয়মেই।
 */
export async function extractMemoriesFromInboxMessageSmart(
  params: InboxMessageParams,
  classifyWithAi?: (input: InboxAiClassifierInput) => Promise<string>
): Promise<ExtractedMemoryCandidate[]> {
  const fallback = extractMemoriesFromInboxMessage(params);
  if (!classifyWithAi) return fallback;

  const { channelLabel, cleanSender, cleanSubject } = cleanInboxMessageFields(params);
  const system =
    'You extract durable memories from one inbox message for an AI assistant. ' +
    'Reply with ONLY a JSON array, no prose, no code fences. Each item: ' +
    '{"content": string, "kind": "fact|task|decision|preference|contact"}. ' +
    'Rules: content is a short self-contained statement in the message language, ' +
    'naming who it is about when relevant; include commitments/tasks (even without ' +
    'the word deadline), decisions already made, stated preferences, and durable ' +
    'facts about the sender or user. Skip greetings, small talk, questions, and ' +
    'one-off chatter. At most 4 items. If nothing is worth remembering, reply [].';
  const user = `Channel: ${channelLabel}\nFrom: ${cleanSender || 'unknown'}\nSubject: ${
    cleanSubject || '(none)'
  }\nMessage:\n${String(params.body || '').slice(0, 3500)}`;

  let raw: string;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    raw = await Promise.race([
      classifyWithAi({ system, user }),
      new Promise<string>((_, reject) => {
        timer = setTimeout(() => reject(new Error('inbox classifier timeout')), 10000);
      }),
    ]);
  } catch {
    return fallback;
  } finally {
    if (timer) clearTimeout(timer);
  }

  const llmItems = parseLlmInboxCandidates(raw);
  if (llmItems.length === 0) return fallback;

  const sourceRef = inboxSourceRef(params);
  const { results, seen, existingKeys } = buildCandidateAccumulator(params);
  const contact = fallback.find((c) => c.kind === 'contact');
  if (contact) {
    appendCandidate(results, seen, existingKeys, sourceRef, contact.content, 'contact');
  }
  let accepted = 0;
  for (const item of llmItems) {
    if (results.length >= 5) break;
    if (appendCandidate(results, seen, existingKeys, sourceRef, item.content, item.kind)) {
      accepted += 1;
    }
  }
  return accepted > 0 ? results.slice(0, 5) : fallback;
}

export function extractMemoriesFromBrowserPage(params: {
  url: string;
  title?: string;
  textPreview?: string;
  existingMemories?: SavedMemory[];
}): ExtractedMemoryCandidate[] {
  const rawUrl = String(params.url || '').trim();
  if (!rawUrl) return [];

  let host = rawUrl;
  try {
    host = new URL(rawUrl).hostname || rawUrl;
  } catch {
    // Keep rawUrl fallback
  }

  const cleanTitle = String(params.title || host)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
  const existingKeys = new Set((params.existingMemories || []).map((m) => normalizeKey(m.content)));
  const seen = new Set<string>();
  const out: ExtractedMemoryCandidate[] = [];

  const pushChunk = (content: string) => {
    const clean = content.replace(/\s+/g, ' ').trim().slice(0, 460);
    if (clean.length < 12) return;
    const key = normalizeKey(clean);
    if (!key || existingKeys.has(key) || seen.has(key)) return;
    seen.add(key);
    out.push({ content: clean, kind: 'doc_chunk', sourceRef: rawUrl.slice(0, 300) });
  };

  const sentences = splitCandidateSentences(params.textPreview || '');
  if (sentences.length === 0) {
    pushChunk(`Web reference (${host}): ${cleanTitle} — ${rawUrl}`);
    return out;
  }

  const leadSummary = `${cleanTitle} (${host}): ${sentences.slice(0, 2).join(' ')}`;
  pushChunk(leadSummary);

  for (const line of sentences.slice(2, 6)) {
    if (out.length >= 3) break;
    if (DECISION_KEYWORDS_RE.test(line) || TASK_KEYWORDS_RE.test(line) || /\d/.test(line)) {
      pushChunk(`[${cleanTitle}] ${line}`);
    }
  }

  return out;
}

/**
 * বাংলা মন্তব্য: Android Share Sheet / Text Selection / PWA Share Target থেকে আসা টেক্সট বা লিংক
 * কোন AI অ্যাপ (ChatGPT, Claude, Gemini, Perplexity, DeepSeek) বা সোশ্যাল অ্যাপ থেকে এসেছে তা শনাক্ত করে।
 */
export function detectSharedPayloadSource(params: {
  title?: string;
  text?: string;
  url?: string;
}): string {
  const candidateUrls: string[] = [];
  if (params.url) candidateUrls.push(params.url);

  const urlMatches = String(params.text || '').match(/https?:\/\/[^\s)>\]"']+/gi) || [];
  candidateUrls.push(...urlMatches.slice(0, 4));

  for (const raw of candidateUrls) {
    try {
      const host = new URL(raw).hostname.toLowerCase();
      if (host === 'chatgpt.com' || host.endsWith('.chatgpt.com') || host === 'chat.openai.com') {
        return 'chatgpt';
      }
      if (host === 'claude.ai' || host.endsWith('.claude.ai')) {
        return 'claude';
      }
      if (host === 'gemini.google.com' || host === 'bard.google.com') {
        return 'gemini';
      }
      if (host === 'perplexity.ai' || host.endsWith('.perplexity.ai')) {
        return 'perplexity';
      }
      if (host === 'chat.deepseek.com' || host === 'deepseek.com') {
        return 'deepseek';
      }
      if (host === 'grok.com' || host.endsWith('.grok.com')) {
        return 'grok';
      }
    } catch {
      // Ignore malformed URLs
    }
  }

  const combinedMeta = `${params.title || ''} ${(params.text || '').slice(0, 240)}`.toLowerCase();
  if (/\bchatgpt\b/.test(combinedMeta)) return 'chatgpt';
  if (/\bclaude\b/.test(combinedMeta)) return 'claude';
  if (/\bgemini\b/.test(combinedMeta)) return 'gemini';
  if (/\bperplexity\b/.test(combinedMeta)) return 'perplexity';
  if (/\bdeepseek\b/.test(combinedMeta)) return 'deepseek';

  return 'mobile-share';
}

export function buildMemoryItemsFromSharedText(params: {
  title?: string;
  text: string;
  url?: string;
}): string[] {
  const parsedLines = parseMemoryText(params.text, 450);
  if (parsedLines.length > 0) {
    return parsedLines.slice(0, 12);
  }
  const clean = String(params.text || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 450);
  if (!clean) return [];
  return [params.title ? `${params.title.trim()}: ${clean}` : clean];
}
