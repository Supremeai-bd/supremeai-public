// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ControlCenterSafetyGateModal } from './ControlCenterSafetyGateModal';
import { useControlCenterStore } from '../../stores/useControlCenterStore';
import { clearStepUpSession } from '../../services/controlCenterService';

afterEach(() => {
  cleanup();
  clearStepUpSession();
  useControlCenterStore.setState({ pendingGate: null, safetyMode: 'dry-run-hitl' });
  vi.restoreAllMocks();
});

beforeEach(() => {
  clearStepUpSession();
  localStorage.clear();
  sessionStorage.clear();
  useControlCenterStore.setState({
    safetyMode: 'dry-run-hitl',
    isExecutingGate: false,
    pendingGate: {
      title: 'Redeploy Gateway API',
      description: 'Triggers a controlled gateway redeploy.',
      riskLevel: 'high',
      impactSummary: 'service=supremeai-api · action=redeploy',
      onExecute: vi.fn().mockResolvedValue(undefined),
    },
  });
});

describe('ControlCenterSafetyGateModal real step-up verification', () => {
  it('removes fake client-side token generator and requires server step-up verification in memory', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          session: {
            token: 'st1.payload.sig',
            actor: 'admin@supremeai.bd',
            method: 'totp',
            issuedAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + 600_000).toISOString(),
            ttlSeconds: 600,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    render(<ControlCenterSafetyGateModal />);

    // Fake client-side button must NOT exist
    expect(screen.queryByText(/Issue Admin Token/i)).toBeNull();

    // Live execution is locked until step-up completes
    const executeBtn = screen.getByTestId('safety-gate-execute-live') as HTMLButtonElement;
    expect(executeBtn.disabled).toBe(true);

    // Submit a 6-digit TOTP code to the real server verification endpoint
    fireEvent.change(screen.getByTestId('step-up-code-input'), { target: { value: '123456' } });
    fireEvent.click(screen.getByTestId('step-up-verify-submit'));

    await waitFor(() => {
      expect(screen.getByTestId('step-up-verified-banner')).toBeTruthy();
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/admin/control-plane/step-up/verify',
      expect.objectContaining({ method: 'POST' })
    );

    // Step-up token must NEVER be persisted to web storage
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);

    // Now Execute Live is unlocked
    expect(executeBtn.disabled).toBe(false);
  });
});

describe('ControlCenterSafetyGateModal shared focus-trap contract (#512 P1-37)', () => {
  it('moves initial focus to the safe Cancel button', () => {
    render(<ControlCenterSafetyGateModal />);
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(document.activeElement).toBe(cancel);
  });

  it('closes the gate on Escape (never executes)', () => {
    render(<ControlCenterSafetyGateModal />);
    const dialog = screen
      .getByTestId('control-center-safety-gate-modal')
      .querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    fireEvent.keyDown(dialog as Element, { key: 'Escape' });
    expect(useControlCenterStore.getState().pendingGate).toBeNull();
    expect(screen.queryByTestId('control-center-safety-gate-modal')).toBeNull();
  });
});
