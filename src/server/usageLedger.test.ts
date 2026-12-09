import { describe, it, expect, vi } from 'vitest';
import {
  buildUsageRecord,
  estimateCostUsd,
  recordUsage,
  type UsageRecord,
  type UsageSink,
} from './usageLedger';

const base = {
  requestedBrand: 'supreme-core',
  servedEngine: 'gemini-2.5-pro',
};

describe('buildUsageRecord — unknown is null, never zero', () => {
  it('keeps missing token counts as null rather than 0', () => {
    const record = buildUsageRecord({ ...base, usage: null });
    expect(record.promptTokens).toBeNull();
    expect(record.candidateTokens).toBeNull();
    expect(record.thoughtTokens).toBeNull();
    // 0 would be a measurement; absence is not
    expect(record.promptTokens).not.toBe(0);
  });

  it('records a genuine zero as zero', () => {
    const record = buildUsageRecord({
      ...base,
      usage: { promptTokens: 0, candidateTokens: 0, totalTokens: 0 },
    });
    expect(record.promptTokens).toBe(0);
    expect(record.candidateTokens).toBe(0);
  });

  it('rejects negative and non-finite counts instead of storing them', () => {
    const record = buildUsageRecord({
      ...base,
      usage: { promptTokens: -5, candidateTokens: Number.NaN },
      firstTokenMs: Number.POSITIVE_INFINITY,
    });
    expect(record.promptTokens).toBeNull();
    expect(record.candidateTokens).toBeNull();
    expect(record.firstTokenMs).toBeNull();
  });

  it('preserves provenance: requested brand and served engine are distinct fields', () => {
    const record = buildUsageRecord({
      ...base,
      requestedBrand: 'supreme-deep',
      servedEngine: 'gemini-2.5-pro',
    });
    expect(record.requestedBrand).toBe('supreme-deep');
    expect(record.servedEngine).toBe('gemini-2.5-pro');
  });

  it('correlates multiple provider attempts and enforces 1-based attempt indices', () => {
    const requestId = '11111111-1111-4111-8111-111111111111';
    const first = buildUsageRecord({ ...base, requestId });
    const second = buildUsageRecord({
      ...base,
      requestId,
      attemptIndex: 2,
      attemptKind: 'vision_candidate',
    });

    expect(first.requestId).toBe(requestId);
    expect(first.attemptIndex).toBe(1);
    expect(first.attemptKind).toBe('completion');
    expect(second).toMatchObject({
      requestId,
      attemptIndex: 2,
      attemptKind: 'vision_candidate',
    });
  });

  it('generates a server UUID when no trusted correlation id is supplied', () => {
    const record = buildUsageRecord({ ...base, requestId: 'not-a-uuid', attemptIndex: 0 });
    expect(record.requestId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(record.requestId).not.toBe('not-a-uuid');
    expect(record.attemptIndex).toBe(1);
  });

  it('keeps failed completions, tagged by class', () => {
    const record = buildUsageRecord({ ...base, outcome: 'error:rate_limited' });
    expect(record.outcome).toBe('error:rate_limited');
  });

  it('defaults absent identity, conversation and tier to null rather than invented values', () => {
    expect(buildUsageRecord({ ...base })).toMatchObject({
      userId: null,
      conversationId: null,
      tier: null,
    });
  });

  it('keeps verified identity and tier but rejects oversized client references', () => {
    const record = buildUsageRecord({
      ...base,
      userId: 'user_123',
      conversationId: 'conv_123',
      tier: 'Pro',
    });
    expect(record).toMatchObject({ userId: 'user_123', conversationId: 'conv_123', tier: 'Pro' });
    expect(
      buildUsageRecord({ ...base, conversationId: 'x'.repeat(257) }).conversationId
    ).toBeNull();
  });
});

describe('recordUsage — bookkeeping never breaks the answer', () => {
  it('writes to the sink', async () => {
    const insert = vi.fn();
    const sink: UsageSink = { insert };
    const record = buildUsageRecord({ ...base, usage: { promptTokens: 10 } });
    const result = await recordUsage(sink, record);
    expect(result.written).toBe(true);
    expect(insert).toHaveBeenCalledWith(record);
  });

  it('swallows a sink failure and reports it instead of throwing', async () => {
    const onSinkError = vi.fn();
    const sink: UsageSink = {
      insert: () => {
        throw new Error('db down');
      },
    };
    const record = buildUsageRecord(base);
    await expect(recordUsage(sink, record, { onSinkError })).resolves.toMatchObject({
      written: false,
    });
    expect(onSinkError).toHaveBeenCalledOnce();
  });

  it('does not throw if the error logger itself fails', async () => {
    const sink: UsageSink = { insert: async () => Promise.reject(new Error('db down')) };
    await expect(
      recordUsage(sink, buildUsageRecord(base), {
        onSinkError: () => {
          throw new Error('logger down');
        },
      })
    ).resolves.toMatchObject({ written: false });
  });

  it('does nothing when no sink is configured', async () => {
    await expect(recordUsage(null, buildUsageRecord(base))).resolves.toEqual({ written: false });
    await expect(recordUsage(undefined, buildUsageRecord(base))).resolves.toEqual({
      written: false,
    });
  });
});

describe('estimateCostUsd — unverified price yields null', () => {
  const record: UsageRecord = buildUsageRecord({
    ...base,
    usage: { promptTokens: 1_000_000, candidateTokens: 1_000_000 },
  });

  it('computes from a verified price', () => {
    expect(
      estimateCostUsd(record, { inputPer1M: 0.1, outputPer1M: 0.4, verified: true, source: '' })
    ).toBeCloseTo(0.5, 10);
  });

  it('refuses an unverified price', () => {
    expect(
      estimateCostUsd(record, {
        inputPer1M: 0.1,
        outputPer1M: 0.4,
        verified: false,
        source: 'seed',
      })
    ).toBeNull();
  });

  it('accepts a price backed by an invoice', () => {
    expect(
      estimateCostUsd(record, {
        inputPer1M: 0.1,
        outputPer1M: 0.4,
        verified: false,
        source: 'rate card 2026-Q4',
      })
    ).toBeCloseTo(0.5, 10);
  });

  it('returns null when token counts are unknown', () => {
    const partial = buildUsageRecord({ ...base, usage: { promptTokens: 10 } });
    expect(
      estimateCostUsd(partial, { inputPer1M: 1, outputPer1M: 1, verified: true, source: '' })
    ).toBeNull();
  });
});
