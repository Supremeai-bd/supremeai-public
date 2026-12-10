# Answer-quality evaluation — held-out v1

This is the first **answer task-success** instrument. It is deliberately separate from
`src/evals/routing/`: a correctly routed request can still receive a wrong answer. The set
contains 64 constrained tasks: arithmetic, structured extraction, normalization, and
explicit-rule application. Every task has a deterministic scorer; there is no LLM judge and
no manual rating hidden inside the headline number.

## Current evidence

**No model run has been scored.** There is no response bundle in the repository, so the
current answer-quality result is **not measured**, not 0%, and not inferred from routing
accuracy. The harness and frozen task set are implementation artifacts only. The roadmap's
~70%/~80% claims remain hypotheses.

## Frozen protocol

- Split: `held-out-v1`, 64 tasks, version 1. `held-out-v1.sha256` seals the exact task file.
- Model label: `modelId` must be an ID from `packages/contracts/models.json` (including the
  contract's explicit `auto` option). Do not rename a label to fit the engine that answered;
  keep the selected contract ID and record the actual `servedEngine` on every answer.
- One request per task, no shared conversation/history, no web search, no RAG/grounding, and no
  extra tools. Use the same `strict-v1` profile for every task and every model:
  - `temperature: 0`, `max_tokens: 512`, `thinking_level: MEDIUM`;
  - web search and MoA verification disabled;
  - system prompt ID `answer-quality-strict-v1`: “You are a precise task solver. Follow each
    request's output format exactly. If asked for one value, label, or JSON object, return only
    that result. Do not add unrelated text or extra JSON keys.”
- Capture the actual provider name, UTC run timestamp, selected contract `modelId`, and actual
  served engine for each answer. Never guess `servedEngine`; get it from provider/route metadata.
- A response bundle must contain one answer for every task. Missing or duplicate IDs, unknown
  tasks, a different profile, or a model ID absent from the canonical contract are rejected.
  Partial bundles show `taskSuccessRate: null`; they do not get a smaller denominator.
- A complete run reports `passed / 64`. This is task success on this set, at that run, for the
  recorded model—not a general capability percentage.

Example invocation once real model output exists:

```bash
npm run eval:answer-quality -- --responses path/to/answer-quality-run.json
npm run eval:answer-quality -- --responses path/to/answer-quality-run.json --json
```

The response JSON must use the shape represented by `AnswerQualityResponseBundle` in
`runAnswerQualityBenchmark.ts`; each `answers[]` entry is `{ taskId, response, servedEngine }`.
The fixed `generation` block is also validated by the runner. The CLI does not call a provider,
make up answers, or require/store credentials.

## Holdout discipline

The set has **not** been used to tune the router, prompt, scoring rules, or model selection.
Do not inspect a scored miss and then tune against this split while continuing to quote it as
held out. If it is run and any behavior is tuned against its results, move/version it as
`tuned-v1` and create a genuinely fresh `held-out-v2` (new cases, labels, and SHA-256 seal)
before quoting another held-out score. Update the versioned plan and report the exact split,
model contract ID, actual engine(s), run date, denominator, and caveats.

## What the set does not measure

It does not measure open-ended answer quality, helpfulness, completeness, factual grounding,
hallucination rates, human-judge agreement, latency, reliability, or spend. `contains_all` is a
literal phrase check, not a semantic judge. A high score can only be described as success on
these constrained tasks. Broad capability claims still need a separate, representative task
suite and, for subjective cases, a judge validated against human labels.
