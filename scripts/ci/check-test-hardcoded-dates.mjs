#!/usr/bin/env node
/**
 * Warning-only hardcoded-date test guard (#346 P0.3).
 *
 * Scans changed `*.test.{ts,tsx,js,jsx}` files against `origin/main` (or explicit CLI file args)
 * for hardcoded ISO-8601 timestamps (e.g. `'2026-11-28T10:00:00Z'`) when the test file does not
 * freeze time via `useFakeTimers` / `setSystemTime`. Emits non-blocking warnings only (exit 0).
 */

import { execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const TEST_FILE_RE = /\.test\.[jt]sx?$/;
const ISO_TIMESTAMP_RE = /['"`](20[2-9]\d-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)['"`]/g;
const FAKE_TIMER_RE = /\b(useFakeTimers|setSystemTime)\b/;

function resolveCandidateTestFiles(cliArgs) {
  if (cliArgs.length > 0) {
    return cliArgs.filter((f) => TEST_FILE_RE.test(f) && existsSync(f));
  }
  try {
    const out = execSync('git diff --name-only origin/main...HEAD', { encoding: 'utf8' });
    return out
      .split('\n')
      .map((s) => s.trim())
      .filter((f) => TEST_FILE_RE.test(f) && existsSync(f));
  } catch {
    return [];
  }
}

export function scanTestSourceForHardcodedDates(source) {
  if (FAKE_TIMER_RE.test(source)) {
    return [];
  }
  const findings = [];
  const lines = source.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trimStart().startsWith('//')) continue;
    for (const match of line.matchAll(ISO_TIMESTAMP_RE)) {
      findings.push({ line: i + 1, timestamp: match[1] });
    }
  }
  return findings;
}

function main() {
  const files = resolveCandidateTestFiles(process.argv.slice(2));
  let warningCount = 0;
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    for (const hit of scanTestSourceForHardcodedDates(source)) {
      warningCount += 1;
      console.warn(
        `::warning file=${file},line=${hit.line}::Hardcoded ISO timestamp '${hit.timestamp}' without fake timers (#346 P0.3). Prefer relative Date.now() offsets or vi.useFakeTimers() + vi.setSystemTime().`
      );
    }
  }
  if (warningCount === 0) {
    console.log(
      `[test-date-guard] PASS (${files.length} changed test file(s) scanned, 0 warnings)`
    );
  }
}

main();
