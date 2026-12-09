# Phase-0 routing baseline — what is measured, and what it is worth

## The number

**Routing accuracy: 66.7% (24/36) on `held-out-v7`, and 69.2% (27/39) on `held-out-v8`.**

Two independent sets. `held-out-v7` was run once and never tuned against — it still reads 66.7%
after every later router change, which is what proves it stayed honest. `held-out-v8` scored
64.1% on first run; three of its misses were genuine defects (see below), so it is a _partial_
holdout and is quoted with that caveat. Two sets landing at ~66–69% is a stronger statement than
either alone: this is the ceiling of a keyword router, not noise.

| split             | what it is                                                 | score                                        |
| ----------------- | ---------------------------------------------------------- | -------------------------------------------- |
| `dev-v2`          | regression suite, iterated during development              | 100% (42/42) — **upper bound, not evidence** |
| `tuned-v3`        | ran once at 70.0% (21/30), then used to fix defects        | 100% post-fix — record only                  |
| `tuned-v4`        | ran once at 54.3% (19/35), then used to rewrite the router | 100% post-fix — record only                  |
| `tuned-v5`        | ran once at 75.8% (25/33), then used to fix vocabulary     | 100% post-fix — record only                  |
| `tuned-v6`        | ran once at 64.7% (22/34), then used to fix tier bias      | 100% post-fix — record only                  |
| **`held-out-v7`** | **run once, never tuned**                                  | **66.7% (24/36)**                            |
| **`held-out-v8`** | run once; 3 defect-misses fixed, 12 never touched          | **69.2% (27/39)**                            |

A 100% on a set that shaped the rules is arithmetic, not evidence. Only the two held-out rows are.

## What this is not

This measures one thing: does `resolveServerAutoModel()` send a prompt to the tier the model
contract (`packages/contracts/models.json`) says that tier is for. It says nothing about:

- whether the answer is correct, helpful, or hallucination-free (needs a judge / task-success suite);
- latency or cost per task;
- any end-to-end capability percentage. The roadmap's ~70% / ~80% figures remain
  **hypotheses with no denominator** — this benchmark does not supply that denominator, and
  must not be cited as if it does.

## Why ~67% and not 100%

The router is keyword/intent rules, not a trained classifier. It generalises only as far as its
vocabulary. The misses across v7 and v8 fall into four recurring shapes:

| shape                                       | example                                                                 | cause                                                                  |
| ------------------------------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| correctness in unfamiliar words             | "population clock jumps backwards", "can a customer be charged twice?"  | the correctness vocabulary is finite; new phrasing misses it           |
| build nouns not in the list                 | "matchmaking server", "LMS", "POS", "platform"                          | same                                                                   |
| diagnostic questions using build vocabulary | "why does the POS printer time out", "the registry shows devices twice" | diagnosis vs construction is decided by verb/context, which is fragile |
| long non-task conversation                  | a long thank-you note, a long complaint with no request                 | length is a poor signal for "this needs work"                          |

`held-out-v8` also caught a worse class than a tier mismatch: _"If we replay yesterday's failed
payments, could a customer be charged twice?"_ was routed to `supremeai-web` — a correctness
question sent to the web-scraping tier, hijacked by the word "yesterday". That is fixed (the web
branch is now gated on `!formalOrCorrectness`, and hypothetical money-loss questions are caught
explicitly), but it is an example of why rule ordering matters more than rule count.

Fixing the remaining misses against these files would destroy their value as measurements. **The
next change needs a new split.** If routing accuracy material matters — it drives cost and
latency on every request — the real answer is a small trained classifier behind the same
interface, evaluated on a fresh split, not more regex.

## How to run

```bash
npm run eval:routing                 # dev-v2 regression suite, fails CI on a miss
npm run eval:routing -- held-out-v7  # generalisation (66.7%)
npm run eval:routing -- held-out-v8  # generalisation, partial holdout (69.2%)
npm run eval:routing -- all          # every set, with tuned-* treated as records
```

The CLI never invents a figure: with zero measured cases the accuracy prints as
`not measured`, and `runRoutingBenchmark` returns `routingAccuracy: null` rather than 0.
