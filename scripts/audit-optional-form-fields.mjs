#!/usr/bin/env node
/**
 * বাংলা মন্তব্য: **UX বিভ্রান্তি-অডিট (progressive-disclosure gate)**।
 *
 * WHY
 *   ব্যবহারকারীর রিপোর্ট: "Add GitHub Project"-এ `Primary Language` হাতে চাওয়া হয়,
 *   অথচ রিপো আপলোড করলেই সেটা নিজে বোঝা যায়। একই ধরনের আরও কিছু ঘর ছিল যেগুলো
 *   *মেশিনেই অনুমানযোগ্য* বা *কখনো ব্যবহারই হয় না* — শুধু ফর্ম বাড়ায় ও বিভ্রান্ত করে।
 *
 * এই স্ক্রিপ্ট টেক্সট-লেভেলের heuristic, তাই OUTPUT কখনো "hard fail" নয় (blocking gate নয়):
 *   - audit mode (ডিফল্ট) : সম্ভাব্য অপ্রয়োজনীয় ফিল্ডের তালিকা ছাপে, exit 0
 *   - --strict          : নতুন সন্দেহভাজন সাইট ধরা পড়লে exit 1 (ঐচ্ছিক, চাইলে CI-তে)
 *   - --json            : machine-readable আউটপুট
 *
 * কোন সাইট "সন্দেহভাজন":
 *   ১. locale-এ এমন `*Label` কী যার জন্য কোনো `*Hint` নেই **এবং** ফর্মে কেবল লেবেল
 *      আছে (নির্দেশনা নেই) — ব্যবহারকারী জানে না ফিল্ডটা আসলে দরকার কি না,
 *   ২. `*Label` যাতে "primary"/"default" শব্দ আছে এবং UI-code-এ সেটি হাতে-টাইপ ইনপুট
 *      (`type="text"`/`type="url"`) হিসেবে আছে,
 *   ৩. ফর্মে একই ফাইলে একাধিক required হাতে-টাইপ ঘর (≥4) — অটো-ডিরাইভ করার সুযোগ।
 *
 * চালানো: `node scripts/audit-optional-form-fields.mjs` (lint:structure-এ যুক্ত)
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const strict = args.includes('--strict');
const asJson = args.includes('--json');

/** locale ফাইল থেকে top-level কী → মান। */
function readDict(file) {
  const src = readFileSync(join(root, file), 'utf8');
  const out = new Map();
  for (const line of src.split('\n')) {
    const m = line.match(/^ {2}([A-Za-z0-9_]+):\s*'((?:[^'\\]|\\.)*)'/);
    if (m) out.set(m[1], m[2]);
  }
  return out;
}

const en = readDict('src/locales/en.ts');

/** যে শব্দগুলো "এটা কি মেশিন বের করতে পারে?" বোঝায়। */
const DERIVABLE_HINTS = [/primary\s+language/i, /default\s+branch/i, /^language$/i, /^branch$/i];

/** locale লেবেল → UI-তে ব্যবহৃত হয় কি না, এবং কী ধরনের ইনপুটের সাথে। */
function walkComponents(dir, files = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      walkComponents(p, files);
      continue;
    }
    if (entry.isFile() && /\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name)) {
      files.push(p);
    }
  }
  return files;
}

const findings = [];

for (const file of walkComponents(join(root, 'src'))) {
  const src = readFileSync(file, 'utf8');
  const rel = relative(root, file).replace(/\\/g, '/');
  const labelUsages = [...src.matchAll(/\bt\.([A-Za-z0-9_]*Label)\b/g)].map((m) => m[1]);
  const uniqueLabels = [...new Set(labelUsages)];

  for (const label of uniqueLabels) {
    const labelText = en.get(label) || '';
    if (!DERIVABLE_HINTS.some((re) => re.test(labelText))) continue;
    // হাতে-টাইপ ইনপুট হিসেবে ব্যবহৃত হচ্ছে?
    const idx = src.indexOf(`t.${label}`);
    const nearby = idx >= 0 ? src.slice(idx, idx + 420) : '';
    const isManualInput = /type=\{?["'](?:text|url)["']\}?/.test(nearby);
    if (!isManualInput) continue;
    // বাংলা মন্তব্য: ফিল্ডটি যদি ইতিমধ্যে স্বয়ংক্রিয়ভাবে পূরণ হয় (শুধু override),
    // ডেভেলপার `ux-audit: auto-filled` কমেন্ট দিয়ে সেটি লিখে রাখবেন — অডিট সেটি মানে।
    const annotWindow = src.slice(Math.max(0, idx - 600), idx + 420);
    if (/ux-audit:\s*auto-filled/i.test(annotWindow)) continue;
    findings.push({
      kind: 'derivable_manual_input',
      file: rel,
      field: label,
      label: labelText,
      why: 'মেশিন-অনুমানযোগ্য তথ্য হাতে চাওয়া হচ্ছে — URL/API থেকে অটো-ফিল করা উচিত',
    });
  }

  // ≥4টি required হাতে-টাইপ ঘর একই ফাইলে = ফর্ম over-asking
  const requiredInputs = [
    ...src.matchAll(/<input\b[\s\S]{0,300}?required[\s\S]{0,300}?\/>/g),
  ].filter((m) => /type=\{?["'](?:text|url)["']\}?/.test(m[0]));
  if (requiredInputs.length >= 4) {
    findings.push({
      kind: 'over_asking_form',
      file: rel,
      field: `${requiredInputs.length} required text inputs`,
      label: '',
      why: '৪+ বাধ্যতামূলক হাতে-লেখা ঘর — progressive disclosure / auto-fill বিবেচনা করুন',
    });
  }
}

if (asJson) {
  console.log(JSON.stringify({ findings }, null, 2));
} else if (findings.length === 0) {
  console.log('[ux-audit] ✅ কোনো সন্দেহভাজন অপ্রয়োজনীয় ফর্ম-ফিল্ড পাওয়া যায়নি');
} else {
  console.log(`[ux-audit] ${findings.length}টি সম্ভাব্য বিভ্রান্তিকর সাইট:`);
  for (const f of findings) {
    console.log(`  ${f.file} → ${f.field}${f.label ? ` ("${f.label}")` : ''}`);
    console.log(`    ↳ ${f.why}`);
  }
  console.log('\n  [ux-audit] এটি blocking gate নয় — তালিকা দেখে সিদ্ধান্ত নিন।');
}

if (strict && findings.length > 0) process.exit(1);
