import { safeStorage } from '../utils/safeStorage';
import {
  detectQuestionSignals,
  questionTerms,
  sanitizeAnswerSources,
  type AnswerSourceId,
  type QuestionSignals,
} from './answerSources';

/**
 * বাংলা মন্তব্য: Tiny AI-এর শেখা routing memory — self-learning loop:
 * ১) local brain প্রশ্ন analyze করে নিজে না জানলে (local collection খালি),
 * ২) বড় AI-কে (SupremeAI gateway) সরাসরি উত্তর + "কীভাবে collect করল" দুটোই চাওয়া হয়,
 * ৩) direct answer user-কে, collection recipe টা **unverified** memory হিসেবে save,
 * ৪) একই ধরনের প্রশ্নে recipe প্রয়োগ করে successful হলে (2 বার) **verified** —
 *    তখন থেকে Tiny AI নিজেই একইভাবে source ঠিক করে collect করতে পারে।
 */

export type RoutingRecipeStatus = 'unverified' | 'verified';

export interface RoutingMemoryEntry {
  id: string;
  signature: string;
  terms: string[];
  signals: QuestionSignals;
  sources: AnswerSourceId[];
  strategy: string;
  confidence: number;
  status: RoutingRecipeStatus;
  uses: number;
  successes: number;
  exampleQuestion: string;
  createdAt: number;
  updatedAt: number;
}

export interface ParsedSourceRecipe {
  sources: AnswerSourceId[];
  strategy: string;
  terms: string[];
  confidence: number;
}

const STORAGE_KEY = 'supremeai_routing_memory_v1';
const MAX_ENTRIES = 200;
const VERIFIED_AT_SUCCESSES = 2;
const MATCH_THRESHOLD = 45;

export function routingSignature(question: string): string {
  const terms = [...questionTerms(question)].sort().join(',');
  const s = detectQuestionSignals(question);
  const flags = [
    s.selfKnowledge ? 1 : 0,
    s.pastRef ? 1 : 0,
    s.projectRef ? 1 : 0,
    s.temporalRef ? 1 : 0,
  ].join('');
  return `${terms}|${flags}`;
}

function isValidEntry(value: unknown): value is RoutingMemoryEntry {
  if (!value || typeof value !== 'object') return false;
  const e = value as Partial<RoutingMemoryEntry>;
  return (
    typeof e.id === 'string' &&
    typeof e.signature === 'string' &&
    Array.isArray(e.terms) &&
    Array.isArray(e.sources) &&
    typeof e.createdAt === 'number'
  );
}

export function loadRoutingMemory(): RoutingMemoryEntry[] {
  try {
    const raw = safeStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidEntry);
  } catch {
    return [];
  }
}

function saveRoutingMemory(entries: RoutingMemoryEntry[]): void {
  try {
    safeStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Ignore quota issues — routing memory is an enhancement, never a blocker.
  }
}

export function clearRoutingMemory(): void {
  try {
    safeStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage issues.
  }
}

/** প্রশ্নের সঙ্গে মেলা সেরা শেখা recipe (exact signature সবচেয়ে শক্তিশালী)। */
export function findRoutingRecipe(question: string): RoutingMemoryEntry | null {
  const entries = loadRoutingMemory();
  if (entries.length === 0) return null;
  const signature = routingSignature(question);
  const qTerms = new Set(questionTerms(question));
  const qSignals = detectQuestionSignals(question);

  let best: RoutingMemoryEntry | null = null;
  let bestScore = -1;
  for (const entry of entries) {
    let score: number;
    if (entry.signature === signature) {
      score = 100;
    } else {
      const eTerms = new Set(entry.terms);
      const union = new Set([...qTerms, ...eTerms]);
      const overlap = [...qTerms].filter((t) => eTerms.has(t)).length;
      const jaccard = union.size > 0 ? overlap / union.size : 0;
      const signalKeys: Array<keyof QuestionSignals> = [
        'selfKnowledge',
        'pastRef',
        'projectRef',
        'temporalRef',
      ];
      const signalMatch =
        signalKeys.filter((k) => entry.signals?.[k] === qSignals[k]).length / signalKeys.length;
      score = jaccard * 60 + signalMatch * 40 + (entry.status === 'verified' ? 5 : 0);
    }
    if (score > bestScore) {
      bestScore = score;
      best = entry;
    }
  }
  return bestScore >= MATCH_THRESHOLD ? best : null;
}

/**
 * Teacher-এর recipe save করে (unverified)। একই signature থাকলে merge:
 * sources union, terms union, confidence-এ ভালোটা, uses/successes অক্ষুণ্ণ।
 */
