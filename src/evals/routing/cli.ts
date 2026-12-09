/**
 * বাংলা মন্তব্য: Phase-0 quality baseline-এর CLI।
 *
 * ব্যবহার:
 *   npm run eval:routing                     # regression set (dev-v2)
 *   npm run eval:routing -- held-out-v6      # যেকোনো ফাইল (extension ছাড়া)
 *   npm run eval:routing -- all              # সব সেট একসাথে
 *
 * যা গুরুত্বপূর্ণ: স্ক্রিপ্ট কখনো "অনুপস্থিত সংখ্যা" বানায় না। `measured === 0` হলে
 * accuracy `not measured` দেখায়, 0% নয় — কারণ "মাপা হয়নি" আর "শূন্য পেয়েছি" আলাদা।
 * আর exit code ব্যর্থ case থাকলেই 1, যাতে CI সত্যিই আটকাতে পারে।
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveServerAutoModel } from '../../server/geminiVision';
import {
  formatRoutingReport,
  runRoutingBenchmark,
  type RoutingCaseFile,
} from './runRoutingBenchmark';

const here = dirname(fileURLToPath(import.meta.url));

function load(name: string): RoutingCaseFile {
  const file = join(here, `${name}.json`);
  return JSON.parse(readFileSync(file, 'utf8')) as RoutingCaseFile;
}

const arg = (process.argv[2] || 'cases').replace(/\.json$/, '');

const names =
  arg === 'all'
    ? readdirSync(here)
        .filter((f) => f.endsWith('.json'))
        .map((f) => f.replace(/\.json$/, ''))
        .sort()
    : [arg];

let failures = 0;
for (const name of names) {
  const dataset = load(name);
  const report = runRoutingBenchmark(dataset, resolveServerAutoModel);
  console.log(formatRoutingReport(report));
  if (!report.split.startsWith('tuned-') && report.failures.length)
    failures += report.failures.length;
  console.log('');
}

// tuned-* সেটগুলো ইতিহাস — ব্যর্থ হলেও CI আটকাবে না (সেগুলো ইচ্ছাকৃতভাবে পুরনো)।
process.exit(failures > 0 ? 1 : 0);
