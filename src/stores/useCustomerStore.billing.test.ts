import { afterEach, describe, expect, it, vi } from 'vitest';
import { billingService, type TopUpCheckout } from '../services/billingService';
import { useCustomerStore } from './useCustomerStore';

const checkout: TopUpCheckout = {
  status: 'pending',
  checkoutId: 'cs_test_12345',
  checkoutUrl: 'https://checkout.stripe.com/c/pay/cs_test_12345',
  amountUsd: 25,
};

afterEach(() => vi.restoreAllMocks());

describe('useCustomerStore top-ups', () => {
  it('returns pending checkout without creating invoices or local entitlements', async () => {
    const before = useCustomerStore.getState();
    const originalSettings = before.userSettings;
    const originalInvoices = before.invoices;
    const settings = { ...originalSettings, monthlyTokensLimit: 321_000, monthlyTokensUsed: 17 };
    const invoices = [...originalInvoices];
    useCustomerStore.setState({ userSettings: settings, invoices });
    vi.spyOn(billingService, 'createTopUp').mockResolvedValue(checkout);

    try {
      await expect(useCustomerStore.getState().topUpTokens(1_500_000, 25)).resolves.toEqual(
        checkout
      );
      expect(useCustomerStore.getState().userSettings).toEqual(settings);
      expect(useCustomerStore.getState().invoices).toEqual(invoices);
      expect(billingService.createTopUp).toHaveBeenCalledWith(25);
    } finally {
      useCustomerStore.setState({ userSettings: originalSettings, invoices: originalInvoices });
    }
  });

  it('returns null when the server refuses checkout and leaves credits unchanged', async () => {
    const before = useCustomerStore.getState();
    const originalSettings = before.userSettings;
    const originalInvoices = before.invoices;
    const settings = { ...originalSettings, monthlyTokensLimit: 654_000 };
    const invoices = [...originalInvoices];
    useCustomerStore.setState({ userSettings: settings, invoices });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(billingService, 'createTopUp').mockRejectedValue(
      new Error('Payment checkout is not configured')
    );

    try {
      await expect(useCustomerStore.getState().topUpTokens(1_000_000, 10)).resolves.toBeNull();
      expect(useCustomerStore.getState().userSettings).toEqual(settings);
      expect(useCustomerStore.getState().invoices).toEqual(invoices);
    } finally {
      useCustomerStore.setState({ userSettings: originalSettings, invoices: originalInvoices });
    }
  });
});
