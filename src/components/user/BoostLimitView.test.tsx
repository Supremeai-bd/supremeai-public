import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BoostLimitView } from './BoostLimitView';
import { poolService } from '../../services/poolService';
import { POOL_PROVIDER_MANIFESTS } from '../../constants/poolProvidersManifest';
import { creditPackageService, type CreditPackage } from '../../services/creditPackageService';

const PACK: CreditPackage = {
  id: 'p-growth',
  kind: 'topup',
  name: 'Growth pack',
  description: null,
  credits: 1500000,
  priceUsd: 50,
  billingPeriod: 'one_time',
  badge: 'popular',
  sortOrder: 40,
  active: true,
  updatedAt: null,
};
const PLAN: CreditPackage = {
  ...PACK,
  id: 'p-pro',
  kind: 'plan',
  name: 'Pro',
  credits: 1000000,
  priceUsd: 29,
  billingPeriod: 'monthly',
  badge: null,
};

const GEMINI_KEY = 'AIzaSy' + 'Q'.repeat(33);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

beforeEach(() => {
  vi.spyOn(creditPackageService, 'listActive').mockResolvedValue([PLAN, PACK]);
  vi.spyOn(poolService, 'getProviders').mockResolvedValue(POOL_PROVIDER_MANIFESTS);
  vi.spyOn(poolService, 'getQuota').mockResolvedValue({
    user_id: 'u1',
    valid_keys_count: 1,
    daily_bonus_tokens: 150000,
  });
  vi.spyOn(poolService, 'listMyKeys').mockResolvedValue([
    {
      id: '11111111-1111-4111-8111-111111111111',
      provider: 'kilo',
      status: 'valid',
      bonus_weight: 150000,
      key_hint: 'eyJh••••abcd',
      created_at: '2026-11-26T10:00:00Z',
    },
  ]);
});

