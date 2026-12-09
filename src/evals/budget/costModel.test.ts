import { describe, it, expect } from 'vitest';
import pricingJson from './pricing.json';
import {
  costOfUsage,
  formatBudget,
  isPriceKnown,
  summariseBudget,
  type PricingTable,
} from './costModel';

const pricing = pricingJson as PricingTable;

const verifiedOnly: PricingTable = {
  version: 1,
  currency: 'USD',
  unit: 'per 1M tokens',
  verifiedAt: '2026-12-09',
  verifiedBy: 'test fixture',
  models: [
    {
      modelId: 'verified-model',
      inputPer1M: 1,
      outputPer1M: 2,
      customerPer1M: 4,
      source: 'invoice #1',
      verified: true,
    },
  ],
};

describe('pricing provenance', () => {
  it('does not claim any shipped price is verified', () => {
    // বাংলা মন্তব্য: pricing.json-এর সব দাম seed value। কেউ এখানে verified:true করে দিলে
    // (বিল হাতে না নিয়ে) এই টেস্ট ভাঙবে — সেটাই উদ্দেশ্য।
    expect(pricing.models.every((m) => m.verified === false)).toBe(true);
    expect(pricing.verifiedAt).toBeNull();
    expect(pricing.verifiedBy).toBeNull();
  });

  it('treats a model with no source as unknown, not free', () => {
    const web = pricing.models.find((m) => m.modelId === 'supremeai-web');
    expect(web).toBeDefined();
    expect(isPriceKnown(web!)).toBe(false);
  });

  it('undocumented models never produce a zero-cost answer', () => {
    const cost = costOfUsage(pricing, {
      modelId: 'supremeai-web',
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
    });
    expect(cost.costUsd).toBeNull();
    expect(cost.revenueUsd).toBeNull();
    expect(cost.marginUsd).toBeNull();
    expect(cost.reason).toContain('not verified');
  });

  it('accepts a price backed by an invoice even when verified is false', () => {
    const withInvoice: PricingTable = {
      ...verifiedOnly,
      models: [
        { ...verifiedOnly.models[0], verified: false, source: 'provider price list 2026-Q4' },
      ],
    };
    expect(isPriceKnown(withInvoice.models[0])).toBe(true);
  });
});

describe('cost arithmetic', () => {
  it('multiplies per-1M prices by actual tokens', () => {
    const cost = costOfUsage(verifiedOnly, {
      modelId: 'verified-model',
      inputTokens: 2_000_000,
      outputTokens: 500_000,
    });
    // 2M in @1 = 2, 0.5M out @2 = 1
    expect(cost.costUsd).toBeCloseTo(3, 10);
    expect(cost.revenueUsd).toBeCloseTo(10, 10); // 2.5M @4
    expect(cost.marginUsd).toBeCloseTo(7, 10);
    expect(cost.reason).toBeNull();
  });

  it('refuses negative or non-finite token counts instead of computing garbage', () => {
    for (const [i, o] of [
      [-1, 10],
      [10, -1],
      [Number.NaN, 1],
      [1, Number.POSITIVE_INFINITY],
    ]) {
      const cost = costOfUsage(verifiedOnly, {
        modelId: 'verified-model',
        inputTokens: i,
        outputTokens: o,
      });
      expect(cost.costUsd).toBeNull();
      expect(cost.reason).toBe('invalid token counts');
    }
  });

  it('returns null for an unknown model rather than guessing', () => {
    const cost = costOfUsage(pricing, {
      modelId: 'no-such-model',
      inputTokens: 1,
      outputTokens: 1,
    });
    expect(cost.costUsd).toBeNull();
    expect(cost.reason).toContain('no price entry');
  });
});

