import type { UsageRecord, UsageSink } from './usageLedger';
import { isSupabaseAdminConfigured, supabaseRestRequest } from './supabaseRest';

/** Exact PostgREST row contract for `public.completion_usage`. */
export interface CompletionUsageRow {
  request_id: string;
  attempt_index: number;
  attempt_kind: string;
  user_id: string | null;
  conversation_id: string | null;
  tier: string | null;
  requested_brand: string;
  served_engine: string;
  prompt_tokens: number | null;
  candidate_tokens: number | null;
  thought_tokens: number | null;
  first_token_ms: number | null;
  total_ms: number | null;
  outcome: string;
}

export function toCompletionUsageRow(record: UsageRecord): CompletionUsageRow {
  return {
    request_id: record.requestId,
    attempt_index: record.attemptIndex,
    attempt_kind: record.attemptKind,
    user_id: record.userId,
    conversation_id: record.conversationId,
    tier: record.tier,
    requested_brand: record.requestedBrand,
    served_engine: record.servedEngine,
    prompt_tokens: record.promptTokens,
    candidate_tokens: record.candidateTokens,
    thought_tokens: record.thoughtTokens,
    first_token_ms: record.firstTokenMs,
    total_ms: record.totalMs,
    outcome: record.outcome,
  };
}

export interface SupabaseUsageSinkOptions {
  /** Test seam; production uses the service-role credential resolver. */
  isConfigured?: () => boolean;
  /** Test seam; production inserts one row through the shared PostgREST helper. */
  insertRow?: (row: CompletionUsageRow) => Promise<unknown>;
}

/**
 * Supabase service-role adapter. No sink is installed when Supabase is not configured;
 * if credentials disappear after construction, insert rejects so recordUsage logs a
 * measurable write failure instead of claiming a successful no-op.
 */
export function createSupabaseUsageSink(options: SupabaseUsageSinkOptions = {}): UsageSink | null {
  const isConfigured = options.isConfigured ?? isSupabaseAdminConfigured;
  if (!isConfigured()) return null;

  const insertRow =
    options.insertRow ??
    (async (row: CompletionUsageRow) =>
      supabaseRestRequest('completion_usage', 'POST', [row], 'return=minimal'));

  return {
    async insert(record) {
      if (!isConfigured()) {
        throw new Error('Supabase service-role credentials are no longer configured.');
      }
      await insertRow(toCompletionUsageRow(record));
    },
  };
}
