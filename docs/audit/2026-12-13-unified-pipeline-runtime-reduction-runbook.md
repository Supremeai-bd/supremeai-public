# SupremeAI `unified-pipeline` Runtime, Runner-Minute ও Private-Billing Reduction Runbook (v1.0)

**তারিখ / evidence cut:** 2026-12-13 (`2026-12-13T02:23:10Z` পর্যন্ত read-only API evidence)  
**ধরন:** Measured operational runbook + implementation sequence; এই document-এ কোনো workflow, runner, visibility, deployment বা credential পরিবর্তন করা হয়নি।  
**Repositories:** `Supremeai-bd/supremeai` (ভবিষ্যৎ Private engineering Core; evidence-এর সময় **Public**) এবং `Supremeai-bd/supremeai-public` (**Public** four-client + Knowledge repository)  
**Code baseline:** Core `cdc7afdbd259ad0469901c59844b64b78d62f9f7`; Public `8e9a8ad3a0f071f03f289aaa50afef0ec08714df`  
**Related changes:** #2231 (`f8c25c290308`, 2026-12-12T21:08:55Z), #2232 (`4cfacef01de2`, 2026-12-12T22:15:52Z); open owner-approved #2220; open retention PR #2235  
**Companion architecture:** [`2026-12-12-studio-public-canonical-folder-migration-plan.md`](./2026-12-12-studio-public-canonical-folder-migration-plan.md), v2.2 Phase 2

---

## 0. Executive decision

1. **শুধু test দ্রুত করলে Private Actions budget মেটে না।** Frozen 24-hour reconstruction-এ completed GitHub-hosted Linux execution ছিল **1,537.0 actual runner-minutes** (raw `1,536.97`; independently rounded workflow rows-এর sum `1,536.9`), কিন্তু Private per-job rounding প্রয়োগ করলে **3,105 standard-Linux-equivalent (SLE) billable minutes/day** হয়। 30 দিনের একই run-rate হলে **93,150 SLE/month**, অর্থাৎ ~**$558.90 gross compute-equivalent** বা Free-এর `$12` included compute-এর পরে ~**$546.90 metered overage**—অন্য repository, sandbox compute ও storage বাদ। এটি historical sensitivity calculation, invoice বা future forecast নয়।
2. **Wall-clock, actual compute ও billable minutes তিনটি আলাদা objective।** Heavy test 4 shard-এ ভাগ করলে wall-clock কমতে পারে কিন্তু hosted bill বাড়তে পারে; কয়েকটি 20–50s job একত্র করলে Private bill কমে কিন্তু dependency chain বাড়ালে wall-clock বাড়তে পারে। প্রতিটি change-এ তিনটি metric আলাদাভাবে gate করতে হবে।
3. **#2231/#2232 ইতিমধ্যে landed baseline-এর অংশ।** Unified `pull_request` trigger আর নেই; PR CI এখন queue-controlled `workflow_dispatch`। পুরোনো mixed 24h snapshot থেকে `pull_request = 883 SLE` সরাসরি “saved” বলা যাবে না, কারণ একই কাজের বড় অংশ dispatch lane-এ এসেছে এবং post-change window-তে churn দেখা গেছে।
4. **পরের বড় execution lever হলো idempotent dispatch ও failure taxonomy।** নির্দিষ্ট post-#2231 5.2375-hour cohort-এ **86 runs / 107 attempts**, **31 cancelled**, **23 failure**, **74 dispatch runs**, এবং **11টি same-PR/same-head repeat run record** পাওয়া গেছে। Repeat records-এর **157 SLE** হলো investigation upper bound, guaranteed removable saving নয়।
5. **#2235 execution dedupe করে না।** এর `--dedupe-failures` হলো retained old failed-run log deletion; নতুন/চলমান CI dispatch থামায় না। Runtime optimizer আলাদা dispatch-intent ledger দেবে, আর #2235-এর আগে/পরে metrics যেন না হারায় সেজন্য run metadata বাইরে durable রাখতে হবে।
6. **Long-term target:** সম্পূর্ণ Private engineering CI truly ephemeral one-job self-hosted Linux workers-এ; routine GitHub-hosted fallback নয়। Organization-এর সব eligible usage মিলিয়ে **normal operating ceiling ≤1,200 SLE/month**, **hard admission circuit at 1,500 SLE**, এবং **500 SLE (25%) untouched headroom**—ফলে 2,000 ceiling-এর নিচে নিরাপদ ব্যবধান থাকে। Team/Enterprise-এ বেশি included compute থাকলেও এই internal 2,000-SLE contract শিথিল হবে না।
7. **Visibility flip-এর আগে compute-এর বাইরের parity gate আছে।** Free Private repository-তে protected branch/Ruleset/CODEOWNERS review ও Environments পাওয়া যায় না; CodeQL/code scanning ও native secret scanning/Secret Protection-ও Private-এ আলাদা entitlement চায়। Team Private-এও native Environment required reviewers সীমাবদ্ধ। তাই plan/license + external deploy-authorizer বা Enterprise decision না হওয়া পর্যন্ত `supremeai` **Public-ই থাকবে**।
8. **Kiri এখন Phase 2 runner নয়।** বর্তমান Kiri persistent personal runner, passwordless sudo ও reusable `_work` সহ; PR heavy tests hosted fallback-এই চলে। এটিকে wipe/replace করে disposable VM workers করতে হবে। কোনো Private self-hosted runner কখনো Public repository-তে attach হবে না, আর Core/AI/Private workflows Public runner-এ চালানো হবে না।

---

## 1. Measurement contract — তিনটি সময়/খরচ এক নয়

### 1.1 সংজ্ঞা

| Metric | Exact meaning | এতে কী অন্তর্ভুক্ত / বাদ | Primary use |
|---|---|---|---|
| **PR verification wall-clock** | `synchronize/event → required checks green` (এবং আলাদাভাবে `→ merged`) | Dispatcher lag, run queue, preflight, সব parallel critical path, check reporting; provider deploy নয় | Developer experience |
| **API observed run elapsed** | `run.updated_at − run.run_started_at` | Run-এর ভেতরের queue/inter-job gaps; event থেকে run created হওয়ার আগের সময় বাদ | দ্রুত historical comparison; full lead time নয় |
| **Job queue wait** | `job.started_at − job.queued/request time` | Runner scarcity/scale-up; execution বাদ | Pool sizing/autoscaling |
| **Actual runner-minutes** | প্রতিটি job attempt-এর `completed_at − started_at`-এর সমষ্টি ÷ 60 | Parallel jobs যোগ হয়; queue wait বাদ | Hardware capacity, electricity, throughput |
| **Private billed/SLE minutes** | প্রতিটি hosted job attempt আলাদাভাবে whole minute-এ ceil, তারপর SKU rate অনুযায়ী `$0.006`-এ normalize | Per-job rounding ও OS/CPU price; Public standard ও self-hosted compute `$0` | Included compute ও circuit breaker |
| **End-to-end production lead time** | `Private PR event → merge → composed parity → provider deploy healthy` | GitHub + external Render/Cloudflare/build queue | Release SLO; CI-only metric নয় |

**গুরুত্বপূর্ণ:** Public run `/timing` zero দেখায় কারণ Public standard hosted compute billable নয়। Public timestamp-এ SLE projection হলো “একই timing Private hosted-এ হলে কী হতো” তার model—GitHub invoice নয়।

### 1.2 SLE formula ও runner rates

GitHub included compute এখন dollar-denominated। Free/Free organization-এ `$12/month ≈ 2,000` standard 2-core Linux minutes; Pro/Team `$18 ≈ 3,000`, Enterprise `$300 ≈ 50,000`। এই plan-এ owner-এর কঠোর target **2,000 SLE-এর নিচে** সব plan-এ একই থাকবে। [G1][G2]

| Private GitHub-hosted SKU | Rate/min | SLE factor (`rate / 0.006`) | ব্যবহার |
|---|---:|---:|---|
| `ubuntu-slim` / Linux 1-core x64 | `$0.002` | **0.3333×** | শুধু ছোট unprivileged automation (1 CPU/5 GB/14 GB, ≤15m); Docker-in-Docker/elevated mount/heavy CI নয় [G3] |
| `ubuntu-latest`, `ubuntu-24.04` / Linux 2-core x64 | `$0.006` | **1.0000×** | Historical baseline |
| Linux 2-core ARM64 | `$0.005` | **0.8333×** | Compatible job হলে; image/tool parity প্রমাণ চাই |
| Windows 2-core x64/ARM64 | `$0.010` | **1.6667×** | Self-hosted Windows না থাকলে budget-এ বেশি খরচ |
| macOS M1/Intel | `$0.062` | **10.3333×** | এই architecture-এ routine Private CI-এর জন্য নিষিদ্ধ |
| Larger hosted runner | SKU-specific | `actual_rate / 0.006` | Public repo-তেও free নয়; default policy-তে disabled |

প্রতিটি **job attempt** `j`-এর জন্য:

```text
executed(j)            = started_at(j) exists AND conclusion(j) != skipped
                         (unfinished jobs stay in in-flight reservation, not completed ledger)
observed_seconds(j)    = max(0, completed_at(j) - started_at(j))
nominal_rounded(j)     = 0 if not executed(j); otherwise max(1, ceil(observed_seconds(j)/60))
breaker_rounded(j)     = nominal_rounded(j) + 1 minute when observed_seconds is an
                         exact positive multiple of 60, until authoritative billing reconciles
nominal_SLE(j)         = nominal_rounded(j) × rate(SKU(j)) / 0.006
breaker_SLE(j)         = breaker_rounded(j) × rate(SKU(j)) / 0.006
compute_USD(j)         = actual_reconciled_or_nominal_rounded(j) × rate(SKU(j))
cycle_SLE              = Σ breaker_SLE(j) + inflight reservations
                         across every attempt and every Private repository
```

- Rerun-এর প্রতিটি attempt আলাদা; শুধু latest attempt নিলে খরচ কম দেখায়।
- Executed job-এর observed duration `0s` হলেও billing minimum 1 minute ধরুন; `seconds > 0` filter দিয়ে job ফেলবেন না। API timestamps second-resolution হওয়ায় ঠিক `60s/120s…` boundary-তে sub-second truncation আসল billকে ±1 minute/job-এর মধ্যে বদলাতে পারে। Report-এ nominal rounding এবং hard circuit-এ conservative `+1 SKU minute` uncertainty আলাদা রাখুন; authoritative billing line এলে reservation release করুন।
- Reusable workflow-এর billing caller-এর বিলে যায়; caller এবং child উভয়কে দ্বিগুণ গণনা নয়—unique `(repository_id, run_id, run_attempt, job_id)` ledger key ব্যবহার করুন।
- Queue time এই execution formula-তে নেই, কিন্তু wall-clock SLO-তে আছে।
- Included `$12` একই billing account-এর অন্যান্য eligible cloud sandbox compute/memory-তেও ব্যবহৃত হতে পারে; Actions-only ledger-কে পুরো account usage বলা যাবে না। Daily enhanced-billing reconciliation বাধ্যতামূলক। [G2][G10]
- Artifacts, Actions cache, custom image ও package storage আলাদা allowance/rate; 2,000-SLE compute target storage budget নয়।

### 1.3 Measurement timestamps যোগ করুন

প্রতিটি canonical PR receipt-এ এই immutable fields থাকবে:

```text
repo_id, pr_number, head_sha, base_sha, tested_merge_sha, workflow_sha, plan_id
T0_event_received, T1_dispatch_started, T2_unified_created,
T3_first_job_started, T4_heavy_started, T5_required_checks_green,
T6_merged, T7_main_pipeline_completed, T8_composed_parity_verified,
actual_job_seconds_by_attempt, projected_SLE_by_attempt,
runner_pool, runner_image_digest, cancellation_reason, failure_signature
```

Minimum dashboard cuts: `FULL_BATTERY`, `BASE_REFRESH_REUSE`, `RECOVERY`, `WAITING`, `ADMIN_HOLD`, `MAIN_VERIFIED_TREE`, `MAIN_UNVERIFIED`, `NIGHTLY`। সব successful run এক median-এ মেশালে WAITING run full CI দ্রুত দেখানোর ভুল ফল দেয়।

---

## 2. Evidence baseline — historical, landed delta ও post-change cohort আলাদা

### 2.1 Snapshot A — 24h all-workflow actual execution

**Window:** `2026-12-12T02:23:10Z` → `2026-12-13T02:23:10Z`; **610 runs / 640 attempts / 30 extra rerun attempts / 0 job-fetch errors**। এই snapshot-এ #2231/#2232-এর আগের ও পরের runs মিশ্র আছে।

