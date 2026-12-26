import { memorySourceFor } from '../constants/memorySources';
import type { UserMemoryProfile } from './intentOrchestrator';
import type { SavedMemory } from './userMemoryService';

/**
 * বাংলা মন্তব্য: answer-source routing — "কোন প্রশ্নের উত্তর কোথায় আছে" জানাই
 * আসল intelligence। নির্দিষ্ট প্রশ্নের pattern মুখস্থ না করে system প্রশ্নের ধরন
 * বোঝে (এটা কি ব্যবহারকারীর ব্যাপারে? আগের কথাবার্তার ব্যাপারে? প্রজেক্টের?
 * বর্তমান তথ্যের?) + কোন in-app store-এ প্রাসঙ্গিক content আছে সেটা score করে,
 * সেখান থেকে information collect করে model-কে grounding হিসেবে দেয়।
 *
 * পরিকল্পনা দুই স্তরে: (১) server intent analyzer (Gemini) semantic ভাবে
 * source ঠিক করে, (২) analyzer unavailable হলে client-side generic signals
 * (first-person + knowledge verb, past reference, project reference, temporal)
 * fallback plan দেয়। কোনো নির্দিষ্ট প্রশ্নের বাক্য hardcode করা নেই।
 */

export type AnswerSourceId = 'memories' | 'profile' | 'history' | 'projects' | 'web';

export const ANSWER_SOURCE_IDS: AnswerSourceId[] = [
  'memories',
  'profile',
  'history',
  'projects',
  'web',
];

export function isAnswerSourceId(value: unknown): value is AnswerSourceId {
  return typeof value === 'string' && (ANSWER_SOURCE_IDS as string[]).includes(value);
}

/**
 * Analyzer-এর answerSources যাচাই: field না থাকলে null (fallback plan থাকবে),
 * array হলে চেনা id গুলোই (খালি array মানে মডেল সচেতনভাবে "কোনো local source না")।
 */
export function sanitizeAnswerSources(raw: unknown): AnswerSourceId[] | null {
  if (!Array.isArray(raw)) return null;
  const seen = new Set<AnswerSourceId>();
  for (const item of raw) {
    if (isAnswerSourceId(item)) seen.add(item);
  }
  return ANSWER_SOURCE_IDS.filter((id) => seen.has(id));
}

const SOURCE_LABELS: Record<AnswerSourceId, { en: string; bn: string }> = {
  memories: { en: 'Saved memories', bn: 'সেভ করা memory' },
  profile: { en: 'Learned profile', bn: 'শেখা profile' },
  history: { en: 'Past conversations', bn: 'আগের কথোপকথন' },
  projects: { en: 'Your projects', bn: 'তোমার project' },
  web: { en: 'Live web', bn: 'লাইভ ওয়েব' },
};

export function answerSourceLabel(id: AnswerSourceId, lang: 'en' | 'bn'): string {
  return SOURCE_LABELS[id][lang];
}

// ── Generic question signals (linguistic features, not question templates) ──

export interface QuestionSignals {
  /** প্রশ্নটা ব্যবহারকারীর ব্যাপারে জানতে চায় (আমার সম্পর্কে জানো/মনে আছে…) */
  selfKnowledge: boolean;
  /** আগের কথাবার্তা/ঘটনার reference (আগে বলেছিলে, last time…) */
  pastRef: boolean;
  /** ব্যবহারকারীর project-এর reference */
  projectRef: boolean;
  /** বর্তমান/সাম্প্রতিক তথ্যের প্রয়োজন (আজ, weather, latest…) */
  temporalRef: boolean;
}

const FIRST_PERSON_RE = /(?:\b(?:me|my|mine|myself|i)\b|আমার|আমাকে|আমি|\b(?:amar|amake|ami)\b)/i;
const KNOWLEDGE_VERB_RE =
  /(?:\b(?:know|knows|remember|recall|learnt|learned|told|saved|stored)\b|জানো|জানেন|মনে\s*আছে|মনে\s*রেখেছ|বলেছ|বলেছিল|শিখেছ|সেভ|\bjan[oa]\b|\bmone\b|\bsikh[teo]?\b|\bbolech[ia]l[oa]\b|\bbolech[oa]\b)/i;
const PAST_REF_RE =
  /(?:\b(?:before|earlier|previously|last\s+time|you\s+(?:said|told|mentioned)|we\s+(?:discussed|talked|spoke)|did\s+we\s+(?:discuss|talk|speak)|have\s+i\s+(?:told|said|mentioned)|did\s+i\s+(?:tell|say|mention))\b|আগে|পূর্বে|গতবার|তুমি\s*বলেছিলে|আপনি\s*বলেছিলেন|আলোচনা\s*করেছিলাম|\b(?:age|gotobar|tumi\s+bolechile|apni\s+bolechilen)\b)/i;
