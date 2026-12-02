import { describe, expect, it } from 'vitest';
import {
  mintStepUpToken,
  resolveStepUpSecret,
  verifyStepUpToken,
} from './adminStepUp';

describe('adminStepUp HMAC-SHA256 tokens', () => {
  const secret = resolveStepUpSecret({ ADMIN_STEP_UP_SECRET: 'test-stepup-secret-999' });

  it('mints and verifies a valid actor-bound token', async () => {
    const now = 1_750_000_000_000;
    const minted = await mintStepUpToken({
      actor: 'Admin@SupremeAI.bd',
      method: 'totp',
      secret,
      ttlMs: 120_000,
      nowMs: now,
    });

    expect(minted.token.startsWith('st1.')).toBe(true);
    expect(minted.actor).toBe('admin@supremeai.bd');

    const verified = await verifyStepUpToken(minted.token, {
      secret,
      expectedActor: 'admin@supremeai.bd',
      nowMs: now + 30_000,
    });
    expect(verified.valid).toBe(true);
    expect(verified.payload?.method).toBe('totp');
  });

  it('rejects tampered tokens and wrong secrets', async () => {
    const minted = await mintStepUpToken({
      actor: 'ops@supremeai.bd',
      method: 'passkey',
      secret,
    });
    const parts = minted.token.split('.');
    const altSuffix = parts[2].endsWith('AA') ? 'BB' : 'AA';
    const tampered = `${parts[0]}.${parts[1]}.${parts[2].slice(0, -2)}${altSuffix}`;

    const resTampered = await verifyStepUpToken(tampered, { secret });
    expect(resTampered.valid).toBe(false);
    expect(resTampered.reason).toBe('invalid_signature');

    const resWrongSecret = await verifyStepUpToken(minted.token, {
      secret: resolveStepUpSecret({ ADMIN_STEP_UP_SECRET: 'other-secret-888' }),
    });
    expect(resWrongSecret.valid).toBe(false);
    expect(resWrongSecret.reason).toBe('invalid_signature');
  });

  it('rejects expired tokens and actor mismatches', async () => {
    const now = 1_750_000_000_000;
    const minted = await mintStepUpToken({
      actor: 'alice@supremeai.bd',
      method: 'totp',
      secret,
      ttlMs: 60_000,
      nowMs: now,
    });

    const expired = await verifyStepUpToken(minted.token, {
      secret,
      expectedActor: 'alice@supremeai.bd',
      nowMs: now + 61_000,
    });
    expect(expired.valid).toBe(false);
    expect(expired.reason).toBe('expired');

    const wrongActor = await verifyStepUpToken(minted.token, {
      secret,
      expectedActor: 'bob@supremeai.bd',
      nowMs: now + 5_000,
    });
    expect(wrongActor.valid).toBe(false);
    expect(wrongActor.reason).toBe('actor_mismatch');
  });

  it('generates a non-empty ephemeral secret in non-production dev/test mode', () => {
    const s1 = resolveStepUpSecret({});
    const s2 = resolveStepUpSecret({});
    expect(s1.length).toBeGreaterThan(24);
    expect(s1).toBe(s2);
  });

  it('fails closed in production when no signing secret is configured', async () => {
    const prodSecret = resolveStepUpSecret({ NODE_ENV: 'production' });
    expect(prodSecret).toBe('');

    const verified = await verifyStepUpToken('st1.abc.def', { secret: prodSecret });
    expect(verified.valid).toBe(false);
    expect(verified.reason).toBe('unconfigured');

    await expect(
      mintStepUpToken({ actor: 'admin', method: 'totp', secret: prodSecret })
    ).rejects.toThrow(/not configured/i);
  });
});
