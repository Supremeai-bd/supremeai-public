#!/usr/bin/env node
/**
 * knowledge-share intake gate (Refs #1044 B5 — private intake schema/hygiene
 * at packet CREATION time; auto-promote zero).
 *
 * বাংলা মন্তব্য: `knowledge-share/` ফ্ল্যাট "card" প্যাকেটগুলো ভবিষ্যতে
 * private `knowledge-inbox/public/`-এ HUMAN promotion-এ যাবে (Phase 4) —
 * সেদিন intake যেন না পড়ে, তাই এখনই enforce হয়:
 *   1. size         — প্রতি প্যাকেট ≤ 16 KiB (runaway dump বন্ধ)
 *   2. path allowlist — শুধু `knowledge-share/<kebab>.json` ফ্ল্যাট ফাইল;
 *                       সাবডির/সিমলিংক/অন্য যেকোনো ফাইল = violation
 *   3. secret-scan  — generic token shapes + PEM private keys (calibrated:
 *                     লাইভ কর্পাস ১০০টা প্যাকেটে dry-run করে শূন্য false-positive)
 *   4. provenance receipt — `provenance.created_at` (git first-add YYYY-MM-DD)
 *                     + `provenance.repo` = Supremeai-bd/supremeai-public;
 *                     স্কিমা: packages/contracts/knowledge-packet.schema.json
 *                     (two_way — private intake এই একটা contract-ই পড়বে)
 *   5. auto-promote zero — এই গার্ড শুধু READ করে; কোনো push/PR/upload নেই।
 *                      workflow-এ knowledge-share রেফারেন্স নেই বলে test
 *                      দিয়ে pinned (ops/ci/check-knowledge-share.test.mjs)।
 *
 * smart-pr-guard প্রতিটা PR ও pre-push-এ এই স্ক্রিপ্ট চালায়।
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const REQUIRED_FIELDS = [
  'agent_name',
  'domain',
  'topic',
  'insight',
  'pitfalls',
  'reusable_pattern',
  'touched_files',
  'source',
  'confidence',
];

export const PROVENANCE_REQUIRED = ['created_at', 'repo'];
export const EXPECTED_REPO = 'Supremeai-bd/supremeai-public';
export const MAX_PACKET_BYTES = 16 * 1024;
export const FILENAME_RE = /^[a-z0-9][a-z0-9-]*\.json$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const SECRET_RE =
  /(?:sk-[a-zA-Z0-9_-]{16,}|sk_(?:live|test)_[0-9a-zA-Z]{16,}|ghp_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,}|gho_[a-zA-Z0-9]{20,}|sb_secret_[a-zA-Z0-9_-]{16,}|AIza[0-9A-Za-z_-]{30,}|AKIA[0-9A-Z]{16}|eyJ[a-zA-Z0-9_-]{20,}\.|xox[baprs]-[0-9a-zA-Z-]{10,}|glpat-[0-9a-zA-Z_-]{16,}|npm_[0-9A-Za-z]{30,}|-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----)/;

/**
 * Validate one packet's raw text. Returns a list of problem strings
 * (empty = pass). Pure function — unit-tested with fixtures.
 */
export function checkPacket(name, raw) {
  const errors = [];
  const bytes = Buffer.byteLength(raw, 'utf8');
  if (bytes === 0) {
    errors.push('empty file');
    return errors;
  }
  if (bytes > MAX_PACKET_BYTES) {
    errors.push(`size ${bytes}B exceeds intake limit ${MAX_PACKET_BYTES}B`);
  }
  if (SECRET_RE.test(raw)) {
    errors.push('potential secret detected');
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    errors.push(`invalid JSON (${err.message})`);
    return errors;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    errors.push('packet must be a JSON object');
    return errors;
  }
  const missing = REQUIRED_FIELDS.filter(
    (k) => parsed[k] === undefined || parsed[k] === null || parsed[k] === ''
  );
  if (missing.length > 0) {
    errors.push(`missing fields: ${missing.join(', ')}`);
  }
  const prov = parsed.provenance;
  if (prov === undefined || prov === null || typeof prov !== 'object' || Array.isArray(prov)) {
    errors.push('missing provenance receipt (provenance.created_at + provenance.repo)');
  } else {
    const missingProv = PROVENANCE_REQUIRED.filter(
      (k) => prov[k] === undefined || prov[k] === null || prov[k] === ''
    );
    if (missingProv.length > 0) {
      errors.push(`provenance missing: ${missingProv.join(', ')}`);
    }
    if (typeof prov.created_at === 'string' && !ISO_DATE_RE.test(prov.created_at)) {
      errors.push(`provenance.created_at must be YYYY-MM-DD, got: ${prov.created_at}`);
    }
    if (prov.repo !== undefined && prov.repo !== EXPECTED_REPO) {
      errors.push(`provenance.repo must be ${EXPECTED_REPO}, got: ${prov.repo}`);
    }
  }
  return errors;
}

/**
 * Scan the knowledge-share tree: flat-path allowlist + per-packet checks.
 * Missing directory = { files: 0, problems: [] } (nothing to promote = fine).
 */
export function checkTree(dir) {
  const problems = [];
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return { files: 0, problems };
  }
  const files = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.isDirectory()) {
      problems.push(`${entry.name}/: subdirectory not allowed — packets stay flat`);
      continue;
    }
    if (entry.isSymbolicLink()) {
      problems.push(`${entry.name}: symlinks not allowed in the intake tree`);
      continue;
    }
    if (!entry.isFile()) {
      problems.push(`${entry.name}: not a regular file`);
      continue;
    }
    if (!FILENAME_RE.test(entry.name)) {
      problems.push(`${entry.name}: filename must match ${FILENAME_RE} (kebab-case .json)`);
      continue;
    }
    files.push(entry.name);
  }
  for (const name of files) {
    const raw = readFileSync(join(dir, name), 'utf8');
    for (const err of checkPacket(name, raw)) {
      problems.push(`${name}: ${err}`);
    }
  }
  return { files: files.length, problems };
}

function main() {
  const dir = join(process.cwd(), 'knowledge-share');
  const { files, problems } = checkTree(dir);
  if (problems.length === 0) {
    console.log(
      `[knowledge-share-lint] PASS (${files} packet(s) verified, intake schema/hygiene OK, 0 secrets)`
    );
    return 0;
  }
  for (const p of problems) {
    console.error(`[knowledge-share-lint] FAIL ${p}`);
  }
  console.error(
    `[knowledge-share-lint] ${problems.length} problem(s) — see packages/contracts/knowledge-packet.schema.json`
  );
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main());
}
