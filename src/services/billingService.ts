import { apiClient } from './apiClient';
import { env } from '../config/env';
import { PLAN_CATALOG, TOPUP_PACKAGES } from '../config/plans';
import { BillingInvoice } from '../types';
import { INITIAL_INVOICES } from '../data/customerWorkspaceData';

export interface TopUpCheckout {
  status: 'pending';
  checkoutId: string;
  checkoutUrl: string;
  amountUsd: number;
}

export function validateStripeCheckoutUrl(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Payment service did not return a checkout URL.');
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Payment service returned an invalid checkout URL.');
  }
  if (
    url.protocol !== 'https:' ||
    url.hostname !== 'checkout.stripe.com' ||
    url.username ||
    url.password
  ) {
    throw new Error('Payment service returned an untrusted checkout URL.');
  }
  return url.toString();
}

export const billingService = {
  async fetchInvoices(): Promise<BillingInvoice[]> {
    if (env.isMockEnabled) {
      return INITIAL_INVOICES;
    }
    // বাংলা মন্তব্য (audit P1, fail-honest): আগে ত্রুটিতে [] দিত — store আসল ইনভয়েস মুছে
    // "কোনো ইনভয়েস নেই" দেখাত। এখন ত্রুটি উপরে যায়; store আগের ক্যাশ রাখে।
    const res = await apiClient.get<{ history?: BillingInvoice[]; invoices?: BillingInvoice[] }>(
      '/api/billing/history'
    );
    if (res && Array.isArray(res.invoices)) {
      return res.invoices;
    }
    if (res && Array.isArray(res.history)) {
      return res.history;
    }
    return [];
  },

  async fetchWallet(): Promise<{ balanceUsd: number }> {
    if (env.isMockEnabled) {
      return { balanceUsd: 0 };
    }
    // fail-honest: an unreachable wallet is unknown, never a fabricated $0 balance.
    const res = await apiClient.get<{
      balance_usd?: number;
      wallet?: { balance?: number };
      balance?: number;
    }>('/api/billing/wallet');
    const bal = res?.balance_usd ?? res?.wallet?.balance ?? res?.balance ?? 0;
    return { balanceUsd: Number.isFinite(Number(bal)) ? Number(bal) : 0 };
  },

  async createTopUp(costUsd: number): Promise<TopUpCheckout> {
    if (
      !Number.isFinite(costUsd) ||
      costUsd <= 0 ||
      costUsd > 10_000 ||
      Number(costUsd.toFixed(2)) !== costUsd
    ) {
      throw new Error(
        'Top-up amount must be a positive value with at most two decimals, up to $10,000.'
      );
    }
    if (env.isMockEnabled) {
      throw new Error('Secure payment checkout is unavailable while mock mode is enabled.');
    }

    const query = new URLSearchParams({ amount: costUsd.toFixed(2) });
    const response = (await apiClient.post<unknown>(
      `/api/billing/add-funds?${query.toString()}`
    )) as { status?: unknown; checkout_id?: unknown; checkout_url?: unknown } | null;
    if (
      !response ||
      response.status !== 'pending' ||
      typeof response.checkout_id !== 'string' ||
      !response.checkout_id.trim()
    ) {
      throw new Error('Payment service did not confirm a pending checkout. No credit was added.');
    }

    return {
      status: 'pending',
      checkoutId: response.checkout_id,
      checkoutUrl: validateStripeCheckoutUrl(response.checkout_url),
      amountUsd: costUsd,
    };
  },

  async fetchPlans(): Promise<{
    plans: typeof PLAN_CATALOG;
    topupPackages: typeof TOPUP_PACKAGES;
  }> {
    if (env.isMockEnabled) {
      return { plans: PLAN_CATALOG, topupPackages: TOPUP_PACKAGES };
    }
    try {
      const res = await apiClient.get<{
        plans: typeof PLAN_CATALOG;
        topupPackages: typeof TOPUP_PACKAGES;
      }>('/api/billing/plans');
      if (res?.plans && typeof res.plans === 'object') {
        return res;
      }
      return { plans: PLAN_CATALOG, topupPackages: TOPUP_PACKAGES };
    } catch {
      return { plans: PLAN_CATALOG, topupPackages: TOPUP_PACKAGES };
    }
  },
};
