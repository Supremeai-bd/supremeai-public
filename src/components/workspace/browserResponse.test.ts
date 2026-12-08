import { describe, expect, it } from 'vitest';
import { classifyBrowserResponse } from './WorkspaceBrowserTab';

describe('browser response diagnostics', () => {
  it('recognizes a verification challenge without calling every error a bot block', () => {
    expect(
      classifyBrowserResponse(
        429,
        'https://google.com/',
        'Our systems have detected unusual traffic'
      )
    ).toBe('challenge');
    expect(
      classifyBrowserResponse(200, 'https://example.com/cdn-cgi/challenge-platform/a', '')
    ).toBe('challenge');
    expect(classifyBrowserResponse(429, 'https://example.com/', 'Too many requests')).toBe(
      'rate-limited'
    );
    expect(classifyBrowserResponse(403, 'https://example.com/', 'Sign in required')).toBe(
      'forbidden'
    );
    expect(classifyBrowserResponse(400, 'https://example.com/', 'Bad request')).toBe('bad-request');
    expect(
      classifyBrowserResponse(200, 'https://example.com/', 'Sorry, something went wrong')
    ).toBeNull();
    expect(classifyBrowserResponse(200, 'https://example.com/', '<h1>Hello</h1>')).toBeNull();
  });
});
