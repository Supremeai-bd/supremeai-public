import type { GeminiStreamChunkLike } from './promptBuilder';
import { buildUsageRecord, createUsageRequestId, recordUsage } from '../usageLedger';
import type { UsageSink, UsageTokenCounts } from '../usageLedger';

export { buildUsageRecord, createUsageRequestId, recordUsage };
export type { UsageSink, UsageTokenCounts };

/**
 * Preserve provider counters exactly for the durable ledger: absent is `undefined` → SQL NULL,
 * while an explicit provider-reported zero remains a measured zero.
 */
export function extractGeminiUsageForLedger(metadata: unknown): UsageTokenCounts | null {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null;
  const counts = metadata as Record<string, unknown>;
  return {
    ...(typeof counts.promptTokenCount === 'number'
      ? { promptTokens: counts.promptTokenCount }
      : {}),
    ...(typeof counts.candidatesTokenCount === 'number'
      ? { candidateTokens: counts.candidatesTokenCount }
      : {}),
    ...(typeof counts.totalTokenCount === 'number' ? { totalTokens: counts.totalTokenCount } : {}),
    ...(typeof counts.thoughtsTokenCount === 'number'
      ? { thoughtTokens: counts.thoughtsTokenCount }
      : {}),
  };
}

export function collectGroundingSourcesAndUsage(
  chunk: GeminiStreamChunkLike | null | undefined,
  sourcesMap: Map<string, { title: string; uri: string }>,
  latestUsage: {
    promptTokens: number;
    candidateTokens: number;
    totalTokens: number;
    thoughtTokens?: number;
  } | null
): {
  promptTokens: number;
  candidateTokens: number;
  totalTokens: number;
  thoughtTokens?: number;
} | null {
  const groundingChunks = chunk?.candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (Array.isArray(groundingChunks)) {
    for (const gc of groundingChunks) {
      const uri = String(gc?.web?.uri || '').trim();
      if (!uri || !/^https?:\/\//i.test(uri)) continue;
      const title = String(gc?.web?.title || '').trim() || new URL(uri).hostname;
      if (!sourcesMap.has(uri)) {
        sourcesMap.set(uri, { title, uri });
      }
    }
  }
  const usage = chunk?.usageMetadata;
  if (usage && typeof usage === 'object') {
    return {
      promptTokens: Number(usage.promptTokenCount || 0),
      candidateTokens: Number(usage.candidatesTokenCount || 0),
      totalTokens: Number(usage.totalTokenCount || 0),
      ...(typeof usage.thoughtsTokenCount === 'number' && usage.thoughtsTokenCount > 0
        ? { thoughtTokens: usage.thoughtsTokenCount }
        : {}),
    };
  }
  return latestUsage;
}
