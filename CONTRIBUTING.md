# Contributing to SupremeAI Studio

স্বাগতম! SupremeAI ওপেন সোর্স প্রজেক্টে অবদান রাখার জন্য আপনাকে ধন্যবাদ।

## কীভাবে শুরু করবেন

1. Node.js 24 ব্যবহার করুন (`.nvmrc` অনুযায়ী; `npm ci` চালান)।
2. লোকাল রানটাইম প্যারিটি, সিকিউরিটি এনভায়রনমেন্ট ভেরিয়েবল (`API_KEY_SIGNING_SECRET`/`pat1.`, `REDIS_URL`, `GITHUB_TOKEN`, `TAURI_SIGNING_PRIVATE_KEY`) ও ব্রাউজার ভল্ট মোড সম্পর্কে জানতে `docs/LOCAL-DEV-ARCHITECTURE.md` দেখুন।
3. রিপোজিটরিটি ফর্ক (Fork) করুন এবং ক্লোন করুন।
4. নতুন ফিচার বা বাগ ফিক্সের জন্য একটি ব্রাঞ্চ তৈরি করুন: `git checkout -b feature/my-feature`.
5. কোড লেখার পর ৩-স্তর যাচাই (Verify First) নিশ্চিত করুন:
   - `npm run typecheck`
   - `npm run typecheck:edge`
   - `npm run test:security`
   - `npx vitest run`
   - `cd packages/vscode-extension && npm ci && npm run compile && npm test` (VS Code এক্সটেনশন পরিবর্তন করলে)
   - `python3 -m unittest discover -s scripts/ci -p 'test_*.py'`
6. পরিবর্তন কমিট করুন এবং স্পষ্ট কমিট মেসেজ লিখুন।
7. একটি Pull Request (PR) তৈরি করুন।

## CI যাচাই (PR-তে স্বয়ংক্রিয়, #590 #18/#19)

`unified-pipeline.yml` প্রতিটি PR-এ নিচেরগুলো চালায় — লোকালি আগে চালিয়ে দেখে নিন:

- **i18n key parity:** `node scripts/check-i18n.mjs` — en/bn key-সমানুপাত + hardcoded `=== 'bn'` scan।
- **Cross-repo contracts:** `node scripts/verify-cross-repo-contracts.mjs` — CI parity twin ও seam contract যাচাই।
- **Prettier (changed files only):** `npx prettier --check <আপনার পরিবর্তিত ফাইল>`; ঠিক করতে `npx prettier --write <ফাইল>`। (Full-repo `prettier --check .` এখনও legacy ফাইলে লাল — সেটা আলাদা ratchet।)
- **Coverage gate:** `npm run test:coverage` — path-group thresholds (সহ auth* ও global ratchet) পার না হলে CI লাল; threshold কখনো কমানো যায় না, শুধু ধাপে ধাপে বাড়ানো যায়।
- **Lint + types:** `npx eslint .` (error = CI লাল, warning = Job Summary) ও `npx tsc -p tsconfig.json --noEmit`। `@typescript-eslint/no-floating-promises` এখন type-aware: `src/server/**`-তে error, বাকি client code-তে warn (#590 #21)।
- **PR claim/scope gate:** PR body-তে `Fixes #N` + `## Test Evidence` ফেন্স থাকতে হবে; ছোঁয়া ফাইলগুলো claim comment-এর `Touching files`-এ ঘোষণা করা থাকবে।

## নিয়ম ও নীতি

- সমস্ত পিআর ও ডিসকাশনে বাংলা/বাংলিশের ব্যবহার অগ্রাধিকার পাবে।
- কোনো টেস্ট বাদ বা স্কিপ করা যাবে না।
- অপ্রয়োজনীয় লাইব্রেরি যুক্ত করা থেকে বিরত থাকুন।