const PROJECT_REF_RE = /(?:\bmy\s+projects?\b|\bthe\s+project\b|প্রজেক্ট|\bamar\s+project\b)/i;
const TEMPORAL_REF_RE =
  /(?:\b(?:today|tonight|currently|latest|recent|weather|news|price|score)\b|আজ|এখন|বর্তমান|সাম্প্রতিক|আবহাওয়া|খবর|\b(?:ajke|ekhon|bortoman|abohawa|khobor)\b)/i;

export function detectQuestionSignals(text: string): QuestionSignals {
  const trimmed = text.trim();
  return {
    // "tell me a poem" নয় — first-person-এর সাথে knowing/remembering verb থাকলেই
    selfKnowledge: FIRST_PERSON_RE.test(trimmed) && KNOWLEDGE_VERB_RE.test(trimmed),
    pastRef: PAST_REF_RE.test(trimmed),
    projectRef: PROJECT_REF_RE.test(trimmed),
    temporalRef: TEMPORAL_REF_RE.test(trimmed),
  };
}

/** Analyzer না পেলে signals থেকে fallback পরিকল্পনা (generic, template নয়)। */
export function fallbackAnswerSourcePlan(text: string): AnswerSourceId[] {
  const signals = detectQuestionSignals(text);
  const plan: AnswerSourceId[] = [];
  if (signals.selfKnowledge) plan.push('memories', 'profile');
  if (signals.pastRef) {
    if (!plan.includes('history')) plan.push('history');
    if (signals.selfKnowledge && !plan.includes('memories')) plan.push('memories');
  }
  if (signals.projectRef) plan.push('projects');
  if (signals.temporalRef) plan.push('web');
  return ANSWER_SOURCE_IDS.filter((id) => plan.includes(id));
}

// ── Content scoring (lexical overlap — কোন item প্রাসঙ্গিক সেটা content বলে) ──

const STOPWORDS = new Set([
  // EN
  'what',
  'when',
  'where',
  'which',
  'about',
  'tell',
  'show',
  'give',
  'please',
  'does',
  'there',
  'the',
  'and',
  'for',
  'you',
  'your',
  'was',
  'were',
  'have',
  'has',
  'had',
  'our',
  'can',
  'could',
  'should',
  'would',
  'know',
  'knows',
  'remember',
  'remembers',
  'said',
  'say',
  'says',
  'told',
  'talk',
  'talked',
  'discuss',
  'discussed',
  'mention',
  'mentioned',
  'me',
  'my',
  'mine',
  'myself',
  'been',
  'did',
  'long',
  'ago',
  'earlier',
  'before',
  'previous',
  'previously',
  'last',
  'time',
  'thing',
  'things',
  'anything',
  'everything',
  'something',
  // BN
  'কি',
  'কী',
  'আমার',
  'আমাকে',
  'আমি',
  'তুমি',
  'আপনি',
  'তোমার',
  'আপনার',
  'বলো',
  'বলুন',
  'বলেছিলে',
  'বলেছিলাম',
  'আগে',
  'পূর্বে',
  'গতবার',
  'সম্পর্কে',
  'জানো',
  'জানেন',
  'মনে',
  'আছে',
  'কিছু',
  'সব',
  'কখন',
  'কোথায়',
  'কবে',
  'কিভাবে',
  'কেন',
  'এবং',
  'না',
  'হয়',
  'হয়েছে',
  // Banglish
  'amar',
  'amake',
  'ami',
  'tumi',
  'apni',
  'tomar',
  'apnar',
  'bolo',
  'bolen',
  'age',
  'gotobar',
  'somporke',
  'jano',
  'janen',
  'mone',
  'ache',
  'ki',
  'kobe',
  'kothay',
  'kivabe',
  'keno',
  'ebong',
  'hoy',
]);

/** প্রশ্ন থেকে content term তোলে (stopword ছাড়া) — scoring-এর ভিত্তি। */
export function questionTerms(text: string): string[] {
  const tokens = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const token of tokens) {
    if (token.length < 3 || STOPWORDS.has(token) || seen.has(token)) continue;
    seen.add(token);
    terms.push(token);
    if (terms.length >= 12) break;
  }
  return terms;
}