| Workflow | Runs / attempts | Actual job-min | শতাংশ (approx.) | মন্তব্য |
|---|---:|---:|---:|---|
| `unified-pipeline.yml` | 130 / 159 | **1,312.6** | **85.1%** | 79 dispatch, 31 PR (historical), 16 push, 3 repo-dispatch, 1 schedule |
| `ops-maintenance.yml` | 4 / 4 | **125.7** | 8.1% | 3 failure, 1 success; ~5.6 min self-hosted সহ |
| `pr-queue-controller.yml` | 94 / 94 | **44.5** | 2.9% | 74 `workflow_run`, 20 review |
| `pr-queue-events.yml` | 199 / 200 | **40.4** | 2.6% | 100 skipped run; high-frequency relay |
| `security-scan.yml` | 9 / 9 | **9.5** | 0.6% | Historical 4 startup_failure; #2232-এর পরের 5/5 PR success |
| `cross-repo-issue-sync.yml` | 172 / 172 | **5.4** | 0.4% | Issue semantics এই runbook-এর redesign scope-এর বাইরে |
| `db-backup.yml` | 2 / 2 | **4.5** | 0.3% | Schedule + manual |
| **মোট** | **610 / 640** | **1,542.6** | **100%** | **1,537.0 hosted Linux-x64 + 5.6 self-hosted** (raw completed-job sum: **1,536.97**) |

এটি **25.71 runner-hours/day**: 24 ঘণ্টায় ছড়ালে **1.07 average busy runners**, সব কাজ 8-hour active window-এ এলে **3.21 average busy runners**। Billing rounding capacity যোগ করে না; pool sizing actual execution ও burst queue দিয়ে হবে।

### 2.2 Snapshot B — unified per-job rounding

কয়েক মিনিট পরের unified scan (**131 runs / 160 attempts**, একটি in-progress run সহ):

- **6,285 returned job records**; **1,916 nonzero hosted job attempts**।
- Nonzero hosted attempts-এর **573টি ≤15s**, **978টি 15–60s**, **365টি >60s**—অর্থাৎ **1,551 / 1,916 (81.0%) এক মিনিট বা কম**, তবু Private-এ প্রতিটি অন্তত 1 billable minute।
- **1,315.7 actual hosted minutes → 2,521 projected SLE minutes (1.92×)**।
- Frozen boundary-তে in-progress run-এর **3.1 actual / 7 SLE** বাদ দিলে completed-work comparable figure **1,312.6 actual / 2,514 SLE**।

| Unified event (mixed historical window) | Actual min | Projected SLE | Interpretation |
|---|---:|---:|---|
| `workflow_dispatch` | 636.3 | **1,199** | Queue wake/recovery/manual; #2231-এর পরে প্রধান PR lane |
| `pull_request` | 495.9 | **883** | #2231-এর আগের historical runs; এখন current trigger নয় |
| `push` | 156.5 | **384** | 16 runs = গড়ে **24 SLE/push**, actual গড়ে 9.8 min |
| `schedule` | 15.3 | **28** | Nightly unified leg |
| `repository_dispatch` | 11.6 | **27** | Cross-repo main event |
| `success` | 736.0 | 1,365 | প্রয়োজনীয় verified work + reuse/no-op overhead |
| `failure` | 315.3 | **658** | সব failure waste নয়; deterministic repeat failure আলাদা lever |
| `cancelled` | 261.2 | **491** | Stale-head cancellation দরকারি, কিন্তু দেরিতে cancel হলে সম্পন্ন compute ফেরত আসে না |
| `in_progress` | 3.1 | 7 | Frozen comparable total থেকে বাদ |

### 2.3 Frozen completed-work reconstruction — unified + বাকি workflows

Non-unified workflows-এর একই window-তে প্রতিটি attempt/job পুনর্গণনায় **480 runs / 481 attempts / 1,259 job records / 0 errors**, **224.4 raw hosted actual (displayed workflow-row sum 224.3) → 591 SLE** পাওয়া গেছে। এতে self-hosted ~5.6 min নেই। **Display-rounding reconciliation:** এক দশমিক workflow rows যোগ করলে non-Unified `224.3` ও hosted total `1,536.9` দেখায়; raw job-seconds যোগ করলে non-Unified **`224.4000`**, Unified **`1,312.5667`**, hosted মোট **`1,536.9667 → 1,537.0`**, self-hosted **`5.6167`**, সব runner মোট **`1,542.5833 → 1,542.6`**। Headline-এ raw total (`1,537.0`) ব্যবহৃত হয়েছে; SLE প্রতি job-এ integer হওয়ায় দুই পদ্ধতিতেই **`3,105`**।

| Workflow | Hosted actual min/day | Projected Private SLE/day | Rounding amplification | প্রধান structural cause |
|---|---:|---:|---:|---|
| Unified (completed only) | 1,312.6 | **2,514** | 1.92× | Heavy fan-out + preflight + microjobs + churn |
| Ops maintenance | 120.0 | **192** | 1.60× | 103 active jobs-এর 91টি ≤60s; দুটি full-suite execution 74.0 min |
| PR queue controller | 44.5 | **188** | **4.22×** | প্রতি run-এ warning-summary (94 SLE) + ছোট relay jobs |
| PR queue events | 40.4 | **97** | 2.40× | 96 active jobs-এর 95টি ≤60s |
| Security Scan | 9.5 | **18** | 1.89× | PR-only Trivy/OSV/summary; pre-#2232 startup failures সহ |
| Cross-repo issue sync | 5.4 | **89** | **16.48×** | 89টি ≤60s relay; গড়ে ~3.6s execution |
| DB backup | 4.5 | **7** | 1.56× | Backup + আলাদা warning-summary |
| **মোট completed hosted (raw seconds)** | **1,537.0** (`1,536.97`) | **3,105** | **2.02×** | **~1,568.0 SLE/day কেবল rounding delta** |

**Timestamp precision:** এই reconstruction-এ 10টি completed Unified hosted job-এর observed duration ঠিক whole-minute boundary-তে ছিল। তাই `3,105` হলো nominal timestamp-derived point estimate; second-resolution ambiguity-র theoretical envelope **3,095–3,115 SLE/day**, এবং conservative circuit-style total **3,115 SLE**। এটি মূল structural সিদ্ধান্ত বদলায় না; invoice-equivalence কেবল enhanced billing usage/CSV দিয়ে প্রমাণ হবে।

**Historical hotspots (unified, Snapshot B):**

| Job | Active attempts | Actual min | Projected SLE | Amplification |
|---|---:|---:|---:|---:|
| Heavy battery (`battery`) | 70 | 191.8 | 228 | 1.19× |
| CodeQL Python | 70 | 150.2 | 195 | 1.30× |
| Fast Safety Gate | 78 | 150.9 | 188 | 1.25× |
| Scoped governance & contracts | 86 | 116.8 | 161 | 1.38× |
| 4-Level preflight | 154 | 78.2 | 159 | 2.03× |
| Cheap fatal gate | 135 | 70.3 | 135 | 1.92× |
| Heavy battery (`guards`) | 70 | 96.4 | 130 | 1.35× |
| Guardian preflight | 110 | 38.8 | 110 | 2.83× |
| Deployment SSOT drift | 89 | 15.5 | 89 | **5.75×** |
| Edge-Gateway TS gate | 85 | 35.6 | 85 | 2.39× |
| Warning summary | 84 | 37.7 | 84 | 2.23× |
| CodeQL JS/TS | 71 | 23.6 | 80 | 3.39× |
| Runtime readiness | 79 | 43.7 | 79 | 1.81× |
| `PR Verification` | 76 | **4.4** | **76** | **17.40×** |
| Dispatch required-check bridge | 70 | **6.2** | **70** | **11.38×** |

### 2.4 Post-#2231 fixed cohort — current behavior, 24h steady-state নয়

**Window:** `[2026-12-12T21:08:55Z, 2026-12-13T02:23:10Z)` = **5.2375 hours**। Window-তে তৈরি সব completed unified run নেওয়া হয়েছে; 3টি cancelled-before-jobs attempt-এর job record নেই। #2232 এই window-এর মাঝে merge হয়েছে—তাই এটিও পুরোপুরি homogeneous নয়।

| পরিমাপ | ফল |
|---|---:|
| Runs / attempts / job records | **86 / 107 / 4,166** |
| Outcome | **32 success / 23 failure / 31 cancelled** |
| Event | **74 `workflow_dispatch` (95 attempts), 10 `push`, 2 `repository_dispatch`** |
| Hosted actual → projected SLE | **676.3 → 1,340 (1.98×)** |
| Dispatch only | **587.8 actual → 1,117 SLE** |
| Push only | **79.6 actual → 204 SLE; 10/10 failure** |
| Same-PR + same-head repeat records | **11 runs / 85.1 actual / 157 SLE investigation upper bound** |
| PR #2233 burst | **20 runs / 27 attempts / 15 unique heads / 14 cancelled / 330 SLE** |
| PR #2235 burst | **12 runs / 13 attempts / 12 unique heads / 8 failure / 132 SLE** |

**Run elapsed stratification (`updated_at − run_started_at`, queue-before-run বাদ):**

| Dispatch class | Outcome | n | p50 | p90 | Max |
|---|---|---:|---:|---:|---:|
| Full heavy battery | success | 11 | **5.47m** | **5.98m** | 6.78m |
| Full heavy battery | failure | 8 | 5.28m | 5.85m | 5.90m |
| Full heavy battery | cancelled | 14 | 4.94m | 6.08m | 6.48m |
| Light/WAITING | success | 20 | **1.23m** | 2.63m | 5.47m |
| সব dispatch | success | 32 | 1.85m | 5.74m | 6.78m |

**Failure Pareto:** 10/10 push-এ `Mesh parity gate` লাল (মাত্র 2.4 actual min, কিন্তু পুরো run fan-out আগেই খরচ); 4টি `Deploy and verify Render (core)` failure = 9.3 min; 3টি legacy patch sync failure। Dispatch-এ 11টি failed Python CodeQL attempt = **28.1 min**, 8টি fatal-gate failure, 18টি downstream `PR Verification` failure (মূল কারণ নয়, rollup)। Cancelled runs-এর ভেতরেও **197.4 actual min jobs ইতিমধ্যে success**, 26.1 min failure এবং 37.8 min cancelled হয়েছিল—late cancellation-এর opportunity cost স্পষ্ট।

**এই 5.2375-hour high-churn development window-কে 24h বা monthly rate-এ scale করা নিষিদ্ধ।** পরবর্তী gate হলো #2231/#2232 settled অবস্থায় অন্তত **7 সম্পূর্ণ দিন**, এবং #2220-এর পরবর্তী বড় changes আলাদা change-point হিসেবে চিহ্নিত করা।

### 2.5 ইতিমধ্যে landed — যা আবার propose করা যাবে না

| Change | Already landed behavior | এখন যা দাবি করা যায় / যায় না |
|---|---|---|
| **#2231** | Unified `pull_request` সরানো; `pr-queue-events` থেকে Rank-1, Rank-2 pre-run, admin-hold ও recovery-তে normalized PR context সহ dispatch; per-PR cancellation | Direct PR + dispatch double execution structurally বন্ধ। কিন্তু dispatch count, repeat same-head ও cancelled cost এখনো measured problem; `883 SLE/day` automatically saved নয় |
| **#2232** | Security Scan main-push/no-op waste cleanup; Security Scan reporting ও merge-status reporting সংশোধন | Post-change query-তে Security Scan **5/5 PR success**। ছোট job runtime saving ও correctness gain; matched before/after না থাকায় exact SLE saving দাবি নয় |
| **#2220 earlier steps** | Rank-1/controlled parallel CI, admin early hold, deploy-config path flag, uv heavy install, budgeted pytest + stall dump, verified-tree push reuse, disjoint base-refresh reuse, heavy shards | ভালো foundation; current YAML-এ এগুলো retain। Issue-এর পুরোনো `13→9m`, `11.9→5m`, `200→10m/day` estimates নতুন cohort দিয়ে re-verify না করে final baseline নয় |
| **#2235 (open)** | Retention policy: প্রতি pipeline last-10 nightly + retained failed-run signature dedupe | **Execution dedupe নয়**। এর purge code duplicate করবেন না; durable metrics older logs মুছে গেলেও থাকবে |

---

## 3. Current control-plane ও runner reality

### 3.1 Nominal “4-level” resolver-এর effective graph

`scripts/ci/resolve_execution_tier.py` ও unified wiring-এ:

1. `ALLOW_LOCAL_CI` শুধু trusted `main` schedule/manual-এ true; PR-mode dispatch-এ false।
2. PR execution `local-self-hosted` probe এড়িয়ে সরাসরি `github-ubuntu-render-backend` পায়।
3. `get_render_quota_remaining()` সবসময় `known=False`; তাই **Priority 2 (`render-ci-runner`) dormant**।
4. Unknown quota-তে line 76 early return করায় **Priority 4 (`github-ubuntu-emergency`) unreachable**।
5. `verify-pr` আবার hard-require করে `TIER == "github-ubuntu-render-backend"`—শুধু label বদলে PR-কে self-hosted করা যাবে না।
6. Local heavy job Windows PowerShell, hosted heavy job Linux bash; দুটি আলাদা environment/test composition। Local failure পুরো pipeline `force_cloud=true`-তে আবার চালায়।
7. Priority 2 হলেও trigger job নিজে `ubuntu-24.04`-এ `RENDER_WAIT=1` নিয়ে সর্বোচ্চ 900s অপেক্ষা করে—Render compute চললেও GitHub-hosted wait bill হতে পারে। Priority 3 নামে “Render Backend” থাকলেও tests আসলে GitHub Ubuntu-তে চলে।

