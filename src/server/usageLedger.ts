import { randomUUID } from 'node:crypto';

/**
 * বাংলা মন্তব্য: **Usage ledger — Phase 0 → 1 plan-এর Step 1।**
 *
 * এই মডিউলটি provider-এর raw metadata থেকে একটি নিরাপদ, serializable row বানায়।
 * persistence আলাদা `UsageSink`-এ ইনজেক্ট হয়, তাই DB অনুপস্থিত/ব্যর্থ হলেও chat answer
 * আটকায় না এবং unit test-এ live database লাগে না।
 *
 * ডেটা-অখণ্ডতার নিয়ম:
 *  - কোনো token/duration অজানা বা অবৈধ হলে `null`, কখনো `0` নয় (0 একটি মাপা মান)।
 *  - requested brand ও served engine আলাদা থাকে; client-এর label-কে engine বলা হয় না।
 *  - ব্যর্থ inference-ও `error:<class>` outcome-এ লেখা যায়।
 *  - user id কেবল verified server identity থেকে আসে; client body-র user id বিশ্বাস করা হয় না।
 */

export interface UsageRecord {
  /** Server-generated correlation id shared by every provider attempt in one user request. */
  requestId: string;
  /** 1-based provider-attempt sequence within requestId. */
  attemptIndex: number;
  /** Stable operational lane: completion, vision_candidate, moa_critic, webhook_relay. */
  attemptKind: string;
  /** Verified user id; anonymous/অজানা হলে null. */
  userId: string | null;
  /** Client conversation/session reference; untrusted হলে size-limited, unknown হলে null. */
  conversationId: string | null;
  /** Effective access tier; unknown হলে null. */
  tier: string | null;
  /** UI-তে যে brand চাওয়া হয়েছিল। */
  requestedBrand: string;
  /** আসলে যে engine উত্তর দিয়েছে। */
  servedEngine: string;
  promptTokens: number | null;
  candidateTokens: number | null;
  thoughtTokens: number | null;
  firstTokenMs: number | null;
  totalMs: number | null;
  /** 'ok' অথবা 'error:<class>'। */
  outcome: string;
}

export interface UsageSink {
  insert(record: UsageRecord): Promise<void> | void;
}

export interface UsageTokenCounts {
  promptTokens?: number;
  candidateTokens?: number;
  totalTokens?: number;
  thoughtTokens?: number;
}

export interface BuildUsageRecordInput {
  requestId?: string;
  attemptIndex?: number;
  attemptKind?: string;
  userId?: string | null;
  conversationId?: string | null;
  tier?: string | null;
  requestedBrand: string;
  servedEngine: string;
  usage?: UsageTokenCounts | null;
  firstTokenMs?: number | null;
  totalMs?: number | null;
  outcome?: string;
}

/** অজানা = null। 0 কখনোই "মাপা হয়নি"-এর প্রতিনিধি নয়। */
function numOrNull(value: unknown): number | null {
  if (typeof value !== 'number') return null;
  if (!Number.isFinite(value) || value < 0) return null;
  return value;
}

function shortTextOrNull(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || text.length > maxLength) return null;
  return text;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function createUsageRequestId(value?: unknown): string {
  const candidate = shortTextOrNull(value, 36);
  return candidate && UUID_PATTERN.test(candidate) ? candidate : randomUUID();
}

function positiveIntegerOrDefault(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

export function buildUsageRecord(input: BuildUsageRecordInput): UsageRecord {
  const usage = input.usage ?? null;
  return {
    requestId: createUsageRequestId(input.requestId),
    attemptIndex: positiveIntegerOrDefault(input.attemptIndex, 1),
    attemptKind: shortTextOrNull(input.attemptKind, 64) || 'completion',
    userId: shortTextOrNull(input.userId, 256),
    conversationId: shortTextOrNull(input.conversationId, 256),
    tier: shortTextOrNull(input.tier, 32),
    requestedBrand: String(input.requestedBrand || 'unknown'),
    servedEngine: String(input.servedEngine || 'unknown'),
    promptTokens: numOrNull(usage?.promptTokens),
    candidateTokens: numOrNull(usage?.candidateTokens),
    thoughtTokens: numOrNull(usage?.thoughtTokens),
    firstTokenMs: numOrNull(input.firstTokenMs),
    totalMs: numOrNull(input.totalMs),
    outcome: String(input.outcome || 'ok').slice(0, 80),
  };
}

export interface RecordUsageOptions {
  /** sink ব্যর্থ হলে এখানেই জানানো হয় — কেউ চুপচাপ হারায় না। */
  onSinkError?: (err: unknown, record: UsageRecord) => void;
}

/**
 * Fire-and-forget লেখার জন্য ব্যবহৃত boundary: sink বা error callback—কোনোটিই throw করে
 * chat request ভাঙতে পারে না। Caller `void recordUsage(...)` দিয়ে উত্তর দ্রুত শেষ করতে পারে।
 */
export async function recordUsage(
  sink: UsageSink | null | undefined,
  record: UsageRecord,
  options: RecordUsageOptions = {}
): Promise<{ written: boolean; error?: unknown }> {
  if (!sink) return { written: false };
  try {
    await sink.insert(record);
    return { written: true };
  } catch (err) {
    try {
      options.onSinkError?.(err, record);
    } catch {
      // বাংলা মন্তব্য: logging callback-ও bookkeeping; এটি কখনো user response নষ্ট করবে না।
    }
    return { written: false, error: err };
  }
}

/**
 * টোকেন থেকে আনুমানিক খরচ — শুধু *দাম জানা থাকলে*। `src/evals/budget/costModel.ts`-এর
 * verified-price নিয়ম অনুসরণ করে; Step 2-তে vendor rate card যাচাই না হওয়া পর্যন্ত null।
 */
export interface KnownPrice {
  inputPer1M: number;
  outputPer1M: number;
  verified: boolean;
  source: string;
}

export function estimateCostUsd(
  record: UsageRecord,
  price: KnownPrice | null | undefined
): number | null {
  if (!price) return null;
  const known = price.verified || /\b(invoice|bill|contract|rate card)\b/i.test(price.source);
  if (!known) return null;
  if (record.promptTokens === null || record.candidateTokens === null) return null;
  return (
    (record.promptTokens / 1_000_000) * price.inputPer1M +
    (record.candidateTokens / 1_000_000) * price.outputPer1M
  );
}
