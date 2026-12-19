import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { UserPlanUsageView } from './UserPlanUsageView';
import { creditPackageService, type CreditPackage } from '../../services/creditPackageService';
import { usageService } from '../../services/usageService';
import type { TopUpCheckout } from '../../services/billingService';

const PACK: CreditPackage = {
  id: 'topup-50',
  kind: 'topup',
  name: 'Growth pack',
  description: null,
  credits: 1_500_000,
  priceUsd: 50,
  billingPeriod: 'one_time',
  badge: 'popular',
  sortOrder: 1,
  active: true,
  updatedAt: null,
};

const checkout: TopUpCheckout = {
  status: 'pending',
  checkoutId: 'cs_test_12345',
  checkoutUrl: 'https://checkout.stripe.com/c/pay/cs_test_12345',
  amountUsd: 50,
};

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(creditPackageService, 'listActive').mockResolvedValue([PACK]);
  vi.spyOn(usageService, 'getWallet').mockResolvedValue(null);
  vi.spyOn(usageService, 'getAnalytics').mockResolvedValue(null);
  vi.spyOn(usageService, 'getUsageMetrics').mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const renderView = (
  onTopUpTokens: (tokens: number, cost: number) => Promise<TopUpCheckout | null>
) =>
  render(
    <UserPlanUsageView
      planTier="Free"
      invoices={[]}
      currentTokensUsed={0}
      tokensLimit={1_000_000}
      sessions={[]}
      onTopUpTokens={onTopUpTokens}
    />
  );

const openTopUpAndConfirm = async () => {
  fireEvent.click(screen.getByTestId('open-topup-modal'));
  await screen.findByTestId('topup-packages');
  await waitFor(() => expect(screen.getByTestId('confirm-topup')).toBeEnabled());
  fireEvent.click(screen.getByTestId('confirm-topup'));
};

describe('UserPlanUsageView — truthful top-up checkout', () => {
  it('waits for a pending server checkout and never claims credits were added', async () => {
    let resolveCheckout!: (value: TopUpCheckout | null) => void;
    const onTopUpTokens = vi.fn(
      () => new Promise<TopUpCheckout | null>((resolve) => (resolveCheckout = resolve))
    );
    renderView(onTopUpTokens);

    await openTopUpAndConfirm();
    await waitFor(() => expect(onTopUpTokens).toHaveBeenCalledWith(1_500_000, 50));
    expect(screen.queryByTestId('topup-checkout-pending')).toBeNull();
    expect(screen.getByTestId('confirm-topup')).toBeDisabled();

    await act(async () => {
      resolveCheckout(checkout);
    });
    const pending = await screen.findByTestId('topup-checkout-pending');
    expect(pending).toHaveTextContent('Payment pending');
    expect(pending).toHaveTextContent(
      'Credits are not added until the payment provider confirms settlement'
    );
    expect(screen.getByTestId('topup-checkout-link')).toHaveAttribute('href', checkout.checkoutUrl);
    expect(screen.queryByText(/credits added/i)).toBeNull();
  });

  it('shows no checkout link or success when the server does not confirm pending checkout', async () => {
    const onTopUpTokens = vi.fn().mockResolvedValue(null);
    renderView(onTopUpTokens);

    await openTopUpAndConfirm();
    expect(await screen.findByRole('alert')).toHaveTextContent('No credits have been added');
    expect(screen.queryByTestId('topup-checkout-pending')).toBeNull();
    expect(screen.queryByTestId('topup-checkout-link')).toBeNull();
    expect(screen.queryByText(/credits added/i)).toBeNull();
  });

  it('rejects an untrusted checkout URL from a malformed callback result', async () => {
    const onTopUpTokens = vi.fn().mockResolvedValue({
      ...checkout,
      checkoutUrl: 'https://attacker.example/pay',
    });
    renderView(onTopUpTokens);

    await openTopUpAndConfirm();
    expect(await screen.findByRole('alert')).toHaveTextContent('untrusted checkout URL');
    expect(screen.queryByTestId('topup-checkout-pending')).toBeNull();
    expect(screen.queryByTestId('topup-checkout-link')).toBeNull();
  });
});
