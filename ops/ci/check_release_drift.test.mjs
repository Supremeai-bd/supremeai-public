import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareVersions, evaluateDrift, parseVersion } from './check_release_drift.mjs';

test('parseVersion handles v-prefix, plain, and prerelease suffixes', () => {
  assert.deepEqual(parseVersion('v2.5.4'), [2, 5, 4]);
  assert.deepEqual(parseVersion('2.5.4'), [2, 5, 4]);
  assert.deepEqual(parseVersion('2.6.0-beta.1'), [2, 6, 0]);
  assert.equal(parseVersion('latest'), null);
  assert.equal(parseVersion(''), null);
  assert.equal(parseVersion(undefined), null);
});

test('compareVersions orders numerically (not lexically)', () => {
  assert.ok(compareVersions('2.10.0', '2.9.9') > 0);
  assert.ok(compareVersions('v2.5.4', '2.5.5') < 0);
  assert.equal(compareVersions('2.5.5', 'v2.5.5'), 0);
  assert.equal(compareVersions('bogus', '2.5.5'), null);
});

test('drift: package.json BEHIND latest release fails (the #1128 bug)', () => {
  const result = evaluateDrift({ packageVersion: '2.5.0', latestTag: 'v2.5.4' });
  assert.equal(result.status, 'drift');
  assert.match(result.detail, /BEHIND latest release v2\.5\.4/);
  assert.match(result.detail, /version:sync/);
});

test('ok: package.json matches latest release', () => {
  const result = evaluateDrift({ packageVersion: '2.5.5', latestTag: 'v2.5.5' });
  assert.equal(result.status, 'ok');
});

test('ok: package.json ahead of latest release (pending release is normal)', () => {
  const result = evaluateDrift({ packageVersion: '2.6.0', latestTag: 'v2.5.5' });
  assert.equal(result.status, 'ok');
  assert.match(result.detail, /ahead/);
});

test('ok: no stable release yet (latestTag null)', () => {
  const result = evaluateDrift({ packageVersion: '2.5.5', latestTag: null });
  assert.equal(result.status, 'ok');
});

test('invalid inputs fail loudly instead of passing', () => {
  assert.equal(
    evaluateDrift({ packageVersion: 'not-a-version', latestTag: 'v2.5.5' }).status,
    'invalid'
  );
  assert.equal(evaluateDrift({ packageVersion: '2.5.5', latestTag: 'nightly' }).status, 'invalid');
});
