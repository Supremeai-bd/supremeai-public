#!/usr/bin/env node
/**
 * বাংলা মন্তব্য: Release drift guard — GitHub-এর সর্বশেষ *stable* release tag
 * package.json-এর version-এর সমান বা তার ছোট হতে হবে। তার চেয়ে বড় মানে release
 * package.json-এর এগোনো আগে হয়ে গেছে এবং version bump main-এ sync হয়নি — ঠিক
 * সেই ড্রিফটই আগে auto-updater/downloads-কে বিষাক্ত করেছিল (issue #1128)।
 *
 * নিয়ম: package.json >= latest stable release → pass। package.json < release → fail।
 * স্থানীয়ভাবে network না থাকলে (CI ছাড়া) warn করে pass করে; CI-তে কোনো fetch
 * ত্রুটি fail — guard নিজেই অন্ধ হয়ে যাবে না।
 *
 * চলাচল: node scripts/ci/check_release_drift.mjs
 * টেস্ট:  node --test scripts/ci/check_release_drift.test.mjs
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** "v2.5.4" / "2.5.4" / "2.6.0-beta.1" → [2, 5, 4] (pre-release suffix অগ্রাহ্য)। */
export function parseVersion(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(value ?? '').trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** a < b → negative, a > b → positive, equal → 0; অবৈধ input → null। */
export function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

/**
 * বিশুদ্ধ সিদ্ধান্ত:
 *  - packageVersion < latestTag → drift (fail)
 *  - packageVersion >= latestTag বা কোনো stable release নেই (latestTag null) → ok
 *  - অবৈধ version/tag → invalid (fail)
 */
export function evaluateDrift({ packageVersion, latestTag }) {
  if (parseVersion(packageVersion) === null) {
    return { status: 'invalid', detail: `package.json version is not semver: ${packageVersion}` };
  }
  if (latestTag === null || latestTag === undefined || latestTag === '') {
    return { status: 'ok', detail: 'no stable GitHub release yet — nothing to compare' };
  }
  const cmp = compareVersions(packageVersion, latestTag);
  if (cmp === null) {
    return { status: 'invalid', detail: `latest release tag is not semver: ${latestTag}` };
  }
  if (cmp < 0) {
    return {
      status: 'drift',
      detail:
        `package.json (${packageVersion}) is BEHIND latest release ${latestTag}. ` +
        'Release metadata was cut without a version bump — run: ' +
        'npm version <next> (or edit package.json) && npm run version:sync, then merge to main.',
    };
  }
  return {
    status: 'ok',
    detail:
      cmp === 0
        ? `package.json (${packageVersion}) matches latest release ${latestTag}`
        : `package.json (${packageVersion}) is ahead of latest release ${latestTag} (pending release)`,
  };
}

function resolveRepoSlug() {
  if (process.env.GITHUB_REPOSITORY) return process.env.GITHUB_REPOSITORY;
  try {
    const url = execFileSync('git', ['remote', 'get-url', 'origin'], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    const match = /github\.com[:/]([^/]+\/[^/.]+?)(?:\.git)?$/.exec(url);
    if (match) return match[1];
  } catch {
    // remote নেই — নিচের default ব্যবহার হবে
  }
  return 'Supremeai-bd/supremeai-public';
}

async function fetchLatestStableTag() {
  const slug = resolveRepoSlug();
  // প্রথমে gh CLI (proxy + auth স্বযংক্রিয়ভাবে মানে) — CI runner-এও gh থাকে।
  try {
    const out = execFileSync('gh', ['api', `repos/${slug}/releases/latest`, '--jq', '.tag_name'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.env,
    }).trim();
    return out || null; // 404 হলে gh নিজেই error দেয় → নিচের fallback
  } catch (err) {
    const stderr = String(err?.stderr ?? '');
    if (/HTTP 404|Not Found/.test(stderr)) return null; // কোনো stable release নেই
    // gh নেই/ব্যর্থ — raw REST দিয়ে চেষ্টা (undici proxy env মানে না, CI-তে প্রয়োজন নেই)
  }
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '';
  const res = await fetch(`https://api.github.com/repos/${slug}/releases/latest`, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'supremeai-release-drift-guard',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  if (res.status === 404) return null; // কোনো stable release নেই
  if (!res.ok) throw new Error(`GitHub API ${res.status} for ${slug}/releases/latest`);
  const body = (await res.json()) ?? {};
  const tag = String(body.tag_name ?? '').trim();
  return tag || null;
}

async function main() {
  const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  let latestTag;
  try {
    latestTag = await fetchLatestStableTag();
  } catch (err) {
    if (process.env.CI) {
      console.error(
        `::error::Release drift check could not reach GitHub (${err.message}). ` +
          'Refusing to pass silently while CI is expected to enforce the guard.'
      );
      process.exit(1);
    }
    console.warn(
      `warn: release drift check skipped (GitHub unreachable: ${err.message}). ` +
        'CI still enforces this guard.'
    );
    process.exit(0);
  }

  const { status, detail } = evaluateDrift({ packageVersion: pkg.version, latestTag });
  if (status === 'ok') {
    console.log(`release-drift: OK — ${detail}`);
    process.exit(0);
  }
  console.error(`::error::release-drift: ${status.toUpperCase()} — ${detail}`);
  process.exit(1);
}

// সরাসরি চালালেই main(); import করলে (টেস্ট) চলবে না।
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`::error::release-drift: unexpected failure — ${err?.message ?? err}`);
    process.exit(1);
  });
}
