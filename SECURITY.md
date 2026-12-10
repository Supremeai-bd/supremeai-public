# Security Policy

## Supported Versions

| Version | Supported          |
| ------- | ------------------ |
| 2.5.x   | :white_check_mark: |
| 2.x     | :white_check_mark: |
| < 2.0   | :x:                |

## Reporting a Vulnerability

আমরা সিকিউরিটিকে সর্বোচ্চ গুরুত্ব দিই। কোনো নিরাপত্তা ত্রুটি বা ভালনারেবিলিটি শনাক্ত হলে অনুগ্রহ করে পাবলিক GitHub Issue না খুলে সরাসরি আমাদের সিকিউরিটি টিমকে জানান:

- **Email:** `security@supremeai.com`
- **GitHub Advisory:** [Privately report a vulnerability](https://github.com/Supremeai-bd/supremeai-public/security/advisories/new)

### Scope & Response SLA

- **In Scope:** SupremeAI Studio (`supremeai-studio.pages.dev`), Gateway API, Core API, MCP Control Tower, Desktop/Android client releases।
- **Response Targets:** প্রাপ্তি স্বীকার **২৪ ঘণ্টার** মধ্যে, প্রাথমিক ট্রায়াজ **৭২ ঘণ্টার** মধ্যে।
- **Safe Harbor:** গুড-ফেইথ সিকিউরিটি রিসার্চ ও দায়িত্বশীল ডিসক্লোজারের জন্য কোনো আইনি পদক্ষেপ নেওয়া হবে না (তবে প্রোডাকশন ডেটা ধ্বংস বা সার্ভিস ব্যাহত করা যাবে না)।

রিপোর্টে অনুগ্রহ করে বিস্তারিত বিবরণ, রিপ্রোডিউস করার ধাপ ও প্রুফ-অব-কনসেপ্ট (PoC) যুক্ত করুন।

## Automated Rust/Tauri scanning

The public CI pipeline keeps the existing JavaScript/TypeScript CodeQL job unchanged and adds two Rust checks on pull requests, main pushes, the weekly schedule, and manual runs:

- **Rust source SAST:** GitHub CodeQL's supported `rust` language with `security-extended` queries and `build-mode: none`. CodeQL's Rust no-build mode uses `rust-analyzer` (it may execute `build.rs` files and compile macros); it does not perform a full Tauri application build. CI materializes the checksum-verified `src-tauri/Cargo.lock` first and installs the pinned Rust toolchain needed by the analyzer.
- **Rust dependency audit:** RustSec `cargo-audit` 0.23.0 scans the materialized lockfile. CI downloads the x86_64 Linux release asset and verifies its published SHA-256 before execution. The wrapper passes `--file` explicitly, runs from a clean temporary directory with an isolated `CARGO_HOME`, and has a four-minute process timeout. It fetches the current RustSec Advisory Database on each run (no stale/offline database); vulnerability findings fail the job, while informational warnings remain visible in the audit output.

### Updating Rust scan inputs

- Treat `src-tauri/Cargo.lock.snapshot.json` as the tracked dependency-graph source. For a dependency update, change `Cargo.toml`, regenerate the lock with Cargo, run `npm run native:lock:capture`, and review the manifest, dependency graph, and snapshot digest together. Do not hand-edit the snapshot or commit the ignored materialized `src-tauri/Cargo.lock`. CI uses `npm run native:lock` to verify and materialize it before both Rust scans.
- Update the pinned Rust toolchain, Rust setup-action SHA, or CodeQL Action commit only after confirming the supported Rust analysis mode still works. Both actions are pinned by full commit SHA in the Rust job; CodeQL Action is currently v4.39.6. Update `cargo-audit` by reviewing a RustSec release, replacing both its version and the release asset's SHA-256 in `unified-pipeline.yml`, then running `python3 -m unittest discover -s scripts/ci -p 'test_rust_security_scan.py'` and the CI audit.
- Rust CodeQL and dependency-audit jobs have 20- and 10-minute hard limits respectively; the audit process itself is capped at 240 seconds. These are upper bounds, not observed runtimes. The jobs run in parallel, adding at most 30 standard Linux runner-minutes per matching workflow run and at most 20 minutes of wall-clock time. Code scanning and standard GitHub-hosted runners are free for public repositories; measure the first CI runs before changing the caps.

### Rust finding exceptions

There are no RustSec exceptions by default. Prefer upgrading or replacing the affected crate. If an upstream fix is not yet available, a maintainer-approved exception must name one exact `RUSTSEC-YYYY-NNNN` ID in `RUSTSEC_ADVISORY_EXCEPTIONS` in `scripts/ci/rust_security_scan.py`, include a concrete rationale, a linked tracking issue/PR, an owner, and an expiry no more than 90 days away. The guard test rejects expired or malformed exceptions; renewals require a new review, and the exception must be removed as soon as the dependency is fixed. Never add a blanket ignore or disable the scan. Handle CodeQL false positives narrowly in the specific code-scanning alert with a documented dismissal reason; do not exclude all of `src-tauri/`.
