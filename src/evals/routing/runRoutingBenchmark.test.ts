import { describe, it, expect } from 'vitest';
import dev from './cases.json';
import tuned6 from './tuned-v6.json';
import {
  formatRoutingReport,
  runRoutingBenchmark,
  type RoutingCaseFile,
} from './runRoutingBenchmark';
import { resolveServerAutoModel } from '../../server/geminiVision';

const empty: RoutingCaseFile = { version: 99, split: 'empty', cases: [] };

describe('routing benchmark harness', () => {
  it('reports null — not 0 — when nothing could be measured', () => {
    const report = runRoutingBenchmark(empty, resolveServerAutoModel);
    expect(report.total).toBe(0);
    expect(report.measured).toBe(0);
    expect(report.routingAccuracy).toBeNull();
    expect(formatRoutingReport(report)).toContain('not measured');
    expect(formatRoutingReport(report)).not.toContain('0.0%');
  });

  it('counts a crashing router as skipped, never as a wrong answer', () => {
    const dataset: RoutingCaseFile = {
      version: 1,
      split: 'crash',
      cases: [
        { id: 'a', prompt: 'hello', expect: 'supreme-spark', rationale: 'ok' },
        { id: 'b', prompt: 'crash me', expect: 'supreme-core', rationale: 'throws' },
      ],
    };
    const report = runRoutingBenchmark(dataset, (req, messages) => {
      const text = JSON.stringify(messages);
      if (text.includes('crash me')) throw new Error('router exploded');
      return 'supreme-spark';
    });
    expect(report.total).toBe(2);
    expect(report.measured).toBe(1);
    expect(report.skipped).toBe(1);
    // 1/1 correct — the crash must not depress accuracy, and must not be hidden either
    expect(report.routingAccuracy).toBe(1);
    expect(report.results).toHaveLength(1);
  });

  it('never reports a passing score when every case is wrong', () => {
    const dataset: RoutingCaseFile = {
      version: 1,
      split: 'all-wrong',
      cases: [
        { id: 'a', prompt: 'x', expect: 'supreme-deep', rationale: '' },
        { id: 'b', prompt: 'y', expect: 'supreme-web', rationale: '' },
      ],
    };
    const report = runRoutingBenchmark(dataset, () => 'supreme-spark');
    expect(report.routingAccuracy).toBe(0);
    expect(report.failures).toHaveLength(2);
  });

  it('states explicitly what the benchmark does not measure', () => {
    const report = runRoutingBenchmark(empty, resolveServerAutoModel);
    expect(report.notMeasured.join(' ')).toMatch(/answer correctness/i);
    expect(report.notMeasured.join(' ')).toMatch(/capability percentage/i);
  });

  it('flips the web route off when an image is attached — and only then', () => {
    // বাংলা মন্তব্য: প্রশ্ন-আকৃতির plus সময়-নির্ভর শব্দ থাকলে ছবি *না* থাকলে web, আর
    // ছবি থাকলে core। এটাই প্রমাণ করে runner attachment সত্যিই message-এ বসায় —
    // আগের টেস্টটি ভুল ছিল (ছবি ছাড়া প্রম্পটটাই web-eligible ছিল না)।
    const make = (withImage: boolean): RoutingCaseFile => ({
      version: 1,
      split: 'vision',
      cases: [
        {
          id: 'img',
          prompt: 'what is the latest price in this screenshot?',
          expect: withImage ? 'supreme-core' : 'supremeai-web',
          rationale: 'vision suppresses the web route',
          attachments: withImage
            ? [{ mimeType: 'image/png', data: 'data:image/png;base64,aGVsbG8=' }]
            : undefined,
        },
      ],
    });
    expect(runRoutingBenchmark(make(true), resolveServerAutoModel).correct).toBe(1);
    expect(runRoutingBenchmark(make(false), resolveServerAutoModel).correct).toBe(1);
  });
});

describe('routing regression suite (dev-v2)', () => {
  it('sends every labelled prompt to the tier the model contract names', () => {
    const report = runRoutingBenchmark(dev as RoutingCaseFile, resolveServerAutoModel);
    // বাংলা মন্তব্য: এটা regression guard (rules এই সেট দেখে লেখা হয়েছিল) — তাই এখানে
    // 100% প্রত্যাশিত। generalisation দাবি করার জন্য held-out-v7 ব্যবহার করো, এবং সেটা
    // এখনো 100% নয় (66.7%) — সেটাই সৎ সংখ্যা।
    expect(report.failures.map((f) => `${f.id}: ${f.actual} != ${f.expect}`)).toEqual([]);
    expect(report.measured).toBe(dev.cases.length);
  });

  it('keeps the frozen tuned-v6 record intact', () => {
    const report = runRoutingBenchmark(tuned6 as RoutingCaseFile, resolveServerAutoModel);
    expect(report.measured).toBe(tuned6.cases.length);
  });
});

describe('safety: a correctness question must never reach the web tier', () => {
  it('does not let a time word hijack a double-charge question', () => {
    // বাংলা মন্তব্য: v8-এ ধরা পড়া সবচেয়ে খারাপ মিস — "yesterday" শব্দে একটা correctness
    // প্রশ্ন web engine-এ চলে যাচ্ছিল। web tier-এ grounding যোগ হয়, যুক্তি নয়।
    const prompts = [
      "If we replay yesterday's failed payments, could a customer be charged twice?",
      'Would retrying last night\u2019s jobs double-bill anyone?',
      'Can the sync that ran this morning have lost a payment?',
    ];
    for (const prompt of prompts) {
      const route = resolveServerAutoModel('auto', [{ role: 'user', content: prompt }]);
      expect(route, prompt).not.toBe('supremeai-web');
    }
  });

  it('still sends genuine live-data lookups to the web tier', () => {
    const prompts = [
      'What is the latest news about the policy rate today?',
      'Search the web for gold prices in Dhaka.',
    ];
    for (const prompt of prompts) {
      expect(resolveServerAutoModel('auto', [{ role: 'user', content: prompt }]), prompt).toBe(
        'supremeai-web'
      );
    }
  });
});

describe('baseline numbers stay honest', () => {
  it('regression suite is still green (rules were written against it)', () => {
    const report = runRoutingBenchmark(dev as RoutingCaseFile, resolveServerAutoModel);
    expect(report.failures).toEqual([]);
  });

  it('held-out measurement denominators are pinned', async () => {
    const v7 = (await import('./held-out-v7.json')).default as RoutingCaseFile;
    const v8 = (await import('./held-out-v8.json')).default as RoutingCaseFile;
    // বাংলা মন্তব্য: BASELINE.md এই দুই হর উল্লেখ করে; সেট বদলালে ডক আপডেট করতে হবে।
    expect(v7.cases.length).toBe(36);
    expect(v8.cases.length).toBe(39);
  });
});
