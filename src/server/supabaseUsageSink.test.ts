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
      requestId: '11111111-1111-4111-8111-111111111111',
      attemptIndex: 2,
      attemptKind: 'vision_candidate',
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
      request_id: '11111111-1111-4111-8111-111111111111',
      attempt_index: 2,
      attempt_kind: 'vision_candidate',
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

  it('posts the mapped row using the default PostgREST request contract', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://ledger-test.supabase.co/');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(null, { status: 201 })
    );
    vi.stubGlobal('fetch', fetchMock);

    try {
      const sink = createSupabaseUsageSink();
      expect(sink).not.toBeNull();
      const requestId = '11111111-1111-4111-8111-111111111111';
      const record = buildUsageRecord({
        requestId,
        attemptIndex: 2,
        attemptKind: 'vision_candidate',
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

      expect(fetchMock).toHaveBeenCalledOnce();
      const [url, init] = fetchMock.mock.calls[0] ?? [];
      expect(String(url)).toBe('https://ledger-test.supabase.co/rest/v1/completion_usage');
      expect(init?.method).toBe('POST');
      const headers = new Headers(init?.headers);
      expect(headers.get('apikey')).toBe('test-service-role-key');
      expect(headers.get('authorization')).toBe('Bearer test-service-role-key');
      expect(headers.get('content-type')).toBe('application/json');
      expect(headers.get('prefer')).toBe('return=minimal');
      expect(JSON.parse(String(init?.body))).toEqual([
        {
          request_id: requestId,
          attempt_index: 2,
          attempt_kind: 'vision_candidate',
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
        },
      ]);
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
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
