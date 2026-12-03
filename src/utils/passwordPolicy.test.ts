import { describe, expect, it } from 'vitest';
import { MIN_SIGNUP_PASSWORD_LENGTH, validateSignupPassword } from './passwordPolicy';

describe('validateSignupPassword (#424)', () => {
  it('rejects 8-character passwords and missing character classes', () => {
    expect(MIN_SIGNUP_PASSWORD_LENGTH).toBe(12);

    const shortCommon = validateSignupPassword('Abcdef1!');
    expect(shortCommon.valid).toBe(false);
    expect(shortCommon.missing).toContain('length');

    const noSymbolOrUpper = validateSignupPassword('abcdefghij12');
    expect(noSymbolOrUpper.valid).toBe(false);
    expect(noSymbolOrUpper.missing).toEqual(['uppercase', 'symbol']);
  });

  it('accepts 12+ character passwords containing lowercase, uppercase, digit, and symbol', () => {
    const strong = validateSignupPassword('Str0ng!Pass#2026');
    expect(strong).toEqual({ valid: true, missing: [] });
  });
});
