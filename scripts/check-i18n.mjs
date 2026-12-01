#!/usr/bin/env node
/**
 * i18n অখণ্ডতা গার্ড — root-fix (Issue #307).
 *
 * বাংলা মন্তব্য: দুই স্তরের কঠোর CI এনফোর্সমেন্ট:
 *  (১) EN_DICT বনাম BN_DICT কী-প্যারিটি — মিসম্যাচ হলে exit 1 (CI লাল)।
 *  (২) পুরো `src/**` জুড়ে হার্ডকোড raw `=== 'bn'` / `!== 'bn'` স্ক্যান — ডায়ালেক্ট কোড
 *      (bn-raj/bn-ctg/bn-syl/bn-nkh) বাংলা-শাখায় না পড়ে ইংরেজি ফলব্যাকে চলে যাওয়া
 *      বাগ-ক্লাস শনাক্ত করে এবং ডিফল্টভাবে হার্ড-ফেইল (`exit 1`) করে।
 *      কেবল ৩টি ক্যানোনিকাল লিফ ভাষা-রেজিস্ট্রি মডিউল (`appLanguage.ts`, `ttsLanguages.ts`,
 *      `languageVoiceOptions.ts`) ভিত্তি `'bn'` কোড সংজ্ঞায়িত করার জন্য অনুমোদিত।
 *
 * চালানো: `node scripts/check-i18n.mjs` (lint:structure-এর অংশ হিসেবে স্বয়ংক্রিয়)
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** TS ডিকশনারি ফাইল থেকে top-level কী-সেট বের করা (২-স্পেস ইনডেন্ট কী লাইন)। */
function extractDictKeys(file, exportName) {
  const src = readFileSync(join(root, file), 'utf8');
  const m = src.match(new RegExp(`export const ${exportName}[^=]*= {([\\s\\S]*?)\\n};`));
  if (!m) {
    console.error(`[check-i18n] ব্যর্থ: ${file}-এ ${exportName} পাওয়া যায়নি`);
    process.exit(1);
  }
  const keys = new Set();
  for (const line of m[1].split('\n')) {
    const km = line.match(/^ {2}([A-Za-z0-9_]+):/);
    if (km) keys.add(km[1]);
  }
  return keys;
}

const en = extractDictKeys('src/locales/en.ts', 'EN_DICT');
const bn = extractDictKeys('src/locales/bn.ts', 'BN_DICT');
const missingInBn = [...en].filter((k) => !bn.has(k));
const missingInEn = [...bn].filter((k) => !en.has(k));

if (missingInBn.length || missingInEn.length) {
  console.error(
    `[check-i18n] ❌ কী-প্যারিটি ভাঙা — bn-তে নেই (${missingInBn.length}): ` +
      `${missingInBn.slice(0, 20).join(', ')}` +
      ` | en-তে নেই (${missingInEn.length}): ${missingInEn.slice(0, 20).join(', ')}`
  );
  process.exit(1);
}
console.log(`[check-i18n] ✅ কী-প্যারিটি OK — en ${en.size} = bn ${bn.size}`);

// বাংলা মন্তব্য: কেবল এই ৩টি লিফ রেজিস্ট্রি ফাইলে ভিত্তি কোড 'bn' সংজ্ঞায়িত হতে পারে।
const CANONICAL_LEAF_REGISTRY_FILES = new Set([
  'src/utils/appLanguage.ts',
  'src/shared/ttsLanguages.ts',
  'src/config/languageVoiceOptions.ts',
]);

const offenders = [];
// বাংলা মন্তব্য: TOCTOU (js/file-system-race) এড়াতে statSync ছাড়াই Dirent (`withFileTypes: true`) ব্যবহার করা হয়েছে।
function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(p);
      continue;
    }
    if (
      !entry.isFile() ||
      !/\.(tsx|ts)$/.test(entry.name) ||
      /\.(test|spec)\.tsx?$/.test(entry.name)
    ) {
      continue;
    }
    const relPath = relative(root, p).replace(/\\/g, '/');
    if (CANONICAL_LEAF_REGISTRY_FILES.has(relPath)) {
      continue;
    }
    const lines = readFileSync(p, 'utf8').split('\n');
    lines.forEach((line, i) => {
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) {
        return;
      }
      const codePart = line.replace(/\/\/.*$/, '');
      if (
        /(?:===|!==)\s*['"]bn['"]/.test(codePart) &&
        !/isBanglaAppLanguage|isBanglaLanguage|startsWith\(['"]bn['"]\)/.test(codePart)
      ) {
        offenders.push(`${relPath}:${i + 1}: ${trimmed.slice(0, 120)}`);
      }
    });
  }
}
walk(join(root, 'src'));

const strictEnforcement = process.env.STRICT_I18N !== '0';
if (offenders.length) {
  console.error(
    `[check-i18n] ❌ ডায়ালেক্ট-বাগ শনাক্ত — raw "=== 'bn' / !== 'bn'" (${offenders.length} সাইট):`
  );
  for (const o of offenders) console.error(`  ${o}`);
  console.error(
    '  → ফিক্স: `isBanglaAppLanguage(lang)` অথবা `toChatLanguage(lang)` (src/utils/appLanguage) ব্যবহার করুন'
  );
  if (strictEnforcement) process.exit(1);
} else {
  console.log("[check-i18n] ✅ হার্ডকোড স্ক্যান ক্লিন — পুরো src/-এ কোনো raw `=== 'bn'` নেই");
}
