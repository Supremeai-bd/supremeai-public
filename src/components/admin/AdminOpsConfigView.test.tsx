import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AdminOpsConfigView } from './AdminOpsConfigView';
import {
  adminOpsConfigService,
  type OpsConfigSnapshot,
} from '../../services/adminOpsConfigService';
import { apiClient } from '../../services/apiClient';
import { useControlCenterStore } from '../../stores/useControlCenterStore';

const SNAPSHOT: OpsConfigSnapshot = {
  configs: { ok: true, data: { timeouts: { http_request_s: 30 }, retry: { max_attempts: 3 } } },
  vault: {
    ok: true,
    data: {
      'groq/primary': { status: 'present', source: 'env' },
      'openai/primary': { status: 'missing', source: 'missing' },
    },
  },
  webPolicy: { ok: true, data: { allow: ['wikipedia.org'], block: ['localhost'], strict: true } },
  routing: {
    ok: true,
    data: [
      { task: 'chat', provider: 'groq', model: 'llama-3', fallback: ['gemini', 'openrouter'] },
    ],
  },
};

afterEach(cleanup);
beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(adminOpsConfigService, 'getSnapshot').mockResolvedValue(SNAPSHOT);
});

describe('AdminOpsConfigView', () => {
  it('renders all four SSOT sections with readable values instead of raw JSON', async () => {
    render(<AdminOpsConfigView />);
    const vault = await screen.findByTestId('ops-config-vault');
    expect(vault.textContent).toContain('(1/2)');
    expect(vault.textContent).toContain('openai/primary');
    expect(screen.getByTestId('ops-config-web-policy').textContent).toContain('wikipedia.org');
    expect(screen.getByTestId('ops-config-routing').textContent).toContain('gemini → openrouter');
    expect(screen.getByTestId('ops-config-configs').textContent).toContain('resets on restart');
  });

  it('keeps the other sections usable when one endpoint fails', async () => {
    vi.spyOn(adminOpsConfigService, 'getSnapshot').mockResolvedValue({
      ...SNAPSHOT,
      vault: { ok: false, error: new Error('HTTP 502') },
    });
    render(<AdminOpsConfigView />);
    const vault = await screen.findByTestId('ops-config-vault');
    expect(within(vault).getByRole('alert')).toBeTruthy();
    expect(screen.getByTestId('ops-config-routing').textContent).toContain('llama-3');
  });

  it('enables Save only for a changed, valid value and routes it through the Safety Gate', async () => {
    const set = vi.spyOn(adminOpsConfigService, 'setConfig').mockResolvedValue(45);
    const request = vi.fn();
    useControlCenterStore.setState({ requestGuardedAction: request } as never);
    render(<AdminOpsConfigView />);
    const save = await screen.findByTestId('ops-config-save-timeouts-http_request_s');
    expect((save as HTMLButtonElement).disabled).toBe(true);
    const input = screen.getByLabelText('timeouts.http_request_s');
    fireEvent.change(input, { target: { value: '-4' } });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input, { target: { value: '45' } });
    fireEvent.click(save);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0]).toMatchObject({
      riskLevel: 'medium',
      impactSummary: 'ops-config timeouts.http_request_s 30→45',
    });
    expect(set).not.toHaveBeenCalled();
    await request.mock.calls[0][0].onExecute({ dryRun: false });
    await waitFor(() => expect(set).toHaveBeenCalledWith('timeouts', 'http_request_s', 45));
    await waitFor(() => expect(adminOpsConfigService.getSnapshot).toHaveBeenCalledTimes(2));
  });
});

describe('adminOpsConfigService.getSnapshot', () => {
  it('normalises each endpoint and isolates per-section failures', async () => {
    vi.restoreAllMocks(); // বাংলা মন্তব্য: উপরের beforeEach-এর getSnapshot mock সরিয়ে আসল সার্ভিস চালানো
    vi.spyOn(apiClient, 'get').mockImplementation(async (path: string) => {
      if (path.endsWith('/operational-configs')) return { configs: { ttl: { session_s: 3600 } } };
      if (path.endsWith('/api-key-vault/status')) throw new Error('HTTP 503');
      if (path.endsWith('/web-learning-policy')) return { allow: 'not-a-list', strict: false };
      return { routing: [{ task: 'code', provider: 'groq', model: 'm', fallback: 'x' }] };
    });
    const snap = await adminOpsConfigService.getSnapshot();
    expect(snap.configs).toEqual({ ok: true, data: { ttl: { session_s: 3600 } } });
    expect(snap.vault.ok).toBe(false);
    expect(snap.webPolicy).toEqual({ ok: true, data: { allow: [], block: [], strict: false } });
    expect(snap.routing).toEqual({
      ok: true,
      data: [{ task: 'code', provider: 'groq', model: 'm', fallback: [] }],
    });
  });
});
