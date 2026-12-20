import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CreateKeyModal } from './CreateKeyModal';
import type { CreateApiKeyResult } from '../../../services/apiKeyService';

const secret = 'sk-supreme-live-server-issued-once';
const created: CreateApiKeyResult = {
  key: {
    id: 'key-server-1',
    name: 'Production key',
    provider: 'supremeai',
    keyPrefix: 'sk-supreme',
    secretMasked: 'sk-s••••••••once',
    createdAt: '2026-12-16',
    lastUsed: 'Never',
    rateLimitRpm: 120,
    status: 'active',
    expiresAt: 1_900_000_000,
    hasSecret: true,
    healthStatus: 'untested',
    permissions: ['chat:write', 'models:read'],
  },
  secret,
};

afterEach(cleanup);

describe('CreateKeyModal — server-confirmed API-key issuance', () => {
  it('reveals only the one-time secret returned after server creation resolves', async () => {
    let resolveCreation!: (value: CreateApiKeyResult | null) => void;
    const onAddApiKey = vi.fn(
      () => new Promise<CreateApiKeyResult | null>((resolve) => (resolveCreation = resolve))
    );
    render(<CreateKeyModal isOpen onClose={vi.fn()} onAddApiKey={onAddApiKey} />);

    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Production key' } });
    const form = screen.getByRole('button', { name: 'Add Credential' }).closest('form');
    expect(form).toBeTruthy();
    fireEvent.submit(form as HTMLFormElement);
    await waitFor(() => expect(onAddApiKey).toHaveBeenCalledTimes(1));

    expect(onAddApiKey).toHaveBeenCalledWith({
      name: 'Production key',
      rateLimitRpm: 120,
      permissions: ['chat:write', 'models:read'],
    });
    expect(screen.queryByText(secret)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();

    await act(async () => {
      resolveCreation(created);
    });
    expect(await screen.findByText(secret)).toBeInTheDocument();
    expect(screen.getByText(/only displays auto-generated tokens once/i)).toBeInTheDocument();
  });

  it('does not display any secret when the server does not confirm creation', async () => {
    const onAddApiKey = vi.fn().mockResolvedValue(null);
    render(<CreateKeyModal isOpen onClose={vi.fn()} onAddApiKey={onAddApiKey} />);

    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Production key' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Add Credential' }).closest('form')!);

    expect(await screen.findByRole('alert')).toHaveTextContent('No secret was issued');
    expect(screen.queryByText(secret)).not.toBeInTheDocument();
  });

  it('offers no BYOK provider or secret input and explains that BYOK is unsupported', async () => {
    const onAddApiKey = vi.fn().mockResolvedValue(null);
    render(<CreateKeyModal isOpen onClose={vi.fn()} onAddApiKey={onAddApiKey} />);

    expect(screen.getByText(/BYOK provider credentials are not supported/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/AI provider/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/provider secret/i)).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Production key' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Add Credential' }).closest('form')!);

    await waitFor(() =>
      expect(onAddApiKey).toHaveBeenCalledWith({
        name: 'Production key',
        rateLimitRpm: 120,
        permissions: ['chat:write', 'models:read'],
      })
    );
    expect(onAddApiKey.mock.calls[0][0]).not.toHaveProperty('provider');
    expect(onAddApiKey.mock.calls[0][0]).not.toHaveProperty('rawSecret');
  });
});