**Target state:** priority-label simulation নয়; explicit trust-aware execution plan:

```text
EPHEMERAL_PRIMARY → OPTIONAL_EPHEMERAL_SECONDARY → WAITING_FOR_RUNNER
                                                   └─ owner-only, budgeted HOSTED_BREAK_GLASS
```

### 3.2 Kiri gap

বর্তমান `infrastructure/ci-runner/`: Ubuntu 24.04 / runner `2.338.2`, labels `self-hosted, local-pc, kiri, linux`, persistent `run.sh`, `--restart unless-stopped`, passwordless container `runner` sudo, reused `_work`। এটি:

- one-job GitHub registration হলেও clean host/VM guarantee দেয় না;
- previous job-এর malware, credential, daemon, modified toolcache বা cache পরের job-এ থাকতে পারে;
- PR/untrusted Public-origin code এবং production credential—একই host trust domain-এ রাখে না বলেও personal host compromise blast radius বড়;
- PowerShell বনাম bash behavior drift তৈরি করে।

Phase 2-তে persistent Kiri deregister + host wipe/reimage ছাড়া “ephemeral” label যোগ করা **অগ্রহণযোগ্য shortcut**।

### 3.3 Immediate secret-boundary finding (optimization-এর আগে fix)

Current `cdc7afd…` caller audit-এ Render drift check-এর বাইরেও PR-capable jobs-এ secret-bearing env/reusable inputs আছে। এগুলো observed exposure **paths**, exfiltration-এর প্রমাণ নয়; তবু T1/T2 one-job self-hosted PR routing চালুর **আগে** সবগুলো close করতে হবে:

| Current job / lane | Secret-bearing wiring | Required target split |
|---|---|---|
| `sync-deployment-config-check` (`ci-ops-sync`-এ `secrets: inherit`) | PR tested revision-এর script-এর সঙ্গে `RENDER_API_KEY` | PR-এ offline deterministic SSOT; live drift pinned `main` T3/T4/T5 |
| চারটি heavy lane | `MCP_TOWER_AUTH_TOKEN` PR battery/guards environment-এ | PR-এ in-VM/mock Tower; real authenticated integration merged `main` T3 |
| `syntax-and-governance-gate` | `DATABASE_URL`, `SUPABASE_DATABASE_URL_POOLER` | PR roster secret-free offline/mock; unused env remove; live schema/DB checks T3 |
| `guardian-preflight` | Infisical export, Supabase service-role ও provider/LLM keys | Existing check ID-এ offline PR preflight; live Guardian pinned `main` scripts/sanitized metadata সহ T3/T4, PR code/vault export একসঙ্গে নয় |
| `ai-pr-review` | Infisical + Gemini/Groq/OpenAI credentials | Trusted review service/pinned-main control lane API থেকে minimized diff নেয়; PR checkout/execution-এ provider credential `0` |
| Mirror/queue/ops/CD callers | `secrets: inherit` / App-key pools / PAT fallbacks | Explicit secret inputs, separate T4/T5 identities; test workers-এ App private key বা PAT `0` |
| `verified-tree-<tree>` reuse proof | Current `verified_tree_proof.py` name + same-repo Unified PR-run + expiry দেখে; signed JSON content, run conclusion, exact job-set/workflow/image/policy bind নয় | Artifact capability/name-কে authority নয়; T4-only broker-signed receipt + source landing run/job/digest/content verification; invalid/missing ⇒ full CI |

**নিরাপদ rule:** PR-এ empty secrets, `id-token: none`, read-only token; tested PR revision-এর কোনো script live credential পাবে না। Static secret-flow guard প্রতিটি caller→reusable workflow→step env trace করবে, আর trusted-main/PR job split-এর পরে secret reference থাকলে fail-closed। Existing App/Infisical/DB/provider token-এর past PR exposure review ও rotation Phase 0/R0-এর অংশ।

---

## 4. Target pipeline shape

### 4.1 Control ও execution আলাদা করুন

```text
PR / push / schedule / manual event
   │
   ▼
Trusted Orchestrator (pinned main only; no PR code; per-PR lease)
   ├─ normalize + revalidate head/base/workflow SHA
   ├─ 15s ingress coalescing for event bursts; latest head wins BEFORE run creation
   ├─ idempotency key + durable CIIntent state machine
   ├─ path/language/impact manifest + recovery/reuse verdict
   └─ emit immutable signed Plan JSON (digest + expiry)
   │
   ▼
unified-pipeline.yml (one plan validation job; stable required check names)
   ├─ fatal-gate (all non-draft PRs; cheap fail-fast)
   ├─ guardian-preflight (offline PR preflight; live Guardian split to trusted T3/T4)
   ├─ contracts-and-boundaries (runtime + governance + affected Edge TS)
   ├─ fast-gate
   ├─ reusable _ci-verify-linux.yml [battery + guards dynamic shards]
   ├─ codeql [dynamic changed-language matrix, licensed lane only]
   ├─ affected mirror/ops/deploy jobs (plan flags, not unconditional no-ops)
   ├─ PR Verification / PR Landing Decision (unchanged contexts during migration)
   └─ terminal check relay + warning-summary STEP (not another summary job)
```

**Do not optimize away independent evidence.** Plan JSON acceleration মাত্র; final landing guard immutable `(head_sha, base_sha, tested_merge_sha, workflow_sha, policy_version)` আবার যাচাই করবে। Unknown/API error মানে reuse নয়; full verification বা honest blocked।

### 4.2 Illustrative planner outputs ও dynamic CodeQL matrix

নিচের YAML target contract-এর sketch—সরাসরি paste করে deploy করার patch নয়। Existing job names/recovery map/rulesets dual-write ছাড়া বদলাবে না।

```yaml
# Stage 0: one trusted Linux planner; tool dependencies pre-baked in the image.
plan:
  name: "Tier 1: Execution Plan & PR Context"
  runs-on:
    group: supremeai-private
    labels: [supremeai-ephemeral, control-v1]
  permissions:
    contents: read
    pull-requests: read
    id-token: none
  outputs:
    plan_digest: ${{ steps.plan.outputs.digest }}
    tested_sha: ${{ steps.plan.outputs.tested_sha }}
    is_pr: ${{ steps.plan.outputs.is_pr }}
    queue_eligible: ${{ steps.plan.outputs.queue_eligible }}
    reuse_mode: ${{ steps.plan.outputs.reuse_mode }}
    recovery_codeql: ${{ steps.plan.outputs.recovery_codeql }}
    codeql_languages: ${{ steps.plan.outputs.codeql_languages }} # JSON: [], ["python"], ...
    edge_changed: ${{ steps.plan.outputs.edge_changed }}
    deploy_live_check_allowed: ${{ steps.plan.outputs.deploy_live_check_allowed }}
  steps:
    - uses: actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09 # v5; keep current pin policy
      with:
        ref: ${{ github.sha }} # immutable event/default-branch workflow commit; never moving `main`
        persist-credentials: false
    - id: plan
      env:
        GH_TOKEN: ${{ github.token }}
        INPUT_PR_NUMBER: ${{ inputs.pr_number || '' }}
        INPUT_PR_HEAD_SHA: ${{ inputs.pr_head_sha || '' }}
      # Broker/orchestrator owns the signing key and CIIntent. This pinned-main job
      # retrieves + independently recomputes/verifies the signed plan; PR code cannot mint it.
      run: >-
        python3 scripts/ci/validate_execution_plan.py
        --write "$RUNNER_TEMP/plan.json" --github-output "$GITHUB_OUTPUT"
    - name: Publish verified plan receipt
      uses: actions/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a # current dominant repo pin
      with:
        name: execution-plan-${{ steps.plan.outputs.digest }}
        path: ${{ runner.temp }}/plan.json
        retention-days: 1
        if-no-files-found: error

# Filter BEFORE paid runner allocation, not after a fetch-depth:0 checkout inside each matrix leg.
codeql:
  name: "Analyze (${{ matrix.language }})"
  needs: [plan, fatal-gate, guardian-preflight]
  if: >-
    always() && !cancelled() &&
    needs.plan.outputs.codeql_languages != '[]' &&
    needs.plan.outputs.reuse_mode != 'true' &&
    needs.fatal-gate.result == 'success' &&
    (needs.guardian-preflight.result == 'success' || needs.plan.outputs.recovery_codeql == 'true')
  strategy:
    fail-fast: false
    matrix:
      language: ${{ fromJSON(needs.plan.outputs.codeql_languages) }}
  runs-on:
    group: supremeai-private
    labels: [supremeai-ephemeral, ci-pr-security-v1]
  permissions:
    contents: read
    security-events: write
    actions: read
    id-token: none
  steps:
    - uses: actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09 # v5
      with:
        ref: ${{ needs.plan.outputs.tested_sha }}
        fetch-depth: 1
        persist-credentials: false
    - name: Download signed changed-file manifest
      uses: actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333 # current repo pin
      with:
        name: execution-plan-${{ needs.plan.outputs.plan_digest }}
    # Initialize/autobuild/analyze only for the selected language; verify plan digest + tested_sha.
    # Diff API/manifest unavailable => planner selects BOTH languages (fail closed), never zero.
```

Empty matrix-এ job যেন `if` stage-এই skip হয় তার hermetic workflow test থাকবে। CodeQL `fetch-depth: 1` কেবল তখনই যখন selected language-এর analysis ও `security_gate.py` planner manifest দিয়ে exact same SARIF verdict দেয়; নইলে required minimal fetch depth প্রমাণ করে নিন।

**Plan ও CodeQL authority:** Plan signature হবে broker-held Ed25519 key (TPM/OS key store) দিয়ে canonical JSON-এর ওপর; public key + `policy_version` pinned governance config-এ। Signature `(repo_id, run_id, run_attempt, github.sha, workflow_sha, tested_sha, base_sha, plan_digest, expiry)` bind করবে; artifact upload নিজে signature নয়। CodeQL-এর `ci-pr-security-v1` sublane-এ `security-events:write` ছাড়া অন্য write/secrets `0`; workflow, CodeQL config/query pack এবং action pins `github.sha` থেকে আসবে। বর্তমান Python/JS interpreted languages-এ PR-controlled arbitrary `autobuild` চালাবেন না; ভবিষ্যতে compiled build দরকার হলে tokenless build sandbox ও trusted analysis/upload stage আলাদা করুন।

### 4.3 একটি reusable Linux battery, চারটি duplicate lane নয়

`render-heavy-gate`, `render-heavy-gate-render-ci`, `render-heavy-gate-fallback`, `render-heavy-gate-emergency` একত্র করে `_ci-verify-linux.yml` তৈরি করুন:

- একই Ubuntu LTS base, bash, lockfiles, pinned `uv`, `run_pytest_budgeted.py`, coverage profile, import-time ratchet, contract fuzz ও failure annotations PR/main উভয়ে।
- Inputs: `tested_sha`, `base_sha`, `profile=pr|nightly|main`, `shards_json`, `plan_digest`; কোনো runner-specific test list নয়।
- `battery` ও `guards` default shards retain; measured deterministic test-time balancing পরে 3–4 shards পর্যন্ত বাড়াতে পারে **self-hosted-এ**। Hosted break-glass-এ rounded-cost cap মেনে কম shard।
- Local infrastructure fault (`RUNNER_LOST`, VM boot failure, power/network) আর test assertion failure আলাদা। Test failure কখনো cloud-এ গিয়ে “হয়তো পাস করবে” rerun পাবে না।
- Infrastructure loss-এ GitHub-এর one-job runner requeue limitation মানে orchestrator নতুন attempt শুধু failed shard-এর জন্য তৈরি করবে; exact artifact/test receipt দিয়ে সব সবুজ shard আবার নয়। সর্বোচ্চ **1 infrastructure retry per shard/SHA**।
- `verify-pr` runner-name string নয়, plan receipt + সব required shard results + allowed trust lane যাচাই করবে। Hosted/self-hosted উভয় ক্ষেত্রেই একই semantic contract।

### 4.4 Warning-summary job → terminal step

Historical completed window-তে standalone summaries:

| Workflow | Actual min/day | SLE/day |
|---|---:|---:|
| Unified | 37.7 | **84** |
| PR queue controller | 16.8 | **94** |
| Ops maintenance | 1.9 | **4** |
| Security Scan | 0.7 | **5** |
| DB backup | 0.4 | **2** |
| **মোট** | **57.5** | **189** |

সবগুলোর `rounded == active job count`; অর্থাৎ প্রতিটি ≤60s হলেও 1 SLE। `Summarize Workflow Warnings` gate নয়। এটিকে shared composite **step** হিসেবে existing terminal job-এ `if: always()` দিয়ে বসান; high-frequency `pr-queue-events`-এর মতো controller-এ আলাদা summary রাখবেন না। Nightly consolidated annotation report optional। কোনো নতুন `workflow_run` summary workflow তৈরি করবেন না—সেটি আবার runner/job যোগ করে।

