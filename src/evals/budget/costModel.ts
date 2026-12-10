/**
 * বাংলা মন্তব্য: **Phase-0 budget sheet — খরচের অঙ্ক, অনুমান নয়।**
 *
 * সমস্যা: এই repo-তে কোনো usage ledger, invoice বা provider price list নেই। admin console-এ
 * যে দামগুলো দেখানো হয় (costPer1MIn/Out) সেগুলো seed value — কারো বিলের সাথে মেলানো হয়নি।
 * তাই "মাসিক খরচ কত?" প্রশ্নের উত্তর *এখানে* দেওয়া যায় না; দেওয়া যায় শুধু:
 *
 *   1) দাম জানা থাকলে খরচ কীভাবে হিসাব হবে (একটা নির্দিষ্ট সূত্র), আর
 *   2) কোন দামটা *জানা* আর কোনটা *অজানা* — সেটা মেশানো নয়।
 *
 * কঠোর নিয়ম (টেস্টে asserted):
 *  - দাম অজানা হলে (`verified: false` + কোনো উৎস নেই) খরচ `null` — শূন্য নয়।
 *    শূন্য মানে "কিছু খরচ হয়নি", যা আমরা জানি না।
 *  - টোকেন সংখ্যা না জানা থাকলে (ledger নেই) মোট খরচ `null`।
 *  - `customerPer1M` দিয়ে revenue-ও একই নিয়মে; margin তখনই দেখানো হয় যখন cost আর
 *    revenue দুটোই বাস্তব সংখ্যা — অন্যথায় `null`।
 *
 * এই মডিউলটা ইচ্ছাকৃতভাবে *pure* — কোনো I/O নেই, তাই এটা যা বলে তা-ই টেস্ট করা যায়।
 */

export interface ModelPrice {
  modelId: string;
  inputPer1M: number;
  outputPer1M: number;
  customerPer1M: number;
  source: string;
  verified: boolean;
  note?: string;
}

export interface PricingTable {
  version: number;
  currency: string;
  unit: string;
  verifiedAt: string | null;
  verifiedBy: string | null;
  models: ModelPrice[];
}

export interface TokenUsage {
  modelId: string;
  inputTokens: number;
  outputTokens: number;
}

export interface UsageCost {
  modelId: string;
  /** null = দাম অজানা, অথবা টোকেন সংখ্যা অবৈধ। 0 নয়। */
  costUsd: number | null;
  revenueUsd: number | null;
  /** revenue - cost; যেকোনো একটি null হলে null। */
  marginUsd: number | null;
  /** কেন null হলো — UI/doc-এ এটাই দেখানো উচিত, ফাঁকা ড্যাশ নয়। */
  reason: string | null;
}

/**
 * `source` যখন "none" দিয়ে শুরু হয় বা verified false আর source-এ invoice/bill নেই —
 * তখন দামটাকে অজানা ধরা হয়। এখানে আলাদা ফ্ল্যাগ নয়, বরং pricing.json-এর নিজের
 * ভাষা ব্যবহার করা হচ্ছে, যাতে নতুন মডেল যোগ করার সময় কেউ ভুলে "verified" দিতে না পারে।
 */
export function isPriceKnown(price: ModelPrice): boolean {
  if (price.verified) return true;
  // verified ছাড়া শুধু তখনই "জানা" যখন source স্পষ্টভাবে কোনো চুক্তি/বিল উল্লেখ করে।
  return /\b(invoice|bill|contract|provider price list|rate card)\b/i.test(price.source);
}

function validTokens(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0;
}

/**
 * একটা usage-এর খরচ। টোকেন অবৈধ হলে null; দাম অজানা হলে null — কোনো অবস্থাতেই
 * "0 খরচ" ফেরত দেয় না, কারণ সেটা একটা দাবি।
 */
export function costOfUsage(pricing: PricingTable, usage: TokenUsage): UsageCost {
  const price = pricing.models.find((m) => m.modelId === usage.modelId);
  if (!price) {
    return {
      modelId: usage.modelId,
      costUsd: null,
      revenueUsd: null,
      marginUsd: null,
      reason: `no price entry for ${usage.modelId}`,
    };
  }
  if (!isPriceKnown(price)) {
    return {
      modelId: usage.modelId,
      costUsd: null,
      revenueUsd: null,
      marginUsd: null,
      reason: `price not verified (source: ${price.source})`,
    };
  }
  if (!validTokens(usage.inputTokens) || !validTokens(usage.outputTokens)) {
    return {
      modelId: usage.modelId,
      costUsd: null,
      revenueUsd: null,
      marginUsd: null,
      reason: 'invalid token counts',
    };
  }
  const costUsd =
    (usage.inputTokens / 1_000_000) * price.inputPer1M +
    (usage.outputTokens / 1_000_000) * price.outputPer1M;
  const revenueUsd = ((usage.inputTokens + usage.outputTokens) / 1_000_000) * price.customerPer1M;
  return {
    modelId: usage.modelId,
    costUsd,
    revenueUsd,
    marginUsd: revenueUsd - costUsd,
    reason: null,
  };
}

