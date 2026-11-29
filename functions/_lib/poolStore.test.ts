import { describe, expect, it } from 'vitest';
import { POOL_PROVIDER_MANIFESTS } from '../../src/constants/poolProvidersManifest';

describe('poolProvidersManifest — "লিমিট বাড়ান" প্রোভাইডার ক্যাটালগ', () => {
  it('ক্যানোনিকাল প্রোভাইডার তালিকা ও বোনাস টোকেন কাঠামো অক্ষুণ্ণ রাখে', () => {
    expect(POOL_PROVIDER_MANIFESTS.length).toBeGreaterThanOrEqual(4);
    const gemini = POOL_PROVIDER_MANIFESTS.find((p) => p.id === 'gemini');
    const groq = POOL_PROVIDER_MANIFESTS.find((p) => p.id === 'groq');
    const kilo = POOL_PROVIDER_MANIFESTS.find((p) => p.id === 'kilo');
    expect(gemini?.keyPattern).toContain('AIza');
    expect(groq?.keyPattern).toContain('gsk_');
    expect(kilo?.bonusTokensPerDay).toBe(150000);
  });
});