Expected mechanism saving: run volume অপরিবর্তিত থাকলে **~189 SLE/day historical-equivalent**, actual API work একই terminal job-এর ভেতরে সামান্য যোগ হবে। অন্য lever-এর সঙ্গে additive নয় যদি run count-ও কমে।

---

## 5. Ranked optimization backlog ও savings model

### 5.1 Non-additive opportunity table

সব figures নিচে **historical daily-equivalent mechanism ranges**, assumption সহ; landed savings নয়। Run-volume reduction একই minutes-কে একাধিক row-তে গণনা করতে পারে বলে সরাসরি যোগ করবেন না।

| ID / priority | Lever | Assumption ও mechanism | Historical-equivalent opportunity | Wall-clock effect | Confidence / validation |
|---|---|---|---:|---|---|
| **L1 / P0** | Durable telemetry + summary jobs fold into steps | 189টি ≤60s summary job বাদ; verdict/gate অপরিবর্তিত | **~189 SLE/day** | 1 job tail কম; ~5–20s/run | High; run-by-run context diff |
| **L2 / P0** | Pre-dispatch idempotency + 10–20s event coalescing + retry taxonomy | Same `(PR,head,base,workflow,policy)` active/successful intent reuse; deterministic failure auto-rerun `0`; transient max1 | **200–400 SLE/day scenario**; cancelled 491 ও repeat 157-এর সঙ্গে overlap | Queue churn কমে; latest head দ্রুত stable | Medium; 7-day matched cohort |
| **L3 / P0** | Route all routine Private engineering CI + queue/control to ephemeral self-hosted | ≥99.5% routine hosted engineering attempts অপসারণ; automatic hosted fallback `0` | **>98% total reduction প্রয়োজন**; target budget §7 দেখুন | Warm image-এ neutral/better; cold pool queue হতে পারে | High billing mechanism; hardware benchmark needed |
| **L4 / P1** | Merge compatible `runtime-readiness` + `syntax-and-governance` + affected `edge-gateway` | 3 jobs → 1 `contracts-and-boundaries`; combined p95 heavy/CodeQL critical path-এর নিচে থাকে | **90–140 SLE/day** + 30–60 actual min setup/checkout | 0 বা negative regression শর্তে allowed | Medium-high; paired critical-path trace |
| **L5 / P1** | Dynamic CodeQL language matrix + planner manifest + minimal fetch | 30–50% scans এক language/neither; no-language leg runner পায় না; diff unknown ⇒ both | **70–125 SLE/day** scenario; 20–45 actual min | No-language PR দ্রুত; heavy PR critical path ছোট | Medium; PR language distribution + SARIF parity |
| **L6 / P1** | Prebuilt signed CI images + `uv` everywhere + sparse/shallow checkout | Weekly digest-pinned toolchain; fast-gate Semgrep venv/pip ও full clones বাদ | **80–180 SLE/day**, মূলত **140–220 actual min/day** | ~15–45s/job setup কম; cold boot <45s target | Medium; cold/warm benchmark |
| **L7 / P1** | One Linux reusable battery; remove forced whole-cloud rerun & dormant Render wait | Local/hosted parity; failed shard only infra retry; synchronous hosted wait বাদ | Duplicate full rerun প্রতি ঘটনায় **~20–70 SLE** + wait cap; historical rate unknown | Full rerun বাদ; OS drift কম | High mechanism; rate instrument করতে হবে |
| **L8 / P1** | Main-push plan-driven ops/deploy fan-out | No-op mirror/endpoint/patch checks skip; queue refresh+self-heal+advance এক job; deploy plan+registration এক job | **40–90 SLE/day** beyond L1; legacy patch retirement আলাদা | কম serial control tail | Medium-high; 16-push replay |
| **L9 / P1** | Queue controller/events consolidation | Approval hold-release+wake এক job; duplicate queue scans/token installs বাদ; L1-এর 94 বাদ | **45–85 SLE/day** additional across controller+events | Wake lag কম বা সমান | Medium; event ordering tests |
| **L10 / P2** | Nightly ops microjob consolidation + full-suite 4-way self-hosted sharding | 91টি ≤60s ops jobs capability/permission অনুযায়ী group; full-suite coverage/JUnit/ratchet union | **55–80 SLE/day** beyond L1 | Full-suite **~37m → target ≤15m**; runner-min ~same/+5–15% | Medium; exact coverage/result union proof |
| **L11 / P0 security** | PR offline SSOT বনাম trusted-main live Render drift split | PR code কখনো `RENDER_API_KEY` পায় না; workflow-only CI PR-এ live API check নয় | Post-change SSOT **42 SLE/5.24h** hotspot-এর অংশ; **20–50 SLE/day scenario** | PR critical path থেকে live API বাদ | High safety; path replay |
| **L12 / P2** | `ubuntu-slim` for unavoidable hosted microjobs only | Unprivileged, minimal tools, no DinD/sudo, ≤15m | Eligible hosted microjob cost **−66.7%**; rounding এখনো 1 min/job | 1 CPU তাই খালি ছোট job-এ neutral | High rate fact; job compatibility test |

**Why runtime-only cannot pass:** L1–L12 দিয়ে hosted demand 50% কমলেও historical `3,105 → ~1,553 SLE/day ≈ 46,575/month`—তখনো 2,000-এর 23 গুণের বেশি। Self-hosted execution এবং no-automatic-hosted-fallback মূল সমাধান; YAML optimization latency, outage resilience ও residual budget কমায়।

### 5.2 L2 — Idempotent CIIntent state machine

`pr_ci_dispatch.py`, `queue_landing_hold.py`, `sync_pr_queue_labels.py --wake-waiting`, `pr_ci_runs.py --after-update`, `bounded_pr_recovery.py` এবং manual rerun—সব একই writer contract ব্যবহার করবে।

```text
IntentKey = (repo_id, pr_number, head_sha, base_sha, workflow_sha, policy_version)
States    = PROPOSED → LEASED → DISPATCHED → RUNNING
                     → SUCCEEDED | DETERMINISTIC_FAILED | INFRA_RETRYABLE | SUPERSEDED | CLOSED
```

Rules:

1. **Ingress coalescing:** `opened/synchronize/labeled/edited/base/update-branch` burst-এ 15s debounce; lock-এর ভেতরে আবার live PR পড়ে latest non-draft open head/base নিন। Security owner-release বা explicit Rank-1 wake অতিরিক্ত 15s অপেক্ষা করতে পারে না—একই lock-এ active intent থাকলে attach/reuse করুন।
2. **Same head ≠ always same work:** `base_sha` বা workflow/policy বদলালে নতুন key। তবে `base_refresh_reuse.py` provably disjoint proof দিলে নতুন cheap/reuse intent—full battery নয়।
3. **Before run creation:** exact key-এর active run বা complete verified receipt থাকলে নতুন dispatch নয়। Existing run-এর terminal status API call এবং PR live head দুটোই মেলাতে হবে।
4. **Supersede:** নতুন head confirmed হলে পুরোনো run cancel; in-run `superseded_run_guard.py` defense-in-depth থাকবে। পুরোনো attempt শেষে এসে নতুন run-কে cancel করতে পারবে না—monotonic intent generation compare করুন।
5. **Failure taxonomy:**
   - `TEST_ASSERTION`, `COVERAGE`, `CODEQL_HIGH`, `GOVERNANCE`, `MERGE_CONFLICT`, `OWNER_HOLD`: deterministic → auto rerun **0**; নতুন head/reviewed recovery ছাড়া লাল/held।
   - `GITHUB_429/5XX`, `PACKAGE_MIRROR_TIMEOUT`, `RUNNER_LOST`, `VM_BOOT_FAILED`, `OIDC_TRANSIENT`: classified transient → backoff `30s, 120s`, মোট **1 retry**, শুধু affected shard/job।
   - `UNKNOWN`: deterministic/unsafe হিসেবে থামে; blind retry নয়।
6. **Per-SHA budget:** `(head_sha, failure_signature)`-এ সর্বোচ্চ 1 auto recovery; human “Re-run” separate reason code ও audit actor পায়।
7. **Storage:** Orchestrator-এর small durable transactional DB/Lease store (SQLite single-writer HA replica বা existing approved durable store); GitHub comment/label truth নয়। GitHub unavailable হলে new dispatch fail-closed হিসেবে নয়, **fail-paused**—কোনো merge/deploy authorization দেওয়া হয় না।
8. **Metrics before #2235 purge:** প্রতিটি terminal transition minimal JSON receipt লিখবে; logs delete হলেও `(IntentKey, timings, job attempts, failure signature)` থাকবে।

### 5.3 L4 — Job graph consolidation without slowing the critical path

Historical dispatch critical path heavy + CodeQL (~2.5–4m execution)। তাই:

- **Keep separate:** `fatal-gate` (সব PR-এ early failure), `fast-gate` (~1.9m), heavy `battery` (~2.7m), heavy `guards`, selected CodeQL।
- **Candidate merge:** `runtime-readiness` (~0.55m avg) + `syntax-and-governance-gate` (~1.36m) + affected `edge-gateway-gate` (~0.42m)। এক checkout, এক Python/Node toolchain; sequential internal steps fail-fast; expected ~1.8–2.3m। **আগে §3.3-এর DB/Supabase/live-probe secrets সরিয়ে hermetic/mock বানান**—merged job permissions/secrets-এর union নেবে না; যে step-এর live secret বা broader permission দরকার সেটি T3/T4-এ আলাদা থাকবে।
- **Gate:** merged job-এর p95 ≤ existing full-battery p95 critical path এবং full-PR wall p90 >3% বাড়লে Edge আবার split। Check name change হলে required-check migration §10 মেনে dual-write।
- **Do not blindly merge:** `rank-landing-gate` ও `merge-verified-pr`। Lock-এর বাইরে live Rank-1 filter এবং lock-এর ভেতরে fresh merge-time recheck দুটোর আলাদা race-safety উদ্দেশ্য আছে। External transactional landing lock প্রমাণিত হলে পরে simplify করা যাবে।
- **Do not give test jobs `actions:write`:** Tier-1 step-এ নিজেকে cancel করানোর জন্য PR code-এর job-এ broad write token দেবেন না। Trusted orchestrator `workflow_job` failure webhook দেখে run cancel করতে পারে; সেটি না হওয়া পর্যন্ত existing cancel job self-hosted control lane-এ রাখুন।
- **`PR Verification` keep stable:** 4.4 actual→76 SLE দেখে check মুছে ফেলা governance shortcut হবে। প্রথমে self-hosted control lane-এ নিন; পরে single canonical Check Run ADR হলে dual-write করুন।

### 5.4 L6 — Image, dependency ও checkout discipline

**Weekly signed images (separate PR + SBOM + digest allowlist):**

| Image | Pre-baked | Runtime rule |
|---|---|---|
| `ci-control` | Python, PyYAML, `gh`, queue/guard stdlib tooling | Pinned `main` scripts only; minimal job-scoped App token |
| `ci-python` | Python, `uv==0.13.9` (বা তখনকার approved pin), lock-resolved wheel CAS, ruff, pytest plugins, Semgrep | `uv pip install`/venv warm target <10s; fallback pip timing record |
| `ci-node-edge` | Node/pnpm, lock-store, TypeScript/Vitest/Playwright Chromium | Lock hash + image digest cache key; browser deps preinstalled |
| `ci-codeql` | Entitled CodeQL bundle, Python/JS extractors, RAM/CPU tuned | শুধু licensed Private lane; DB PR trust lanes-এ share নয় |

- Full `fetch-depth: 0` default বাদ। Changed-file manifest planner থেকে; merge-base দরকারি guard-এর জন্য deterministic `base_sha` shallow fetch। History-sensitive guard explicit allowlist ও measured depth পাবে।
- একই `select-gh-token`, checkout, `pip install PyYAML` 5–8টি control job-এ নয়—এক planner/queue job।
- Cold vs warm আলাদা মাপুন: VM boot, runner registration, checkout, dependency resolve, test, artifact upload, VM destroy।
- **Cache trust:** untrusted PR main-এর writable cache পায় না। Read-only content-addressed wheel/npm/OCI mirror + per-job disposable cache; key `(os,arch,image_digest,lock_sha,toolchain)`। `.git`, credentials, `.env`, tokens, host `_work` কখনো cache নয়।
- Cache/storage GB ও hit ratio আলাদা dashboard; 135MB cache restore ছোট wheel-এর চেয়ে ধীর হওয়ার existing #1466 শিক্ষা মেনে “সব cache” নয়, measured cache।

### 5.5 L8 — Main push ও CD

Historical 16 pushes: **156.5 actual → 384 SLE**; প্রতিটি push-এ ~15–38 SLE micro/deploy fan-out। Current verified-tree proof retain করে:

