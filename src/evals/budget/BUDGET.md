# Phase-0 budget sheet

## The headline

**Production spend is unknown and cannot be computed from this repository.** There is no
usage ledger, no invoice, no provider price list, and no spend counter. Any dollar figure for
real traffic would be invented.

What this sheet does provide is the arithmetic, so that the moment real prices and real token
counts exist, the number is a calculation rather than an estimate.

## Price table — provenance

Every price in `pricing.json` is **illustrative**, copied from the admin-console seed values
(`src/data/adminExpansionData.ts`, `src/api/routes/adminSystem.ts`). None has been checked
against a bill. `pricing.json` records this in machine-readable form (`verified: false`,
`verifiedAt: null`) and a test fails if anyone flips those flags without a source.

| model          | input /1M | output /1M | customer /1M | price status                                 |
| -------------- | --------- | ---------- | ------------ | -------------------------------------------- |
| supreme-spark  | $0.05     | $0.15      | $0.35        | seed, **unverified**                         |
| supreme-core   | $0.10     | $0.40      | $0.75        | seed, **unverified**                         |
| supreme-reason | $1.25     | $5.00      | $8.50        | seed, **unverified**                         |
| supreme-deep   | $2.00     | $8.00      | $12.00       | seed, **unverified**                         |
| supremeai-web  | —         | —          | —            | **no price defined** → unknown, never "free" |
| supremeai-api  | —         | —          | —            | **no price defined** → unknown, never "free" |

`supremeai-web` and `supremeai-api` deserve the emphasis: both have a `customerPer1M` of 0 in
mock data in some places, which reads as free. In `costModel.ts` a model with no real source is
**unknown** (`null`), because "we didn't price it" and "it costs nothing" are different claims.

## One workload that is actually measurable

The routing benchmark is a real, deterministic workload whose size is known exactly:

- 210 prompts across 6 splits, 11,149 characters, mean 53.1 characters per prompt.

If those were sent to `supreme-core` and answered with ~200 output tokens each, the arithmetic
(using unverified prices) would be:

```
input  tokens ≈ 11,149 / 4 ≈ 2,787 tokens → 0.002787M × $0.10 = $0.000279
output tokens ≈ 210 × 200   = 42,000     → 0.042M     × $0.40 = $0.016800
total ≈ $0.0171 (about 1.7 cents) — AT UNVERIFIED PRICES
```

That figure is labelled _at unverified prices_ deliberately: it demonstrates the model works,
not what anything costs. It is not a budget.

## What is missing before this becomes a real budget sheet

| Needed                                    | Status in repo           | Where it would come from                    |
| ----------------------------------------- | ------------------------ | ------------------------------------------- |
| Provider invoice / rate card              | **absent**               | billing portal or vendor contract           |
| Token counts per request                  | **not persisted**        | needs a usage ledger written at the gateway |
| Per-request attribution (user / tenant)   | **absent**               | same ledger, keyed by request id            |
| Infrastructure cost (hosting, DB, egress) | **absent, out of scope** | cloud billing                               |
| Currency and tax handling                 | **absent**               | finance                                     |

The cheapest real step is a usage ledger: one row per completion with model, input tokens,
output tokens, tenant and timestamp. Everything else on this list is bookkeeping once that row
exists. `summariseBudget()` already consumes exactly that shape (`TokenUsage[]`), so the ledger
is the only missing piece — not the maths.

## Rules this sheet enforces in code

- A price that is not verified and has no invoice/rate-card source yields `costUsd: null`.
- Negative or non-finite token counts yield `null`, not a computed figure.
- A set of usages where _any_ line is unpriceable yields `totalCostUsd: null` and names the
  unmeasured line; it never produces a total from the subset it happens to know.
- An empty usage list yields `null`, not `$0.00`.
- `formatBudget()` prints `not measured`, never a blank or a zero.
