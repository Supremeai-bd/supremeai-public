/**
 * বাংলা মন্তব্য: **Phase-0 quality baseline — রাউটিং নির্ভুলতার আসল হর (denominator)।**
 *
 * কেন এই ফাইল: readiness audit (§6/§7) এবং roadmap-এ ~70%/~80% capability দাবি ছিল
 * "hypothesis with no denominator" — یعنی এমন কোনো সেট নেই যার উপর মাপা হয়েছে।
 * এই harness সেই ফাঁকটুকু ভরে: একটা ফ্রোজেন labelled সেট + একটা runner, যেটা শুধু
 * *পরিমাপযোগ্য* জিনিস রিপোর্ট করে।
 *
 * যা এখানে মাপা হয় — এবং যা মাপা হয় না, সেটাও স্পষ্ট:
 *  - মাপা হয়: `resolveServerAutoModel()` deterministic router কে কোন class-এ পাঠায়,
 *    তা hand-written label-এর সাথে মিলছে কি না। এটি একটি **proxy** metric — গুণমানের
 *    প্রকৃত প্রমাণ নয়, কারণ সঠিক মডেলে রাউট হলেও উত্তর ভালো নাও হতে পারে।
 *  - মাপা হয় না: উত্তরের সঠিকতা, helpfulness, hallucination, latency, cost। এগুলোর
 *    জন্য judge/held-out task-success লাগবে — Phase-1-এর কাজ (এখানে দাবি করা হয় না)।
 *
 * তাই `qualityScore` বা "70% smart" জাতীয় কোনো সংখ্যা এখান থেকে বের করা হয় না;
 * যা বের হয় তা হলো `routingAccuracy = correct / total` — আর `total` না থাকলে ফলাফল
 * `null`, 0 নয়। কেন `null`: মাপা হয়নি আর "শূন্য পেয়েছি" এক জিনিস নয় (audit §7-এর
 * একই নিয়ম)।
 */

import type { MaybeMessage } from '../../server/geminiVision';

export const ROUTING_BASELINE_VERSION = 1;

export interface RoutingCase {
  id: string;
  prompt: string;
  expect: string;
  rationale: string;
  /**
   * ঐচ্ছিক: সত্যিকারের image attachment। থাকলে runner সেটি message-এ বসায়, নাহলে
   * vision-সম্পর্কিত দাবি মিথ্যা হবে — অর্থাৎ টেস্ট যা দাবি করে তা-ই ইনপুট দিতে হবে।
   */
  attachments?: { mimeType: string; data: string }[];
}

export interface RoutingCaseResult {
  id: string;
  expect: string;
  actual: string;
  pass: boolean;
  rationale: string;
}

export interface RoutingBenchmarkReport {
  /** ডেটাসেট সংস্করণ — পুরনো ও নতুন স্কোর নীরবে তুলনা করা যাবে না। */
  version: number;
  split: string;
  /** মোট case সংখ্যা = accuracy-র হর। */
  total: number;
  /** কতটি সত্যিই চালানো গেছে; runtime error হলে total-এর চেয়ে কম হতে পারে। */
  measured: number;
  /** measured-এর মধ্যে কতটি সঠিক। */
  correct: number;
  /** correct / measured; measured === 0 হলে null (0 নয়)। */
  routingAccuracy: number | null;
  /** measured < total হলে সেটাই কারণ — চুপচাপ ছোট হর-এ ভাগ করা হয় না। */
  skipped: number;
  failures: RoutingCaseResult[];
  results: RoutingCaseResult[];
  /** এই রিপোর্ট কী প্রমাণ করে না — যাতে কেউ এটাকে capability প্রমাণ ভুল না পড়ে। */
  notMeasured: string[];
}

export interface RoutingCaseFile {
  version: number;
  split: string;
  cases: RoutingCase[];
}

/**
 * dataset ফাইলটা caller থেকে নেওয়া হয় (import নয়) — যাতে runner-টা ব্রাউজার/সার্ভার
 * bundIe-এ ঢুকে না যায় এবং test-এ in-memory case দেওয়া যায়।
 */
export function runRoutingBenchmark(
  dataset: RoutingCaseFile,
  resolve: (reqModel: string, messages: MaybeMessage[]) => string
): RoutingBenchmarkReport {
  const results: RoutingCaseResult[] = [];

  for (const testCase of dataset.cases) {
    const attachments = testCase.attachments?.length
      ? testCase.attachments.map((a) => ({
          mimeType: a.mimeType,
          data: a.data,
        }))
      : undefined;
    const messages: MaybeMessage[] = [
      attachments
        ? { role: 'user', content: testCase.prompt, attachments }
        : { role: 'user', content: testCase.prompt },
    ];
    let actual: string;
    try {
      actual = String(resolve('auto', messages));
    } catch {
      // রাউটার crash করলে সেটি "ভুল উত্তর" নয় — উত্তরই নেই। তাই measured থেকেই বাদ,
      // আর skipped-এ গোনা হয়, নাহলে accuracy কৃত্রিমভাবে বাড়বে/কমবে।
      continue;
    }
    results.push({
      id: testCase.id,
      expect: testCase.expect,
      actual,
      pass: actual === testCase.expect,
      rationale: testCase.rationale,
    });
  }

  const measured = results.length;
  const correct = results.filter((r) => r.pass).length;

  return {
    version: dataset.version,
    split: dataset.split,
    total: dataset.cases.length,
    measured,
    correct,
    routingAccuracy: measured === 0 ? null : correct / measured,
    skipped: dataset.cases.length - measured,
    failures: results.filter((r) => !r.pass),
    results,
    notMeasured: [
      'answer correctness / helpfulness (needs a judge or task-success suite)',
      'hallucination rate',
      'latency and cost per task',
      'any end-to-end capability percentage quoted in the roadmap',
    ],
  };
}

/** রিপোর্টকে মানুষের পড়ার মতো টেবিলে রূপ দেয় — CLI ও test একই ফরম্যাট পায়। */
export function formatRoutingReport(report: RoutingBenchmarkReport): string {
  const pct =
    report.routingAccuracy === null
      ? 'not measured'
      : `${(report.routingAccuracy * 100).toFixed(1)}% (${report.correct}/${report.measured})`;
  const lines = [
    `routing benchmark ${report.split} v${report.version}`,
    `routing accuracy: ${pct}`,
    `cases: ${report.total} total, ${report.measured} measured, ${report.skipped} skipped`,
  ];
  if (report.failures.length) {
    lines.push('', 'failures:');
    for (const f of report.failures) {
      lines.push(`  - ${f.id}: expected ${f.expect}, got ${f.actual}  (${f.rationale})`);
    }
  }
  lines.push('', 'not measured by this benchmark:');
  for (const item of report.notMeasured) lines.push(`  - ${item}`);
  return lines.join('\n');
}
