import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AdminIntegrationsView } from './AdminIntegrationsView';
import { adminIntegrationService } from '../../services/adminIntegrationService';
import { useControlCenterStore } from '../../stores/useControlCenterStore';
import type {
  IntegrationAccount,
  IntegrationRegistryState,
} from '../../contracts/integrationRegistryDtos';

const cap = (id: string, tier: 'read' | 'write' | 'destructive', allowed: boolean) => ({
  id,
  label: id,
  tier,
  allowed,
  requiresStepUp: tier === 'destructive',
  reason: allowed ? 'Allowed' : 'Needs higher permission',
});

const ENV_GITHUB: IntegrationAccount = {
  id: 'env:github',
  platform: 'github',
  label: 'Environment default',
  source: 'env',
  permissionTier: 'destructive',
  enabled: true,
  status: 'active',
  identity: 'octo-admin',
  scopes: ['repo'],
  expiresAt: null,
  lastVerifiedAt: '2026-12-04T10:00:00Z',
  detail: 'Signed in as octo-admin',
  secretHint: '…1234',
  capabilities: [cap('repo.read', 'read', true), cap('pr.merge', 'destructive', true)],
};

const VAULT_RENDER: IntegrationAccount = {
  ...ENV_GITHUB,
  id: '11111111-1111-4111-8111-111111111111',
  platform: 'render',
  label: 'Staging team',
  source: 'vault',
  permissionTier: 'read',
  status: 'expiring',
  identity: 'Staging',
  expiresAt: '2026-12-08T00:00:00Z',
  capabilities: [cap('services.read', 'read', true), cap('service.restart', 'write', false)],
};

const STATE: IntegrationRegistryState = {
  adapters: [
    {
      platform: 'github',
      name: 'GitHub',
      description: 'Repos',
      tokenHint: 'PAT',
      capabilities: [],
    },
    {
      platform: 'render',
      name: 'Render',
      description: 'Services',
      tokenHint: 'Key',
      capabilities: [],
    },
    {
      platform: 'acme',
      name: 'Acme Cloud',
      description: 'New',
      tokenHint: 'Key',
      capabilities: [],
    },
  ],
  accounts: [ENV_GITHUB, VAULT_RENDER],
  storage: 'supabase-vault',
  storageError: null,
  checkedAt: '2026-12-04T10:00:00Z',
};

afterEach(cleanup);
beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(adminIntegrationService, 'getState').mockResolvedValue(STATE);
});

describe('AdminIntegrationsView', () => {
  it('renders platforms from the server manifest, including ones the UI has never seen', async () => {
    render(<AdminIntegrationsView />);
    expect(await screen.findByTestId('integration-platform-acme')).toBeTruthy();
    expect(screen.getByTestId('integration-platform-github').textContent).toContain('octo-admin');
    expect(
      within(screen.getByTestId('integration-platform-acme')).getByText(/No account connected/)
    ).toBeTruthy();
  });

  it('shows status, expiry and the server permission matrix without tier controls for env accounts', async () => {
    render(<AdminIntegrationsView />);
    const status = await screen.findByTestId(`integration-status-${VAULT_RENDER.id}`);
    expect(status.textContent).toBe('Expiring soon');
    expect(
      screen.getByTestId(`integration-cap-${VAULT_RENDER.id}-service.restart`).dataset.allowed
    ).toBe('false');
    expect(screen.getByTestId('integration-cap-env:github-pr.merge').textContent).toContain(
      'step-up'
    );
    expect(screen.queryByTestId('integration-tier-env:github')).toBeNull();
    expect(screen.getByTestId(`integration-tier-${VAULT_RENDER.id}`)).toBeTruthy();
    expect(screen.queryByLabelText('Remove Environment default')).toBeNull();
  });

  it('adds an account through the service and reloads', async () => {
    const add = vi.spyOn(adminIntegrationService, 'addAccount').mockResolvedValue();
    render(<AdminIntegrationsView />);
    const github = await screen.findByTestId('integration-platform-github');
    fireEvent.click(within(github).getByText('Add account'));
    const form = screen.getByTestId('integration-add-form-github');
    fireEvent.change(within(form).getByLabelText('Label'), { target: { value: 'Org bot' } });
    fireEvent.change(within(form).getByLabelText('Token'), { target: { value: 'ghp_abcdef123' } });
    fireEvent.submit(form);
    await waitFor(() =>
      expect(add).toHaveBeenCalledWith({
        platform: 'github',
        label: 'Org bot',
        token: 'ghp_abcdef123',
        permissionTier: 'read',
      })
    );
    await waitFor(() => expect(adminIntegrationService.getState).toHaveBeenCalledTimes(2));
  });

  it('routes a destructive tier change through the Safety Gate instead of saving directly', async () => {
    const update = vi.spyOn(adminIntegrationService, 'updateAccount').mockResolvedValue();
    const request = vi.fn();
    useControlCenterStore.setState({ requestGuardedAction: request } as never);
    render(<AdminIntegrationsView />);
    const tier = await screen.findByTestId(`integration-tier-${VAULT_RENDER.id}`);
    fireEvent.click(within(tier).getByText('Destructive'));
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0]).toMatchObject({ riskLevel: 'high' });
    expect(update).not.toHaveBeenCalled();
  });

  it('runs one unified search across accounts and lists per-account errors', async () => {
    const search = vi.spyOn(adminIntegrationService, 'search').mockResolvedValue({
      query: 'api',
      results: [
        {
          platform: 'render',
          accountId: VAULT_RENDER.id,
          accountLabel: 'Staging team',
          kind: 'service',
          title: 'supremeai-api',
          url: 'https://dashboard.render.com/web/srv-1',
          detail: 'web · running',
        },
      ],
      errors: [{ accountId: 'env:github', error: 'GitHub search HTTP 403' }],
      searchedAccounts: ['env:github', VAULT_RENDER.id],
    });
    render(<AdminIntegrationsView />);
    fireEvent.change(await screen.findByTestId('integration-search-input'), {
      target: { value: 'api' },
    });
    fireEvent.submit(screen.getByRole('search'));
    const results = await screen.findByTestId('integration-search-results');
    expect(search).toHaveBeenCalledWith('api', undefined);
    expect(results.textContent).toContain('supremeai-api');
    expect(results.textContent).toContain('Render · Staging team');
    expect(results.textContent).toContain('GitHub search HTTP 403');
  });

  it('warns and hides add buttons when vault storage is unavailable', async () => {
    vi.spyOn(adminIntegrationService, 'getState').mockResolvedValue({
      ...STATE,
      storage: 'unavailable',
      storageError: 'Supabase service role is not configured',
    });
    render(<AdminIntegrationsView />);
    expect(await screen.findByTestId('integration-storage-warning')).toBeTruthy();
    expect(screen.queryByText('Add account')).toBeNull();
  });
});
