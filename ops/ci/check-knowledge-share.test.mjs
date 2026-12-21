/**
 * Intake-gate tests for knowledge-share (Refs #1044 B5).
 * node --test ops/ci/check-knowledge-share.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, readdirSync } from 'node:fs';

import {
  checkPacket,
  checkTree,
  REQUIRED_FIELDS,
  PROVENANCE_REQUIRED,
  MAX_PACKET_BYTES,
  EXPECTED_REPO,
} from './check-knowledge-share.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function validPacket(overrides = {}) {
  return {
    agent_name: 'test-agent',
    domain: 'testing',
    topic: 'Intake gate fixtures',
    insight: 'A valid insight.',
    pitfalls: ['pitfall'],
    reusable_pattern: 'pattern',
    touched_files: ['ops/ci/check-knowledge-share.mjs'],
    source: 'fixture',
    confidence: 0.9,
    provenance: { created_at: '2026-12-21', repo: EXPECTED_REPO },
    ...overrides,
  };
}

test('valid packet passes with zero problems', () => {
  const raw = JSON.stringify(validPacket());
  assert.deepEqual(checkPacket('ok.json', raw), []);
});

test('missing required field is reported', () => {
  const p = validPacket();
  delete p.insight;
  const errs = checkPacket('bad.json', JSON.stringify(p));
  assert.ok(errs.some((e) => e.includes('missing fields: insight')));
});

test('oversize packet is rejected (size hygiene)', () => {
  const p = validPacket({ insight: 'x'.repeat(MAX_PACKET_BYTES) });
  const errs = checkPacket('big.json', JSON.stringify(p));
  assert.ok(errs.some((e) => e.includes('exceeds intake limit')));
});

test('secret shapes are rejected (secret-scan)', () => {
  // Fixtures are assembled at runtime so the raw file never contains a
  // contiguous token literal (GitHub push-protection scans the bytes).
  const secrets = [
    ['ghp_', 'abcdefghijklmnopqrstuvwxyz012345'].join(''),
    ['-----BEGIN RSA ', 'PRIVATE KEY-----'].join(''),
    ['sk_live_', 'abcdef1234567890abcdef1234567890'].join(''),
    ['xoxb-', '0123456789-abcdefghijklmn'].join(''),
  ];
  for (const secret of secrets) {
    const p = validPacket({ insight: `leak: ${secret}` });
    const errs = checkPacket('leak.json', JSON.stringify(p));
    assert.ok(
      errs.some((e) => e.includes('secret')),
      `should catch ${secret.slice(0, 12)}…`
    );
  }
});

test('provenance receipt is mandatory and exact', () => {
  const noProv = validPacket();
  delete noProv.provenance;
  assert.ok(
    checkPacket('p.json', JSON.stringify(noProv)).some((e) => e.includes('provenance receipt'))
  );

  const badDate = validPacket({ provenance: { created_at: 'yesterday', repo: EXPECTED_REPO } });
  assert.ok(checkPacket('p.json', JSON.stringify(badDate)).some((e) => e.includes('YYYY-MM-DD')));

  const badRepo = validPacket({ provenance: { created_at: '2026-12-21', repo: 'evil/fork' } });
  assert.ok(checkPacket('p.json', JSON.stringify(badRepo)).some((e) => e.includes(EXPECTED_REPO)));

  const missingKey = validPacket({ provenance: { created_at: '2026-12-21' } });
  assert.ok(
    checkPacket('p.json', JSON.stringify(missingKey)).some((e) =>
      e.includes('provenance missing: repo')
    )
  );
});

test('invalid JSON and non-object roots are rejected', () => {
  assert.ok(checkPacket('x.json', '{nope').some((e) => e.includes('invalid JSON')));
  assert.ok(checkPacket('x.json', '[1,2]').some((e) => e.includes('JSON object')));
});

test('checkTree enforces flat path allowlist', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ks-intake-'));
  try {
    writeFileSync(join(dir, 'good-packet.json'), JSON.stringify(validPacket()));
    mkdirSync(join(dir, 'nested'));
    writeFileSync(join(dir, 'Bad_Name.json'), '{}');
    writeFileSync(join(dir, 'README.md'), '# nope');
    symlinkSync(join(dir, 'good-packet.json'), join(dir, 'link.json'));
    const { files, problems } = checkTree(dir);
    assert.equal(files, 1);
    assert.ok(problems.some((p) => p.includes('subdirectory')));
    assert.ok(problems.some((p) => p.includes('kebab-case')));
    assert.ok(problems.some((p) => p.includes('README.md')));
    assert.ok(problems.some((p) => p.includes('symlink')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('checkTree on missing directory is a clean no-op', () => {
  const { files, problems } = checkTree(join(tmpdir(), 'definitely-missing-ks-dir'));
  assert.equal(files, 0);
  assert.deepEqual(problems, []);
});

test('live corpus: all knowledge-share packets pass intake hygiene', () => {
  const { files, problems } = checkTree(join(ROOT, 'knowledge-share'));
  assert.ok(files >= 100, `expected ≥100 packets, found ${files}`);
  assert.deepEqual(problems, []);
  // প্রতিটি প্যাকেটে git first-add provenance থাকতে হবে (backfill receipt)।
  for (const name of readdirSync(join(ROOT, 'knowledge-share'))) {
    const p = JSON.parse(readFileSync(join(ROOT, 'knowledge-share', name), 'utf8'));
    assert.match(p.provenance?.created_at ?? '', /^\d{4}-\d{2}-\d{2}$/, name);
    assert.equal(p.provenance?.repo, EXPECTED_REPO, name);
  }
});

test('auto-promote zero: workflows reference knowledge-share only via the lint gate', () => {
  const wfDir = join(ROOT, '.github', 'workflows');
  const offenders = [];
  for (const f of readdirSync(wfDir)) {
    const lines = readFileSync(join(wfDir, f), 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (line.includes('knowledge-share') && !line.includes('check-knowledge-share')) {
        offenders.push(`${f}:${i + 1}: ${line.trim().slice(0, 80)}`);
      }
    });
  }
  assert.deepEqual(
    offenders,
    [],
    `workflows may invoke only the intake gate, never push/promote knowledge-share: ${offenders}`
  );
});

test('auto-promote zero: manifest keeps knowledge-share public_only', () => {
  const manifest = readFileSync(join(ROOT, 'ops', 'ci', 'repo_sync_manifest.yml'), 'utf8');
  const publicOnly = manifest.split(/^public_only:/m)[1]?.split(/^#/m)[0] ?? '';
  assert.ok(
    publicOnly.includes('- knowledge-share/**'),
    'knowledge-share/** must stay in public_only (never syncs, never evicts)'
  );
  const twoWay = manifest.split(/^two_way:/m)[1]?.split(/^public_only:/m)[0] ?? '';
  assert.ok(!twoWay.includes('knowledge-share'), 'knowledge-share must never be two_way');
});

test('lint and schema declare the same required contract', () => {
  const schema = JSON.parse(
    readFileSync(join(ROOT, 'packages', 'contracts', 'knowledge-packet.schema.json'), 'utf8')
  );
  const schemaRequired = new Set(schema.required);
  for (const field of REQUIRED_FIELDS) {
    assert.ok(schemaRequired.has(field), `schema must require ${field}`);
  }
  for (const field of PROVENANCE_REQUIRED) {
    assert.ok(
      schema.properties.provenance.required.includes(field),
      `schema provenance must require ${field}`
    );
  }
  assert.ok(schemaRequired.has('provenance'));
});
