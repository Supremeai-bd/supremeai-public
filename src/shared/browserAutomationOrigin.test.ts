// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { normalizeBrowserAutomationOrigin } from './browserAutomationOrigin';

describe('browser automation origin', () => {
  it('upgrades remote HTTP before a bearer is sent and strips trailing slashes', () => {
    expect(normalizeBrowserAutomationOrigin(' http://supremeai-api-ulw0.onrender.com/ ')).toBe(
      'https://supremeai-api-ulw0.onrender.com'
    );
    expect(normalizeBrowserAutomationOrigin('https://core.example.test/')).toBe(
      'https://core.example.test'
    );
  });

  it('preserves explicit loopback HTTP for local development', () => {
    expect(normalizeBrowserAutomationOrigin('http://localhost:8787/')).toBe(
      'http://localhost:8787'
    );
    expect(normalizeBrowserAutomationOrigin('http://127.0.0.1:8787')).toBe('http://127.0.0.1:8787');
  });

  it('rejects invalid or credential-bearing origins', () => {
    for (const raw of [
      '',
      'not a URL',
      'ftp://core.example.test',
      'https://user:pass@core.example.test',
      'https://core.example.test/?token=x',
    ]) {
      expect(normalizeBrowserAutomationOrigin(raw)).toBe('');
    }
  });
});
