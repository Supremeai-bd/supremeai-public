# Phase 0 → Phase 1 plan (as of 2026-12-09)

This document turns the readiness audit (`docs/reviews/2026-12-09-capability-readiness-and-composition-audit.md`)
into an ordered plan. Every step states **what it would prove** and, just as important, **what
it would not**. Steps appear in the order they should be attempted, not the order they are
exciting.

## Rule zero

**No capability percentage is quoted until a harness produces it.** As of today the only
measured number is routing accuracy: **66.7% (24/36) on held-out-v7** and **69.2% (27/39) on
held-out-v8**. The roadmap's "~70% / ~80% of tasks" figures remain hypotheses with no
denominator. `src/evals/routing/BASELINE.md` explains why the 100% rows in that file do not
count.

## What is already done (and should not be redone)

| Area                             | State                                                         | Evidence                                            |
| -------------------------------- | ------------------------------------------------------------- | --------------------------------------------------- |
| Brand → engine mapping (G2)      | Fixed; fails closed on unknown brands                         | `src/server/geminiVision.ts`, parity guard in lint  |
| Chat failure classification (G4) | Fixed; truthful 429/502/503/504/422 with per-engine cooldowns | `src/shared/chatErrorRouting.ts`                    |
| Provenance (G6)                  | Fixed; `servedModel` = engine, `requestedBrand` = brand       | `routeMeta` in `src/server/routes/stream.ts`        |
| Success rate / p95 telemetry     | Unmeasured is `null`, never 100%/0%                           | `src/api/routes/llmLatency.ts`, `ProviderRadar.tsx` |
| Retention prune honesty          | 502/503 instead of a fake success; `tablePresent` reported    | `src/api/routes/adminDbGovernance.ts`               |
| Routing baseline                 | 7 splits, 249 cases, `npm run eval:routing`                   | `src/evals/routing/`                                |
| Cost arithmetic                  | Pure model + provenance flags                                 | `src/evals/budget/`                                 |
| Data readiness                   | Audited; no training corpus exists                            | `src/evals/data/DATA_READINESS.md`                  |

## Step 1 — Persist the usage ledger (unblocks spend, and later everything)

**Why first.** Token counts are already measured per completion (`tokenUsage` in `routeMeta`,
produced by `collectGroundingSourcesAndUsage`). They are thrown away. Without them, no spend
figure, no per-tier cost comparison, and no way to price a future fine-tune.

**Work.** One table and one shared persistence sink, called from each Node inference path:

```
completion_usage(
  id uuid pk, created_at timestamptz, user_id text, conversation_id text, tier text,
  requested_brand text, served_engine text,
  prompt_tokens int, candidate_tokens int, thought_tokens int,
  first_token_ms int, total_ms int, outcome text  -- 'ok' | 'error:<class>'
)
```

IDs are text because this app's verified local identities and chat session IDs are not
constrained to UUID format. Node writers cover the local execution paths: `src/server/routes/stream.ts`
(the primary `/api/v1/stream/chat` Gemini and webhook routes), `src/server/geminiVision.ts`
(multimodal provider cascade), and `src/server/chatNodeBackend.ts` (`/api/chat` JSON/stream
fallback). Provider errors are recorded when an inference attempt was made. One-shot paths leave
`first_token_ms` NULL when the true first-token time is not observable. `src/server/supabaseUsageSink.ts`
maps records to PostgREST; `server.ts` injects it only when service-role credentials are
configured. Writes are fire-and-forget after completion/error framing, so DB latency cannot hold
the answer open. A remote gateway proxy is intentionally not recorded again here; its execution
host must own its ledger to avoid duplicate rows.

`src/evals/budget/costModel.ts` contains pure cost arithmetic for supplied records, **not a
Supabase reader**. A database analytics/read path is still future work; no spend report is
claimed by this step.

**Proves:** what was actually sent, to which engine, at what measured token count, the effective
tier and (when authenticated) verified user id.

**Does not prove:** that the answer was any good. Volume is not quality. This Node sink does not
record Edge-only completions or remote gateway proxy responses (the execution host must record
those to avoid duplicate rows), and it does not prove that the Supabase migration has been applied.

**Cost of being wrong:** a bad insert must never break a completion. `recordUsage()` catches
sink failures; callers do not await the insert. Errors are logged, and missing token counts stay
`NULL` rather than becoming fabricated zeros.