describe('budget summary', () => {
  it('gives null totals when any line is unmeasured, and names the line', () => {
    const summary = summariseBudget(pricing, [
      { modelId: 'supremeai-web', inputTokens: 1000, outputTokens: 1000 },
      { modelId: 'supremeai-api', inputTokens: 1000, outputTokens: 1000 },
    ]);
    expect(summary.totalCostUsd).toBeNull();
    expect(summary.totalRevenueUsd).toBeNull();
    expect(summary.unmeasuredLines).toEqual(['supremeai-api', 'supremeai-web']);
  });

  it('never lets a partially measured set masquerade as a total', () => {
    // একটা লাইন জানা, একটা অজানা -> total null, কিন্তু জানা লাইনটা আলাদা করে দেখা যায়
    const mixed: PricingTable = {
      ...verifiedOnly,
      models: [
        verifiedOnly.models[0],
        {
          modelId: 'unknown',
          inputPer1M: 0,
          outputPer1M: 0,
          customerPer1M: 0,
          source: 'none',
          verified: false,
        },
      ],
    };
    const summary = summariseBudget(mixed, [
      { modelId: 'verified-model', inputTokens: 1_000_000, outputTokens: 0 },
      { modelId: 'unknown', inputTokens: 1_000_000, outputTokens: 0 },
    ]);
    expect(summary.totalCostUsd).toBeNull();
    expect(summary.unmeasuredLines).toEqual(['unknown']);
    const known = summary.lines.find((l) => l.modelId === 'verified-model')!;
    expect(known.costUsd).toBeCloseTo(1, 10);
    expect(known.callsIncluded).toBe(1);
    expect(known.callsExcluded).toBe(0);
  });

  it('sums only when every line is priceable', () => {
    const summary = summariseBudget(verifiedOnly, [
      { modelId: 'verified-model', inputTokens: 1_000_000, outputTokens: 0 },
      { modelId: 'verified-model', inputTokens: 0, outputTokens: 1_000_000 },
    ]);
    expect(summary.totalCostUsd).toBeCloseTo(3, 10);
    expect(summary.unmeasuredLines).toEqual([]);
  });

  it('returns null totals for an empty usage list rather than zero', () => {
    const summary = summariseBudget(pricing, []);
    expect(summary.totalCostUsd).toBeNull();
    expect(summary.lines).toEqual([]);
  });

  it('says what it does not measure instead of implying completeness', () => {
    const summary = summariseBudget(pricing, []);
    const text = summary.notMeasured.join(' ');
    expect(text).toMatch(/usage ledger/i);
    expect(text).toMatch(/infrastructure cost/i);
  });

  it('prints "not measured" rather than a blank or a zero', () => {
    const out = formatBudget(
      summariseBudget(pricing, [{ modelId: 'supremeai-web', inputTokens: 1, outputTokens: 1 }])
    );
    expect(out).toContain('not measured');
    expect(out).not.toMatch(/total cost: USD 0\.000000/);
  });
});

describe('BUDGET.md arithmetic stays true', () => {
  it('keeps the routing workload size used in the sheet', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { join, dirname } = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'routing');
    const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
    let cases = 0;
    let chars = 0;
    for (const f of files) {
      const data = JSON.parse(readFileSync(join(dir, f), 'utf8')) as {
        cases: { prompt: string }[];
      };
      cases += data.cases.length;
      chars += data.cases.reduce((s, c) => s + c.prompt.length, 0);
    }
    // BUDGET.md এই দুই সংখ্যা উদ্ধৃত করে; সেট বদলালে ডক আপডেট করতে হবে, নাহলে টেস্ট ভাঙবে।
    expect(cases).toBe(249);
    expect(chars).toBe(13261);

    // আর ডকের worked example-টা ঠিক এই দামে এই ফল দেয়
    const core = pricing.models.find((m) => m.modelId === 'supreme-core')!;
    const inputTokens = Math.round(chars / 4);
    const outputTokens = cases * 200;
    const cost =
      (inputTokens / 1_000_000) * core.inputPer1M + (outputTokens / 1_000_000) * core.outputPer1M;
    expect(cost).toBeCloseTo(0.0203, 3);
  });
});
