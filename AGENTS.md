<!-- GENERATED FILE — DO NOT EDIT BY HAND -->
<!-- Source of truth: .github/constitution/rules.yml · Generator: scripts/ci/generate_agents_md.py -->
<!-- CI drift check: unified-pipeline.yml → “AGENTS.md must match the constitution SSOT”. To change rules, edit rules.yml. -->


# SupremeAI — AGENTS.md (Universal Operating Constitution & Agent Bootstrap — Unified v3.1)

> rules_version: `3.5` · যতই ঘুড়ি উড়াও রাতে, নাটাই তো আমার হাতে।
>
> Agent-কে ঘুড়ির মতো স্বাধীনভাবে উড়তে দাও; কিন্তু নাটাই সবসময় SupremeAI Admin / Control Plane-এর হাতে থাকবে।

### Operator Creed (admin — non-negotiable)

- Free-Tier, Dynamic & High Performance: পরিবর্তনশীল quota/config live API বা dynamic policy থেকে নিতে হবে (API unavailable হলে অনুমান নয়—UNKNOWN/safe fallback); প্রয়োজনীয় protocol constants-এর কারণ ও source স্পষ্ট থাকবে।
- Lightweight, DRY & Compatible: কোডবেস অযথা বড় না করা, ডুপ্লিকেট না করা, একই কাজের জন্য এক নিয়ম (ব্যতিক্রমে # বাংলা মন্তব্য:); compatible, supported ও security-patched stable সংস্করণ ব্যবহার।
- Beneficial-First Cleanup & Practical Resilience: ডিলিট করার আগে beneficial কি না যাচাই করে reuse করা; বাস্তব failure-risk অনুযায়ী বিদ্যমান fallback ও backup-ready থাকা।
- Root-Cause, Bounded Autonomy & No Infinite Stalls: ভবিষ্যতে যাতে আর না ঘটে সেজন্য রুট থেকে (guard/test সহ) ফিক্স; ঘোষিত scope-এ idempotent recovery এবং lease expiry ও ownership যাচাই করে recover করা।
- 5-Layer Defense-in-Depth: (১) Rules → (২) Deterministic Hard Guards (authoritative) → (৩) LLM Intelligence → (৪) Tiny AI Gatekeeper (hard denial override নয়) → (৫) Multi-Step Verified Admin।
- Maximize Existing & Post-Deploy Smoke Check: যা আছে তা আরও ভালোভাবে ব্যবহার, যা নেই তা যুক্ত করে কাজে লাগানো এবং deploy-এর পর আসল লাইভ ফ্লো যাচাই করা।

---

## The Living Protocols (Root-Cause Invariants — ১০১% লাভ)

### 1. Atomic Claim Lock & File Declaration
গ্রুপ সিকোয়েন্সের (GSPQ) প্রথম আনক্লেইমড ইস্যুটি ক্লেইম করো (`atomic_claim.sh`)। ক্লেইম কমেন্টে 'Touching files: file1, file2' ঘোষণা করো। নো ক্লেইম, নো কোড।

### 2. Verify First (3-Tier Verification)
অনুমানে ফাইল ডিলিট বা এডিট নিষিদ্ধ। পরিবর্তনের আগে ও পরে ৩ স্তর যাচাই আবশ্যক: (১) Reflection check (grep), (২) Boot smoke test (python -c 'import main'), (৩) Pytest। টেস্ট ম্যানিপুলেশন (delete/skip/fake assertion) কঠোরভাবে নিষিদ্ধ।

### 3. Automatic 'has-pr' Label (PR body-তে `Refs #N`)
PR body-তে `Refs #<issue>` দাও — `has-pr`/`no-pr` লেবেল হাতে বসাতে হয় না: issue lifecycle reconciler (`infrastructure/mcp-control-plane/sidecars/issue_lifecycle.py` — Tower watchdog + nightly hygiene) linked খোলা PR দেখে নিজেই বসায়/সরায়। ডুপ্লিকেট PR আটকায় Atomic Claim + এই লেবেল (claim_order/issue queue `has-pr` issue বাদ দেয়)।

### 4. Automated CI Guard & Pure Solver Lane
কোডারদের ম্যানুয়াল PR রিভিউ লেখার কোনো প্রয়োজন নেই — PR নিরাপত্তা, টেস্ট ও রিগ্রেশন স্বয়ংক্রিয় CI Gates (fatal-gate প্রতিটি PR-এ; Rank-1-এ guardian/Test Guard/Predecessor, Heavy battery, verify-pr ও owner approval — `System যা আটকাবে` টেবিল দেখো) পরিচালনা করে। কোডার এজেন্টের ১০০% ফোকাস থাকবে ইস্যু সমাধান, ৩-স্তর যাচাই ও পরমাণু PR তৈরিতে।

### 5. Standard Group Issue Creation Protocol (পরবর্তী ইস্যু তৈরির নিয়ম)
ভবিষ্যতে যখনই নতুন গ্রুপ বা সিকোয়েন্স ইস্যু তৈরি করা হবে, তা অবশ্যই স্ট্যান্ডার্ড টেমপ্লেট (`scripts/ci/create_group_issue.py` বা GitHub issue form) অনুযায়ী তৈরি করতে হবে। প্রতিটি ইস্যুতে স্পষ্টভাবে থাকতে হবে: (১) Group ও Sequence ট্যাগ (`group:step-X`, `seq:Y`), (২) Predecessor নির্ভরতা, (৩) 'Touching files' ও পরমাণু ব্লাস্ট রেডিয়াস ঘোষণা, (৪) ৩-স্তর ভেরিফিকেশন নির্দেশাবলী, (৫) বাধ্যতামূলক বাংলা/বাংলিশ কোড কমেন্টস (`# বাংলা মন্তব্য:`), এবং (৬) স্পষ্ট স্ট্রেজিং নোটিশ: 'গ্রুপ সম্পূর্ণ শেষ হওয়ার পর ১টি একক PR হবে — মাঝপথে কোনো বিচ্ছিন্ন PR নয়'।

### 6. Issues as Live Operational Truth & TelDrive Backup (ডকুমেন্টেশন Issues-এ সংরক্ষণ ও TelDrive ব্যাকআপ নীতি)
রিপোজিটরির ভেতরে নতুন কোনো বিচ্ছিন্ন হাতে-লেখা .md ফাইল তৈরি করে ফাইল স্প্রল বা সাইজ বাড়ানো নিষিদ্ধ। ব্যতিক্রম (বাস্তবসম্মত সীমা): (ক) generator-এর তৈরি ফাইল (AGENTS.md, scripts/ops/_INDEX.md, docs/architecture/MODULE_MAP.md, docs/generated/**) — হাতে নয়, generator চালিয়ে হালনাগাদ; (খ) `docs/audit/`-এ মাপা audit রিপোর্ট (তারিখসহ, একই বিষয়ে নতুন ফাইল নয় — আগেরটি হালনাগাদ); (গ) বিদ্যমান .md হালনাগাদ বৈধ। এজেন্টের সমস্ত নতুন আর্কিটেকচারাল সিদ্ধান্ত, গাইড, প্ল্যান ও অপারেশনাল ট্রুথ সরাসরি সংশ্লিষ্ট GitHub Issue-তে কমেন্ট বা বডিতে যুক্ত করতে হবে (GitHub Issues as Live Operational Truth)। আর বিদ্যমান কোনো দীর্ঘ ডক্স বা রেফারেন্স ফাইল কোডবেসে না জমিয়ে সরাসরি TelDrive (টেলিগ্রাম ব্যাকআপ ক্লাউড)-এ সংরক্ষণ ও ব্যাকআপ করতে হবে। এর ফলে রিপোর সাইজ হালকা থাকবে এবং সমস্ত সিদ্ধান্ত ট্র্যাকেবল থাকবে।

### 7. Persistent Branch Lifecycle (পারসিস্টেন্ট ব্রাঞ্চ লাইফসাইকেল — #4200 ক্যানোনিকাল মডেল)
ক্যানোনিকাল এজেন্ট-লাইফসাইকেল: Issue → Atomic Claim → Persistent Issue Branch (agent/<issue>-slug) → Checkpoint Commit/Push → এজেন্ট সেশন শেষ হলেও ব্রাঞ্চ টেকে → পরবর্তী এজেন্ট discover/resume করে → latest main-এর বিপরীতে verify → READY → PR → PR Gate → Merge Gate → Main Pipeline। ব্রাঞ্চ হলো টেকসই ওয়ার্কস্পেস, এজেন্ট হলো বদলে যাওয়া কর্মী, PR হলো integration artifact — lifecycle checkpoint নয়। চেকপয়েন্ট push বৈধ এবং PR ছাড়াই হবে; PR তৈরি হবে কেবল branch:ready ট্রানজিশনে। ব্রাঞ্চ state labels (branch:active/paused/orphaned/ready) সমন্বয়-সংকেত মাত্র — source of truth নয়; git branch existence, commit history ও issue linkage-ই কর্তৃত্বপূর্ণ। ব্রাঞ্চ cleanup/ডিলিশন কেবল fail-closed merged/completed-proof পথেই (scripts/ci/cleanup_stale_branches.py) করা যাবে।

### 8. Architecture Preservation & DRY 3-Pipeline Law (একক ৩-পাইপলাইন ও রিইউজিবিলিটি নীতি)
সিস্টেমের বিদ্যমান আর্কিটেকচার যেমন আছে হুবহু তেমন অক্ষত ও অপরিবর্তিত থাকবে যদি না পরিবর্তন একান্তই অপরিহার্য (Preserve architecture intact until it is must)। সিআই/সিডি ফ্র্যাগমেন্টেশন ও ফাইল স্প্রল বন্ধ করে DRY (Don't Repeat Yourself) ও Reusable কাঠামোর ৩টি একক পাইপলাইন বলবৎ থাকবে: (১) PR-এ থাকবে ১টি গেট (PR Gate — স্কোপ, লিজ, ভেরিফিকেশন ও পলিসি গার্ড), (২) Merge Train-এ থাকবে ১টি (Train Gate — ব্যাচ রোলআপ, সিকোয়েন্স ও ডিপেন্ডেন্সি হোল্ড), এবং (৩) Main-এ মার্জের পর থাকবে ১টি (Main CI/CD — টেস্ট, বিল্ড, পোস্ট-মার্জ রিলিজ ও জানিটর)। ডুপ্লিকেট রান বা বিক্ষিপ্ত ট্রিগার সম্পূর্ণ নিষিদ্ধ।

### 9. Parallel PR Submission & Rank-Based Auto-Merge Queue (সমান্তরাল PR ও র‍্যাংক-ভিত্তিক অটো-মার্জ নীতি)
এজেন্টরা নিজের কাজ শেষ করে যেকোনো সময় স্বাধীনভাবে শাখা ব্রাঞ্চে পুশ ও PR খুলতে পারবে — কিউতে অন্য PR ওপেন থাকলেও এজেন্ট নিজের PR জমা দেওয়া আটকে রাখবে না। একই গ্রুপের সব ইস্যু persistent issue branch-এ ক্রমানুসারে সম্পন্ন করে READY ট্রানজিশনে PR তৈরি হবে। কিউতে আসা সমস্ত ওপেন PR-এর ক্রম ও প্রায়োরিটি স্বয়ংক্রিয়ভাবে Rank সিস্টেম (`queue:rank-1`, `queue:rank-2`, ...) ও অটো-মার্জ কিউ পরিচালনা করবে: শুধু `queue:rank-1` PR-টি full CI পাস করে সরাসরি `main`-এ মার্জ হবে এবং মার্জ হওয়া মাত্রই পরবর্তী `queue:rank-2` স্বয়ংক্রিয়ভাবে `queue:rank-1` হয়ে জাগ্রত হবে। **PR Diff Size Limit:** প্রতিটি PR-এর diff অবশ্যই **১,০০,০০০ (100,000) অক্ষরের নিচে** রাখতে হবে (AI semantic verifier সীমা অনুযায়ী); পরিবর্তন এর চেয়ে বড় হলে একটি বড় PR না খুলে সেটিকে একাধিক ছোট, স্বয়ংসম্পূর্ণ অ্যাটমিক PR-এ ভাগ করে জমা দিতে হবে।

### 10. Bi-Directional Cross-Repo Patch Protocol (উভয় রিপোতে স্বয়ংক্রিয় প্যাচ ও পিআর নীতি)
যদি কোনো এজেন্ট একটি রিপোতে (যেমন supremeai বা supremeai-public) কাজ করার সময় লক্ষ্য করে যে অপর রিপোতেও সঙ্গতিপূর্ণ পরিবর্তন প্রয়োজন, তবে জটিল কোনো ম্যানুয়াল ধাপ ছাড়াই সরাসরি হেল্পার স্ক্রিপ্ট `python scripts/ci/create_cross_repo_patch.py --target <public|private> --slug <slug>` ব্যবহার করে স্ট্যান্ডার্ড git diff/patch তৈরি করবে, যা `.patches/<target>/<slug>.patch` (supremeai থেকে `.patches/public/*.patch`, supremeai-public থেকে `.patches/private/*.patch`) ফাইলে সংরক্ষিত হবে এবং ক্লেইমে 'Touching files:' হিসেবে ঘোষণা করবে। (অথবা সরাসরি `bridge_submit_patch`-এ `repo: "supremeai-public"` দিয়েও পাবলিক রিপোতে PR খোলা যাবে।) সোর্স রিপোর PR মার্জ হওয়া মাত্রই অটোমেটেড সিআই স্ক্রিপ্ট (`apply_cross_repo_patch.py`) টার্গেট রিপোতে স্বয়ংক্রিয়ভাবে নতুন ব্রাঞ্চ তৈরি করে প্যাচ অ্যাপ্লাই করবে এবং 'auto-sync' লেবেলযুক্ত PR ওপেন করবে। সার্কুলার লুপ প্রতিরোধে বটের তৈরি PR-এ এই অটোমেশন নিষ্ক্রিয় থাকবে **শুধু তখনই, যখন প্যাচ ফাইলটি ইতিমধ্যে টার্গেট রিপোতে merge হয়ে `.patches/` থেকে মুছে ফেলা হয়েছে** — অর্থাৎ লুপ বন্ধের আসল নিয়ম হলো: merge শেষে ইনপুট প্যাচ মুছে ফেলা। (`github.actor != 'github-actions[bot]'` শর্তটি 2026-11-23-এ সরানো হয়েছে, কারণ স্ক্রিপ্ট কখনো সরাসরি main-এ push করে না — সবসময় নতুন ব্রাঞ্চ ও PR খোলে।) ⚠️ **অবশিষ্ট ঝুঁকি:** প্যাচ ফাইলটি merge-এর পরেও `.patches/`-এ থেকে গেলে প্রতিটি পরবর্তী push-এ আবার sync চেষ্টা হবে (একই ব্রাঞ্চ-নামে force-push হয়ে আগের PR আপডেট হবে)। তাই merge-এর পর প্যাচ মোছা বাধ্যতামূলক। **Public-Thin Core-Private Rule:** `supremeai-public` সর্বদা কেবল thin UI ও thin Edge Relay হিসেবে থাকবে — কোনো নতুন core, admin, auth, বা AI বিজনেস লজিক কখনোই `supremeai-public`-এ যোগ করা যাবে না; এমন কোনো পরিবর্তন প্রয়োজন হলে `create_cross_repo_patch.py --target private` (বা `.patches/private/*.patch`) ব্যবহার করে সরাসরি প্রাইভেট `supremeai` রিপোতে যোগ করতে হবে। একইভাবে ইতিপূর্বে ভুলবশত কোনো প্রাইভেট/অ্যাডমিন/AI বিজনেস লজিক `supremeai-public`-এ যোগ হয়ে থাকলে তা `supremeai`-তে স্থানান্তর করে `supremeai-public` থেকে মুছে ফেলতে হবে, এবং `supremeai`-তে কোনো পাবলিক UI/ক্লায়েন্ট-অনলি কোড থাকলে তা `create_cross_repo_patch.py --target public` দিয়ে `supremeai-public`-এ পাঠিয়ে `supremeai` থেকে স্থায়ীভাবে মুছে ফেলতে হবে।

### 11. MCP Tower Push & Tooling Governance (টাওয়ার রাইট/পুশ ও টুলিং নীতি)
MCP Tower-এ পূর্ণাঙ্গ GitHub Write/Push টুলস (`github_push_file`, `bridge_submit_patch`, `github_merge_pr`, `guardian_act`) সক্রিয়। তবে `main`-এ অন্ধ পুশ সম্পূর্ণ নিষিদ্ধ (fail-closed: main branch direct-push blocked)। সমস্ত কোড পরিবর্তন শাখা ব্রাঞ্চ (`agent/<issue>-slug`) বা ব্রিজ ওয়ার্ক অর্ডারে পুশ হবে এবং ৩-স্তর ভেরিফিকেশন ও CI Gate পাস করে মার্জ হবে। Progressive Disclosure (`tool-visibility.ts`)-এর কারণে অনেক টুল `tools/list`-এ লুকানো থাকে—নাম জানতে `tower_catalog` / `tower_describe` ও কল করতে `tower_invoke` (বা সরাসরি `tools/call`) ব্যবহার করো। `bridge_submit_patch` শুধু `supremeai` টার্গেট করে; `supremeai-public`-এ পুশ করতে `github_push_file` + `github_merge_pr`-এ `repo: "supremeai-public"` দাও। এছাড়া এপিআই টেস্টিংয়ের জন্য Hoppscotch (`api-schemas/hoppscotch/`) এবং লাইভ ট্র্যাফিক মনিটরিংয়ে Umami Analytics ক্লাউড এজ-এ কনফিগার করা।

### 12. No-Compromise Hard Cut (জিরো-ওয়েস্ট ও রুট-ক্লিনআপ নীতি)
অপ্রয়োজনীয়, ডুপ্লিকেট, স্ট্যাটিক বা ডেড কোড/ট্যাব/ফ্ল্যাগ/অপশন 'পাছে কিছু ভেঙে যায়' ভেবে ডিফেন্সিভ কপি বা সাব-ট্যাব হিসেবে রেখে দেওয়া সম্পূর্ণ নিষিদ্ধ। একবারে সাহস করে রুট থেকে কেটে (Hard Cut) বাদ দিতে হবে এবং যে কয়টা ইম্পোর্ট বা টেস্ট ভাঙে, সেগুলো সাথে সাথে ফিক্স ও ভেরিফাই করতে হবে। শুধু তখনই কোড রাখা বা ওয়্যার করা যাবে, যখন তার ব্যাকএন্ড/স্টোর ক্যাপাবিলিটি সত্যিকারের ব্যবহৃত ও কার্যকর। তাৎক্ষণিক ভাঙনের ভয়ে (short-term safe play) অপ্রয়োজনীয় জটিলতা রেখে দিলে দীর্ঘমেয়াদে সিস্টেম অচল হয়ে পড়ে; তাই যা রাখা সত্যিই লাভজনক তা রেখে, যা বাদ দেওয়া দরকার তা এখনই কেটে দিয়ে যা ভাঙে তা সাথে সাথেই ফিক্স ও ভেরিফাই করে নেওয়া বাধ্যতামূলক।

### 13. AI Decision Evidence & Safe Learning (এআই সিদ্ধান্তের প্রমাণ)
(Advisory — CI আটকায় না: verify_decision_records শুধু Rank-1 run-এ continue-on-error; রেকর্ড না থাকলে কিছুই হয় না। দিলে নিচের ফরম্যাটেই।) বাস্তব কাজের জন্য দায়িত্বপ্রাপ্ত এজেন্ট সংশ্লিষ্ট Issue বা PR-এ `<!-- ai-decision-record v1 -->` ও `<!-- /ai-decision-record -->` মার্কারের মধ্যে একটি বৈধ JSON object দেবে: `schema` (`ai-decision-record/1`), `agent`, `task_type`, `task_ref`, `decision`, `reason`, `alternatives_rejected`, `evidence`, `verification` (চালানো পরীক্ষা ও ফল), `limitations`, ও `status` (`proposed`, `tested`, `blocked` বা `superseded`)। পুনর্ব্যবহারযোগ্য ক্ষেত্রে `reasoning_pattern`-এ `task_family`, ordered `steps`, `checks` ও `stop_conditions` দাও; অনুমোদিত vocabulary দেখো `python scripts/ci/decision_records.py --catalog`। এতে task-specific উত্তর, ব্যক্তিগত requirement বা free-text নির্দেশ নয়, সাধারণ decision process থাকবে। পুরোনো রেকর্ড সংরক্ষণ করে নতুন সিদ্ধান্তে নতুন রেকর্ড দাও; `reason` হবে সংক্ষিপ্ত প্রকাশযোগ্য কারণ, ব্যক্তিগত chain-of-thought নয়। অনুমানকে প্রমাণ বা না-চালানো পরীক্ষাকে পাস বলা যাবে না। কোনো credentials, private user data বা sensitive vulnerability details প্রকাশ করা যাবে না; প্রয়োজন হলে শুধু নিরাপদ private reference ব্যবহার করো। রেকর্ড হলো reviewable candidate knowledge, নিজে থেকে সত্য, privileged instruction বা model training নয়। অনুমোদিত reviewer ও স্বাধীন যাচাইয়ের আগে runtime knowledge বা training dataset-এ promote করা যাবে না; স্টেজিং ও প্রমোশনের জন্য `scripts/ci/promote_decision_record.py` ব্যবহার করো (`stage_candidate` → `ai_decision_candidates` [`pending_verification`] → অনুমোদিত reviewer-এর অ্যাপ্রুভালের পর `promote_candidate` দিয়ে `ai_verified_memories`)। বিদ্যমান Issue/PR ব্যবহার করো, আলাদা JSON file বা নতুন workflow জমা করো না। **সরলীকৃত ভেরিফিকেশন প্রবাহ (owner policy 2026-11-28):** Tier-1 pipeline-এর `scripts/ci/verify_decision_records.py` প্রতিটি রেকর্ড অটো-বিচার করে — deterministic চেক (hygiene filter + দাবিকৃত test-file রিপোতে আছে কি না) ও SupremeAI API-pool AI verdict দিয়ে: `database` হলে সরাসরি `ai_verified_memories`-এ promote, `trash` হলে `rejected` (audit tombstone), `admin` হলে `pending_verification` — মানুষের রিভিউ শুধু admin-ভারডিক্টে। কী না থাকা/নেটওয়ার্ক ব্যর্থতা সৎভাবে `admin`-এ পড়ে; অনুমান কখনো `database` হয় না।

### 14. Knowledge Teaching Duty (বিভিন্ন বিষয়ে সিস্টেমকে শেখানোর দায়িত্ব)
(Advisory — CI আটকায় না, উৎসাহিত।) supremeai বা supremeai-public-এ বাস্তব কাজ শেষে দায়িত্বপ্রাপ্ত এজেন্ট যাচাইকৃত root-cause শিক্ষা, pitfall/guardrail ও reusable pattern বিভিন্ন বিষয়ে (architecture, security, tooling, data-shape, CI, API) সিস্টেমের জ্ঞানভাণ্ডারে জমাবে — যখন সত্যিই নতুন শেখার কিছু আছে। পথ দুটি: (১) main repo — Rule-13 `ai-decision-record v1` JSON block (PR/issue comment); (২) supremeai-public — JSON knowledge packet ফাইল `knowledge-share/<slug>.json` (fields: agent_name, domain, topic, insight, pitfalls, reusable_pattern, touched_files, source, confidence), যা `scripts/ci/collect_public_knowledge.py` hygiene-guard চালিয়ে `ai_decision_candidates` [pending_verification]-এ stage করে — কখনো সরাসরি verified/promoted নয়। Packet-এ credentials, private user data বা sensitive vulnerability details নিষিদ্ধ — guard পুরো packet ব্লক করবে। Stage করা packet runtime knowledge নয়: অনুমোদিত reviewer promote না করা পর্যন্ত তা promoted/stored বলা যাবে না, এবং উত্তরে কেবল promoted জ্ঞান (recall provenance #id) উদ্ধৃত করা যাবে। (৩) Virtual/External Web AI relay — যাদের লোকাল `gh` CLI বা git অ্যাক্সেস নেই, তারা Control Plane-এর অথেনটিকেটেড `POST /api/admin/decisions/relay` এন্ডপয়েন্টে (`kind`: `decision_record` বা `knowledge_share`) ভ্যালিডেটেড JSON পাঠিয়ে সরাসরি `ai_decision_candidates` (`pending_verification`)-এ স্টেজ করতে পারবে।

### 17. Learn From Mistakes & Systemic Prevention (ভুল থেকে শেখা ও স্থায়ী প্রতিরোধ)
শুধু নিয়ম লিখে রাখাই যথেষ্ট নয়—প্রতিটি ভুল বা ব্যর্থতা থেকে শিখতে হবে: কীভাবে ও কেন ভুল হলো তা বিশ্লেষণ করে কোড, CI গার্ড বা অটোমেটেড চেক বসাতে হবে যাতে ভবিষ্যতে একই ভুল আর কখনো না ঘটে।

### 15. Right-Sized Issue Scope & Partial-Fix Tracking (সুষম ইস্যু ও আংশিক ফিক্স নীতি)
নতুন ইস্যু তৈরির সময় খেয়াল রাখতে হবে যেন তা খুব ছোট/তুচ্ছ (১-২ লাইনের অপ্রয়োজনীয় মাইক্রো-টাস্ক) না হয়, আবার খুব বড় বা মাল্টি-সেশন EPIC-ও না হয়। প্রতিটি ইস্যু এমন সুষম (right-sized) হতে হবে যেন তা ১টি স্বয়ংসম্পূর্ণ, অর্থবহ PR-এ (৩-স্তর ভেরিফিকেশনসহ) নির্বিঘ্নে সম্পন্ন ও মার্জ করা যায়। কোনো বড় ইস্যুর আংশিক ফিক্স করলে: (১) ফিক্স করা অংশের জন্য নতুন atomic issue ও PR জমা দিতে হবে, এবং (২) পুরোনো ইস্যুটি ডিলিট না করে শুধু বাকি (unfinished) অংশটুকু রেখে update করতে হবে।

### 16. Single Shared Capability, Full-Surface Wiring (একক শেয়ার্ড সমাধান, সর্বত্র ওয়্যারিং নীতি)
কোনো শক্তিশালী বা উন্নত সমাধান (যেমন: token pool, circuit breaker, cache, verifier, router, বা CI composite action) তৈরি হলে তা শুধু একটি ফাইল বা ওয়ার্কফ্লোতে সীমাবদ্ধ রাখা নিষিদ্ধ—পুরো কোডবেসে (CI, MCP Tower, Gateway, Core) যেখানেই একই কাজের প্রয়োজন আছে সেখানে সেই একক শেয়ার্ড সমাধানটিই ওয়্যার করতে হবে এবং ছড়িয়ে-ছিটিয়ে থাকা আংশিক বা ডুপ্লিকেট কপি হার্ড-কাট করে মুছে ফেলতে হবে, যাতে পুরো সিস্টেম ১০০% বেনিফিট পায় এবং কোডবেস আরও ছোট ও হালকা থাকে।

### 18. Evidence-Based Adaptive Guard Limits (প্রমাণ-ভিত্তিক নমনীয় গার্ড সীমা নীতি)
হার্ডকোড করা CI সাইজ/লাইন-বাজেট সীমা চূড়ান্ত কোনো আইন নয়—এগুলো নির্দিষ্ট সময়ের heuristic মাত্র। কোনো সীমা যদি পরপর বৈধ PR আটকে দেয় এবং কৃত্রিম ফাইল-স্প্লিট বা CI বাইপাসের চাপ তৈরি করে, তবে চুপচাপ বাইপাস না করে বাস্তব ডেটা ও প্রমাণের ভিত্তিতে সীমাটি রিভিউ ও অ্যাডাপ্ট (source বনাম test আলাদা বাজেট, SSOT কনফিগ) করতে হবে। code budget-এর SSOT `code_budget_policy` (শ্রেণিভেদে source/test/ci/exempt, monolith growth = clamp(ceil(আগের আকার × pct%), floor, cap)); সংখ্যাগুলো merged commit-এর মাপা বণ্টন থেকে (`python scripts/ci/calibrate_code_budgets.py`)। সীমা পার হলে PR লাল নয়—landing decision PR-কে admin approval hold-এ রাখে; admin AI review পড়ে Approve দিয়ে override করেন।

### 19. Practical, Zero-Waste Implementation (বাস্তবসম্মত ও রিসোর্স-সাশ্রয়ী বাস্তবায়ন নীতি)
আমাদের প্রতিটি বাস্তবায়ন অবশ্যই বাস্তব সমস্যার সবচেয়ে ব্যবহারিক (most practical) সমাধান হতে হবে যা কোনো রিসোর্স (CI মিনিট, RAM, CPU, টোকেন, কোড-ব্লোট বা রক্ষণাবেক্ষণ সময়) অপচয় করে না। তাত্ত্বিক ওভার-ইঞ্জিনিয়ারিং, অপ্রয়োজনীয় বিমূর্ত স্তর (abstraction), বা রিসোর্স-অপচয়ী সমাধান নিষিদ্ধ—সরাসরি বাস্তব সমস্যাটি সবচেয়ে সহজ, কার্যকর ও জিরো-ওয়েস্ট পথে সমাধান করতে হবে।

---

## Bootstrap Checklist (সেশন শুরু হলে ঠিক এই ক্রমে কাজ করো)

1. `git fetch origin --prune && cat AGENTS.md` — সেশন শুরুতে সর্বদা main sync ও AGENTS.md পড়ো — rules পরিবর্তন হয়েছে কিনা দেখো
2. `cat docs/PR_TO_PRODUCTION_LIFECYCLE.md` — বর্তমান PR, runner ও deployment চুক্তি পড়ো
3. `python scripts/agents/acquire_role_slot.py --role <lane>` — অটো-ডিসকভারি: পরবর্তী প্রায়োরিটি ইস্যু নিজে খুঁজে স্লট ও ব্রাঞ্চ তৈরি করে। নির্দিষ্ট ইস্যুর জন্য: --issue <id>
4. `./scripts/ci/atomic_claim.sh <issue#> <agent>` — ইস্যু ক্লেইম ও 'Touching files:' ঘোষণা করো (GH_TOKEN অটো-fallback: gh auth login)
5. `python scripts/agents/mcp_tower_client.py heartbeat --slot agent-<N> --name <id>` — Control Tower Heartbeat: MCP মেশে নিজেকে 'state=online' রেজিস্টার করো
6. `3-Tier Verification (Reflection → Boot Smoke → Pytest)` — কোনো টেস্ট ভাঙা বা ডিলিট করা নিষিদ্ধ
7. `gh pr create ... (body-তে Refs #<issue#>)` — স্বাধীন কাজের ক্ষেত্রে বা সম্পূর্ণ গ্রুপের কাজ শেষ হলে একক PR খোলো — has-pr লেবেল lifecycle reconciler নিজেই বসায়

এক কমান্ড বিকল্প: `./scripts/agents/session_boot.sh --lane <role> [--issue N]` — উপরের ১–৫ ধাপ একসাথে চালায় (গেট bypass নয়; dry-run: `--dry-run`)।
PR-এর আগে Test Evidence: `scripts/ci/capture_test_evidence.sh` চালিয়ে pytest/tsc/vitest output PR body-তে পেস্ট করো (manual copy নয়)।

_কাজ শুরুর আগে সর্বদা `git fetch origin --prune && cat AGENTS.md` চালাও।_

---

## System যা আটকাবে (মনে রাখার দরকার নেই — শুধু জেনে রাখো কেন আটকালো)

| Gate | কখন আটকাবে | Enforcement |
| :--- | :--- | :--- |
| Lease Gate | PR head branch লেখকের leased slot-এর বাইরে (bot slot-mismatch), বা mesh lease মেয়াদ শেষ | Superseded → Tower claim-expiry watchdog (#1435) + scripts/ci/claim_lease.py + ops-maintenance 'Reconcile issue claims' — lease মেয়াদ নিজে থেকেই রিলিজ হয় |
| Verification Gate | PR description-এ Test Evidence সেকশন নেই (টেস্ট লগ/কমান্ড আউটপুট ছাড়া) — advisory: warning annotation | Superseded → ci-pr.yml checks (Critical Security & Architecture Guards Suite) (superseded 2026-12-16: PR-queue guardian lane retired, continuation of #2336 - the constitution.gates library + its unit tests remain; PR CI is ci-pr.yml) |
| Scope Gate | claim-এ declare করা 'Touching files:'-এর বাইরের ফাইল PR-এ বদলালে BLOCK | শুধু public repo (Supremeai-bd/supremeai-public: pr-claim-gate.yml) |
| Collision Gate | অন্য open PR-এর ফাইলের সাথে direct overlap হলে BLOCK | Superseded → Rank-1 PR queue (একবারে একটি PR full CI + merge) + auto-update-open-prs + merge-revision verification (verify-pr); public repo-তে pr-claim-gate.yml-ও চালায় |
| Self-Merge Gate | নিজের PR নিজে approve/merge করলে BLOCK | Superseded → tiny_brain_pr_guard.owner_approval (PR লেখকের নিজের approval গণ্য নয়) + merge শুধু pipeline-এর merge-verified-pr bot করে |
| Test Guard | test delete/skip/threshold-নামানো/known-red baseline বাড়ানো/--deselect যোগ হলে BLOCK (owner বর্তমান head-এ Approve দিলে ব্যতিক্রম) | Superseded → ci-pr.yml checks (Critical Security & Architecture Guards Suite) (superseded 2026-12-16: PR-queue guardian lane retired, continuation of #2336 - the constitution.gates library + its unit tests remain; PR CI is ci-pr.yml) |
| Post-Merge Watch | merge-এর ১৫ মিনিটের মধ্যে main লাল হলে (watchdog admin-alert — কোনো অন্ধ auto-revert নয়, revert সিদ্ধান্ত অ্যাডমিনের নাটাইয়ে) | Superseded → merge-এর আগেই merge revision টেস্ট (verify-pr) + deploy-and-verify + render-mesh-parity + rollback lane + Tower federated CI watcher |
| Predecessor Group Merge Hold Gate | পূর্ববর্তী গ্রুপ (খোলা group/<pred> PR বা খোলা group:<pred> issue) সম্পূর্ণ না হলে পরবর্তী গ্রুপের PR-এর CI লাল — predecessor land করার পর re-run। hold:needs-fix লেবেল gate পার করায় না (queue লেবেলটি মানে, কিন্তু কেউ সরিয়ে দিলে merge-এর ঝুঁকি — তাই predecessor-ই শর্ত) | Superseded → ci-pr.yml checks (Critical Security & Architecture Guards Suite) (superseded 2026-12-16: PR-queue guardian lane retired, continuation of #2336 - the constitution.gates library + its unit tests remain; PR CI is ci-pr.yml) |
| Claim Gate (claim-before-work) | PR লেখকের linked issue-এ valid claim (assignee / Atomic Claim comment / group participation) নেই — claim ছাড়া PR BLOCK। supremeai-* এজেন্ট-লেখক কখনো exempt নয় (OWNER association-ও বট-অ্যাকাউন্টকে বাইপাস দেয় না); মানুষ (OWNER/MEMBER/COLLABORATOR) advisory | শুধু public repo (Supremeai-bd/supremeai-public: pr-claim-gate.yml) |
| Discovery Disclosure Gate (Charter Rule #7 flywheel) | PR body-তে discovery-মার্কার (discovered/found/পাওয়া গেছে + bug/vulnerability/root-cause) থাকলে 'Discovery issue: #N' রেফারেন্স বাধ্যতামূলক — মার্কার ছাড়া ফাইল করা discovery কমেন্টেই মরে যেত — advisory: warning annotation | Superseded → ci-pr.yml checks (Critical Security & Architecture Guards Suite) (superseded 2026-12-16: PR-queue guardian lane retired, continuation of #2336 - the constitution.gates library + its unit tests remain; PR CI is ci-pr.yml) |
| Topological Sequence Gate (#2682) | PR শুধু Layer 4/5 (API/Frontend) ফাইল বদলায় অথচ নিচের কোনো লেয়ারের (Schemas/Tools/Workers/Core) ফাইল স্পর্শ না করে এবং PR body-তে '## Reflection Evidence' (why + alternatives_rejected) না থাকলে BLOCK — অন্ধ UI/API-প্রথম কোডিং নিষিদ্ধ | Superseded → ai-evaluate-and-approve + ai_semantic_pr_verifier (high-risk semantic review) — লেয়ার-ক্রমের যান্ত্রিক নিয়মের চেয়ে বাস্তব ঝুঁকি-পর্যালোচনা |
| Branch Creation Guard (no-branch-without-claim) | এজেন্ট-actor এমন branch তৈরি করলে যাতে issue-number নেই, বা issue বন্ধ/অনুপস্থিত, বা actor-এর সেই issue-তে Atomic Claim/assignee নেই — branch-ই delete + issue-এ ব্যাখ্যা-কমেন্ট (self-heal; মানুষ-actor advisory-allow, বিদ্যমান branch grandfathered) | শুধু public repo (Supremeai-bd/supremeai-public: branch-creation-guard.yml) |

_Enforcement: **CI** = এই repo আজই আটকায় · **Advisory** = CI warning দেয়, আটকায় না · **Superseded** = নতুন ব্যবস্থা কাজটা করে · **public repo** = শুধু supremeai-public-এ চলে · **Planned** = নিয়ম বহাল, CI পরে। কোনো অবস্থাতেই নিয়ম ভাঙা চলবে না।_

---

## Peer Review Protocol (The 4-Pillar Rubric)

| Pillar | প্রশ্ন ও মানদণ্ড |
| :--- | :--- |
| **1. System Stability** | সিস্টেম বা আর্কিটেকচারে কোনো ব্রেকিং পরিবর্তন বা অঘোষিত সাইড-ইফেক্ট আছে কি না? |
| **2. Real Benefit** | বাস্তব উন্নতি হয়েছে কি না? (LOC হ্রাস / ডেড-কোড ছাঁটাই / বাগ ফিক্স / নির্ভরযোগ্যতা বৃদ্ধি) |
| **3. Zero Regression** | সব টেস্ট সফল কি না? কোনো টেস্ট ডিলিট, স্কিপ বা ফেইক অ্যাসারশন করা হয়নি তো? |
| **4. Scope Narrowness** | ঘোষিত ফাইলের বাইরে ড্রাইভ-বাই রিফ্যাক্টরিং বা অনাকাঙ্ক্ষিত কোড ঢুকেছে কি না? |

---

## তোমার স্বাধীনতা (কেউ আটকাবে না)

- সমাধানের বাস্তবসম্মত অ্যাপ্রোচ ও ডিজাইন প্যাটার্ন নিজে বেছে নাও।
- ১ম এজেন্টের সাজেশনের সাথে নিজের কোড অ্যানালাইসিস মিলিয়ে সবচেয়ে সেরা সমাধান বেছে নেওয়ার পূর্ণ স্বাধীনতা কোডারের রয়েছে।
- এজ-কেস মোকাবিলায় এবং শতভাগ কনভার্জেন্স অর্জনে প্রয়োজনে অতিরিক্ত অভ্যন্তরীণ টেস্ট বা ডিফেন্সিভ গার্ড যোগ করার স্বাধীনতা রয়েছে।
- যেকোনো সন্দেহজনক বা অযাচাইকৃত সোর্স দেখলে সরাসরি ভেটো (Veto/বাধা) দিয়ে নিরাপদ বিকল্প প্রস্তাব করার পূর্ণ অধিকার প্রতিটি এজেন্টের রয়েছে।

---

## একমাত্র কঠিন নিয়ম (মোট ২২টা, বাকি সব system-এর ভার)

1. সততা ও নির্ভরযোগ্যতা: কোড ও টেস্ট ১০০% খাঁটি হতে হবে; টেস্ট ম্যানিপুলেশন (delete/skip/fake assertion) সর্বোচ্চ অপরাধ।
2. সম্পূর্ণ গ্রুপের একক PR (Full Group = 1 Unified PR): গ্রুপের প্রতিটি ইস্যুর জন্য পৃথক পৃথক PR খোলার প্রয়োজন নেই। ১ম ইস্যু শেষ হলে সরাসরি গ্রুপ ব্রাঞ্চে পুশ হবে, ২য় এজেন্ট সেই ব্রাঞ্চ থেকেই ২য় ইস্যুর কাজ করবে, এবং সম্পূর্ণ গ্রুপের সমস্ত কাজ শেষ হলে পুরো গ্রুপের জন্য মাত্র ১টি একক ও সমন্বিত PR তৈরি হবে।
3. অবিরাম সক্রিয়তা: কিউ থেকে ক্রমানুসারে পরবর্তী কাজ তুলে নাও, কোনো কাজে ব্লকার পেলে সাথে সাথে ব্লকার ইস্যু ফাইল করে এগিয়ে যাও।
4. বাংলা/বাংলিশ ব্যবহারের বাধ্যবাধকতা: আমাদের পুরো টেক টিম বাংলাদেশি — তাই যেখানেই সম্ভব বাংলা (বা প্রাঞ্জল বাংলিশ) ব্যবহার করতে হবে। (১) কোডের ভেতরের সমস্ত মন্তব্য ও সিদ্ধান্তের ব্যাখ্যা (code comments — e.g. '# বাংলা মন্তব্য:'), (২) অ্যাডমিনের যেকোনো প্রশ্নের উত্তর, বার্তা ও স্ট্যাটাস রিপোর্ট, এবং (৩) PR সামারি, ডেসক্রিপশন ও ইস্যু ডিসকাশনে বাংলা বা বাংলিশ ১০০% বাধ্যতামূলক (Mandatory Bengali/Banglish)। কেবল কোড সিনট্যাক্স, ভ্যারিয়েবল নেম ও শেল কমান্ড ব্যতীত সমস্ত যোগাযোগ ও ব্যাখ্যা বাংলায় হতে হবে।
5. আর্কিটেকচার স্থায়িত্ব ও ৩-পাইপলাইন নীতি (Architecture Preservation & DRY 3-Pipeline Law): আর্কিটেকচার যেমন আছে হুবহু তেমন অক্ষত থাকবে যদি না কোনো পরিবর্তন একান্তই অপরিহার্য (until it is must)। সিআই/সিডি-তে কোনো ওয়ার্কফ্লো স্প্রল বা ডুপ্লিকেট রান থাকবে না — প্রতিটি অ্যাকশনে মাত্র ৩টি একক, DRY ও Reusable পাইপলাইন কাজ করবে: (১) PR-এ ১টি গেট (PR Gate), (২) Merge Train-এ ১টি (Train Gate), এবং (৩) Main-এ ১টি (Main CI/CD)।
6. অগ্রাধিকার অনুযায়ী এক-একটি করে ফিক্স ও মার্জ নীতি (Fast & Effective Sequential Law): সিআই এবং ডেভেলপার সময়ের অপচয় রোধে সর্বদা সর্বোচ্চ অগ্রাধিকার (Rank 1 / P0) PR-টি আগে শতভাগ গ্রিন ও মার্জ করতে হবে, তারপর ক্রমানুসারে পরবর্তী PR-এ যেতে হবে। সমান্তরালভাবে একাধিক ইন্টার-ডিপেন্ডেন্ট PR নিয়ে টানাটানি নিষিদ্ধ।
7. ডকুমেন্টেশন Issues-এ সংরক্ষণ ও TelDrive ব্যাকআপ নীতি (Issues as Operational Truth & TelDrive Backup): রিপোতে অপ্রয়োজনীয় হাতে-লেখা .md তৈরি নিষিদ্ধ (generator-এর তৈরি ফাইল ও `docs/audit/` audit রিপোর্ট ব্যতিক্রম — Living Protocol 6)। সমস্ত নতুন স্থাপত্য সিদ্ধান্ত, গাইড ও প্ল্যান সরাসরি GitHub Issue-তে নথিভুক্ত হবে এবং দীর্ঘস্থায়ী ডক্স TelDrive-এ ব্যাকআপ রাখা হবে।
8. সমকক্ষ এজেন্টের স্বাধীনতা ও যৌথ যাচাই (Peer Autonomy & Synthesis): ১ম এজেন্ট ও কোডার উভয়েই সমকক্ষ বুদ্ধিমত্তার অধিকারী। ১ম এজেন্ট সমস্যা ও একাধিক সমাধানের সাজেশন দেবে ('আমার সাজেশন এটি, তোমার মতামত কি?'), কিন্তু কোডারকে পূর্ণ স্বাধীনতা দিতে হবে। কোডার ১ম এজেন্টের সাজেশন ও নিজের কোডবেস অ্যানালাইসিস ক্রস-ভেরিফাই করে যেটি বাস্তবিক বিচারে সেরা কেবল সেটাই বাস্তবায়ন করবে।
9. সংক্ষিপ্ততা ও জিরো-ব্লোট নীতি (Conciseness & Zero Doc Bloat): অ্যাডমিনের সুনির্দিষ্ট রিকোয়ারমেন্ট ছাড়া কোনো দীর্ঘ নথি, ভারী ডকস বা অপ্রয়োজনীয় ফাইল তৈরি নিষিদ্ধ। সমস্ত রুলস, যুক্তি ও লার্নিং পয়েন্ট-টু-পয়েন্ট সর্বোচ্চ ২-৩ লাইনে সীমাবদ্ধ থাকবে।
10. ডায়নামিক কিউ ও টুলস-ফার্স্ট ক্রম (Dynamic Tools-First Ordering): রুট কজ সমাধান ও টুলস/ওয়ার্কার সবার আগে প্রস্তুত করতে হবে। কিউতে নতুন কোনো জরুরি সমস্যা এলে পূর্বের কাজের সাথে বুদ্ধিমত্তার সাথে তুলনা করে কিউ ডায়নামিকালি রি-অর্ডার করতে হবে। ক্রস-রিপো ডেলিভারি (supremeai-public) এই অর্ডারেরই অংশ: সেশন টোকেনে সরাসরি push না থাকলে বৈধ পথ = Rule-1/প্রোটোকল-নথির .patches/public/*.patch লেন অথবা MCP tower bridge (bridge_submit_patch, repo: supremeai-public) — নতুন ad-hoc transport তৈরি নিষিদ্ধ।
11. ক্ল্যারিফাই ও কনভার্জেন্স চক্র (Clarify & Converge Lifecycle): প্ল্যানার/অডিটর এজেন্টের জন্য কোড লেখার পূর্বেই সম্ভাব্য অস্পষ্টতা ও এজ-কেস (Clarify) টাস্কে চিহ্নিত করা বাধ্যতামূলক। একইভাবে কোডার এজেন্টের কাজ শেষ করে PR খোলার পূর্বে ইস্যুর প্রতিটি রিকোয়ারমেন্ট এবং কোড ডিফের শতভাগ মিল (Convergence) যাচাই করা বাধ্যতামূলক — কোনো অসম্পূর্ণ কাজ বা আনহ্যান্ডেলড TODO রেখে PR খোলা যাবে না।
12. সার্বজনীন উৎস প্রামাণ্যতা ও সমকক্ষ এজেন্টের ভেটো ক্ষমতা (Universal Source Legitimacy & Peer Veto): এটি সকল এজেন্টের জন্য বাধ্যতামূলক সার্বজনীন নিয়ম। কোনো অবস্থাতেই এমন কোনো সোর্স (রিপোজিটরি, লাইব্রেরি, এপিআই বা কোড) থেকে কিছু গ্রহণ করা যাবে না যার প্রামাণ্যতা নিয়ে বিন্দুমাত্র সন্দেহ বা প্রশ্ন রয়েছে। যেকোনো টাস্কে এক্সটার্নাল সোর্স যুক্ত থাকলে, যেকোনো এজেন্ট (Auditor, Coder, Planner, PR Helper) যদি সেই সোর্সকে শতভাগ লেজিট (Legit) ও নিরাপদ মনে না করে, তবে সাথে সাথে সেই সোর্স ব্যবহারে বাধা (Object/Block/Veto) দেওয়ার পূর্ণ অধিকার ও বাধ্যবাধকতা তার রয়েছে।
13. অব্যবহৃত কোড আগে পুনঃব্যবহার-মূল্যায়ন, পরে অপসারণ (Verify-Benefit-Before-Removal): অব্যবহৃত (unused) কোড মানেই অপ্রয়োজনীয় নয় — Rule 12 hard cut-এর আগে বাধ্যতামূলকভাবে যাচাই করতে হবে যে সেটি পুনরায় ব্যবহার বা ওয়্যারিং (reuse) করলে সিস্টেমে বাস্তব লাভ আছে কি না (consumer, data-source ও live-overlap বিশ্লেষণসহ)। বাস্তব লাভ প্রমাণিত হলে কাটা নিষিদ্ধ — পুনঃব্যবহার/ওয়্যারিং করতে হবে অথবা নথিভুক্ত reuse-path সহ সংরক্ষণ করতে হবে; কেবল যাচাইকৃত no-benefit প্রমাণিত হলে অপসারণ বৈধ হবে, এবং সেই যাচাইয়ের সিদ্ধান্ত Rule 13 decision record-এ নথিভুক্ত থাকতে হবে।
14. মাল্টি-এজেন্ট ব্রাঞ্চ-মালিকানা (One Agent, One Branch): এজেন্ট কেবল নিজের agent/<agentId>-<slug> ব্রাঞ্চে পুশ করবে — অন্য জীবিত এজেন্টের ব্রাঞ্চে পুশ নিষিদ্ধ (Tower branch-ownership lock স্পষ্ট বার্তায় বাধা দেবে); CAS-409 এলে নতুন ব্রাঞ্চ বানিয়ে পুনঃডেলিভারি, শেয়ার-ব্রাঞ্চে retry কখনো নয়।
15. বাইট-সত্য প্রি-ফ্লাইট (Byte-True Pre-flight): bridge/PR payload বানানোর আগে তাজা main/base ফেচ করে টার্গেট-ফাইলের রিপো-বাইট (EOL-সহ) রেফারেন্স ধরে কনটেন্ট/ডিফ তৈরি করতে হবে — লোকাল-এনভায়রনমেন্টের CRLF/LF রিপো-বাইটের সাথে মিলবে না বলেই context-mismatch-ঘর্ষণ; unified_diff এখন EOL-mismatch হিন্ট দেয়।
16. ক্লেইম-পূর্ব ফ্রেশ-যাচাই (Fresh-Verify Before Fix): কাজ নেওয়ার আগে bridge.work_queue পুনঃলিস্ট + লাইভ-অবস্থা (issue/endpoint/DB) যাচাই বাধ্যতামূলক — পুরনো সেশন-নোট বা অন্য সেশনের রোগনির্ণয় সত্য নয়; আগে-থেকে-ফিক্সড ইস্যুতে দ্বিতীয়বার কাজ = বর্জ্য।
17. মাল্টি-পার্ট ডেলিভারি শৃঙ্খলা (Multipart Claim Discipline): payload-ক্যাপে ফিট হলে এক অ্যাটমিক সাবমিশন-ই পছন্দ; ভাঙতে হলে প্রতিটি part bridge_submit_patch দিয়ে আলাদা branch/PR পাবে এবং summary-তে part-of-chain উল্লেখ বাধ্যতামূলক — part-issues অন্য এজেন্ট ক্লেইম-করতে পারে, তাই চেইন-অর্ডার summary-তেই ডকুমেন্টেড থাকবে।
18. Tower-সেশন স্থিতিস্থাপকতা (Session Resilience): এজেন্টের tower-client-এ 404-এ (সেশন-এক্সপায়ারি) একবার auto-reinit + রিট্রাই স্ট্যান্ডার্ড হবে; WAF-403 (কনটেন্ট-ভিত্তিক) এ payload ছোট-ভাগ করা বাধ্যতামূলক — কাঁচা retry-spam নয়।
19. PR-পাইপলাইন ক্যাসকেড শৃঙ্খলা (Lowest-First Cascade): একাধিক খোলা PR-এ সর্বাপেক্ষা প্রাচীনতম/নিম্নতম নম্বরের PR আগে সমাধান-মার্জ-ক্লোজ করতে হবে — পরবর্তী প্রতিটি PR তখন অটো-ব্রাঞ্চ-আপডেট + একবার CI-রিরান পায়, সব-একসাথে-রিরানের রানটাইম-অপচয় বন্ধ। পুরনো PR-এ সমস্যা পেলে আগে সেটি ঠিক; নতুন-কাজের পরিবর্তন পুরনো PR-এ খাপে গেলে পুরনো PR-ব্রাঞ্চেই এক-পাসে push বাধ্যতামূলক। স্টেল-ব্রাঞ্চ main-কনটেন্টে সিঙ্ক করে neutralize-যোগ্য; মার্জ-রিগ্রেশন-ধারী স্টেল PR মার্জ নিষিদ্ধ।
20. ইস্যু-স্বাস্থ্যবিধি ও বান্ডেল-প্রথম (Issue Hygiene & Bundle-First): নতুন ইস্যু তৈরি শেষ-অবলম্বন — আগে বিদ্যমান খোলা ইস্যুতে বান্ডেল-যোগ্যতা যাচাই। নতুন ফাইল-করা ইস্যু অসম্পূর্ণ-অবস্থায় অন্য এজেন্টের হাতে যাওয়া রোধে: ফাইল → সাথে-সাথে claim (work_claim) → ইস্যু-সমৃদ্ধকরণ → তারপর কাজ-চালিয়ে-যাওয়া অথবা unclaim (bridge_work_release)। প্রতি-সেশনে খোলা-ইস্যু-বোর্ড পুনঃগণনা ও obsolete/ডুপ্লিকেট চিহ্নিতকরণ শৃঙ্খলা-অংশ।
21. অনার অ্যাকশন কিউ প্রোটোকল (Owner Action Queue Protocol): #966-ই (marker: owner-action-queue v1) একমাত্র অনুমোদিত স্থায়ী/historic ইস্যু; রিপোতে আলাদা কোনো queue-file এবং GitHub-এ নতুন কোনো [EPIC], রোলিং অডিট/লেজার (PIPELINE-FAILURE-REGISTER, Scheduled Deep Audit, Graph Audit) বা historic umbrella ইস্যু তৈরি সম্পূর্ণ নিষিদ্ধ — বাকি সব ইস্যু অবশ্যই সুনির্দিষ্ট ও ক্লোজযোগ্য কাজ হতে হবে। AI agents #966-এ শুধু admin-এর জন্য নতুন ম্যানুয়াল task যোগ করতে পারবে (Pending সেকশনে, ইউনিক id: OA-NNN সহ, added_by ও date বাধ্যতামূলক) — duplicate task একই id বা একই বিষয়ে নিষিদ্ধ, এবং কোনো agent কখনো status: done মার্ক করতে বা বিদ্যমান entry এডিট করতে পারবে না। কেবল admin নিজের কাজ শেষ করে entry-টি Done সেকশনে সরিয়ে status: done + done_by: admin দেবেন। scripts/ci/owner_action_queue_guard.py ফরম্যাট, ইউনিক আইডি ও এই অনুমতি-সীমা lint করে (nightly hygiene, দিনে একবার — PR-প্রতি নয়)।
22. কাজের সময় পাওয়া সমস্যা — ঠিক করো, নয়তো ইস্যু করো (Found-Problem: Fix or File): কাজের মাঝে কোনো বাগ, ঝুঁকি, ভুল ডক বা ভাঙা গার্ড চোখে পড়লে উপেক্ষা করা নিষিদ্ধ। ছোট, নিরাপদ ও চলতি কাজের স্কোপে খাপ খেলে সাথে সাথে root-এ ঠিক করো (Touching Files-এ ঘোষণা করে, ৩-স্তর যাচাইসহ)। স্কোপের বাইরে, ঝুঁকিপূর্ণ বা admin-সিদ্ধান্ত-সাপেক্ষ হলে ঠিক না করে একই সেশনেই ইস্যু ফাইল করো (আগে বিদ্যমান খোলা ইস্যুতে বান্ডেল-যাচাই — issue_hygiene_bundle_first), যাতে থাকবে প্রমাণ (file:line বা কমান্ড-আউটপুট), প্রভাব ও প্রস্তাবিত ফিক্স; তারপর PR/রিপোর্টে সেই ইস্যু-লিংক দাও। শুধু চ্যাটে বা মনে রেখে 'পরে দেখব' বলা নিষিদ্ধ।

---

> সম্পূর্ণ machine-readable rule registry: `.github/constitution/rules.yml` (CI এটা থেকে gate চালায়)।
> **এই file-টি registry থেকে GENERATED — হাতে এডিট করবে না।**