1. **Planner flags:** `render_changed`, `edge_changed`, `mirror_changed`, `public_endpoints_changed`, `deploy_config_changed`, `patches_changed`। Tree/blob equal no-op হলে runner job তৈরি নয়। Top-level workflow skip নয়, কারণ Rank-1 queue refresh docs-only merge-এও প্রয়োজন হতে পারে।
2. **Queue ops control unit:** `auto-update-open-prs` → `queue-advance`-এর compatible metadata steps এক T4 job-এ একত্র করুন। কিন্তু secret-free `self-heal-plan` PR code চালায় এবং privileged `self-heal-apply` write credential ধরে—**এই দুটিকে এক job/VM/token-এ merge করবেন না**। Zero-hold pre-count planner-এ দুটোকেই `if`-skip করুন; hold থাকলে আলাদা T1 plan artifact → pinned-main T4 apply job (fresh OIDC/App token, plan digest/expiry recheck) চলবে।
3. **Deploy planning:** `Check Render target registration` + `Post-Merge: Plan changed Render services` এক trusted planner job; `Mesh parity gate` deploy-এর **পরে** আলাদা verification হিসেবেই থাকবে।
4. **10/10 parity failure incident first:** retry যোগ নয়। Exact failing service/expected-SHA producer trace করুন; deploy output SHA, `render.yaml` registry এবং path-expected SHA কোন commit-এ bind হয় verify করুন। একই `(main_sha, failure_signature)` repeat auto-remediation/rerun বন্ধ করে একটি incident issue update করুন।
5. **Legacy lane coordination:** patch sync failure ও প্রতি push-এর `.patches` job নতুন architecture-এর Phase 4 cutover/Phase 7 deletion-এ retire হবে; legacy lane-এ বড় refactor না করে path no-op skip ও budget ledger রাখুন।
6. **CD provider time আলাদা:** GitHub job Render-এ wait করলে hosted minutes চলে। Trusted self-hosted deploy worker বা asynchronous signed provider webhook/callback ব্যবহার করুন; unknown callback মানে success নয়, bounded poll self-hosted worker থেকে।

### 5.6 L9/L10 — Queue, Security, DB ও Nightly

- **PR queue controller:** same review event-এর `Release owner hold` → `Wake Rank-1 after approval` এক job-এর sequential steps; canonical label writer একবার। Standalone warning-summary বাদ। `workflow_run` wake ও failure triage idempotent CIIntent ব্যবহার করবে।
- **PR queue events:** `wake-rank1-on-labeled` ও `pr-ci-dispatch` একই trusted orchestrator ingress endpoint/lease; label event নিজে আরেকটি competing run তৈরি করবে না। Base retarget `edited.changes.base` retain।
- **Issue sync:** 5.4 actual→89 SLE/day হলেও issue mirroring separate ADR-এ locked/frozen। এই runbook-এ semantics বদলাবেন না। Private cutover-এর আগে হয় trusted secret-isolated self-hosted control worker-এ সরান, অথবা eligible relay-কে `ubuntu-slim` দিন; Public repo runner নয়। Untrusted issue/comment body shell expression-এ interpolate নয়।
- **Security Scan:** #2232 retain; Trivy + OSV PR jobs self-hosted isolated lane-এ। `osv-full`-এর `upload-sarif: true` Private entitlement না থাকলে 403/ব্যর্থ হবে—§9-এর security-parity decision ছাড়া Private flip নয়।
- **DB backup:** separate privileged backup trust lane, encrypted credentials, আলাদা ephemeral worker; general CI image/cache নয়। Warning-summary fold; runtime কমানোর জন্য backup scope/encryption কমাবেন না।
- **Ops small jobs:** 91টি ≤60s jobs-কে permission/side-effect classes অনুযায়ী বাছুন:
  - read-only registry/inventory/hygiene → এক `nightly-static-audit` runner process, per-check JSON verdict;
  - external read-only probes → bounded parallel step group;
  - write/auto-PR/admin key/log deletion/backup → আলাদা least-privilege jobs।
- **Full-suite sharding:** বর্তমান sequential `core/tests`, `gateway/tests`, `tests` + coverage প্রায় 37m/run। Self-hosted 4 deterministic shards:

```text
shard k: pytest <deterministic nodeid partition> -n auto --dist worksteal \
         --cov=core --cov-config=core/.coveragerc --cov-report= \
         --junitxml=junit-k.xml --full-suite-json=current-k.json
combine: coverage combine .coverage.shard-* → coverage json
         union(all test outcomes) → known-red ratchet + flaky classifier → nightly coverage floors
```

  - Empty/missing shard, duplicate/missing nodeid, partial coverage বা crashed worker ⇒ combine **fail-closed**।
  - Expected wall model: `(37m / 4) × 1.15 parallel/coverage overhead + ~2m combine ≈ 12.6m`; initial acceptance **p50 ≤15m**, কিন্তু actual runner-minutes 0–15% বাড়া allowable কারণ self-hosted capacity free from GitHub billing, hardware/electricity নয়।
  - Hosted Private-এ একই 4-way sharding default করবেন না—per-job rounding ও setup bill বাড়ায়।

---

## 6. Savings scenarios ও capacity math

### 6.1 Illustrative 30-day scenarios (forecast নয়)

| Scenario | Hosted SLE/day | SLE/month | 2,000 ceiling-এর তুলনা | Verdict |
|---|---:|---:|---:|---|
| **S0. Frozen historical reconstructed run-rate** | 3,105 | **93,150** | 46.6× | Private hosted-only সম্পূর্ণ অসম্ভব |
| **S1. Graph/runtime tuning only (−35% to −50%)** | 1,553–2,017 | **46,575–60,510** | 23.3–30.3× | Wall-clock ভালো হতে পারে; budget fail |
| **S2. 95% offload, no other change** | 155.3 | **4,658** | 2.33× | “বেশিরভাগ self-hosted” হলেও fail |
| **S3. 98% offload, no other change** | 62.1 | **1,863** | 93.2% | কাগজে barely pass; reserve/অন্য repo/1-day outage ধরার জায়গা নেই |
| **S4. Required architecture** | Budget-enforced, historical percentage নয় | **normal ≤1,200; hard stop 1,500** | 60% normal / 75% hard | 500 SLE untouched reserve; sustainable target |

Without demand reduction, historical `93,150`-এর তুলনায়:

```text
minimum reduction for ≤2,000 (strictly below requires more) = 1 - 2,000/93,150  = 97.85%
minimum reduction for ≤1,500 = 1 - 1,500/93,150  = 98.39%
```

কিন্তু শুধু 98.4% average offload outage-এ ভাঙে। উদাহরণ: S3-এর 98% steady month-এর ওপর **একটি full historical-hosted outage day** যোগ করলে ~4,900 SLE/month হতে পারে। তাই **WAITING_FOR_RUNNER + owner-only reserved break-glass + hard circuit** ঐচ্ছিক নয়।

### 6.2 Initial 4-slot pool

Historical actual load **25.71 runner-hours/day**; 4 slots × 8 active hours = **32 runner-hours/day** (~80.3% busy যদি সব 8 ঘণ্টায় আসে), অথবা 4 × 24 = **96 runner-hours/day** (~26.8% average busy)। Burst fan-out-এ 4 slots queue তৈরি করবে; average দিয়ে p95 guarantee হয় না।

**Starting hardware envelope (Kiri actual specs gate):**

- Minimum dedicated Linux host: **8 modern x86_64 cores/threads allocatable, 32 GB RAM, 250 GB enterprise/good NVMe, KVM**, UPS + auto power-on; host/controller-এর জন্য 2 cores/4–6 GB ও 60–80 GB disk reserve।
- 4 workers × **2 vCPU / 7 GB RAM / 40 GB CoW scratch**; CodeQL/Playwright memory pressure মাপলে 8 GB/slot বা 3 heavy + 1 light placement। 64 GB RAM + 12–16 cores preferred for four heavy VMs।
- Initial global max **4 active CI jobs**; burst-এ **1 slot reserved for main/control**, PR eligible max3 until reserved slot idle >60s।
- Scale-to-zero idle; optional **unregistered prewarmed VM** active hours-এ (JIT token/registration শুধু assignment-এর পরে)।
- 7-day tuning rule: busy-hour slot utilization >70% **এবং** p95 queue >90s হলে secondary ephemeral VM/host যোগ করে 6–8 slots; utilization <25% এবং queue <30s হলে max কমানো যায়।
- Windows/macOS native engineering CI self-hosted না থাকলে তাদের hosted SKU SLE factor বাজেটে পড়বে; Public thin-client builds Public repo-র GitHub-hosted runners-এ থাকে। Private self-hosted Linux pool Public-কে serve করবে না।

### 6.3 SLOs (full-battery class-এ)

| Metric | Current measured anchor | Initial migration gate | Optimized target |
|---|---:|---:|---:|
| Successful full-battery run elapsed p50 / p90 | **5.47m / 5.98m** (n=11; API elapsed) | ≤5.8m / ≤6.8m, same CPU-work comparison | **≤4.5m / ≤5.8m** |
| Event → required checks green | Baseline instrument করতে হবে | p50 ≤7m, p90 ≤9m | p50 ≤5.5m, p90 ≤7m |
| Ephemeral worker ready (warm image) | নেই | p95 ≤45s | p95 ≤25s with prewarm |
| Job queue wait | নেই | p95 ≤90s | p95 ≤45s |
| Main parity-attested orchestration | Current 10/10 failed—repair first | 0 unexplained parity red; p90 ≤10m excluding external provider build | p90 ≤7m |
| Nightly full-suite wall | ~37m avg active (2 runs, 74m total) | ≤20m | **≤15m**, exact result/coverage union |
| Hosted Private SLE | 3,105/day historical projection | Daily pace + hard 1,500/month breaker | 2 complete cycles **<2,000**, target ≤1,500 |

---

## 7. Private hosted-budget telemetry ও automatic circuit breaker

### 7.1 Budget envelope

Billing account/org-level ceiling; শুধু unified নয়:

| Bucket | Monthly SLE allocation | Rule |
|---|---:|---|
| SupremeAI routine Private CI (unified, nightly, security, queue) | **0–100** | Target `0`; শুধু tiny hosted canary/platform-required probe |
| Retained Private CD/release/signing hosted jobs | **≤350** | Dedicated release host না আসা পর্যন্ত; প্রতিটি release budget receipt |
| Private auxiliary lanes (issue relay/backup/etc.) until migrated | **≤250** | Issue sync hosted রাখলে `ubuntu-slim` করলেও ~890 SLE/month হতে পারে—তাই migration প্রয়োজন |
| Other Private repositories / sandbox compute reserve | **≤200** | Org inventory দিয়ে adjust; included compute shared |
| Owner-approved break-glass reserve | **≤300** | Incident issue + actor + reason + expiry + job cap |
| **Planned operating envelope** | **≤1,200** | ~40 SLE/day (30d) বা ~38.7/day (31d) paced target |
| Unexpected buffer before hard circuit | **300** | Admission projection ≥1,500 হলে নতুন hosted job নয় |
| **Hard admission circuit** | **1,500** | সব automatic এবং ordinary manual hosted admission বন্ধ |
| **Untouched headroom to 2,000** | **500 (25%)** | Billing lag, in-flight discrepancy, shared products, rounding/API edge cases |

একটি absolute “GitHub কখনো এক সেকেন্ডও বেশি bill করবে না” guarantee job-ledger দিয়ে দেওয়া যায় না যদি কেউ workflow bypass করে hosted runner চালায়। তাই তিন স্তর: **(1) repository-wide hosted-runner allowlist guard**, **(2) external admission circuit**, **(3) billing-account spending limit/budget stop where supported and valid-payment/overage configuration reviewed**।

### 7.2 Leading ledger + authoritative reconciliation

1. **Every 5 min / webhook:** org-এর সব Private repos-এর completed workflow attempts থেকে `started_at/completed_at/labels/SKU` পড়ে leading SLE হিসাব। `self-hosted` label-যুক্ত jobs ও Public repo jobs hosted SLE `0`।
2. **Every attempt:** `/repos/{owner}/{repo}/actions/runs/{run_id}/attempts/{attempt}/jobs?filter=all&per_page=100`, explicit pagination। শুধু latest jobs নয়। [G10]
3. **Active reservation:** hosted break-glass admission-এর আগে `reserved_SLE = timeout_minutes × rate/0.006`; completion-এ actual দিয়ে release। Automatically triggered residual hosted jobs-এর জন্য observed elapsed + configured max timeout reserve।
4. **Every 6h + daily:** enhanced billing `/organizations/{org}/settings/billing/usage` বা `/summary` (`year`, `month`, `product`, `repository`) এবং monthly CSV সহ reconcile। Endpoint org-এর enhanced billing access-এর ওপর নির্ভরশীল; unavailable হলে CSV + ledger drift alert। [G10]
5. **Do not depend on deprecated/closing `/timing` endpoints** for new SSOT; run/job ledger + billing usage is authoritative path।
6. **Formula avoiding double count:**

```text
U_leading   = ledger SLE for all unique completed hosted job attempts in cycle
U_billing   = latest gross eligible compute / $0.006, with coverage timestamp
U_inflight  = Σ remaining/worst-case reserved SLE for admitted active hosted jobs
U_projected = max(U_leading, U_billing) + U_inflight + proposed_job_reservation
admit_hosted iff U_projected < 1,500 AND paced_policy_allows AND owner_grant_valid
```