function scoreText(terms: string[], text: string): number {
  if (terms.length === 0 || !text) return 0;
  const haystack = text.toLowerCase();
  let score = 0;
  for (const term of terms) {
    if (haystack.includes(term)) score += 1;
  }
  return score;
}

function snippetAround(text: string, terms: string[], maxChars: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  const lower = clean.toLowerCase();
  let idx = -1;
  for (const term of terms) {
    const at = lower.indexOf(term);
    if (at >= 0 && (idx < 0 || at < idx)) idx = at;
  }
  if (idx < 0) return `${clean.slice(0, maxChars)}…`;
  const start = Math.max(0, idx - 80);
  const slice = clean.slice(start, start + maxChars);
  return `${start > 0 ? '…' : ''}${slice}${start + maxChars < clean.length ? '…' : ''}`;
}

// ── Source collectors ────────────────────────────────────────────────────────

export interface AnswerSourceContext {
  question: string;
  /** শেখা routing recipe থেকে আসা extra search terms (teacher-এর keyword/synonym) */
  extraTerms?: string[];
  memories: SavedMemory[];
  profile: UserMemoryProfile | null;
  sessions: Array<{
    id: string;
    title?: string;
    messages: Array<{ role: string; content: string; timestamp?: number }>;
  }>;
  currentSessionId?: string | null;
  projects: Array<{
    id: string;
    name: string;
    description?: string;
    language?: string;
    repoUrl?: string;
  }>;
}

export interface CollectedSourceInfo {
  source: AnswerSourceId;
  items: string[];
}

const MEMORIES_SCORED_MAX = 8;
const MEMORIES_WHOLESALE_MAX = 40;
import { isBanglaAppLanguage } from '../utils/appLanguage';
const HISTORY_MAX = 6;
const PROJECTS_MAX = 3;

function profileFacts(profile: UserMemoryProfile | null): string[] {
  if (!profile) return [];
  const facts: string[] = [];
  if (isBanglaAppLanguage(profile.preferredLanguage)) facts.push('পছন্দের ভাষা: বাংলা');
  else if (profile.preferredLanguage === 'banglish')
    facts.push('Preferred language: Banglish (Bengali + English)');
  if (profile.preferredResponseStyle) {
    facts.push(
      `উত্তরের স্টাইল: ${profile.preferredResponseStyle === 'concise' ? 'সংক্ষিপ্ত' : 'বিস্তারিত'}`
    );
  }
  if (profile.recentTopics.length > 0) {
    facts.push(`সাম্প্রতিক বিষয়: ${profile.recentTopics.join(', ')}`);
  }
  return facts;
}

function collectMemories(
  terms: string[],
  memories: SavedMemory[],
  selfKnowledge: boolean
): string[] {
  const confirmed = memories
    .filter((m) => m.status === 'confirmed' && m.content.trim().length > 0)
    .map((m) => ({ text: m.content.replace(/\s+/g, ' ').trim(), source: m.source, score: 0 }));
  for (const item of confirmed) item.score = scoreText(terms, item.text);
  const scored = confirmed
    .filter((i) => i.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, MEMORIES_SCORED_MAX);
  // প্রশ্নটা collection-এর ব্যাপারেই (term match নেই) — তখন তালিকাই উত্তর
  const picked =
    scored.length > 0 ? scored : selfKnowledge ? confirmed.slice(0, MEMORIES_WHOLESALE_MAX) : [];
  return picked.map((i) => `- ${i.text} (from ${memorySourceFor(i.source).label})`);
}

function collectProfile(
  terms: string[],
  profile: UserMemoryProfile | null,
  selfKnowledge: boolean
): string[] {
  const facts = profileFacts(profile);
  if (facts.length === 0) return [];
  if (selfKnowledge || facts.some((f) => scoreText(terms, f) > 0)) {
    return facts.map((f) => `- ${f}`);
  }
  return [];
}

function collectHistory(
  terms: string[],
  sessions: AnswerSourceContext['sessions'],
  currentSessionId?: string | null
): string[] {
  if (terms.length === 0) return [];
  interface Hit {
    score: number;
    timestamp: number;
    line: string;
  }
  const hits: Hit[] = [];
  for (const session of sessions) {
    if (currentSessionId && session.id === currentSessionId) continue;
    for (const msg of session.messages) {
      if (msg.role !== 'user' && msg.role !== 'assistant') continue;
      const score = scoreText(terms, msg.content);
      if (score === 0) continue;
      const who = msg.role === 'user' ? 'User' : 'Assistant';
      const when =
        typeof msg.timestamp === 'number' && msg.timestamp > 0
          ? new Date(msg.timestamp).toLocaleDateString()
          : '';
      const where = [session.title && `"${session.title}"`, who, when].filter(Boolean).join(' · ');
      hits.push({
        score,
        timestamp: msg.timestamp ?? 0,
        line: `[${where}] ${snippetAround(msg.content, terms, 220)}`,
      });
    }
  }
  return hits
    .sort((a, b) => b.score - a.score || b.timestamp - a.timestamp)
    .slice(0, HISTORY_MAX)
    .map((h) => `- ${h.line}`);
}

