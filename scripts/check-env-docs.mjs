#!/usr/bin/env node
/**
 * Env-var documentation guard.
 *
 * Every environment variable the production code reads must be listed in
 * `.env.example` — otherwise operators cannot discover required secrets
 * (the failure mode this fixes: TURNSTILE_SECRET_KEY, SUPREMEAI_MASTER_KEY,
 * VSCODE_DEVICE_GRANT_ENCRYPTION_KEY were read by code but absent from the
 * template, so deploys silently ran fail-closed / disabled).
 *
 * One direction only: variables documented but not detected here are NOT a
 * failure, because some are consumed via dynamic access (`import.meta.env`
 * destructuring, bracket access, or the private gateway sharing the same
 * deploy env). The reverse (used but undocumented) is what breaks deploys.
 *
 * Platform/build-injected names and Cloudflare bindings are allowlisted
 * below with reasons; everything else must be documented.
 */

// বাংলা মন্তব্য: প্ল্যাটফর্ম/বিল্ড নিজে দেয় বা CF binding — .env.example-এ থাকা আবশ্যক নয়।
const ALLOWLIST = new Set([
  // Runtime / build injected by Node, Vite, CI, or Tauri — never set by operators in .env
  'NODE_ENV',
  'MODE',
  'PATH',
  'VITEST',
  'CI',
  'CF_PAGES_COMMIT_SHA',
  'GITHUB_SHA',
  'VITE_GIT_COMMIT_SHA',
  'VITE_RELEASE',
  'TAURI_ENV_PLATFORM',
  // Cloudflare Pages bindings (not env strings): accessed via the env object but
  // provisioned by wrangler.toml / dashboard bindings, not by .env files.
  'BLUE_GREEN_KV',
  'SUPREMEAI_KV',
]);

const NAME = '[A-Z][A-Z0-9_]*';
const PATTERNS = [
  new RegExp(`process\\.env\\.(${NAME})`, 'g'),
  new RegExp(`\\benv\\??\\.(${NAME})`, 'g'),
  new RegExp(`import\\.meta\\.env\\.(${NAME})`, 'g'),
  // readEnv(c, 'NAME') / readEnvValue('NAME') / getEnv(env, 'NAME')
  new RegExp(`(?:readEnv|readEnvValue|getEnv)\\([^)]*?['"](${NAME})['"]`, 'g'),
];

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// scripts/.. = repo root
const rootDir = join(fileURLToPath(new URL('.', import.meta.url)), '..');

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === '.git') continue;
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry)) yield p;
  }
}

const used = new Map(); // name -> first file that reads it
const scanRoots = ['src', 'functions'];
for (const sub of scanRoots) {
  for (const file of walk(join(rootDir, sub))) {
    const text = readFileSync(file, 'utf8');
    for (const pattern of PATTERNS) {
      for (const match of text.matchAll(pattern)) {
        const name = match[1];
        if (!used.has(name)) used.set(name, relative(rootDir, file));
      }
    }
  }
}
for (const file of ['server.ts', 'vite.config.ts']) {
  const text = readFileSync(join(rootDir, file), 'utf8');
  for (const pattern of PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      if (!used.has(match[1])) used.set(match[1], file);
    }
  }
}

const documented = new Set();
for (const line of readFileSync(join(rootDir, '.env.example'), 'utf8').split('\n')) {
  const m = line.match(/^([A-Z][A-Z0-9_]*)=/);
  if (m) documented.add(m[1]);
}

const missing = [...used.entries()]
  .filter(([name]) => !documented.has(name) && !ALLOWLIST.has(name))
  .sort(([a], [b]) => a.localeCompare(b));

if (missing.length > 0) {
  console.error('Environment variables read by code but missing from .env.example:');
  for (const [name, file] of missing) console.error(`  ${name}  (first read in ${file})`);
  console.error(
    'Fix: document each variable in .env.example (with its fail-closed/empty behavior), ' +
      'or add it to the ALLOWLIST in scripts/check-env-docs.mjs with a reason.'
  );
  process.exit(1);
}

console.log(`check-env-docs: ${used.size} variables read by code, all documented or allowlisted.`);