Billing ও ledger-এর coverage window না মিললে সরাসরি `max` নয়—reconciled cutover timestamp-এর পরে কেবল নতুন ledger jobs যোগ করুন; implementation-এ per-item reconciliation IDs রাখুন। Drift >25 SLE বা >3% হলে alert; >100 SLE হলে hosted admission fail-closed।

### 7.3 Breaker state machine

| Projected cycle SLE / pace | State | Automatic behavior |
|---|---|---|
| `<800` and ≤1.25× day pace | `GREEN` | Normal (তবু routine CI self-hosted); break-glass owner grant required |
| `800–999` or >1.25× pace | `NOTICE` | Dashboard + daily owner summary; hosted advisory/manual disabled |
| `1,000–1,199` or >1.5× pace | `YELLOW` | Nonessential hosted schedule/AI/canary off; incident investigation |
| `1,200–1,349` | `ORANGE` | শুধু required production/security break-glass, ≤25 SLE reservation/grant |
| `1,350–1,499` | `RED` | New hosted admission default deny; owner + incident + expiry ≤30m only while projected <1,500 |
| `≥1,500`, telemetry stale >15m with active uncertainty, or drift >100 | `OPEN` | **No new GitHub-hosted job admission**; queue self-hosted / `WAITING_FOR_RUNNER` |
| Recovery | Manual + automatic | Billing/ledger fresh, projected <1,350 for 30m, root cause receipt; next billing cycle reset verified |

**Running deploy cancel করা যাবে না mid-write:** breaker নতুন admission থামায়; চলমান state-mutating deploy-কে graceful checkpoint/rollback না করা পর্যন্ত cancel করে না। Queued hosted jobs-এর জন্য broker-aware workflows কেবল separate break-glass reusable workflow ব্যবহার করবে, যাতে `runs-on: ubuntu-latest` আগে থেকে queue-এ ঢুকে broker-কে bypass না করে।

### 7.4 Static bypass guard

`scripts/ci/hosted_runner_budget_guard.py --check` সব Private `.github/workflows/**` ও reusable callers scan করবে:

- Direct `ubuntu-*`, `windows-*`, `macos-*`, larger-runner group বা obfuscated dynamic `runs-on` নতুন যোগ হলে owner-approved allowlist receipt চাই।
- Routine workflows-এ hosted labels `0`; কেবল `_hosted-break-glass.yml` ও documented residual jobs allowed।
- PR test workflows-এ `pull_request_target`/`workflow_run` + untrusted checkout `0`; `id-token: write` শুধু pinned deploy/staging reusable workflows।
- `secrets: inherit` forbidden unless explicit owner exception with expiry; preferred explicit secrets।
- Runtime telemetry allowlist-বহির্ভূত hosted job দেখলে breaker `RED`, run cancel policy event অনুযায়ী, এবং security/ops alert।

### 7.5 Circuit-breaker reference logic

```python
from decimal import Decimal
import math

LINUX = Decimal("0.006")
RATE = {
    "actions_linux_slim": Decimal("0.002"),
    "actions_linux": Decimal("0.006"),
    "actions_linux_arm": Decimal("0.005"),
    "actions_windows": Decimal("0.010"),
    "actions_windows_arm": Decimal("0.010"),
    "actions_macos": Decimal("0.062"),
}

def completed_job_sle(*, visibility: str, self_hosted: bool,
                      seconds: float | None, sku: str) -> Decimal:
    if visibility == "public" or self_hosted or not seconds or seconds <= 0:
        return Decimal("0")
    if sku not in RATE:  # unknown larger/new SKU: fail closed, never price as free
        raise ValueError(f"unclassified hosted SKU: {sku}")
    return Decimal(math.ceil(seconds / 60.0)) * RATE[sku] / LINUX

def admit(*, reconciled_sle: Decimal, inflight_reserved_sle: Decimal,
          proposed_reserved_sle: Decimal, grant_valid: bool,
          telemetry_fresh: bool, hard_limit: Decimal = Decimal("1500")) -> bool:
    if not (telemetry_fresh and grant_valid):
        return False
    return reconciled_sle + inflight_reserved_sle + proposed_reserved_sle < hard_limit
```

---

## 8. Ephemeral runner implementation contract (runbook summary)

Full architecture migration plan v2.2 Phase 2-এ; implementation-এর minimum contract:

### 8.1 Chosen reference for Kiri

**Dedicated wiped Linux host + official GitHub Actions Runner Scale Set Client + KVM-backed disposable microVM provider** (Firecracker/Cloud Hypervisor/Kata-class boundary chosen in implementation ADR)। এটি single/small host-এ Kubernetes বাধ্যতামূলক না করে VM-grade one-job isolation দেয়। Organization-এর existing Kubernetes expertise থাকলে **ARC Autoscaling Runner Sets** trusted container-safe jobs-এর supported বিকল্প; untrusted PR lane-এ সাধারণ container/pod-কেই hard multi-tenant boundary ধরা হবে না। [G4][G5]

- Persistent অংশ কেবল scale-set listener/broker—**কোনো registered idle worker নয়**।
- প্রতিটি assignment-এ fresh immutable Ubuntu image CoW disk, JIT registration/`--ephemeral --disableupdate`, **one job**, automatic deregistration, তারপর VM + disk + network namespace destroy। Timeout/lost VM-এ broker API deregistration reconciler।
- Runner user unprivileged; passwordless sudo বাদ। Dependencies image PR-এ যায়। VM-এর নিজস্ব kernel থাকায় Docker/Testcontainers প্রয়োজন হলে **VM-এর ভেতরে** চলতে পারে; host `/var/run/docker.sock` mount নিষিদ্ধ।
- Runner `_diag` ও job metadata destroy-এর আগে external redacted log store-এ; workspace/disk retain নয়।
- Runner image digest, Scale Set Client/broker version, hypervisor ও kernel patch SBOM/inventory; weekly rebuild ও emergency revocation।

### 8.2 Trust lanes

| Lane | Trigger / code origin | Runner ও token | Secrets / network / merge authority |
|---|---|---|---|
| **T0 Public thin clients** | Public repo human/bot PR, Public main/release | **GitHub-hosted Public only**; Kiri/Private pool কখনো নয় | Public-safe tests; signing শুধু protected release path; Private Core/App secret `0` |
| **T1 Private same-repo PR** | Collaborator/bot head; এখনো code untrusted | `ci-pr-isolated-v1`, one-job VM; `contents:read`, `id-token:none`, `persist-credentials:false` | Repo/org/environment secrets `0`; no LAN/metadata/prod; test containers/mocks only |
| **T2 Private fork / Public-origin inbound** | Fork PR, `mirror/public-to-private` payload | **Dedicated untrusted host/cloud microVM pool**, maintainer run approval, stricter CPU/time/egress | T1 + no shared writable cache/staging; privileged `pull_request_target` checkout নিষিদ্ধ |
| **T1S PR security analysis** | Python/JS source snapshot; pinned base CodeQL config, arbitrary PR build নয় | `ci-pr-security-v1`, one-job VM; `contents:read` + **শুধু** `security-events:write`, `id-token:none` | Other secrets/write `0`; pinned extractor/analyze/upload; signed plan + tested SHA receipt; fake/missing SARIF fail-closed |
| **T3 Trusted Private `main`** | Protected merge, schedule; manual only exact `main` + owner | `ci-main-v1`, fresh VM; workflow from pinned `main` | Staging OIDC শুধু approved reusable workflow + authorizer; production secret নয় |
| **T4 Control / sync / landing** | PR metadata events, Lane S/K, verified merge | `ci-control-v1`, pinned `main` scripts only, one-job VM | Per-job single-purpose App token; কোনো PR code checkout/execution নয়; non-cancelling lane locks |
| **T5 Deploy / signing / release** | Parity-attested `(PRIVATE_SHA,PUBLIC_SHA,E)` + backend/release receipt | **Separate trusted physical/on-demand release host**, never PR-capable Kiri | Short-lived OIDC via deploy authorizer; single-use nonce; protected environment/plan gate |
| **Interim T5** | T5 dedicated host এখনো নেই | GitHub-hosted isolated release runner within SLE reserve | Kiri-তে production secret বসানোর চেয়ে নিরাপদ; budget-এ গণনা বাধ্যতামূলক |

**Labels alone are not authorization.** Broker GitHub API থেকে repo ID/visibility, event, workflow SHA, ref, PR head repository, merged-main receipt ও approval যাচাই করবে। Org runner group repository allowlist-এ শুধু `Supremeai-bd/supremeai`; Public repo-তে installation `0`।

### 8.3 Network, OIDC ও deploy authorization

- CI VLAN থেকে host LAN, router/NAS, Windows personal host, cloud metadata `169.254.169.254`, link-local ও অন্যান্য workers deny; egress proxy-তে GitHub-required endpoints + pinned package registries + explicit test endpoints। DNS-rebinding/private-IP redirect ব্লক।
- General CI-এ environment variables ও process table-এ host credential নেই; broker App private key TPM/OS secret store-এ, worker image-এ নয়। JIT config single assignment; runner token log নয়। §3.3-এর PR jobs-এ Render/MCP/DB/Supabase/Infisical/LLM/App-key/PAT references static guard-এ `0` হতে হবে।
- **Trusted harness overlay:** T4 plan ও verification wrapper immutable `github.sha` থেকে আসবে। PR যদি `.github/**`, `scripts/ci/**`, reusable workflows বা security/test harness বদলায়, planner `GOVERNANCE_SENSITIVE` flag দেবে; pinned trusted harness + CODEOWNERS/owner approval ছাড়া modified harness নিজের নতুন authority প্রমাণ করতে পারবে না। PR source/tests payload হিসেবে test হবে; ratchets/coverage floors trusted pinned definitions থেকে আসবে।
- OIDC cloud trust conditions: immutable `repository_id`/owner ID, `repository_visibility=private`, `environment`, `aud`, `ref`, `job_workflow_ref`, and where supported `job_workflow_sha` / `runner_environment`। [G9]
- **OIDC JWT নিজে composed parity প্রমাণ করে না।** Deploy authorizer JWT যাচাইয়ের পাশাপাশি GitHub App দিয়ে দুই repo heads, `S/K/P/E`, backend attestation, protected checks/reviews, single-use nonce ও expiry পড়ে; তারপরই ≤5–10m cloud credential/deploy signature দেয়। Deploy lock-এর ভেতরে heads আবার পড়ে।
- Public production workflow Private credential পায় না; existing v2.1 single-use GitHub Deployment + `public-composed-parity` check contract অপরিবর্তিত।

### 8.4 Kiri safe replacement order

1. Kiri-তে কখনো secret/PR code এসেছে ধরে host/secret-history inventory ও relevant credential rotation; existing runner registration revoke।
2. Personal files/browser/SSH wallets/লAN access সরানো dedicated Linux reinstall; Secure Boot, patched KVM, non-root broker, firewall/VLAN, UPS ও auto-reboot।
3. Signed base images + synthetic canary: file/env/process/daemon/iptables/backdoor ছেড়ে job শেষ করলে পরের job/VM-এ **0 residue**; host socket/metadata/LAN/OIDC exfiltration fixtures deny।
4. Shadow timing (status checks-এ authoritative নয়) → trusted main canary 3 days → selected same-repo PRs 3 days → Public-origin/fork adversarial suite → full routing।
5. পুরোনো persistent Kiri কখনো “fallback” হিসেবে পুনরায় attach নয়; decommission receipt। Power/ISP/host outage-এ secondary disposable VM capacity, নইলে honest queue।

---

## 9. Private visibility ও security/governance parity gate

**Actions minutes ঠিক থাকলেও নিচের সারিণির কোনো unresolved blocker থাকলে `supremeai` Private করা যাবে না।**

| Capability | Public Free today | Free organization Private | Team Private | Enterprise / paid security | Phase 2 decision |
|---|---|---|---|---|---|
| Protected branches/Rulesets, PR review, CODEOWNERS-required review | আছে | **নেই/সীমাবদ্ধ—cutover blocker** | আছে | আছে | PR-only contract-এর জন্য অন্তত Team-equivalent entitlement verify |
| Environments + environment secrets + deployment branch rules | আছে | **নেই; existing rules/secrets ignored** | আছে | আছে | Test private clone-এ API verify |
| Native Environment required reviewers / wait timer / no-admin-bypass / custom deployment rules | Plan-ভেদে Public | Private Free-তে নেই | Official docs অনুযায়ী Team-এও **Private-এর জন্য সীমাবদ্ধ** | Enterprise tier/feature verify | Native exact parity চাইলে eligible Enterprise; নইলে external deploy authorizer + owner residual-risk ADR |
| CodeQL / code scanning / SARIF alert UI | Public-এ free | **GitHub Code Security ছাড়া নেই** | Team + **Code Security** দরকার | Licensed | CodeQL CLI self-host করলেও Private license bypass হয় না |
| Secret scanning + push protection / Secret Protection | Public-এ free subset | **Secret Protection ছাড়া নেই** | Team + **Secret Protection** দরকার | Licensed | Native retention বনাম approved OSS path |
| `osv-full upload-sarif:true` | Works Public | Code Security ছাড়া SARIF upload unavailable | Code Security দরকার | Licensed | JSON/SARIF artifact + blocking parser বা license |
| Actions included compute | `$12` (~2,000 SLE) | `$12` | `$18` (~3,000) | `$300` (~50,000) | সব ক্ষেত্রে internal **<2,000 SLE** |

