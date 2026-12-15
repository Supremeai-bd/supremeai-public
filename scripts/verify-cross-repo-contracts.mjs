#!/usr/bin/env node
/**
 * scripts/verify-cross-repo-contracts.mjs
 * বাংলা মন্তব্য: `Supremeai-bd/supremeai-public/packages/contracts/*`, VS Code Extension কপি,
 * এবং প্রাইভেট `Supremeai-bd/supremeai/api-schemas/*` (যখন উপস্থিত থাকে)-এর মধ্যে স্বয়ংক্রিয় স্কিমা ও কন্ট্রাক্ট যাচাই।
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve('.');
const contractsDir = join(root, 'packages/contracts');
const vsixContractsDir = join(root, 'packages/vscode-extension/src/contracts');
const errors = [];

function readJson(filePath, label) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required contract file: ${label} (${filePath})`);
    return null;
  }
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (err) {
    errors.push(`Malformed JSON in ${label}: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

// B4 (#1009): real Public frontend coverage; zero files/calls is NEVER a clean report.
function routeKey(raw) {
  return String(raw)
    .split(/[?#]/)[0]
    .replace(/\$\{[^}]+\}/g, ':param')
    .replace(/:[^/]+/g, ':param')
    .replace(/\/$/, '');
}
function frontendCoverage(artifactPath = process.env.CORE_ROUTE_ARTIFACT || '') {
  const srcRoot = join(root, 'src');
  const files = [];
  function walk(dir) {
    if (!existsSync(dir)) return;
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, ent.name);
      if (ent.isDirectory() && ent.name !== '__tests__') walk(p);
      else if (/\.(tsx?|jsx?)$/.test(ent.name) && !/\.(test|spec)\./.test(ent.name)) files.push(p);
    }
  }
  walk(srcRoot);
  const callRe =
    /\b(?:fetch|fetchImpl|request|api(?:Client)?(?:\.\w+)?)\s*\(\s*([`'"])(\/api\/[^`'"\s]+)\1/g;
  const calls = [];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(callRe))
      calls.push({ file: file.slice(root.length + 1), route: routeKey(m[2]) });
  }
  if (files.length === 0 || calls.length === 0) {
    throw new Error(`Frontend coverage fail-closed: files=${files.length}, calls=${calls.length}`);
  }
  const report = {
    schemaVersion: '1.0',
    filesScanned: files.length,
    callsScanned: calls.length,
    uniqueRoutes: new Set(calls.map((c) => c.route)).size,
    artifact: 'not_provided',
    uncovered: [],
  };
  if (artifactPath || process.env.REQUIRE_CORE_ROUTE_ARTIFACT === 'true') {
    if (!artifactPath || !existsSync(artifactPath))
      throw new Error('Required Core route artifact missing');
    const artifact = JSON.parse(readFileSync(artifactPath, 'utf8'));
    const sha = artifact.sha || artifact.source_sha || '';
    const routes = artifact.routes || artifact.core_routes || [];
    if (!/^[0-9a-f]{40}$/i.test(sha) || !Array.isArray(routes) || routes.length === 0) {
      throw new Error('Core route artifact requires a 40-char SHA and non-empty routes');
    }
    const paths = routes.map((r) => (typeof r === 'string' ? r : r && r.path));
    if (paths.some((p) => typeof p !== 'string' || !p.startsWith('/'))) {
      throw new Error('Core route artifact contains a route without an absolute path');
    }
    const known = new Set(paths.map(routeKey));
    // Public thin-edge routes are valid only when actually declared in production src/api.
    for (const file of files.filter((f) => f.includes('/src/api/'))) {
      for (const m of readFileSync(file, 'utf8').matchAll(
        /[`'"](\/api\/[A-Za-z0-9_./:${}-]+)[`'"]/g
      )) {
        known.add(routeKey(m[1]));
      }
    }
    report.uncovered = calls.filter((c) => !known.has(c.route)).slice(0, 30);
    report.artifact = sha;
    if (report.uncovered.length > 0) {
      if (process.env.FRONTEND_COVERAGE_REPORT) {
        writeFileSync(process.env.FRONTEND_COVERAGE_REPORT, JSON.stringify(report, null, 2) + '\n');
      }
      throw new Error(
        `Frontend routes absent from Core/Public manifest: ${JSON.stringify(report.uncovered.slice(0, 5))}`
      );
    }
  }
  if (process.env.FRONTEND_COVERAGE_REPORT) {
    writeFileSync(process.env.FRONTEND_COVERAGE_REPORT, JSON.stringify(report, null, 2) + '\n');
  }
  return report;
}
if (process.argv.includes('--frontend-only')) {
  try {
    console.log(JSON.stringify(frontendCoverage()));
  } catch (err) {
    console.error(`❌ ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
  process.exit(0);
}

// 1. Validate canonical `models.json`
const models = readJson(join(contractsDir, 'models.json'), 'packages/contracts/models.json');
if (models) {
  const ver = models.version ?? models.schemaVersion;
  if (typeof ver !== 'string' || !Array.isArray(models.models) || models.models.length === 0) {
    errors.push('models.json must define `version` and a non-empty `models` array.');
  } else {
    const ids = new Set();
    for (const m of models.models) {
      if (!m.id || typeof m.id !== 'string' || !m.name || typeof m.name !== 'string') {
        errors.push(`models.json contains an entry missing string id/name: ${JSON.stringify(m)}`);
      }
      if (ids.has(m.id)) errors.push(`Duplicate model id in models.json: ${m.id}`);
      ids.add(m.id);
    }
  }
}

// 2. Validate canonical `roles.json`
const roles = readJson(join(contractsDir, 'roles.json'), 'packages/contracts/roles.json');
if (roles) {
  if (!Array.isArray(roles.roles) || roles.roles.length === 0) {
    errors.push('roles.json must define a non-empty `roles` array.');
  } else {
    for (const r of roles.roles) {
      if (!r.id || !r.name || !r.systemInstruction) {
        errors.push(`roles.json entry missing id/name/systemInstruction: ${r.id || 'unknown'}`);
      }
    }
  }
}

// 3. Validate canonical `themes.json` & `sync-protocol.json`
const themes = readJson(join(contractsDir, 'themes.json'), 'packages/contracts/themes.json');
if (themes && (!Array.isArray(themes.themes) || themes.themes.length === 0)) {
  errors.push('themes.json must define a non-empty `themes` array.');
}

const syncProto = readJson(
  join(contractsDir, 'sync-protocol.json'),
  'packages/contracts/sync-protocol.json'
);
if (syncProto && typeof syncProto !== 'object') {
  errors.push('sync-protocol.json must be a JSON object.');
}

// 4. Validate `inbox-adapter.ts` contract exports
const inboxAdapterPath = join(contractsDir, 'inbox-adapter.ts');
if (!existsSync(inboxAdapterPath)) {
  errors.push('Missing packages/contracts/inbox-adapter.ts');
} else {
  const src = readFileSync(inboxAdapterPath, 'utf8');
  for (const sym of ['ChannelType', 'InboxItem', 'InboxAdapter']) {
    if (!src.includes(`export interface ${sym}`) && !src.includes(`export type ${sym}`)) {
      errors.push(`packages/contracts/inbox-adapter.ts missing canonical export: ${sym}`);
    }
  }
}

// 5. Verify 1:1 byte/JSON parity with VS Code Extension embedded contracts
for (const jsonName of ['models.json', 'roles.json', 'themes.json', 'sync-protocol.json']) {
  const canonicalPath = join(contractsDir, jsonName);
  const vsixPath = join(vsixContractsDir, jsonName);
  if (existsSync(canonicalPath) && existsSync(vsixPath)) {
    const a = JSON.stringify(JSON.parse(readFileSync(canonicalPath, 'utf8')));
    const b = JSON.stringify(JSON.parse(readFileSync(vsixPath, 'utf8')));
    if (a !== b) {
      errors.push(
        `Contract drift between packages/contracts/${jsonName} and packages/vscode-extension/src/contracts/${jsonName}. Run: npm run version:sync`
      );
    }
  }
}

// 5b. Verify `studio-runtime-spec.json` and generated Studio contract surface (`src/contracts.ts`)
const runtimeSpec = readJson(
  join(contractsDir, 'studio-runtime-spec.json'),
  'packages/contracts/studio-runtime-spec.json'
);
if (
  runtimeSpec &&
  (typeof runtimeSpec.schemaVersion !== 'string' ||
    !runtimeSpec.endpoints ||
    !Array.isArray(runtimeSpec.poolProviders))
) {
  errors.push(
    'studio-runtime-spec.json must define `schemaVersion`, `endpoints`, and `poolProviders`.'
  );
}
try {
  execFileSync(process.execPath, [join(root, 'scripts/generate-contracts.mjs'), '--check'], {
    stdio: 'pipe',
  });
} catch (err) {
  errors.push(
    `Generated Studio contract drift detected: ${err instanceof Error ? err.message : String(err)}`
  );
}

// 5c. Verify `webhook-ingest.schema.json`, CI parity twins (P3), and webhook reference verifier (P5)
const webhookIngestSchema = readJson(
  join(contractsDir, 'webhook-ingest.schema.json'),
  'packages/contracts/webhook-ingest.schema.json'
);
if (
  webhookIngestSchema &&
  (webhookIngestSchema.type !== 'object' || !Array.isArray(webhookIngestSchema.required))
) {
  errors.push('webhook-ingest.schema.json must be a valid JSON Schema object.');
}
function resolvePythonLauncher() {
  const candidates = [
    ...(process.env.PYTHON ? [{ cmd: process.env.PYTHON, prefixArgs: [] }] : []),
    { cmd: 'python3', prefixArgs: [] },
    { cmd: 'python', prefixArgs: [] },
    ...(process.platform === 'win32' ? [{ cmd: 'py', prefixArgs: ['-3'] }] : []),
  ];
  for (const candidate of candidates) {
    try {
      const out = execFileSync(candidate.cmd, [...candidate.prefixArgs, '--version'], {
        stdio: 'pipe',
        encoding: 'utf8',
      });
      if (/python\s+3\./i.test(String(out))) {
        return candidate;
      }
    } catch {
      // Try next Python launcher candidate
    }
  }
  return null;
}

const ciTwinsManifest = readJson(
  join(contractsDir, 'ci-parity-twins.json'),
  'packages/contracts/ci-parity-twins.json'
);
if (ciTwinsManifest && !Array.isArray(ciTwinsManifest.twins)) {
  errors.push('ci-parity-twins.json must declare a `twins` array.');
}
const pyLauncher = resolvePythonLauncher();
if (!pyLauncher) {
  errors.push('Python 3 interpreter not found (`python3`, `python`, or `py -3`).');
} else {
  try {
    execFileSync(
      pyLauncher.cmd,
      [...pyLauncher.prefixArgs, join(root, 'scripts/ci/verify_ci_parity_twins.py')],
      { stdio: 'pipe', encoding: 'utf8' }
    );
    execFileSync(
      pyLauncher.cmd,
      [
        ...pyLauncher.prefixArgs,
        join(root, 'examples/webhook-verification/verify.py'),
        '--self-test',
      ],
      { stdio: 'pipe', encoding: 'utf8' }
    );
  } catch (err) {
    const stderr =
      err && typeof err === 'object' && 'stderr' in err && err.stderr
        ? ` (${String(err.stderr).trim()})`
        : '';
    errors.push(
      `CI twin parity or webhook verifier failed: ${
        err instanceof Error ? err.message : String(err)
      }${stderr}`
    );
  }
}

// 6. Optional Cross-Repo `api-schemas/` parity check when private sibling checkout is present
const privateSchemasDir =
  process.env.PRIVATE_API_SCHEMAS_DIR || join(root, '../supremeai/api-schemas');

let checkedPrivateCount = 0;
if (existsSync(privateSchemasDir)) {
  for (const entry of readdirSync(privateSchemasDir)) {
    if (!entry.endsWith('.json')) continue;
    checkedPrivateCount++;
    const privJson = readJson(join(privateSchemasDir, entry), `api-schemas/${entry}`);
    const pubPath = join(contractsDir, entry);
    if (privJson && existsSync(pubPath)) {
      const pubJson = JSON.parse(readFileSync(pubPath, 'utf8'));
      const privVer = privJson.version ?? privJson.schemaVersion;
      const pubVer = pubJson.version ?? pubJson.schemaVersion;
      if (privVer && pubVer && privVer !== pubVer) {
        errors.push(
          `Cross-repo version mismatch for ${entry}: private=${privVer} vs public=${pubVer}`
        );
      }
    }
  }
}

// 7. Edge <-> backend seam contract (#810): presence + shape + cross-repo parity + relay source-guard
// বাংলা মন্তব্য: প্রাইভেট `config/edge-backend-seam-contract.json`-এর পাবলিক মিরর এখানেই পিন করা —
// "one matrix, asserted on BOTH sides" doctrine (#1872) পাবলিক পাশেও অনুশীলিত হয়।
const seamContractPath = join(root, 'config/edge-backend-seam-contract.json');
const seamContract = readJson(seamContractPath, 'config/edge-backend-seam-contract.json');
if (seamContract) {
  const seamEdge = seamContract.hops?.edge_to_gateway;
  const matrixAllow = seamEdge?.forward_allowlist;
  const matrixDeny = seamEdge?.deny;
  if (!Array.isArray(matrixAllow) || matrixAllow.length === 0 || !Array.isArray(matrixDeny)) {
    errors.push(
      'edge-backend-seam-contract.json must define hops.edge_to_gateway.forward_allowlist (non-empty array) and .deny array.'
    );
  } else {
    const relayPath = join(root, 'functions/_lib/edgeHelpers.ts');
    const relaySrc = existsSync(relayPath) ? readFileSync(relayPath, 'utf8') : '';
    const allowlistMatch = relaySrc.match(
      /const SEAM_UPSTREAM_ALLOWLIST = \[([\s\S]*?)\] as const;/
    );
    if (!allowlistMatch) {
      errors.push(
        'Public relay seam guard: functions/_lib/edgeHelpers.ts is missing `const SEAM_UPSTREAM_ALLOWLIST = [...] as const` — the relay must be matrix-driven (see config/edge-backend-seam-contract.json).'
      );
    } else {
      const relayAllow = [...allowlistMatch[1].matchAll(/'([^']+)'/g)]
        .map((m) => m[1].toLowerCase())
        .sort();
      const expectedAllow = matrixAllow.map((s) => String(s).toLowerCase()).sort();
      if (JSON.stringify(relayAllow) !== JSON.stringify(expectedAllow)) {
        errors.push(
          `Public relay seam drift: SEAM_UPSTREAM_ALLOWLIST [${relayAllow}] != matrix forward_allowlist [${expectedAllow}] — update the contract and the relay together.`
        );
      }
      if (!relaySrc.includes('cf-connecting-ip') || !relaySrc.includes('X-Forwarded-For')) {
        errors.push(
          'Public relay seam guard: buildUpstreamForwardHeaders must stamp X-Forwarded-For from cf-connecting-ip/first-hop (matrix stamps doctrine).'
        );
      }
    }
  }
}

// 7b. seam-কন্ট্রাক্টের parity — #2226 F8: আগে শুধু local sibling থাকলে চলত
// (public CI-তে sibling নেই → parity কখনোই চলত না)। এখন sibling না থাকলে GitHub
// API থেকে private ফাইল fetch করে semantic (deep-sorted) compare হয়; token না
// থাকলে loud warning (non-fatal — তবে CI env-এ token ম্যাপ করা আছে unified-pipeline-এ)।
const privateSeamContractPath =
  process.env.PRIVATE_EDGE_SEAM_CONTRACT ||
  join(root, '../supremeai/config/edge-backend-seam-contract.json');

function deepSortJson(value) {
  if (Array.isArray(value)) return value.map(deepSortJson);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = deepSortJson(value[key]);
    return out;
  }
  return value;
}

let seamParityChecked = false;
if (seamContract) {
  let privSeam = null;
  if (existsSync(privateSeamContractPath)) {
    privSeam = readJson(privateSeamContractPath, '../supremeai/config/edge-backend-seam-contract.json');
    seamParityChecked = true;
  } else {
    const seamToken =
      process.env.PRIVATE_REPO_TOKEN ||
      process.env.SELF_HEAL_PAT ||
      process.env.GH_TOKEN ||
      process.env.GITHUB_TOKEN ||
      '';
    if (seamToken) {
      try {
        const res = await fetch(
          'https://api.github.com/repos/Supremeai-bd/supremeai/contents/config/edge-backend-seam-contract.json',
          {
            headers: {
              Authorization: `Bearer ${seamToken}`,
              Accept: 'application/vnd.github.raw',
              'User-Agent': 'supremeai-contract-verify',
            },
          }
        );
        if (res.ok) {
          privSeam = JSON.parse(await res.text());
          seamParityChecked = true;
        } else {
          console.warn(
            `⚠️ seam parity (#2226 F8): private fetch HTTP ${res.status} — parity NOT checked (token access?).`
          );
        }
      } catch (err) {
        console.warn(
          `⚠️ seam parity (#2226 F8): private fetch failed (${err instanceof Error ? err.message : err}) — parity NOT checked.`
        );
      }
    } else {
      console.warn(
        '⚠️ seam parity (#2226 F8): no private sibling and no token (PRIVATE_REPO_TOKEN/SELF_HEAL_PAT/GH_TOKEN/GITHUB_TOKEN) — parity NOT checked.'
      );
    }
  }
  if (privSeam && deepSortJson(privSeam) !== deepSortJson(seamContract)) {
    errors.push(
      'Edge seam contract drift: config/edge-backend-seam-contract.json semantically differs from the private sibling (fetched via API) — sync both sides from one source.'
    );
  }
}

let frontendReport;
try {
  frontendReport = frontendCoverage();
} catch (err) {
  errors.push(`B4 frontend parity: ${err instanceof Error ? err.message : String(err)}`);
}

if (errors.length > 0) {
  console.error('❌ Cross-Repo Contract & Schema Verification FAILED:');
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log(
  `✅ Cross-Repo Contracts Verified (4 canonical JSON contracts + inbox-adapter.ts + VSIX 1:1 parity${
    checkedPrivateCount > 0 ? ` + ${checkedPrivateCount} private api-schemas` : ''
  } + edge-seam matrix guard (#810)${
    seamParityChecked ? ' + seam-contract private-sibling 1:1 parity' : ''
  } + B4 frontend files=${frontendReport.filesScanned}/calls=${frontendReport.callsScanned})`
);