**Implementation status:** source-level writers, PostgREST adapter, migration, and mocked route
integration tests are present. The SQL migration has **not** been applied to a database; until it
is deployed and service-role credentials are present, no durable rows are proven to exist.

## Step 2 — Make the price table real

**Why.** `pricing.json` is seed data with `verified: false`. Spend arithmetic on unverified
prices produces confident wrong numbers, which is the failure mode this repo has already been
burned by.

**Work.** Get the provider rate card or one invoice. For each model set `verified: true`,
`source: "invoice #… / rate card YYYY-Qn"`, and fill `verifiedAt` / `verifiedBy` at the table
level. A test currently fails if `verified` is flipped without a source — leave that test in
place and satisfy it honestly.

**Proves:** the cost of a token, and therefore the cost of a completion.

**Does not prove:** infrastructure cost, which sits outside this model and should stay outside
rather than be guessed.

## Step 3 — Answer-quality harness (the real Phase 0 gap)

**Why.** Routing accuracy says "right tier". Nothing yet says "right answer". This is the
denominator the ~70%/~80% claims lack.

**Work.** A small task set with checkable outcomes — not a vibes rubric:

- 60–100 tasks whose success can be decided mechanically where possible (does the SQL run and
  return the expected rows, does the function pass its tests, does the extraction match the
  invoice total, does the regex match these strings and reject those);
- a frozen split, run once, reported with the same null-not-zero discipline as routing;
- for the non-mechanical remainder, an explicit judge with an inter-rater check against human
  labels on a sample — and if that check is not done, the judge's score is reported as
  _unvalidated_, not as accuracy.

**Proves:** task success on that set, at that moment, for that engine.

**Does not prove:** general capability. A 100-task set bounds what you can claim; it does not
support "80% of tasks" in general. Any headline number must carry the set size and date.

**Explicitly not first:** fine-tuning. Training on top of an unmeasured pipeline optimises a
number nobody can see.

## Step 4 — Decide routing by measurement, not regex

**Why.** Two independent held-out sets agree the keyword router sits at ~66–69%. The misses are
structural (correctness phrased in new words, build nouns outside the list, diagnosis using
build vocabulary). More regex moves the tuned sets and not the held-out ones.

**Work.** Keep `resolveServerAutoModel()` as the interface and the fallback. Collect
`(prompt → chosen tier)` from the ledger, hand-label a few thousand, train a small classifier,
and evaluate it on a **new** split that neither model saw. Only replace the router if it beats
the rule baseline on that split by a margin larger than split noise.

**Proves:** whether learned routing generalises better than rules, on fresh data.

**Does not prove:** that the chosen tier answers better. That is Step 3's job.

## Step 5 — Then, and only then, consider fine-tuning

Entering conditions, all required:

1. Step 1 exists (so cost and volume are known);
2. Step 3 gives a baseline with a denominator;
3. consent and purpose limitation exist for whatever corpus would be used — currently
   **absent**: `memories` records `source_type` but nothing records whether the user agreed to
   model-improvement use, and `source_quote` keeps verbatim email/chat text with no redaction;
4. a deletion path exists for that corpus (today `prune_learning_data()` points at tables no
   migration creates).

Fine-tuning is the last step, not the first, because it is the one that is hardest to undo and
easiest to fool yourself about.

## Sequencing summary

| #   | Step                   | Unblocks                         | Blocked by                           |
| --- | ---------------------- | -------------------------------- | ------------------------------------ |
| 1   | Usage ledger           | spend, Step 4 data, Step 5 entry | nothing                              |
| 2   | Verified prices        | real budget                      | Step 1 (for spend), a vendor invoice |
| 3   | Answer-quality harness | the missing denominator          | nothing (can run in parallel)        |
| 4   | Learned routing        | quality of tier choice           | Step 1 data                          |
| 5   | Fine-tuning            | —                                | 1, 2, 3, consent, deletion path      |

## What this plan refuses to do

- It will not produce a capability percentage before Step 3 exists.
- It will not present a tuned benchmark score as a generalisation estimate.
- It will not call an unvalidated judge's opinion "accuracy".
- It will not treat "0 rows pruned" as "retention is handled".
- It will not start a fine-tune because it is the most visible thing on the roadmap.