Sources: [G6][G7][G8]। Plan/feature availability বদলাতে পারে; cutover rehearsal-এর দিন API/UI দিয়ে actual org entitlement যাচাই করুন।

### Subscription ও security-license price lines (Actions compute থেকে আলাদা)

2026-12-13-এ official list-price check [G12] (tax/VAT, negotiated discount, AI Credits ও annual-contract terms বাদ):

| Price line | Published list rate | Billable unit / note |
|---|---:|---|
| GitHub Free organization | **$0/month** | Private governance/security blockers থাকায় cutover-ineligible |
| **GitHub Team** | **$4 / paid user / month** | `U` paid organization seats; Private PR/Ruleset/CODEOWNERS/basic Environment controls |
| **GitHub Enterprise Cloud** | **$21 / user / month** | `U` seats; native Private Environment protection/reviewer entitlement প্রয়োজন হলে candidate—actual feature test বাধ্যতামূলক |
| **GitHub Code Security** | **$30 / active licensed committer / month** | `C_CS` unique active committers across enabled Private repos; CodeQL/code scanning + SARIF security features |
| **GitHub Secret Protection** | **$19 / active licensed committer / month** | `C_SP` unique active committers across enabled Private repos; secret scanning + push protection |

```text
Path A monthly GitHub subscription/license estimate
  = (Team $4 OR Enterprise $21) × U + $30 × C_CS + $19 × C_SP
Same C active licensed committers on Team with both add-ons = $4 × U + $49 × C.
Example only (U=2, C_CS=C_SP=2): Team $8 + Code Security $60 + Secret Protection $38 = $106/month,
before Actions/storage overage, infrastructure TCO, AI Credits and taxes.
Path B (Team + external authorizer + OSS gates, no add-ons) = $4 × U + B_infra + operations,
with the explicit non-parity/residual-risk ADR below—NOT a claim of equal CodeQL/push-protection coverage.
```

“Active committer” সাধারণত enabled repository-তে গত 90 দিনে commit push করা licensed user; একই person একই product-এর জন্য org/enterprise scope-এ একবার গণনা হয়, GitHub App bots billing docs-এর exclusion পেতে পারে। Cutover-এর আগে risk-assessment/pricing calculator ও actual org billing API দিয়ে `U,C_CS,C_SP` capture করুন—team headcount-কে active committer ধরে নেবেন না। [G12]

### Approved paths — একটিই বেছে নিন

**Path A — Native parity:** Eligible Team/Enterprise governance + GitHub Code Security + Secret Protection; Private Environment required-reviewers বাধ্যতামূলক হলে সেই entitlement-সহ Enterprise। Runner compute target এখনো <2,000; subscription/active-committer security licenses compute bill থেকে আলাদা।

**Path B — Cost-contained compensated parity (recommended evaluation first):**

- Private PR/Ruleset/CODEOWNERS/Environment basics-এর জন্য **Team-equivalent minimum** (Free Private গ্রহণযোগ্য নয়)।
- Missing native deployment approval/admin-bypass controls-এর জন্য independent external deploy authorizer, immutable approvals, non-bypassable cloud/OIDC policy ও audit log; workflow CODEOWNERS + required owner review।
- Existing pinned **Gitleaks + master secret shield + Semgrep + Bandit + Trivy + OSV + Zizmor + dependency guards** self-hosted blocking gates; signed JSON/SARIF artifacts ও PR annotations।
- **Honest limitation:** OSS suite CodeQL-এর semantic query parity বা GitHub Security-tab/push-protection coverage-এর exact replacement নয়। Owner-কে written residual-risk accept করতে হবে; exact parity required হলে Path A।
- Secret push protection-এর compensating control: pre-receive server-side repository controls যেখানে available, mandatory local/preflight scanner alone যথেষ্ট নয়; partner-validity/native historical alert gap document করুন। Public thin-client repo-তে GitHub native free scanning থাকবে।

**Path C — Temporary hold:** উপরের কোনোটি ready না হলে current Public status অস্থায়ীভাবে retain; Core exposure remediation priority থাকে। Core/AI-কে Public client repo বা Public CI-তে sync করে “free minutes” পাওয়ার কোনো workaround নয়। Public hosted Actions-ও project-সম্পর্কিত legitimate use ও anti-abuse terms মেনে চলতে হবে। [G11]

---

## 10. Required checks ও governance-safe migration

**Exact external status contract (spelling/case preserve):**

```text
Tier 1: Cheap fatal syntax & workflow checks
PR Verification
PR Landing Decision
```

`required-checks-bridge` (`Report required checks to the PR (dispatch bridge)`) dispatch run থেকে PR head commit-এ এই তিনটি commit status mirror করে। Run job checks নিজে dispatch ref-এ থাকায় PR rollup-এ আসে না; bridge মুছে ফেললে Ruleset green দেখালেও merge block/অর্থহীন হবে। Bridge-এর আগে live PR head + CIIntent generation + tested SHA আবার মেলাতে হবে; skipped হলে status post নয়, absent check merge-কে allow করে না।

**Exact internal coupling contract:** `resolve-execution-tier`-এর replacement `plan`/`ExecutionPlan` ও চার heavy lane→one reusable battery বদলালে একই atomic change-এ `verify-pr`, `ai-evaluate-and-approve` (`PR Landing Decision`), `cancel-on-tier1-fail`, `sync-needs-fix-on-heavy-fail`, `recovery-restore-rank`, `owner-review-hold`, `rank-landing-gate`, `merge-verified-pr`, `required-checks-bridge`, `warning-summary` terminal step, `cd-deploy`/`cd-rollback` এবং `pr_recovery_gate.py` + tests-এর `needs`/job-ID maps update করতে হবে। বিশেষত `verify-pr` এখন `render-heavy-gate-fallback` ও hosted tier string দেখে, কিন্তু landing decision চারটি heavy lane-ই দেখে—শুধু এক জায়গায় নতুন shard ID বসালে incomplete/false verdict হবে।

1. **Stable first:** `Tier 1: Cheap fatal syntax & workflow checks`, `PR Verification`, `PR Landing Decision`—এই তিনটি existing required context প্রথম refactor-এ অপরিবর্তিত। Runner বদলালে check name একই রাখা যায়।
2. **Dispatch bridge:** absent/skipped কখনো success নয়। Head SHA exact; stale run newer head-এর status overwrite করতে পারবে না (`state` POST-এর আগে live head + intent generation recheck)।
3. **Job rename/merge:** `runtime-readiness`/Edge/governance merge করলে old এবং new check **7 দিন dual-write**, disposable/test PR-এ Ruleset verdict compare; তারপর Ruleset PR-এ old context remove → new required add একই change window-তে। কোনো moment-এ zero required verification নয়।
4. **Recovery mapping:** `pr_recovery_gate.py`, `beneficial_recovery`, `test_heavy_battery_shards.py`, warning/landing needs, artifact names ও job-name guards একই PR-এ update। Old job ID failure receipt নতুন canonical shard/job-এ explicit migration map ছাড়া সবুজ হবে না।
5. **Base-refresh/verified-tree reuse:** exact artifact prefix **`verified-tree-<tree>`** এবং 3-day best-effort compatibility retain করা যায়, কিন্তু এটি check context নয় এবং name match-ই authority নয়। T4 `merge-verified-pr` broker-signed JSON লিখবে; main preflight artifact-এর exact source run/job, successful landing conclusion, same-repo/trust lane, digest ও signed payload খুলে `workflow_sha`, runner image digest, policy/security-query version, head/base/tested merge SHA, `HEAD^{tree}`, PR diff fingerprint, base delta ও impacted graph যাচাই করবে। Untrusted PR worker-এর artifact upload নিজে reuse authority নয়; expired/missing/forged/stale proof হলে কেবল full CI চলবে, কখনো skip/deploy-green নয়। Runner image বা query pack বদলালে heavy/security reuse invalidate। একই signed-evidence rule base-refresh/recovery receipts-এও প্রযোজ্য।
6. **Untrusted PR authority:** Public check pass ≠ Private approval। T1/T2 PR-এ merge, label, status-write, cache-main-write বা deployment token নেই; T4 trusted controller শুধু machine verdict mirror করে। T1S-এর একমাত্র extra scope `security-events:write`; pinned base CodeQL config ও no-arbitrary-PR-autobuild ছাড়া সেটি T1 heavy lane-এ দেওয়া নিষিদ্ধ।
7. **PR secret-zero invariant:** §3.3-এর সব caller/step secret-reference hermetic/T3/T4 split-এর পরেই PR self-hosted cutover। Static caller→reusable→step trace + synthetic canary secret-এ PR worker env/file/network-এ `0` hit চাই।
8. **No permanent flag sprawl:** Rollout variables (যেমন `CI_PLANNER_V2`, `CI_EPHEMERAL_CUTOVER`) ADR-তে owner + expiry ≤14 days + removal PR; Rule 12/16 অনুযায়ী steady state-এ old lane ও flags hard-delete।
9. **Three-pipeline law:** নতুন independent “shadow CI” pipeline স্থায়ী নয়। Reusable jobs/orchestrator existing 3-pipeline contract-এর ভেতরে; temporary shadow receipts test repo বা non-authoritative metadata-তে।

---

## 11. Concrete implementation sequence (small reversible PRs)

### R0 — Settled measurement ও incident baseline (1–2 days; আগে)

- #2231/#2232 পরবর্তী 7 দিনের immutable run/attempt/job ledger চালু; short cohort-কে steady-state হিসেবে ব্যবহার নয়।
- 10/10 main `Mesh parity gate` failure root-cause repair; current red baseline-এর ওপর performance compare নয়।
- §3.3-এর সম্পূর্ণ PR secret split আলাদা security PR-এ আগে: Render + MCP + DB/Supabase + Infisical/LLM + App/PAT wiring; offline vs trusted-live tests ও past-exposure rotation review।
- #2220 open checklist reconcile; #2235-এর retention signature-এর আগে metrics export।

**Exit:** clean 7-day baseline JSON; **zero PR-code-with-any-live-secret paths**; main failure signatures owned।

### R1 — Free structural wins (1–2 PRs, 1–2 days)

- Standalone warning-summary jobs → existing terminal steps; high-frequency controller summary বাদ।
- Unavoidable hosted lightweight job-এর compatibility matrix তৈরি; selected `ubuntu-slim` canary (কোনো Docker/sudo job নয়)।
- Timing fields ও per-attempt SLE report প্রতিটি terminal receipt-এ।

**Expected mechanism:** historical equivalent up to ~189 SLE/day + eligible slim reduction; actual wall regression `0` gate।  
**Rollback:** single revert restores summary jobs; required checks untouched।

### R2 — Idempotent dispatch ও retry taxonomy (2–3 PRs, 3–5 days)

- CIIntent lease/store + single writer adapter; 15s burst coalescing; live head/base revalidation।
- সব wake/update/recovery paths migrate; monotonic generation prevents old-run-cancels-new।
- Deterministic vs transient classifier, per-SHA cap, failed-shard-only recovery receipt।
- #2235 merge হলে retention tests + ledger persistence test একসঙ্গে।

**Acceptance:** out-of-order event fixtures `100%`; exact duplicate active dispatch `0`; deterministic auto retry `0`; transient retry ≤1; PR lead time no regression >3%।

### R3 — Planner, dynamic matrices ও job consolidation (2–3 PRs, 3–5 days)

- Broker-signed Plan JSON + immutable-`github.sha` `validate_execution_plan.py` + pinned plan artifact; one changed-file manifest ও trusted-harness provenance; hardened signed `verified-tree-<tree>`/base-refresh evidence।
- CodeQL language matrix planner-এ; SARIF parity fixtures।
- `contracts-and-boundaries` merge dual-write; main push ops/deploy no-op flags।
- Deploy plan+registration এবং queue control consolidation।

**Acceptance:** 50 historical PR + 16 push replay-তে expected job set `100%`; unknown diff ⇒ full scan; full-battery p90 ≤+3%; CodeQL verdict diff `0`।

### R4 — Single Linux reusable battery + image pipeline (2 PRs, 3–5 days)

- `_ci-verify-linux.yml`; PR/main identical test contract; hardcoded hosted-tier assertion সরান।
- Signed `ci-control/ci-python/ci-node/ci-codeql` images; uv/wheel CAS; shallow/sparse checkout proofs।
- Local-failure whole-cloud rerun ও dormant synchronous Render waiter retire; migration expiry সহ।

**Acceptance:** cold image setup budget met; same JUnit/coverage/attestation fields; OS-specific real failure separate evidence, silent skip নয়।

### R5 — Ephemeral infrastructure (parallel platform track, 1–2 weeks)

- §8.4 Kiri wipe/JIT/microVM build; secondary disposable VM provider; isolated release host decision।
- Shadow → main → same-repo PR → untrusted Public-origin canary; no automatic hosted fallback।
- Runner offline mode honest `WAITING_FOR_RUNNER` + owner-only `_hosted-break-glass.yml` + hard circuit।

