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
export function extractMemoriesFromInboxMessage(params: {
  channel: string;
  sender: string;
  subject?: string;
  body: string;
  messageId?: string;
  existingMemories?: SavedMemory[];
}): ExtractedMemoryCandidate[] {
  const channelLabel = String(params.channel || 'inbox').trim();
  const cleanSender = String(params.sender || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  const cleanSubject = String(params.subject || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
  const sourceRef = params.messageId
    ? `${channelLabel}:${params.messageId}`
    : `${channelLabel}:${cleanSender || 'message'}`;

  const existingKeys = new Set(
    (params.existingMemories || []).map((m) => normalizeKey(m.content))
  );
  const seen = new Set<string>();
  const results: ExtractedMemoryCandidate[] = [];

  const pushCandidate = (content: string, kind: MemoryKind) => {
    const trimmed = content.replace(/\s+/g, ' ').trim().slice(0, 420);
    if (trimmed.length < 10) return;
    const key = normalizeKey(trimmed);
    if (!key || existingKeys.has(key) || seen.has(key)) return;
    seen.add(key);
    results.push({ content: trimmed, kind, sourceRef });
  };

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
  const existingKeys = new Set(
    (params.existingMemories || []).map((m) => normalizeKey(m.content))
  );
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
  const clean = String(params.text || '').replace(/\s+/g, ' ').trim().slice(0, 450);
  if (!clean) return [];
  return [params.title ? `${params.title.trim()}: ${clean}` : clean];
}
