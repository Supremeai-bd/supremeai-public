import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AdminProviderKeysView } from './AdminProviderKeysView';
import { adminService } from '../../services/adminService';
import type { ProviderKeyItem } from '../../types';

// বাংলা মন্তব্য: Provider Keys ভিউ সিক্রেট হ্যান্ডল করে — সবচেয়ে জরুরি regression:
// তালিকায় কখনো raw key দেখানো যাবে না, শুধু maskedKey; modal-এর rawKey ইনপুট
// default-এ password-মোডে থাকবে (toggle ছাড়া text নয়)।

const RAW_SENTINEL = 'RAW-SECRET-DO-NOT-RENDER-42';

function makeProvider(): ProviderKeyItem {
  return {
    id: 'prov_test_openai',
    provider: 'openai',
    displayName: 'Test OpenAI Key',
    maskedKey: 'sk-test••••••1234',
    status: 'healthy',
    latencyMs: 42,
    avgLatencyMs: 45,
    p95LatencyMs: 60,
    priority: 1,
    lastChecked: 'Just now (HTTP 200)',
    rateLimitTpm: '1,000,000 TPM',
    infisicalPath: '/ai-providers/OPENAI_API_KEY',
    infisicalEnv: 'prod',
    region: 'global-edge',
    // Extra raw-secret field a buggy/malicious API payload might smuggle in —
    // the view must never render it.
    rawKey: RAW_SENTINEL,
  } as ProviderKeyItem;
}

function mockServiceLoad(providers: ProviderKeyItem[]) {
  vi.spyOn(adminService, 'fetchProviders').mockResolvedValue(providers);
  vi.spyOn(adminService, 'fetchInfisicalVaultKeys').mockResolvedValue({
    vaultEngine: 'Infisical Secrets Vault',
    mode: 'infisical-vault-mesh',
    totalKeys: 0,
    healthyCount: 0,
    avgVaultLatencyMs: 0,
    lastSyncedAt: new Date().toISOString(),
    keys: [],
  });
}

afterEach(cleanup);
beforeEach(() => vi.restoreAllMocks());

describe('AdminProviderKeysView — secret masking', () => {
  it('renders only maskedKey in the provider list, never a raw secret field', async () => {
    mockServiceLoad([makeProvider()]);
    const { container } = render(<AdminProviderKeysView />);

    expect(await screen.findByText('sk-test••••••1234')).toBeTruthy();
    expect(screen.getByText('Test OpenAI Key')).toBeTruthy();
    expect(container.textContent).not.toContain(RAW_SENTINEL);
  });

  it('keeps the add/edit raw-key input password-masked until explicitly toggled', async () => {
    mockServiceLoad([makeProvider()]);
    render(<AdminProviderKeysView />);
    await screen.findByText('sk-test••••••1234');

    fireEvent.click(screen.getByText('Add Provider Key'));
    const rawInput = (await screen.findByPlaceholderText('sk-...')) as HTMLInputElement;
    expect(rawInput.type).toBe('password');

    // The eye toggle is the only way to reveal — and it toggles back.
    const toggle = rawInput.parentElement?.querySelector('button');
    expect(toggle).toBeTruthy();
    fireEvent.click(toggle!);
    expect(rawInput.type).toBe('text');
    fireEvent.click(toggle!);
    expect(rawInput.type).toBe('password');
  });

  it('shows an empty state instead of crashing when the vault returns no providers', async () => {
    mockServiceLoad([]);
    const { container } = render(<AdminProviderKeysView />);

    // Header KPI renders (0 providers) and no sentinel/raw text leaks.
    expect(await screen.findByText('Add Provider Key')).toBeTruthy();
    expect(container.textContent).not.toContain(RAW_SENTINEL);
  });
});