export interface BudgetLine {
  modelId: string;
  priceKnown: boolean;
  costUsd: number | null;
  revenueUsd: number | null;
  callsIncluded: number;
  callsExcluded: number;
}

export interface BudgetSummary {
  lines: BudgetLine[];
  /** সব লাইন জানা থাকলেই বাস্তব সংখ্যা; নাহলে null — অর্ধেক জানা দিয়ে "মোট" বানানো হয় না। */
  totalCostUsd: number | null;
  totalRevenueUsd: number | null;
  /** কতগুলো লাইন বাদ পড়েছে অজানা দামের কারণে — সংখ্যাটা লুকানো হয় না। */
  unmeasuredLines: string[];
  /** এইsummary কী প্রমাণ করে না। */
  notMeasured: string[];
}

/**
 * ব্যবহারের তালিকা থেকে বাজেট সারাংশ। যেকোনো একটি লাইনের দাম অজানা হলে total = null,
 * এবং `unmeasuredLines`-এ সেটার নাম থাকে — যাতে "মোট" বলতে গিয়ে চুপচাপ বাদ না পড়ে।
 */
export function summariseBudget(pricing: PricingTable, usages: TokenUsage[]): BudgetSummary {
  const byModel = new Map<string, TokenUsage[]>();
  for (const u of usages) {
    const list = byModel.get(u.modelId) ?? [];
    list.push(u);
    byModel.set(u.modelId, list);
  }

  const lines: BudgetLine[] = [];
  // deterministic order (host locale যেন আউটপুট বদলাতে না পারে)
  for (const [modelId, list] of [...byModel.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const costs = list.map((u) => costOfUsage(pricing, u));
    const known = costs.filter((c) => c.costUsd !== null);
    const included = known.length === list.length;
    lines.push({
      modelId,
      priceKnown: included,
      costUsd: included ? known.reduce((s, c) => s + (c.costUsd ?? 0), 0) : null,
      revenueUsd: included ? known.reduce((s, c) => s + (c.revenueUsd ?? 0), 0) : null,
      callsIncluded: included ? list.length : 0,
      callsExcluded: included ? 0 : list.length,
    });
  }

  const unmeasuredLines = lines.filter((l) => !l.priceKnown).map((l) => l.modelId);
  const allKnown = lines.length > 0 && unmeasuredLines.length === 0;

  return {
    lines,
    totalCostUsd: allKnown ? lines.reduce((s, l) => s + (l.costUsd ?? 0), 0) : null,
    totalRevenueUsd: allKnown ? lines.reduce((s, l) => s + (l.revenueUsd ?? 0), 0) : null,
    unmeasuredLines,
    notMeasured: [
      'actual spend — there is no usage ledger, invoice or provider price list in this repo',
      'any per-task or per-month dollar figure for production traffic',
      'infrastructure cost (hosting, database, bandwidth) — entirely outside this model',
    ],
  };
}

/** মানুষের পড়ার জন্য — ফাঁকা ঘর নয়, কারণ লেখা থাকে। */
export function formatBudget(summary: BudgetSummary, currency = 'USD'): string {
  const fmt = (n: number | null) => (n === null ? 'not measured' : `${currency} ${n.toFixed(6)}`);
  const rows = summary.lines.map((l) => {
    const status = l.priceKnown ? fmt(l.costUsd) : `not measured (${l.modelId} price unverified)`;
    return `  ${l.modelId.padEnd(16)} calls=${String(l.callsIncluded + l.callsExcluded).padEnd(4)} cost=${status}`;
  });
  return [
    `budget summary (${summary.lines.length} model line(s))`,
    ...rows,
    `total cost: ${fmt(summary.totalCostUsd)}`,
    `total revenue: ${fmt(summary.totalRevenueUsd)}`,
    summary.unmeasuredLines.length
      ? `unmeasured lines: ${summary.unmeasuredLines.join(', ')}`
      : 'unmeasured lines: none',
  ].join('\n');
}
