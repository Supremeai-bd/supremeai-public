import { expect, openSignIn, signIn, test } from './fixtures';
import type { Page } from '@playwright/test';

// বাংলা মন্তব্য (#585): admin flow — অ্যাডমিন সাইন-ইনে কনসোল খোলে, সাধারণ ইউজার বা গেস্ট deep link দিয়েও
// admin ট্যাবে ঢুকতে পারে না, লাইভ ডেটা না এলে কনসোল সৎভাবে সতর্ক করে, আর কনফিগ লেখা Safety Gate
// (dry-run → step-up → কারণ/idempotency → Execute Live) না পেরিয়ে সার্ভারে যায় না।
async function signInAs(page: Page, email: string, password: string) {
  await page.goto('/');
  const { surface } = await openSignIn(page);
  await signIn(surface, email, password);
  await expect(surface).toBeHidden();
}

test.describe('admin', () => {
  test('an admin sign-in opens the admin console', async ({ page }) => {
    await signInAs(page, 'admin@example.com', 'admin-pass-1');
    await expect(page).toHaveURL(/tab=admin-overview/);
    // ডেস্কটপ ও মোবাইল দুই লেআউটেই breadcrumb header থাকে (মোবাইলে AdminSidebar ড্রয়ার বন্ধ)
    await expect(page.getByRole('navigation', { name: /admin breadcrumb/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /close admin console/i })).toBeVisible();
    // Dedicated Admin Shell: admin scope-এ Studio Sidebar নয়, নিজস্ব Control Center sidebar
    const width = page.viewportSize()?.width ?? 0;
    if (width >= 900) {
      // ডেস্কটপে persistent sidebar খোলা থাকে
      await expect(page.getByTestId('admin-sidebar')).toBeVisible();
      await expect(page.getByTestId('admin-sidebar-overview')).toBeVisible();
    } else {
      // মোবাইলে header থেকে ড্রয়ার খোলা যায়
      await page.getByRole('button', { name: /open sidebar/i }).click();
      await expect(page.getByTestId('admin-sidebar')).toBeVisible();
      await expect(page.getByTestId('admin-sidebar-overview')).toBeVisible();
    }
  });

  test('the console flags unavailable live data instead of showing fake numbers', async ({
    page,
  }) => {
    await signInAs(page, 'admin@example.com', 'admin-pass-1');
    // Command Center landing: অনুপলব্ধ লাইভ ডেটা attention queue-তে সৎভাবে flag হয়
    const attention = page.getByTestId('cc-attention');
    await expect(attention).toContainText(/live data unavailable|could not be loaded/i);
    // আংশিক/অনুপলব্ব উৎস থাকলে provenance badge LIVE দাবি করে না
    await expect(page.getByTestId('data-source-badge')).not.toHaveAttribute('data-source', 'live');
    await expect(page.getByTestId('cc-live-status')).not.toContainText('Healthy');
  });

  test('a guest deep link to an admin tab falls back to chat without admin calls', async ({
    page,
    api,
  }) => {
    await page.goto('/?tab=admin-overview');
    await expect(page).toHaveURL(/tab=chat/);
    await expect(page.getByRole('navigation', { name: /admin breadcrumb/i })).toHaveCount(0);
    expect(api.calls.filter((c) => c.path.startsWith('/api/admin/'))).toEqual([]);
  });

  test('a signed-in non-admin cannot open an admin tab by URL', async ({ page, api }) => {
    await signInAs(page, 'user@example.com', 'correct-horse-1');
    await expect(page.getByRole('button', { name: /admin console/i })).toHaveCount(0);
    await page.goto('/?tab=ops-config');
    await expect(page).toHaveURL(/tab=chat/);
    expect(api.callsTo('/api/admin/operational-configs')).toEqual([]);
  });

  test('an Ops Config change only reaches the server through the Safety Gate', async ({
    page,
    api,
  }) => {
    await signInAs(page, 'admin@example.com', 'admin-pass-1');
    await page.goto('/?tab=ops-config');
    const view = page.getByTestId('admin-ops-config-view');
    await expect(view.getByTestId('ops-config-vault')).toContainText('(1/2)');
    await expect(view.getByTestId('ops-config-routing')).toContainText('llama-3');

    const input = view.getByLabel('timeouts.http_request_s', { exact: true });
    const save = view.getByTestId('ops-config-save-timeouts-http_request_s');
    await expect(input).toHaveValue('30');
    await expect(save).toBeDisabled();
    await input.fill('45');

    // ১) Dry-run: সার্ভারে কিছুই যায় না
    await save.click();
    const gate = page.getByRole('dialog', { name: /change an operational config value/i });
    await expect(gate).toBeVisible();
    await gate.getByRole('button', { name: /dry-run preview/i }).click();
    await expect(gate).toBeHidden();
    expect(api.callsTo('/api/admin/operational-configs/set')).toEqual([]);

    // ২) Live: step-up ছাড়া Execute Live বন্ধ; ভুল কোড প্রত্যাখ্যাত, সঠিক কোডে খোলে
    await save.click();
    await expect(gate).toBeVisible();
    const execute = gate.getByRole('button', { name: /execute live/i });
    await expect(execute).toBeDisabled();
    const code = gate.getByLabel(/authenticator code|admin passkey/i);
    await code.fill('000000');
    await code.press('Enter');
    await expect(gate.getByRole('alert')).toBeVisible();
    await code.fill('123456');
    await code.press('Enter');
    await expect(gate.getByTestId('step-up-verified-banner')).toBeVisible();
    await gate.getByLabel(/operator reason/i).fill('Slow upstream during e2e');
    await gate.getByLabel(/idempotency key/i).fill('e2e-ops-45');
    await expect(execute).toBeEnabled();
    await execute.click();

    await expect.poll(() => api.callsTo('/api/admin/operational-configs/set').length).toBe(1);
    expect(api.callsTo('/api/admin/operational-configs/set')[0].body).toEqual({
      category: 'timeouts',
      key: 'http_request_s',
      value: 45,
    });
    await expect(input).toHaveValue('45');
    await expect(save).toBeDisabled();
  });
});
