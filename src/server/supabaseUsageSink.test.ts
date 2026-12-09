import { describe, expect, it, vi } from 'vitest';
import { buildUsageRecord, recordUsage } from './usageLedger';
import { createSupabaseUsageSink } from './supabaseUsageSink';

describe('Supabase usage sink', () => {
  it('is absent when service-role credentials are not configured', () => {
    expect(createSupabaseUsageSink({ isConfigured: () => false })).toBeNull();
  });

  it('maps the measured record to the completion_usage PostgREST row', async () => {
    const insertRow = vi.fn(async () => undefined);
    const sink = createSupabaseUsageSink({ isConfigured: () => true, insertRow });
    expect(sink).not.toBeNull();

    const record = buildUsageRecord({
      userId: 'user_123',
      conversationId: 'session_456',
      tier: 'Pro',
      requestedBrand: 'supreme-deep',
      servedEngine: 'gemini-2.5-pro',
      usage: { promptTokens: 12, candidateTokens: 7, thoughtTokens: 3 },
      firstTokenMs: 240,
      totalMs: 900,
    });
    await sink!.insert(record);

    expect(insertRow).toHaveBeenCalledWith({
      user_id: 'user_123',
      conversation_id: 'session_456',
      tier: 'Pro',
      requested_brand: 'supreme-deep',
      served_engine: 'gemini-2.5-pro',
      prompt_tokens: 12,
      candidate_tokens: 7,
      thought_tokens: 3,
      first_token_ms: 240,
      total_ms: 900,
      outcome: 'ok',
    });
  });

  it('rejects if configuration disappears so recordUsage can report a drop', async () => {
    let configured = true;
    const sink = createSupabaseUsageSink({ isConfigured: () => configured });
    expect(sink).not.toBeNull();
    configured = false;

    const onSinkError = vi.fn();
    await expect(
      recordUsage(
        sink,
        buildUsageRecord({ requestedBrand: 'supreme-spark', servedEngine: 'gemini-2.5-flash' }),
        {
          onSinkError,
        }
      )
    ).resolves.toMatchObject({ written: false });
    expect(onSinkError).toHaveBeenCalledOnce();
  });
});