function collectProjects(terms: string[], projects: AnswerSourceContext['projects']): string[] {
  return projects
    .map((p) => ({
      text: `${p.name} ${p.description ?? ''} ${p.language ?? ''} ${p.repoUrl ?? ''}`,
      project: p,
      score: 0,
    }))
    .map((entry) => ({ ...entry, score: scoreText(terms, entry.text) }))
    .filter((e) => e.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, PROJECTS_MAX)
    .map((e) => {
      const p = e.project;
      const bits = [p.name, p.description?.trim(), p.language, p.repoUrl]
        .filter(Boolean)
        .join(' · ');
      return `- ${bits.slice(0, 300)}`;
    });
}

/**
 * পরিকল্পনা অনুযায়ী প্রতিটি local source থেকে প্রাসঙ্গিক info collect করে।
 * 'web' client-side collect হয় না — সেটা existing search-grounding pipeline-এর কাজ।
 */
export function executeAnswerSourcePlan(
  plan: readonly AnswerSourceId[] | undefined,
  ctx: AnswerSourceContext
): CollectedSourceInfo[] {
  const signals = detectQuestionSignals(ctx.question);
  const terms = [
    ...new Set([
      ...questionTerms(ctx.question),
      ...(ctx.extraTerms ?? [])
        .map((term) => term.toLowerCase())
        .filter((term) => term.length >= 2),
    ]),
  ].slice(0, 16);
  const collected: CollectedSourceInfo[] = [];

  for (const source of plan ?? []) {
    let items: string[];
    if (source === 'memories') items = collectMemories(terms, ctx.memories, signals.selfKnowledge);
    else if (source === 'profile')
      items = collectProfile(terms, ctx.profile, signals.selfKnowledge);
    else if (source === 'history')
      items = collectHistory(terms, ctx.sessions, ctx.currentSessionId);
    else if (source === 'projects') items = collectProjects(terms, ctx.projects);
    else continue; // web — pipeline-এর দায়িত্ব
    if (items.length > 0) collected.push({ source, items });
  }
  return collected;
}

/** Model-এর জন্য collected info block (groundingContext-এ যোগ হয়)। */
export function buildCollectedGrounding(collected: CollectedSourceInfo[]): string | undefined {
  if (collected.length === 0) return undefined;
  const lines = [
    "[INFORMATION COLLECTED FROM THE USER'S OWN DATA FOR THIS QUESTION]",
    'Use what is relevant to answer; ignore the rest. Never invent beyond it — ' +
      'if the answer is not in here, say what you could and could not find.',
  ];
  for (const entry of collected) {
    lines.push(`\n[Source: ${answerSourceLabel(entry.source, 'en')}]`);
    lines.push(...entry.items);
  }
  return lines.join('\n');
}

const PRESENT_MAX_PER_SOURCE = 20;

/**
 * Gateway ব্যর্থ হলে (কোনো token আসার আগে) collected info-ই local উত্তর হিসেবে
 * উপস্থাপন — generic presenter, source অনুযায়ী সাজানো, সৎভাবে।
 */
export function presentCollectedLocally(
  collected: CollectedSourceInfo[],
  lang: 'en' | 'bn'
): string {
  const bn = isBanglaAppLanguage(lang);
  const lines: string[] = [
    bn
      ? 'তোমার প্রশ্নের উত্তর হিসেবে আমি তোমার নিজের ডাটা থেকে যা পেয়েছি:'
      : 'Here is what I found in your own data for your question:',
  ];
  for (const entry of collected) {
    lines.push(`\n${answerSourceLabel(entry.source, lang)}:`);
    const shown = entry.items.slice(0, PRESENT_MAX_PER_SOURCE);
    lines.push(...shown);
    if (entry.items.length > shown.length) {
      lines.push(
        bn
          ? `…আরো ${entry.items.length - shown.length}টি — AI Memory / সংশ্লিষ্ট ট্যাবে সব দেখতে পারো।`
          : `…plus ${entry.items.length - shown.length} more — see the AI Memory tab for the full list.`
      );
    }
  }
  return lines.join('\n');
}
