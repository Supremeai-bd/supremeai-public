#!/usr/bin/env node
/**
 * i18n অখণ্ডতা গার্ড — root-fix.
 *
 * বাংলা মন্তব্য: `src/locales/en.ts`-এর হেডার-কমেন্ট বহুদিন দাবি করত
 * "hardcoded JSX copy is caught by scripts/check-i18n.mjs" — অথচ ফাইলটি রিপোতেই ছিল না।
 * এখন দাবিটি সত্য। দুই যাচাই:
 *
 *  (১) EN_DICT বনাম BN_DICT কী-প্যারিটি — মিসম্যাচ হলে exit 1 (CI লাল)।
 *  (২) src/components/**-এ হার্ডকোড raw `lang === 'bn'` স্ক্যান — ডায়ালেক্ট-কোড
 *      (bn-raj/bn-ctg/…) বাংলা-শাখায় না পড়ে ইংরেজি-ফলব্যাকে চলে যাওয়া বাগ-ক্লাস
 *      শনাক্ত করে (root-fix: সব বাংলা-শাখা এখন শেয়ার্ড `isBanglaAppLanguage()`
 *      হেল্পার দিয়ে চলে)। এটি রিপোর্ট-অনলি; STRICT_I18N=1 এনভায়রনমেন্টে ফেইল করায়।
 *
 * চালানো: `node scripts/check-i18n.mjs` (lint:structure-এর অংশ হিসেবে স্বয়ংক্রিয়)
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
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

/** হার্ডকোড raw `lang === 'bn'` স্ক্যান — ডায়ালেক্ট-ফলব্যাক বাগ-ক্লাস শনাক্তকারী। */
const offenders = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      walk(p);
    } else if (/\.(tsx|ts)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      const lines = readFileSync(p, 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (
          /\blang\b\s*===\s*'bn'/.test(line) &&
          !/isBanglaAppLanguage|startsWith\('bn'\)/.test(line)
        ) {
          offenders.push(`${relative(root, p)}:${i + 1}: ${line.trim().slice(0, 120)}`);
        }
      });
    }
  }
}
walk(join(root, 'src', 'components'));

if (offenders.length) {
  console.warn(
    `[check-i18n] ⚠️ সম্ভাব্য ডায়ালেক্ট-বাগ — raw "lang === 'bn'" (${offenders.length} সাইট):`
  );
  for (const o of offenders) console.warn(`  ${o}`);
  console.warn('  → ফিক্স: `isBanglaAppLanguage(lang)` (src/utils/appLanguage) ব্যবহার করুন');
  if (process.env.STRICT_I18N === '1') process.exit(1);
} else {
  console.log("[check-i18n] ✅ হার্ডকোড স্ক্যান ক্লিন — components-এ কোনো raw `lang === 'bn'` নেই");
}
