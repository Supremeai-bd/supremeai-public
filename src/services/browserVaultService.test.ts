import { beforeEach, describe, expect, it } from 'vitest';
import {
  BROWSER_VAULT_KDF_META_STORAGE,
  BROWSER_VAULT_KEY_STORAGE,
  BROWSER_VAULT_STORAGE_KEY,
  type BrowserVaultEntry,
  decryptVaultPayload,
  enableVaultPassphrase,
  encryptVaultPayload,
  extractVaultDomain,
  getVaultEntriesForUrl,
  isVaultPassphraseEnabled,
  isVaultUnlocked,
  lockVault,
  maskUsernameHint,
  parseSessionInputToCookies,
  unlockVaultWithPassphrase,
} from './browserVaultService';
import { safeStorage } from '../utils/safeStorage';

describe('browserVaultService', () => {
  beforeEach(() => {
    safeStorage.removeItem(BROWSER_VAULT_STORAGE_KEY);
    safeStorage.removeItem(BROWSER_VAULT_KEY_STORAGE);
    safeStorage.removeItem(BROWSER_VAULT_KDF_META_STORAGE);
    lockVault();
  });

  it('extracts normalized hostnames, masks usernames, and parses cookie inputs', () => {
    expect(extractVaultDomain('https://App.Example.COM/login?next=/home')).toBe('app.example.com');
    expect(maskUsernameHint('alice@example.com')).toBe('a***@example.com');
    expect(maskUsernameHint('ab')).toBe('a*');

    const headerParsed = parseSessionInputToCookies('sid=abc123; theme=dark', 'example.com');
    expect(headerParsed.cookies).toHaveLength(2);
    expect(headerParsed.cookieHeader).toContain('sid=abc123');

    const jsonParsed = parseSessionInputToCookies(
      JSON.stringify({ cookies: [{ name: 'auth', value: 'xyz', domain: 'example.com' }] }),
      'example.com'
    );
    expect(jsonParsed.cookies).toEqual([
      { name: 'auth', value: 'xyz', domain: 'example.com', path: '/' },
    ]);
  });

  it('enforces exact domain isolation on vault entries', () => {
    const entries: BrowserVaultEntry[] = [
      {
        id: '1',
        domain: 'app.example.com',
        mode: 'credentials',
        label: 'App',
        encryptedPayload: 'a',
        iv: 'b',
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: '2',
        domain: 'example.com',
        mode: 'credentials',
        label: 'Root',
        encryptedPayload: 'c',
        iv: 'd',
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    expect(
      getVaultEntriesForUrl(entries, 'https://app.example.com/settings').map((e) => e.id)
    ).toEqual(['1']);
    expect(getVaultEntriesForUrl(entries, 'https://evil.app.example.com/')).toEqual([]);
  });

  it('supports default AES-256-GCM encryption/decryption round-trip', async () => {
    const enc = await encryptVaultPayload({
      username: 'alice@example.com',
      password: 'secret-value-1',
    });
    expect(enc.encryptedPayload).not.toContain('secret-value-1');
    const dec = await decryptVaultPayload(enc);
    expect(dec).toEqual({ username: 'alice@example.com', password: 'secret-value-1' });
    expect(safeStorage.getItem(BROWSER_VAULT_KEY_STORAGE)).toBeTruthy();
  });

  it('enables opt-in PBKDF2 passphrase protection, deletes raw key, locks fail-closed, and unlocks cleanly', async () => {
    // Seed an entry under legacy key mode first
    const legacyEnc = await encryptVaultPayload({
      username: 'owner@supremeai.bd',
      password: 'legacy-password-99',
    });
    const seeded: BrowserVaultEntry[] = [
      {
        id: 'entry-1',
        domain: 'panel.supremeai.bd',
        mode: 'credentials',
        label: 'Panel',
        encryptedPayload: legacyEnc.encryptedPayload,
        iv: legacyEnc.iv,
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    safeStorage.setItem(BROWSER_VAULT_STORAGE_KEY, JSON.stringify(seeded));

    await expect(enableVaultPassphrase('short')).rejects.toThrow(/at least 8/i);
    await enableVaultPassphrase('correct horse battery staple');

    expect(isVaultPassphraseEnabled()).toBe(true);
    expect(isVaultUnlocked()).toBe(true);
    expect(safeStorage.getItem(BROWSER_VAULT_KEY_STORAGE)).toBeNull();
    expect(safeStorage.getItem(BROWSER_VAULT_KDF_META_STORAGE)).toBeTruthy();

    // Locking clears memory key and fails closed
    lockVault();
    expect(isVaultUnlocked()).toBe(false);
    const reEncrypted = JSON.parse(
      safeStorage.getItem(BROWSER_VAULT_STORAGE_KEY) || '[]'
    ) as BrowserVaultEntry[];
    await expect(decryptVaultPayload(reEncrypted[0])).rejects.toThrow(/locked/i);
    await expect(encryptVaultPayload({ username: 'x', password: 'y' })).rejects.toThrow(/locked/i);

    // Wrong passphrase stays locked; right passphrase unlocks and decrypts re-encrypted entry
    expect(await unlockVaultWithPassphrase('wrong-passphrase-123')).toBe(false);
    expect(isVaultUnlocked()).toBe(false);

    expect(await unlockVaultWithPassphrase('correct horse battery staple')).toBe(true);
    expect(isVaultUnlocked()).toBe(true);
    const decrypted = await decryptVaultPayload(reEncrypted[0]);
    expect(decrypted).toEqual({
      username: 'owner@supremeai.bd',
      password: 'legacy-password-99',
    });
  });
});
