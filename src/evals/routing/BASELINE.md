# Phase-0 routing baseline — what is measured, and what it is worth

## The number

| split | what it is | score |
| --- | --- | --- |
| `dev-v2` | regression suite, iterated during development | 100% (42/42) — **upper bound, not a generalisation estimate** |
| `tuned-v3` | v3 run once at 70.0% (21/30), then used to fix defects | 100% post-fix — record only |
| `tuned-v4` | v4 run once at 54.3% (19/35), then used to rewrite the router | 100% post-fix — record only |
| `tuned-v5` | v5 run once at 75.8% (25/33), then used to fix vocabulary holes | 100% post-fix — record only |
| `tuned-v6` | v6 run once at 64.7% (22/34), then used to fix tier bias | 100% post-fix — record only |
| **`held-out-v7`** | **written after every router change, run exactly once, never tuned against** | **66.7% (24/36)** |

**Quote 66.7% (24/36) as the routing accuracy.** Everything else in that table is either an
upper bound or a historical record. A 100% on a set that shaped the rules is arithmetic, not
evidence.

## What this is not

This measures one thing: does `resolveServerAutoModel()` send a prompt to the tier the model
contract (`packages/contracts/models.json`) says that tier is for. It says nothing about:

- whether the answer is correct, helpful, or hallucination-free (needs a judge / task-success suite);
- latency or cost per task;
- any end-to-end capability percentage. The roadmap's ~70% / ~80% figures remain
  **hypotheses with no denominator** — this benchmark does not supply that denominator, and
  must not be cited as if it does.

## Why 66.7% and not 100%

The router is keyword/intent rules, not a trained classifier. It therefore generalises only as
far as its vocabulary. v7's misses are:

| miss | cause |
| --- | --- |
| `v7-double-submit` | "only one order is created" — an exactly-once question carrying a build verb ("make sure") |
| `v7-clock`, `v7-mixed-version`, `v7-bn-fraud` | correctness asked in new words ("jumps backwards", "hit the same API", "দুইবার কাটা") |
| `v7-gaming-server`, `v7-lms`, `v7-split-monolith` | build nouns absent from the list (`matchmaking`, `LMS`, `monolith`) |
| `v7-bn-test` | Bangla "লিখে দাও" + টেস্ট is a short core task, but length/word rules send it to spark |
| `v7-translate-word` | a translation lookup should be spark; "say ... in Japanese" isn't a recognised trivial shape |
| `v7-trap-prove-typo` | bare "prove it :)" triggers the proof rule |
| `v7-long-chat`, `v7-bn-long-chat` | long purely-conversational replies are not recognised as chat |

These are honest limits. Fixing them against v7 would make v7 useless as a measurement — the
next change needs a new v8. If routing accuracy materially matters (it drives cost and
latency of every request), the real answer is a trained small classifier behind the same
interface, evaluated on a fresh split — not more regex.

## How to run

```bash
npm run eval:routing                 # dev-v2 regression suite, fails CI on a miss
npm run eval:routing -- held-out-v7  # the generalisation number
npm run eval:routing -- all          # every set, with tuned-* treated as records
```

The CLI never invents a figure: with zero measured cases the accuracy prints as
`not measured`, and `runRoutingBenchmark` returns `routingAccuracy: null` rather than 0.
