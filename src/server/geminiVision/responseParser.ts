import type { UsageTokenCounts } from './usageLedger';
import type { VisionTokenUsage } from './promptBuilder';

interface OpenAiCompatibleResponse {
  choices?: Array<{ message?: { content?: unknown } }>;
  result?: { response?: unknown };
  response?: unknown;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
}

interface OpenAiCompatibleErrorBody {
  error?: { message?: unknown };
  errors?: Array<{ message?: unknown }>;
  message?: unknown;
  detail?: unknown;
}

export function parseOpenAiCompatibleErrorBody(body: string, fallback: string): string {
  try {
    const parsed: unknown = body ? JSON.parse(body) : null;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const data = parsed as OpenAiCompatibleErrorBody;
      const message =
        data.error?.message || data.errors?.[0]?.message || data.message || data.detail;
      if (typeof message === 'string' && message) return message;
    }
  } catch {
    // Non-JSON error bodies are already useful diagnostics.
  }
  return body || fallback;
}

export function extractSdkErrorMetadata(err: unknown): {
  status?: number;
  retryAfterHeader?: string | null;
  message: string;
} {
  const asRecord = (v: unknown): Record<string, unknown> | undefined =>
    v && typeof v === 'object' ? (v as Record<string, unknown>) : undefined;
  const headerViaGet = (headers: unknown): string | null => {
    const get = asRecord(headers)?.get;
    if (typeof get !== 'function') return null;
    const value: unknown = get.call(headers, 'retry-after');
    return typeof value === 'string' && value ? value : null;
  };
  const errObj = asRecord(err);
  const response = asRecord(errObj?.response);
  const statusCandidate =
    typeof errObj?.status === 'number'
      ? errObj.status
      : typeof errObj?.statusCode === 'number'
        ? errObj.statusCode
        : typeof response?.status === 'number'
          ? response.status
          : undefined;
  let retryAfterHeader: string | null;
  try {
    const indexed = asRecord(response?.headers)?.['retry-after'];
    retryAfterHeader =
      headerViaGet(response?.headers) ||
      headerViaGet(errObj?.headers) ||
      (typeof indexed === 'string' && indexed ? indexed : null);
  } catch {
    retryAfterHeader = null;
  }
  const message = err instanceof Error ? err.message : String(err || 'Unknown provider error');
  return { status: statusCandidate, retryAfterHeader, message };
}

export function parseOpenAiCompatibleResponse(value: unknown): {
  text: string;
  usage?: VisionTokenUsage;
  usageForLedger?: UsageTokenCounts;
} {
  const data =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as OpenAiCompatibleResponse)
      : null;
  const rawText =
    data?.choices?.[0]?.message?.content ?? data?.result?.response ?? data?.response ?? '';
  const text = typeof rawText === 'string' ? rawText : '';
  const rawUsage = data?.usage;
  const usage =
    rawUsage && typeof rawUsage === 'object'
      ? {
          promptTokens: Number(rawUsage.prompt_tokens || 0),
          candidateTokens: Number(rawUsage.completion_tokens || 0),
          totalTokens: Number(rawUsage.total_tokens || 0),
        }
      : undefined;
  const usageForLedger =
    rawUsage && typeof rawUsage === 'object'
      ? {
          ...(typeof rawUsage.prompt_tokens === 'number'
            ? { promptTokens: rawUsage.prompt_tokens }
            : {}),
          ...(typeof rawUsage.completion_tokens === 'number'
            ? { candidateTokens: rawUsage.completion_tokens }
            : {}),
          ...(typeof rawUsage.total_tokens === 'number'
            ? { totalTokens: rawUsage.total_tokens }
            : {}),
        }
      : undefined;
  return { text, usage, usageForLedger };
}
