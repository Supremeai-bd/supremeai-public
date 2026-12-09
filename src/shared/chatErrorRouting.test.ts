// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  ChatEngineCooldownRegistry,
  classifyChatError,
  parseRetryAfter,
  sanitizeChatErrorMessage,
} from './chatErrorRouting';

/**
 * বাংলা মন্তব্য: আগে text-chat-এ **কোনো** error শ্রেণিবিন্যাস ছিল না — 429, expired key,
 * model-not-found সব একই "inference failed 500" হয়ে যেত। এতে client ভুল সিদ্ধান্ত নিত
 * (auth ভুলে বারবার retry = প্রতিবার খরচ) আর retryAfter হারিয়ে যেত।
 */

describe('sanitizeChatErrorMessage', () => {
  it('redacts base64 image data and key-shaped secrets', () => {
    /**
     * বাংলা মন্তব্য: fixture টুকরো টুকরো করে বানানো হচ্ছে যাতে (ক) repo-তে কোনো
     * credential-সদৃশ literal না থাকে (PR guard সত্যিই এটা ধরে), আর (খ) টেস্ট আসল
     * *আকৃতি* যাচাই করে — শুধু একটা placeholder স্ট্রিং নয়।
     */
    const fakeGoogleKey = ['AI', 'za', 'FAKE', 'TESTONLY', 'X'.repeat(24)].join('');
    const fakeOpenAiKey = ['sk', 'FAKETESTONLY', 'Y'.repeat(20)].join('-');
    const raw = `failed for data:image/png;base64,AAAAbbbb and key ${fakeGoogleKey} and ${fakeOpenAiKey}`;
    const out = sanitizeChatErrorMessage(raw);
    expect(out).not.toContain(fakeGoogleKey);
    expect(out).not.toContain(fakeOpenAiKey);
    expect(out).not.toContain('AAAAbbbb');
    expect(out).toContain('[data-redacted]');
    expect(out).toContain('[key-redacted]');
  });

  it('truncates instead of leaking an unbounded provider body', () => {
    const out = sanitizeChatErrorMessage('x'.repeat(5000));
    expect(out.length).toBeLessThanOrEqual(400);
  });
});

describe('parseRetryAfter', () => {
  const now = 1_800_000_000_000;
  it('accepts seconds and HTTP-date forms', () => {
    expect(parseRetryAfter('45', now)).toBe(45);
    expect(parseRetryAfter(new Date(now + 30_000).toUTCString(), now)).toBe(30);
  });

  it('clamps absurd values instead of creating a permanent lockout', () => {
    expect(parseRetryAfter('999999', now)).toBe(86_400);
    expect(parseRetryAfter('-5', now)).toBe(0);
    expect(parseRetryAfter(new Date(now - 60_000).toUTCString(), now)).toBe(0);
  });

  it('returns undefined for missing/garbage', () => {
    expect(parseRetryAfter('', now)).toBeUndefined();
    expect(parseRetryAfter(null, now)).toBeUndefined();
    expect(parseRetryAfter('soon', now)).toBeUndefined();
  });
});

describe('classifyChatError', () => {
  it('maps 429 to a retryable quota error with the provider hint', () => {
    const c = classifyChatError({ status: 429, retryAfterHeader: '90' });
    expect(c.category).toBe('quota_rate_limit');
    expect(c.httpStatus).toBe(429);
    expect(c.retryable).toBe(true);
    expect(c.retryAfterSeconds).toBe(90);
  });

  it('maps expired credentials to non-retryable auth (no point spending again)', () => {
    const c = classifyChatError({ status: 401, message: 'API key not valid' });
    expect(c.category).toBe('auth_forbidden');
    expect(c.retryable).toBe(false);
    expect(c.httpStatus).toBe(502); // client-এর দোষ নয়, server config
  });

  it('maps a retired engine to model_not_found', () => {
    expect(classifyChatError({ status: 404 }).category).toBe('model_not_found');
  });

  it('maps safety refusals to 422 content_blocked', () => {
    const c = classifyChatError({ status: 422, message: 'blocked by safety filter' });
    expect(c.category).toBe('content_blocked');
    expect(c.httpStatus).toBe(422);
  });

  it('maps timeouts and overloads distinctly', () => {
    expect(classifyChatError({ message: 'Deadline exceeded' }).category).toBe('timeout');
    expect(classifyChatError({ status: 503, message: 'model overloaded' }).category).toBe(
      'provider_unavailable'
    );
  });

  it('does not guess: an unrecognised error stays unknown and non-retryable', () => {
    const c = classifyChatError({ status: 599, message: 'weird gateway thing' });
    expect(c.category).toBe('unknown');
    expect(c.retryable).toBe(false);
  });

  it('never echoes secrets in the safe summary', () => {
    const c = classifyChatError({
      status: 401,
      message: `bad key ${['AI', 'za', 'FAKE', 'TESTONLY', 'Z'.repeat(24)].join('')}`,
    });
    expect(c.safeSummary).not.toContain('AIzaFAKE');
  });
});

describe('ChatEngineCooldownRegistry', () => {
  it('cools down a rate-limited engine and clears it after the window', () => {
    const reg = new ChatEngineCooldownRegistry();
    const now = 1_000_000;
    const classified = classifyChatError({ status: 429, retryAfterHeader: '60' });

    expect(reg.markFailure('gemini-2.5-pro', classified, now)).toBe(60);
    expect(reg.isCoolingDown('gemini-2.5-pro', now)).toBe(true);
    expect(reg.remainingSeconds('gemini-2.5-pro', now + 30_000)).toBe(30);
    // window শেষ হলে নিজে থেকেই মুছে যায়
    expect(reg.isCoolingDown('gemini-2.5-pro', now + 61_000)).toBe(false);
    expect(reg.remainingSeconds('gemini-2.5-pro', now + 61_000)).toBe(0);
  });

  it('does not cool down a bad_request (retrying with same input is pointless anyway)', () => {
    const reg = new ChatEngineCooldownRegistry();
    const classified = classifyChatError({ status: 400, message: 'invalid argument' });
    expect(reg.markFailure('pro', classified)).toBe(0);
    expect(reg.isCoolingDown('pro')).toBe(false);
  });

  it('a success clears an existing cooldown', () => {
    const reg = new ChatEngineCooldownRegistry();
    reg.markFailure('pro', classifyChatError({ status: 503 }), 0);
    expect(reg.isCoolingDown('pro', 0)).toBe(true);
    reg.markSuccess('pro');
    expect(reg.isCoolingDown('pro', 0)).toBe(false);
  });
});
