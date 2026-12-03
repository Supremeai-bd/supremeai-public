import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readCargoLockPackageVersion, writeCargoLockPackageVersion } from './sync-versions.mjs';

const lock =
  '# generated\nversion = 4\n\n[[package]]\nname = "serde"\nversion = "1.0.0"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\nchecksum = "fixture"\n\n[[package]]\nname = "supremeai-desktop"\nversion = "2.5.0"\ndependencies = ["serde"]\n';
describe('Cargo.lock local app version sync', () => {
  it('changes only the local app version, preserving dependency resolution bytes', () => {
    const next = writeCargoLockPackageVersion(lock, '2.6.0');
    assert.equal(readCargoLockPackageVersion(next), '2.6.0');
    assert.equal(next.replace('version = "2.6.0"', 'version = "2.5.0"'), lock);
    assert.equal(writeCargoLockPackageVersion(next, '2.6.0'), next);
  });
  it('preserves CRLF and rejects missing or ambiguous root entries', () => {
    const crlf = lock.replaceAll('\n', '\r\n');
    assert.equal(readCargoLockPackageVersion(writeCargoLockPackageVersion(crlf, '2.6.0')), '2.6.0');
    assert.equal(
      writeCargoLockPackageVersion(crlf, '2.6.0').replace('version = "2.6.0"', 'version = "2.5.0"'),
      crlf
    );
    assert.throws(() => writeCargoLockPackageVersion('version = 4\n', '2.6.0'));
    assert.throws(() => writeCargoLockPackageVersion(lock + lock, '2.6.0'));
  });
});