**Acceptance:** 500-job soak, 50 adversarial jobs, 20 forced VM-loss jobs; residue `0`, cross-lane assignment `0`, orphan registration `0` after reconcile, queue SLO met।

### R6 — Ops/nightly optimization (1–2 PRs, 3–5 days; R5-এর পরে)

- Permission-grouped static/probe consolidations।
- 4-shard full suite + coverage/JUnit/ratchet combiner; hosted profile shard cap আলাদা।

**Acceptance:** nodeid set exact equality, no duplicates/missing, combined coverage exact against sequential golden run, known-red/new-red verdict identical, p50 ≤15m target।

### R7 — Private governance/security rehearsal → visibility cutover (3–5 days + observation)

- Disposable **Private test repository**-এ chosen Path A/B, Rulesets/CODEOWNERS, Environments/authorizer, OIDC, secret scanning/SARIF, required checks, breaker ও outage drill।
- Secret-history review/rotation; open PR/App/webhook/Pages/Render/Cloudflare inventory; freeze + backup/rollback receipt।
- Visibility flip **শুধু owner go/no-go checklist-এ**; 14-day heightened monitoring। প্রথম দুই complete billing cycles reconcile <2,000, target ≤1,500।

**One-way safety:** Private Core outage/security rollback কখনো repository-কে আবার Public করা নয়। Queue/secondary self-hosted/budgeted hosted break-glass/fix-forward ব্যবহার করুন।

---

## 12. Test plan ও adversarial fixtures

### 12.1 Unit / hermetic CI tests

| Area | Required tests |
|---|---|
| Billing math | Executed 0s ⇒ 1m vs skipped ⇒ 0, 1s, 59.999s, 60.000s conservative +1, 60.001s, retries, matrix, reusable child dedupe, slim/Windows/macOS/unknown SKU, Public/self-hosted zero, month reset, in-flight reservation, billing lag/drift |
| CIIntent | Same head+base duplicate, same head+new base, disjoint reuse, workflow/policy change, 10-event burst, out-of-order webhook, rerun attempt 2, old completion after new, draft/closed/fork, lease expiry/failover |
| Recovery & reuse | Every old→new job ID map across verify/landing/failure/cancel/CD, skipped≠success, deterministic no retry, transient one retry, failed shard only, missing/forged `verified-tree-<tree>` or base-refresh artifact ⇒ full CI, wrong source run/conclusion/workflow/image/policy refused |
| Planner | Python-only/TS-only/both/neither, workflow-only, docs-only, deploy config, Edge, mirror, LFS, >100 files pagination, API failure ⇒ full safe set |
| YAML/governance | Job names, required contexts, acyclic `needs`, explicit timeouts, hosted allowlist, no `secrets:inherit`, recursive PR-secret-flow zero, pinned-harness overlay, T1S-only `security-events:write`, OIDC scope, no persistent self-hosted labels, concurrency/cancel semantics |
| Summary steps | Failure/cancelled/skipped job annotations retained; summary step advisory; terminal job failure not hidden |
| Coverage shards | Exact nodeid partition union, deterministic balance, crash/missing shard refusal, coverage equality, known-red/flaky union |

### 12.2 Runner security / chaos tests

- PR writes marker files, modifies runner binary/toolcache, starts background miner/server, leaves cron/systemd/iptables entries; VM destroy + next job + host audit-এ **zero marker/residue**।
- Attempts: host Docker socket, `/dev/kvm` inside untrusted VM (unless explicitly required/approved), broker API, App key file, cloud metadata, RFC1918/LAN, other VM IP, DNS rebinding, OIDC endpoint env, `ACTIONS_RUNTIME_TOKEN` reuse after job—সব expected deny/expiry।
- Poison PR cache key mimic `main`; main restore-এ untrusted content digest mismatch/refusal। PR modifies planner/CI harness/CodeQL config/action pins বা uploads forged/missing SARIF; trusted pinned config + owner gate + exact tested-SHA/digest verifier-এ **100% refusal**।
- Broker compromised-token blast-radius test: repo-only least privilege, no org admin/Public installation।
- Power loss, NIC flap, ISP outage 30m, GitHub 429/5xx, package registry down, disk pressure, OOM CodeQL, 20-job simultaneous fan-out, stale billing API; expected queue/backoff/circuit, no silent green।
- Deploy authorizer negative suite: Public-ahead, Private-ahead, K drift, stale nonce, reused OIDC `jti`, wrong repo ID/visibility, wrong `job_workflow_sha`, PR event with `environment` claim, admin-bypass attempt—**100% refused**।

---

## 13. Rollout scorecard ও rollback matrix

### 13.1 Per-change canary scorecard

প্রতিটি R-stage-এ অন্তত 20 matched full-battery PRs বা 7 days (যেটি পরে আসে):

```text
Required correctness delta               = 0
Required-check missing/false-green       = 0
Full-battery wall p50 / p90 delta        <= +3% during migration
Actual runner-min per verified head      report (not hidden by fewer runs)
Hosted SLE per verified head             report median + p90
Duplicate dispatch per head              = 0 after R2
Cancelled completed-job minutes / head   decreasing trend
Infra retry / deterministic retry        separated; deterministic auto = 0
Runner queue p95 / orphan VM / residue   <=90s / 0 / 0
```

Run count কমলে total minutes কমেছে দেখিয়ে ভুল credit নেওয়া যাবে না: **per unique verified `(head,base,policy)` cost**, **time-to-green**, এবং **merged PR throughput** একসঙ্গে দেখুন। Rapidly pushing 20 heads বনাম এক stable PR-এর demand normalize করুন।

### 13.2 Rollback

| Incident | Immediate action | Recovery / যা করা যাবে না |
|---|---|---|
| Summary/reporting regression | R1 revert; checks unaffected | Warning-summary-কে required gate বানাবেন না |
| Duplicate suppression ভুল করে real head skip | Dispatcher pause → affected exact heads manual `force_new_plan` owner dispatch → lease fix-forward/revert | Base-less reuse বা blanket auto-rerun নয় |
| Dynamic path/CodeQL false skip | Full-matrix kill switch ≤14d, affected PR full scan, planner revert | Diff error-এ empty language list নয় |
| Merged job wall regression >3% | Dual-written old graph restore | Required check মুছে latency লুকানো নয় |
| Image/toolchain regression | Previous signed image digest rollback + reuse invalidation | Writable shared `_work` দিয়ে quick fix নয় |
| Ephemeral pool compromise | Disable runner group, revoke App/runner/OIDC credentials, isolate/wipe host, secondary trusted capacity | Persistent Kiri বা Public runner fallback নয় |
| Power/ISP/host outage | Queue + secondary disposable VM; owner budgeted break-glass if SLO requires | Automatic unlimited `ubuntu-latest` fallback নয় |
| Budget breaker false/stale | Fix telemetry; `OPEN` fail-safe রাখুন; bounded owner grant only after verified ledger | Breaker off করে month-end usage চালু রাখা নয় |
| Private governance/security regression | Deploy freeze, revoke OIDC, restore Rulesets/authorizer/scanners, fix-forward | **Core repo পুনরায় Public করা নিষিদ্ধ** |
| Production deploy regression | migration plan §6.7-এর known-good parity-attested redeploy / signed roll-forward | New unverified `main` deploy নয় |

---

## 14. Ownership, coordination ও Definition of Done

### 14.1 Workstream ownership

| Owner role | Accountable scope |
|---|---|
| **CI/runtime owner** | R0–R4/R6, #2220 reconciliation, job graph, SLO/replay evidence |
| **Platform/runner owner** | Kiri wipe, Scale Set Client/microVM/ARC decision, images, network, secondary capacity, soak |
| **Security owner** | T0–T5 policy, secret split/rotation, GHAS vs OSS residual-risk ADR, adversarial suite |
| **Release/backend owner** | Mesh parity repair, deploy authorizer, backend attestation, known-good rollback |
| **Billing/org owner** | Plan entitlement, spending limit, org-wide ledger/reconciliation, monthly sign-off |
| **Issue-mirror owner** | Separate issue ADR; relay runner/budget migration without semantic change |

### 14.2 Existing PR/issue coordination

- **#2220:** remaining items execution-optimization parent issue হিসেবে use করুন; landed steps re-open নয়। এই runbook-এর R1–R4 checkboxes সেখানে link এবং short-window বনাম 7-day baseline আলাদা রাখুন।
- **#2235:** retention code reuse; run deletion-এর আগে minimal metrics receipt required। এর “failed-run dedupe” কে dispatch dedupe হিসেবে চিহ্নিত করবেন না। Nightly last-10 policy-র কারণে long-term performance trend durable ledger থেকে আসবে।
- **Migration plan v2.2:** Phase 2 runner/budget/visibility gate; Phase 3 governance/dry-run; Phase 4 fixed-branch cutover; Phase 5 (stable slice IDs 4A–4G) extraction; Phase 7 legacy lane delete; Phase 8 clean Public history।
- **Public repository:** শুধু sanitized four-client thin source, contracts, Knowledge ও Public workflows। Core/AI workloads, Core artifacts/caches বা Private runner labels সেখানে যাবে না।

### 14.3 Final DoD

- [ ] 7-day settled baseline + per-stage paired reports সংরক্ষিত।
- [ ] সব PR/main/nightly/security/queue engineering execution one-job disposable workers-এ; persistent Kiri registration `0`।
- [ ] Public-origin/fork code dedicated untrusted isolation; production credentials PR-capable host-এ `0`; §3.3-এর সব secret-bearing PR path closed ও synthetic exfiltration canary denied।
- [ ] Full-battery PR p50/p90, queue p95 ও nightly ≤15m target measured; কোনো required coverage/gate skip নয়।
- [ ] Org-wide hosted-runner allowlist + 5-minute leading ledger + billing reconciliation + 1,500-SLE hard circuit drill passed।
- [ ] Normal month plan ≤1,200 SLE; **দুটি consecutive complete billing cycles reconciled <2,000 SLE**, target ≤1,500, storage আলাদা within budget।
- [ ] Chosen Private governance/security Path A/B implemented in a real Private test repo; zero ignored Environment rules, zero silent SARIF/scanner failure।
- [ ] No automatic hosted fallback; outage drill `WAITING_FOR_RUNNER` → secondary/bounded owner break-glass proven।
- [ ] Temporary flags/old Render waiters/PowerShell duplicate battery/legacy patch lane removal PRs merged per phase; documentation ও AGENTS/registry aligned।

---

## 15. Official references

- **[G1]** GitHub Actions runner pricing (per-job whole-minute rounding ও SKU rates): https://docs.github.com/en/billing/reference/actions-runner-pricing
- **[G2]** GitHub Actions billing / included dollar compute / storage ও Public/self-hosted compute: https://docs.github.com/en/billing/concepts/product-billing/github-actions এবং https://docs.github.com/en/actions/concepts/billing-and-usage
- **[G3]** GitHub-hosted runner reference (`ubuntu-slim` 1 CPU/5 GB/14 GB, 15m cap, unprivileged container): https://docs.github.com/en/actions/reference/runners/github-hosted-runners
- **[G4]** Self-hosted runner reference (ARC, Runner Scale Set Client, ephemeral/JIT, `--ephemeral --disableupdate`, external logs): https://docs.github.com/en/actions/reference/runners/self-hosted-runners
- **[G5]** Secure use of self-hosted runners, untrusted PR/`pull_request_target`/`workflow_run` risks: https://docs.github.com/en/actions/reference/security/secure-use
- **[G6]** Deployments and environments / Private plan restrictions: https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments এবং https://docs.github.com/en/actions/deployment/targeting-different-environments/using-environments-for-deployment
- **[G7]** Protected branches, Rulesets ও CODEOWNERS plan availability: https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches ; https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners ; https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets
- **[G8]** GitHub Code Security / Secret Protection / CodeQL ও secret-scanning Private entitlement: https://docs.github.com/en/get-started/learning-about-github/about-github-advanced-security ; https://docs.github.com/en/code-security/reference/code-scanning/troubleshoot-analysis-errors/private-repository-enablement ; https://docs.github.com/en/code-security/concepts/secret-security/about-secret-scanning
- **[G12]** Current official list pricing ও active-committer licensing: https://github.com/pricing ; https://github.com/security/plans ; https://github.com/resources/insights/evolving-github-advanced-security ; https://docs.github.com/en/billing/concepts/product-billing/github-advanced-security
- **[G9]** OIDC claims ও reusable-workflow hardening: https://docs.github.com/en/actions/reference/security/oidc এবং https://docs.github.com/en/actions/deployment/security-hardening-your-deployments/using-openid-connect-with-reusable-workflows
- **[G10]** Workflow-job attempts API ও enhanced billing usage API: https://docs.github.com/en/rest/actions/workflow-jobs এবং https://docs.github.com/en/rest/billing/usage
- **[G11]** GitHub Terms for Additional Products and Features (Actions project-related legitimate use/anti-abuse): https://docs.github.com/en/site-policy/github-terms/github-terms-for-additional-products-and-features
