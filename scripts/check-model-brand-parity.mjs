#!/usr/bin/env node
/**
 * বাংলা মন্তব্য: **brand↔engine drift guard (G2 follow-up)।**
 *
 * WHY
 *   Capability audit-এ দেখা গেল `packages/contracts/models.json` হাতে লেখা, আর
 *   আসল routing truth থাকে `src/server/geminiVision/promptBuilder.ts`-এর `DEFAULT_BRAND_ENGINES`-এ।
 *   ফলে কেউ একটা brand যোগ/বাদ দিলে বা capability দাবি বদলালে দুটো আলাদা হয়ে যেতে
 *   পারে — UI তখন এমন capability দেখাবে যা routing জানে না (অথবা উল্টো)।
 *
 * এই স্ক্রিপ্ট দুই দিকের id সেট মিলিয়ে দেখে এবং প্রতি brand-এর ঘোষিত capability-র সঙ্গে
 * routing profile-এর তুলনা করে। এটি *generator নয়* — `models.json` এখনো হাতে লেখা,
 * কিন্তু এখন আর নীরবে drift করতে পারবে না।
 *
 * চালানো: `node scripts/check-model-brand-parity.mjs` (lint:structure-এ যুক্ত)
 * অপশন: --json
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const asJson = process.argv.includes('--json');

const contract = JSON.parse(readFileSync(join(root, 'packages/contracts/models.json'), 'utf8'));
const routingFile = 'src/server/geminiVision/promptBuilder.ts';
const routingSrc = readFileSync(join(root, routingFile), 'utf8');

/**
 * বাংলা মন্তব্য: টাইপ-স্ট্রিপ না করে টেক্সট থেকেই brand → engine পড়া হচ্ছে — এই স্ক্রিপ্ট
 * নিজেই যেন কোনো build/runtime নির্ভরতা না বানায়। টেবিলের প্রতিটি entry এরকম:
 *   'supreme-spark': { engine: 'gemini-2.5-flash', ... }
 */
const brandEngines = new Map();
const entryRe = /'([a-z0-9-]+)':\s*\{\s*engine:\s*'([^']+)'/g;
for (const m of routingSrc.matchAll(entryRe)) {
  brandEngines.set(m[1], m[2]);
}

const contractIds = new Set(
  (Array.isArray(contract.models) ? contract.models : []).map((m) => String(m.id))
);

const problems = [];

if (brandEngines.size === 0) {
  problems.push(
    `${routingFile}-এ কোনো brand→engine entry পাওয়া যায়নি — ` +
      'DEFAULT_BRAND_ENGINES টেবিলের ফরম্যাট বদলালে এই guard আপডেট করতে হবে।'
  );
}

// ১. প্রতিটি contract model-এর একটা routing profile থাকতে হবে
for (const id of contractIds) {
  if (!brandEngines.has(id)) {
    problems.push(
      `models.json-এ "${id}" আছে কিন্তু তার engine mapping নেই — ` +
        'ব্যবহারকারী এই brand বেছে নিলে fail closed হবে (400 brand_engine_unmapped)।'
    );
  }
}

// ২. routing profile-এর প্রতিটি brand contract-এ ঘোষিত থাকতে হবে
for (const id of brandEngines.keys()) {
  if (!contractIds.has(id)) {
    problems.push(
      `routing-এ "${id}" ম্যাপ করা আছে কিন্তু models.json-এ নেই — ` +
        'UI-তে ব্যবহারকারী এই brand দেখতেই পাবে না (অথবা পুরোনো id রয়ে গেছে)।'
    );
  }
}

/**
 * ৩. ঘোষিত context দাবি ও routing profile মিলছে কি?
 *    `contextTokens` contract-এ string ("1,000,000+"), routing-এ সংখ্যা — তাই শুধু
 *    "contract ≤ routing floor" দেখাই হয়, অর্থাৎ contract যেন routing-এর চেয়ে বেশি দাবি না করে।
 */
const modelById = new Map(
  (Array.isArray(contract.models) ? contract.models : []).map((m) => [String(m.id), m])
);
const capRe =
  /'([a-z0-9-]+)':\s*\{\s*engine:\s*'[^']+',\s*capabilities:\s*\{[^}]*contextTokens:\s*([0-9_]+)/g;
for (const m of routingSrc.matchAll(capRe)) {
  const [id, rawTokens] = [m[1], m[2]];
  const routedTokens = Number(rawTokens.replace(/_/g, ''));
  const declared = modelById.get(id);
  if (!declared || typeof declared.contextTokens !== 'string') continue;
  const declaredNum = Number(declared.contextTokens.replace(/[^0-9]/g, ''));
  if (Number.isFinite(declaredNum) && declaredNum > routedTokens) {
    problems.push(
      `"${id}": models.json ${declared.contextTokens} context দাবি করে, কিন্তু routing ` +
        `${routedTokens.toLocaleString('en-US')} জানে — contract-টা বাড়িয়ে বলা হচ্ছে।`
    );
  }
}

if (asJson) {
  console.log(
    JSON.stringify(
      {
        contractModels: [...contractIds],
        routedBrands: [...brandEngines.keys()],
        engines: Object.fromEntries(brandEngines),
        problems,
      },
      null,
      2
    )
  );
} else if (problems.length === 0) {
  console.log(
    `[model-brand-parity] ✅ ${contractIds.size} contract model = ${brandEngines.size} routing profile, কোনো drift নেই`
  );
} else {
  console.log(`[model-brand-parity] ❌ ${problems.length}টি drift:`);
  for (const p of problems) console.log(`  • ${p}`);
}

process.exit(problems.length > 0 ? 1 : 0);