export function recordRoutingRecipe(input: {
  question: string;
  sources: AnswerSourceId[];
  strategy: string;
  terms?: string[];
  confidence?: number;
}): RoutingMemoryEntry {
  const signature = routingSignature(input.question);
  const terms = [...new Set([...questionTerms(input.question), ...(input.terms ?? [])])]
    .map((t) => t.toLowerCase())
    .filter((t) => t.length >= 2)
    .slice(0, 12);
  const confidence = Math.min(1, Math.max(0, input.confidence ?? 0.5));
  const entries = loadRoutingMemory();
  const now = Date.now();
  const existing = entries.find((e) => e.signature === signature);

  if (existing) {
    existing.sources = [...new Set([...existing.sources, ...input.sources])];
    existing.terms = [...new Set([...existing.terms, ...terms])].slice(0, 12);
    if (confidence >= existing.confidence && input.strategy.trim()) {
      existing.strategy = input.strategy.trim().slice(0, 500);
      existing.confidence = confidence;
    }
    existing.updatedAt = now;
    saveRoutingMemory(entries);
    return existing;
  }

  const entry: RoutingMemoryEntry = {
    id: `r_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    signature,
    terms,
    signals: detectQuestionSignals(input.question),
    sources: [...new Set(input.sources)],
    strategy: input.strategy.trim().slice(0, 500),
    confidence,
    status: 'unverified',
    uses: 0,
    successes: 0,
    exampleQuestion: input.question.trim().slice(0, 160),
    createdAt: now,
    updatedAt: now,
  };
  entries.push(entry);
  const trimmed =
    entries.length > MAX_ENTRIES
      ? [...entries]
          .sort(
            (a, b) =>
              (b.status === 'verified' ? 1 : 0) - (a.status === 'verified' ? 1 : 0) ||
              b.successes - a.successes ||
              b.updatedAt - a.updatedAt
          )
          .slice(0, MAX_ENTRIES)
      : entries;
  saveRoutingMemory(trimmed);
  return entry;
}

/**
 * Recipe প্রয়োগের ফলাফল রেকর্ড: successful use জমলে (VERIFIED_AT_SUCCESSES বার)
 * unverified → verified — তখন থেকে Tiny AI নিজেই ওই pattern-এ কাজ করে।
 */
export function recordRoutingOutcome(id: string, success: boolean): void {
  const entries = loadRoutingMemory();
  const entry = entries.find((e) => e.id === id);
  if (!entry) return;
  entry.uses += 1;
  if (success) entry.successes += 1;
  if (entry.successes >= VERIFIED_AT_SUCCESSES) entry.status = 'verified';
  entry.updatedAt = Date.now();
  saveRoutingMemory(entries);
}

const RECIPE_FENCE_RE = /```supreme-source-recipe\s*\n?([\s\S]*?)```/;

/**
 * Teacher-এর fenced recipe block parse করে + উত্তর থেকে সরিয়ে দেয়।
 * Block থাকলেই strip হয় (parse ব্যর্থ হলেও garbage user-কে দেখানো হয় না)।
 */
export function extractSourceRecipe(text: string): {
  recipe: ParsedSourceRecipe | null;
  cleanText: string;
} {
  const match = RECIPE_FENCE_RE.exec(text);
  if (!match) return { recipe: null, cleanText: text };
  const cleanText = `${text.slice(0, match.index)}${text.slice(match.index + match[0].length)}`
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd();

  let parsed: unknown;
  try {
    parsed = JSON.parse(match[1].trim());
  } catch {
    return { recipe: null, cleanText };
  }
  if (!parsed || typeof parsed !== 'object') return { recipe: null, cleanText };

  const obj = parsed as Record<string, unknown>;
  const sources = sanitizeAnswerSources(obj.sources);
  if (!sources || sources.length === 0) return { recipe: null, cleanText };

  const terms = Array.isArray(obj.terms)
    ? obj.terms
        .filter((t): t is string => typeof t === 'string')
        .map((t) => t.trim().toLowerCase())
        .filter((t) => t.length >= 2)
        .slice(0, 12)
    : [];
  const confidence =
    typeof obj.confidence === 'number' && Number.isFinite(obj.confidence)
      ? Math.min(1, Math.max(0, obj.confidence))
      : 0.5;

  return {
    recipe: {
      sources,
      strategy: typeof obj.strategy === 'string' ? obj.strategy.trim().slice(0, 500) : '',
      terms,
      confidence,
    },
    cleanText,
  };
}
