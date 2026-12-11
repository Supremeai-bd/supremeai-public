# Phase-0 data readiness

Verified by reading this repository on 2026-12-09. Every claim below is a command you can
re-run; nothing here is inferred from a roadmap document.

## The one thing that is clean

**There is no fine-tuning corpus in this repository.** No `*.jsonl` training files, no
`finetune*` directories, no exported conversation dumps. A search across the tree finds none.
That means no user data has been packaged for training, which is the single largest risk in
this phase and it is currently absent.

## What does exist

| Item                            | Where                                                            | Contains user content?                                                                                                          | Retention                                                                                 |
| ------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `evolution_logs`                | created + indexed in `20261126095218_..._retention_7d.sql`       | Mostly no — the migration records that 96.7% of rows were `GET /health/live - 200` pings. Request-path rows could contain URLs. | 7 days via `pg_cron`, daily 03:17 UTC                                                     |
| `memories`                      | `20261126040000_memories_ssot_phase0.sql`                        | **Yes** — `content`, `source_type` (`gmail`/`telegram`/`chat`/`meeting`/`note`/`mcp`), `source_quote`                           | per-row lifecycle (`candidate → confirmed → rejected → superseded`); no time-based delete |
| `admin_incidents`, `audit_logs` | migrations                                                       | Operator actions, not end-user messages                                                                                         | partitioned / RLS hardened                                                                |
| `messages`, `conversations`     | only referenced in schema-parity expectations (`adminSystem.ts`) | —                                                                                                                               | **no writer found in this repo**                                                          |

## The discovery that matters

`src/api/routes/adminDbGovernance.ts` exposes three retention targets. Only one of them can
possibly delete anything:

| target           | RPC                              | Table defined in a migration?                                                                                                                 | Written to by code?   |
| ---------------- | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| `evolution_logs` | `prune_evolution_logs`           | **yes**                                                                                                                                       | yes (request logging) |
| `learning_data`  | `prune_learning_data`            | **no** — it deletes from `learning_events`, `task_outcomes`, `feedback_events`, `fitness_snapshots`, `improvement_runs`; none is ever created | **no**                |
| `ai_memory`      | `fn_ai_memory_retention_cleanup` | **no** — `ai_memory` is never created                                                                                                         | **no**                |

Reproduce:

```bash
for t in learning_events task_outcomes feedback_events fitness_snapshots improvement_runs ai_memory; do
  echo -n "$t created: "; grep -rli "create table.*public\.$t\b" supabase/migrations | wc -l
  echo -n "$t written: "; grep -rl "$t" --include=*.ts src | wc -l
done
```

All zeros. This is not itself a data-protection failure — deleting nothing because there is
nothing is honest — but an operator who runs a "learning data prune", sees `deletedCount: 0`
and concludes "retention is handled" has been misled. The API now returns
`tablePresent: false` plus a note for those two targets so the distinction is visible:
_0 deleted_ is not the same as _nothing to worry about_.

## What Phase 0 needs before training is safe to consider

1. **Consent record** — which source (`gmail`, `telegram`, `chat`, …) a memory came from is
   captured in `source_type`, but _whether the user agreed to that data being used for model
   improvement_ is not captured anywhere. This is the blocking gap.
2. **Purpose limitation** — memories are stored to answer the user; training is a different
   purpose. Nothing in the schema separates the two.
3. **Deletion path** — `prune_learning_data()` proves deletion is contemplated, but it points
   at tables that do not exist. A real deletion path for `memories` (which does hold user
   content) is not implemented.
4. **Provenance for any future corpus** — if a corpus is ever exported, each row needs
   `source_type`, the consent id, and the export date attached. `source_type` and
   `source_ref` already exist on `memories`, so the schema is closer than it looks.
5. **PII review** — `source_quote` stores verbatim lines from emails and chats. That is the
   highest-risk column in the schema and there is no redaction step.

## What I am not claiming

- That production has no training pipeline. I can only read this repository; other systems
  may exist. Nothing here rules them out.
- That the tables listed as absent are absent in production. A migration might live outside
  this repo. The claim is narrower and exact: **no migration in this repo creates them.**
- Any compliance status. There is no DPIA, no data map, no retention register beyond the
  table above.
