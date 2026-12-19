import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { billingService, validateStripeCheckoutUrl } from './billingService';
import { apiClient } from './apiClient';
import { env } from '../config/env';

const checkoutUrl = 'https://checkout.stripe.com/c/pay/cs_test_12345';
let originalMockMode = false;

beforeEach(() => {
  originalMockMode = env.isMockEnabled;
  env.isMockEnabled = false;
});

afterEach(() => {
  vi.restoreAllMocks();
  env.isMockEnabled = originalMockMode;
});

describe('billingService.createTopUp', () => {
  it('returns only a confirmed pending Stripe checkout and sends the requested amount', async () => {
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({
      status: 'pending',
      checkout_id: 'cs_test_12345',
      checkout_url: checkoutUrl,
    } as never);

    await expect(billingService.createTopUp(25)).resolves.toEqual({
      status: 'pending',
      checkoutId: 'cs_test_12345',
      checkoutUrl,
      amountUsd: 25,
    });
    expect(post).toHaveBeenCalledWith('/api/billing/add-funds?amount=25.00');
  });

  it('rejects a response that does not explicitly say pending', async () => {
    vi.spyOn(apiClient, 'post').mockResolvedValue({
      status: 'paid',
      checkout_id: 'cs_test_12345',
      checkout_url: checkoutUrl,
    } as never);

    await expect(billingService.createTopUp(25)).rejects.toThrow('pending checkout');
  });

  it('rejects missing and untrusted checkout URLs', async () => {
    const post = vi.spyOn(apiClient, 'post');
    post.mockResolvedValueOnce({
      status: 'pending',
      checkout_id: 'cs_test_1',
    } as never);
    await expect(billingService.createTopUp(25)).rejects.toThrow('checkout URL');

    post.mockResolvedValueOnce({
      status: 'pending',
      checkout_id: 'cs_test_2',
      checkout_url: 'https://attacker.example/pay',
    } as never);
    await expect(billingService.createTopUp(25)).rejects.toThrow('untrusted checkout URL');
  });

  it.each([0, -1, 10_000.01, 1.001, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects an invalid top-up amount (%s) before making a request',
    async (amount) => {
      const post = vi.spyOn(apiClient, 'post');
      await expect(billingService.createTopUp(amount)).rejects.toThrow('Top-up amount');
      expect(post).not.toHaveBeenCalled();
    }
  );

  it('refuses checkout in mock mode without making a request', async () => {
    env.isMockEnabled = true;
    const post = vi.spyOn(apiClient, 'post');

    await expect(billingService.createTopUp(25)).rejects.toThrow('mock mode');
    expect(post).not.toHaveBeenCalled();
  });
});

describe('validateStripeCheckoutUrl', () => {
  it.each([
    'http://checkout.stripe.com/c/pay/session',
    'https://checkout.stripe.com.attacker.example/c/pay/session',
    'https://attacker.example@checkout.stripe.com/c/pay/session',
    'javascript:alert(1)',
    'not a URL',
  ])('rejects unsafe URL %s', (value) => {
    expect(() => validateStripeCheckoutUrl(value)).toThrow();
  });
});
