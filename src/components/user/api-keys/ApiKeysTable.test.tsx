import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ApiKeysTable } from './ApiKeysTable';
import { apiKeyService } from '../../../services/apiKeyService';
import type { ApiKeyItem } from '../../../types';

const expiredKey: ApiKeyItem = {
  id: 'key-expired-1',
  name: 'Expired service key',
  provider: 'supremeai',
  keyPrefix: 'sk-supreme',
  secretMasked: 'sk-s••••once',
  createdAt: '2026-01-01',
  lastUsed: 'Never',
  expiresAt: 1_700_000_000,
  rateLimitRpm: 120,
  status: 'expired',
  hasSecret: true,
  healthStatus: 'untested',
  permissions: ['chat:write'],
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ApiKeysTable — expired Gateway keys', () => {
  it('shows expiry and keeps expired credentials out of active actions', async () => {
    vi.spyOn(apiKeyService, 'fetchGatewayProviderLatencies').mockResolvedValue({
      gatewayStatus: 'online',
      fetchedAt: '2026-12-16T00:00:00Z',
      providers: {},
      list: [],
    });
    const onRevokeApiKey = vi.fn();
    const onEditApiKey = vi.fn();

    render(
      <ApiKeysTable
        apiKeys={[expiredKey]}
        onRevokeApiKey={onRevokeApiKey}
        onEditApiKey={onEditApiKey}
        onDeleteApiKey={vi.fn()}
        onOpenCreateModal={vi.fn()}
      />
    );

    expect(await screen.findAllByText('Expired')).toHaveLength(2);
    expect(screen.getByText(/Expires/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Revoke' })).toBeNull();
    expect(onEditApiKey).not.toHaveBeenCalled();
    expect(onRevokeApiKey).not.toHaveBeenCalled();
  });
});

describe('ApiKeysTable — legacy BYOK keys', () => {
  it('labels unsupported rows and suppresses edit/revoke while allowing cleanup', async () => {
    vi.spyOn(apiKeyService, 'fetchGatewayProviderLatencies').mockResolvedValue({
      gatewayStatus: 'online',
      fetchedAt: '2026-12-16T00:00:00Z',
      providers: {},
      list: [],
    });
    const unsupportedKey: ApiKeyItem = {
      ...expiredKey,
      id: 'legacy-byok-1',
      name: 'Legacy OpenAI credential',
      provider: 'openai',
      status: 'unsupported',
    };
    const onRevokeApiKey = vi.fn();
    const onEditApiKey = vi.fn();
    const onDeleteApiKey = vi.fn();

    render(
      <ApiKeysTable
        apiKeys={[unsupportedKey]}
        onRevokeApiKey={onRevokeApiKey}
        onEditApiKey={onEditApiKey}
        onDeleteApiKey={onDeleteApiKey}
        onOpenCreateModal={vi.fn()}
      />
    );

    expect(await screen.findByText('Unsupported BYOK')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Revoke' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument();
    expect(onEditApiKey).not.toHaveBeenCalled();
    expect(onRevokeApiKey).not.toHaveBeenCalled();
  });
});
