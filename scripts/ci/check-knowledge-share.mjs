#!/usr/bin/env node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const REQUIRED_FIELDS = [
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
const SECRET_RE =
  /(?:sk-[a-zA-Z0-9_-]{16,}|ghp_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,}|sb_secret_[a-zA-Z0-9_-]{16,}|AIza[0-9A-Za-z_-]{30,}|AKIA[0-9A-Z]{16}|eyJ[a-zA-Z0-9_-]{20,}\.)/;

const dir = join(process.cwd(), 'knowledge-share');
let files = [];
try {
  files = readdirSync(dir).filter((f) => f.endsWith('.json'));
} catch {
  console.log('[knowledge-share-lint] knowledge-share/ not found — skipping.');
  process.exit(0);
}

let failed = 0;
for (const file of files) {
  const raw = readFileSync(join(dir, file), 'utf8');
  if (SECRET_RE.test(raw)) {
    console.error(`[knowledge-share-lint] FAIL ${file}: potential secret detected`);
    failed++;
    continue;
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    console.error(`[knowledge-share-lint] FAIL ${file}: invalid JSON (${err.message})`);
    failed++;
    continue;
  }
  const missing = REQUIRED_FIELDS.filter((k) => parsed[k] === undefined || parsed[k] === null || parsed[k] === '');
  if (missing.length > 0) {
    console.error(`[knowledge-share-lint] FAIL ${file}: missing fields: ${missing.join(', ')}`);
    failed++;
  }
}

if (failed > 0) process.exit(1);
console.log(`[knowledge-share-lint] PASS (${files.length} packet(s) verified, 0 secrets)`);