describe('BoostLimitView — লিমিট বাড়ান ট্যাব', () => {
  it('সার্ভারের আসল কোটা ও যোগ করা কী দেখায়', async () => {
    render(<BoostLimitView />);
    await waitFor(() => expect(screen.getByTestId('boost-daily-bonus').textContent).toBe('+150K'));
    expect(screen.getByText('eyJh••••abcd', { exact: false })).toBeTruthy();
    expect(screen.getByTestId('boost-provider-kilo').textContent).toMatch(/Added|যোগ হয়েছে/);
  });

  it('কী পেস্ট করলে প্রোভাইডার নিজে চেনে ও যোগ করে — কিছু বাছতে হয় না', async () => {
    const contribute = vi.spyOn(poolService, 'contributeKey').mockResolvedValue({
      status: 'accepted',
      provider: 'gemini',
      bonus_earned: 100000,
      message: 'ok',
    });
    render(<BoostLimitView />);
    const submit = screen.getByTestId('boost-submit') as HTMLButtonElement;
    expect(submit.disabled).toBe(true);

    fireEvent.change(screen.getByTestId('boost-key-input'), { target: { value: GEMINI_KEY } });
    expect(screen.getByTestId('boost-detect-status').textContent).toMatch(/Gemini/);
    expect(submit.disabled).toBe(false);

    fireEvent.click(submit);
    await waitFor(() => expect(contribute).toHaveBeenCalledWith('gemini', GEMINI_KEY));
    await waitFor(() =>
      expect((screen.getByTestId('boost-key-input') as HTMLInputElement).value).toBe('')
    );
  });

  it('অচেনা কী হলে যোগ বাটন বন্ধ ও স্পষ্ট বার্তা', () => {
    render(<BoostLimitView />);
    fireEvent.change(screen.getByTestId('boost-key-input'), {
      target: { value: 'random-text-123' },
    });
    expect((screen.getByTestId('boost-submit') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId('boost-detect-status').textContent).toMatch(
      /not recognised|চেনা যায়নি/
    );
  });

  it('সার্ভারের ত্রুটি লাল বার্তায় দেখায়', async () => {
    vi.spyOn(poolService, 'contributeKey').mockRejectedValue(new Error('Key already in pool'));
    render(<BoostLimitView />);
    fireEvent.change(screen.getByTestId('boost-key-input'), { target: { value: GEMINI_KEY } });
    fireEvent.click(screen.getByTestId('boost-submit'));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('Key already in pool')
    );
  });

  it('তালিকা আনা না গেলে ভুয়া "০ কী" নয়, সৎ বার্তা', async () => {
    vi.spyOn(poolService, 'listMyKeys').mockResolvedValue(null);
    render(<BoostLimitView />);
    await waitFor(() => expect(screen.getByTestId('boost-keys-unavailable')).toBeTruthy());
  });

  it('"Add API Key" now lives here: collapsed advanced section, opened for old deep links', async () => {
    const { unmount } = render(<BoostLimitView advanced={<div data-testid="keys-console" />} />);
    const section = await screen.findByTestId('boost-advanced');
    expect(screen.queryByTestId('keys-console')).toBeNull();
    fireEvent.click(section.querySelector('button')!);
    expect(screen.getByTestId('keys-console')).toBeTruthy();
    unmount();

    render(<BoostLimitView advanced={<div data-testid="keys-console" />} advancedOpen />);
    expect(await screen.findByTestId('keys-console')).toBeTruthy();
  });

  it('shows no advanced section when nothing is passed', async () => {
    render(<BoostLimitView />);
    await waitFor(() => expect(screen.getByTestId('boost-daily-bonus')).toBeTruthy());
    expect(screen.queryByTestId('boost-advanced')).toBeNull();
  });

  it('defaults to Free Boost tab and switches cleanly to Paid Plans tab without an All tab', async () => {
    render(<BoostLimitView />);
    expect(screen.queryByTestId('boost-mode-all')).toBeNull();
    expect(screen.getByTestId('boost-part-free')).toBeTruthy();
    expect(screen.queryByTestId('boost-part-paid')).toBeNull();

    fireEvent.click(screen.getByTestId('boost-mode-paid'));
    expect(screen.queryByTestId('boost-part-free')).toBeNull();
    expect(screen.getByTestId('boost-part-paid')).toBeTruthy();
    await screen.findByTestId('boost-package-p-growth');
  });

  it('"Get key" opens the API-key page directly, even if the server sends a homepage', async () => {
    vi.spyOn(poolService, 'getProviders').mockResolvedValue(
      POOL_PROVIDER_MANIFESTS.map((m) =>
        m.id === 'kilo' ? { ...m, gmailAuthUrl: 'https://kilo.ai' } : m
      )
    );
    render(<BoostLimitView />);
    await waitFor(() => expect(screen.getByTestId('boost-daily-bonus').textContent).toBe('+150K'));
    expect(screen.getByTestId('boost-get-key-kilo').getAttribute('href')).toBe(
      'https://app.kilo.ai/profile'
    );
    expect(screen.getByTestId('boost-get-key-sambanova').getAttribute('href')).toBe(
      'https://cloud.sambanova.ai/apis'
    );
  });

  it('How? button opens a popup modal with provider steps instead of inline scrolling', async () => {
    render(<BoostLimitView />);
    await waitFor(() => expect(screen.getByTestId('boost-daily-bonus').textContent).toBe('+150K'));
    // Popup is closed until user clicks How?
    expect(screen.queryByTestId('boost-tips-modal')).toBeNull();

    fireEvent.click(screen.getByTestId('boost-how-kilo'));
    const modal = screen.getByTestId('boost-tips-modal');
    expect(modal).toBeTruthy();
    const tips = screen.getByTestId('boost-tips-card');
    expect(tips.textContent).toMatch(/Kilo/);
    expect(tips.querySelectorAll('li').length).toBeGreaterThanOrEqual(3);
    expect(screen.getByTestId('boost-tips-link').getAttribute('href')).toBe(
      'https://app.kilo.ai/profile'
    );

    fireEvent.click(screen.getByTestId('boost-tips-close'));
    expect(screen.queryByTestId('boost-tips-modal')).toBeNull();
  });

  it('tips modal closes on Escape with focus on the safe Close button (#512)', async () => {
    render(<BoostLimitView />);
    await waitFor(() => expect(screen.getByTestId('boost-daily-bonus').textContent).toBe('+150K'));
    fireEvent.click(screen.getByTestId('boost-how-kilo'));
    const modal = screen.getByTestId('boost-tips-modal');
    expect(document.activeElement).toBe(screen.getByTestId('boost-tips-close'));
    fireEvent.keyDown(modal, { key: 'Escape' });
    expect(screen.queryByTestId('boost-tips-modal')).toBeNull();
  });

  it('Part 2 lists DB packages and only offers top-up after server confirms a pending checkout', async () => {
    const buy = vi.fn().mockResolvedValue({
      status: 'pending',
      checkoutId: 'cs_test_12345',
      checkoutUrl: 'https://checkout.stripe.com/c/pay/cs_test_12345',
      amountUsd: 50,
    });
    render(<BoostLimitView onBuyPackage={buy} />);
    fireEvent.click(screen.getByTestId('boost-mode-paid'));
    const card = await screen.findByTestId('boost-package-p-growth');
    expect(card.textContent).toContain('Growth pack');
    expect(card.textContent).toContain('$50');
    expect(card.textContent).toContain('1.5M');
    expect(screen.getByTestId('boost-package-p-pro').textContent).toMatch(/\$29.*(\/mo|\/মাস)/);

    fireEvent.click(screen.getByTestId('boost-buy-p-growth'));
    expect(buy).not.toHaveBeenCalled();
    expect(screen.getByTestId('boost-buy-p-growth').textContent).toMatch(/Confirm|নিশ্চিত/);
    fireEvent.click(screen.getByTestId('boost-buy-p-growth'));
    await waitFor(() => expect(buy).toHaveBeenCalledWith(PACK));
    const pending = await screen.findByTestId('boost-checkout-pending');
    expect(pending).toHaveTextContent('Payment pending');
    expect(pending).toHaveTextContent('Credits are not added until payment is confirmed');
    expect(screen.getByTestId('boost-checkout-link')).toHaveAttribute(
      'href',
      'https://checkout.stripe.com/c/pay/cs_test_12345'
    );
    expect(screen.getByTestId('boost-buy-p-pro')).toBeDisabled();
  });

  it('shows an error rather than success or a checkout link when checkout is not confirmed', async () => {
    const buy = vi.fn().mockResolvedValue(null);
    render(<BoostLimitView onBuyPackage={buy} />);
    fireEvent.click(screen.getByTestId('boost-mode-paid'));
    await screen.findByTestId('boost-package-p-growth');
    fireEvent.click(screen.getByTestId('boost-buy-p-growth'));
    fireEvent.click(screen.getByTestId('boost-buy-p-growth'));

    expect(await screen.findByRole('alert')).toHaveTextContent('No credits were added');
    expect(screen.queryByTestId('boost-checkout-pending')).toBeNull();
    expect(screen.queryByTestId('boost-checkout-link')).toBeNull();
  });

  it('Part 2 is honest when there are no packages or the list fails', async () => {
    vi.spyOn(creditPackageService, 'listActive').mockResolvedValue([]);
    const { unmount } = render(<BoostLimitView />);
    fireEvent.click(screen.getByTestId('boost-mode-paid'));
    expect(await screen.findByTestId('boost-packages-empty')).toBeTruthy();
    unmount();

    vi.spyOn(creditPackageService, 'listActive').mockRejectedValue(new Error('down'));
    render(<BoostLimitView />);
    fireEvent.click(screen.getByTestId('boost-mode-paid'));
    expect(await screen.findByTestId('boost-packages-unavailable')).toBeTruthy();
  });

  it('shows Monthly Credits summary and switches cleanly between Totally Free Boost and Paid Plans', async () => {
    render(<BoostLimitView planTier="Pro" currentTokensUsed={250000} tokensLimit={1000000} />);
    const summary = screen.getByTestId('boost-monthly-credits-summary');
    expect(summary.textContent).toContain('Pro');
    expect(summary.textContent).toContain('250K');
    expect(summary.textContent).toContain('1.0M');

    expect(screen.queryByTestId('boost-mode-all')).toBeNull();
    expect(screen.getByTestId('boost-part-free')).toBeTruthy();
    expect(screen.queryByTestId('boost-part-paid')).toBeNull();

    fireEvent.click(screen.getByTestId('boost-mode-paid'));
    expect(screen.queryByTestId('boost-part-free')).toBeNull();
    expect(screen.getByTestId('boost-part-paid')).toBeTruthy();
    await screen.findByTestId('boost-package-p-growth');

    fireEvent.click(screen.getByTestId('boost-mode-free'));
    expect(screen.getByTestId('boost-part-free')).toBeTruthy();
    expect(screen.queryByTestId('boost-part-paid')).toBeNull();
  });
});
