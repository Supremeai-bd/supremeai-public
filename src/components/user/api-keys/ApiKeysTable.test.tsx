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
    const onProbeApiKey = vi.fn();

    render(
      <ApiKeysTable
        apiKeys={[expiredKey]}
        onRevokeApiKey={onRevokeApiKey}
        onEditApiKey={onEditApiKey}
        onProbeApiKey={onProbeApiKey}
        onDeleteApiKey={vi.fn()}
        onOpenCreateModal={vi.fn()}
      />
    );

    expect(await screen.findAllByText('Expired')).toHaveLength(2);
    expect(screen.getByText(/Expires/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Probe' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Revoke' })).toBeNull();
    expect(onEditApiKey).not.toHaveBeenCalled();
    expect(onProbeApiKey).not.toHaveBeenCalled();
    expect(onRevokeApiKey).not.toHaveBeenCalled();
  });
});
