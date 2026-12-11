// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  extractSdkErrorMetadata,
  parseOpenAiCompatibleErrorBody,
  parseOpenAiCompatibleResponse,
} from './responseParser';

describe('OpenAI-compatible vision response parser', () => {
  it('extracts useful messages from JSON and plain-text provider errors', () => {
    expect(
      parseOpenAiCompatibleErrorBody(
        '{"error":{"message":"rate limited"}}',
        '429 Too Many Requests'
      )
    ).toBe('rate limited');
    expect(parseOpenAiCompatibleErrorBody('provider unavailable', '503 Service Unavailable')).toBe(
      'provider unavailable'
    );
    expect(parseOpenAiCompatibleErrorBody('', '502 Bad Gateway')).toBe('502 Bad Gateway');
  });

  it('extracts text and preserves provider-reported usage for display and the durable ledger', () => {
    expect(
      parseOpenAiCompatibleResponse({
        choices: [{ message: { content: 'A clear image description.' } }],
        usage: { prompt_tokens: 17, completion_tokens: 9, total_tokens: 26 },
      })
    ).toEqual({
      text: 'A clear image description.',
      usage: { promptTokens: 17, candidateTokens: 9, totalTokens: 26 },
      usageForLedger: { promptTokens: 17, candidateTokens: 9, totalTokens: 26 },
    });
  });

  it('supports alternate provider response shapes and keeps absent counters unknown', () => {
    expect(
      parseOpenAiCompatibleResponse({ result: { response: 'Fallback response' }, usage: {} })
    ).toEqual({
      text: 'Fallback response',
      usage: { promptTokens: 0, candidateTokens: 0, totalTokens: 0 },
      usageForLedger: {},
    });
    expect(parseOpenAiCompatibleResponse({ response: 'Direct response' })).toEqual({
      text: 'Direct response',
      usage: undefined,
      usageForLedger: undefined,
    });
  });

  it('returns an empty text for malformed payloads or non-string content', () => {
    expect(parseOpenAiCompatibleResponse(null)).toEqual({
      text: '',
      usage: undefined,
      usageForLedger: undefined,
    });
    expect(parseOpenAiCompatibleResponse([{ response: 'not an object' }]).text).toBe('');
    expect(
      parseOpenAiCompatibleResponse({
        choices: [{ message: { content: [{ type: 'text', text: 'x' }] } }],
      }).text
    ).toBe('');
  });
});

describe('SDK error metadata parser', () => {
  it('extracts status, retry-after, and the error message without depending on an SDK class', () => {
    const error = Object.assign(new Error('rate limited'), {
      status: 429,
      response: { headers: new Headers({ 'retry-after': '12' }) },
    });

    expect(extractSdkErrorMetadata(error)).toEqual({
      status: 429,
      retryAfterHeader: '12',
      message: 'rate limited',
    });
    expect(extractSdkErrorMetadata('provider failure')).toEqual({
      status: undefined,
      retryAfterHeader: null,
      message: 'provider failure',
    });
  });
});
