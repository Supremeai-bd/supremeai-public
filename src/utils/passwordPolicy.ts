/**
 * Signup & password-rotation strength policy (#424 / supremeai#1034).
 *
 * Enforces:
 *  - Minimum length: 12 characters
 *  - Required character classes (`lower_upper_digit_symbol`):
 *    at least one lowercase ASCII letter, uppercase ASCII letter, digit, and symbol.
 *
 * Login flows must NOT invoke this validator so legacy accounts can still sign in.
 *
 * Server-side: `signupSchema` (src/server/validation.ts, #668) এখন এই একই
 * function ব্যবহার করে — client ও API একই নিয়মে আটকে, single source of truth।
 */

export const MIN_SIGNUP_PASSWORD_LENGTH = 12;

export interface PasswordValidationResult {
  valid: boolean;
  missing: Array<'length' | 'lowercase' | 'uppercase' | 'digit' | 'symbol'>;
}

export function validateSignupPassword(password: string): PasswordValidationResult {
  const missing: PasswordValidationResult['missing'] = [];

  if (password.length < MIN_SIGNUP_PASSWORD_LENGTH) {
    missing.push('length');
  }
  if (!/[a-z]/.test(password)) {
    missing.push('lowercase');
  }
  if (!/[A-Z]/.test(password)) {
    missing.push('uppercase');
  }
  if (!/[0-9]/.test(password)) {
    missing.push('digit');
  }
  if (!/[^A-Za-z0-9\s]/.test(password)) {
    missing.push('symbol');
  }

  return {
    valid: missing.length === 0,
    missing,
  };
}
