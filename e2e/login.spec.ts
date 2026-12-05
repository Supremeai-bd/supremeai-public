import { expect, openSignIn, signIn, storedToken, test } from './fixtures';

// বাংলা মন্তব্য (#585): login flow — গেস্ট হিসেবে খোলা, ভুল পাসওয়ার্ডে সৎ ত্রুটি, সঠিক পাসওয়ার্ডে সেশন
// (reload-এর পরও /api/v1/auth/me দিয়ে যাচাই হয়ে টিকে থাকে), আর সাইন-ইন ডায়ালগের a11y।
// ডেস্কটপ প্রজেক্ট সাইডবারের ইনলাইন ফর্ম, মোবাইল প্রজেক্ট পূর্ণ ডায়ালগ টেস্ট করে।
test.describe('login', () => {
  test('opens as a guest with a guest token and no session', async ({ page, api }) => {
    await page.goto('/');
    await expect(
      page.getByRole('heading', { name: /what would you like to create/i })
    ).toBeVisible();
    await expect.poll(() => api.callsTo('/api/v1/auth/guest', 'POST').length).toBeGreaterThan(0);
    expect(await storedToken(page)).toBeNull();
  });

  test('shows the server error and stays signed out on a wrong password', async ({ page, api }) => {
    await page.goto('/');
    const { surface } = await openSignIn(page);
    await signIn(surface, 'user@example.com', 'wrong-password');

    await expect(surface.getByRole('alert')).toBeVisible();
    await expect(surface).toBeVisible();
    expect(api.callsTo('/api/v1/auth/login', 'POST')[0]?.body).toMatchObject({
      email: 'user@example.com',
      password: 'wrong-password',
    });
    expect(await storedToken(page)).toBeNull();
  });

  test('signs in, persists the session and survives a reload', async ({ page, api }) => {
    await page.goto('/');
    const { surface } = await openSignIn(page);
    await signIn(surface, 'user@example.com', 'correct-horse-1');

    await expect(surface).toBeHidden();
    await expect(page.getByRole('button', { name: /sign in \/ sign up/i })).toHaveCount(0);
    expect(await storedToken(page)).toBe('tok-user@example.com');

    await page.reload();
    await expect.poll(() => api.callsTo('/api/v1/auth/me', 'GET').length).toBeGreaterThan(0);
    await expect(page.getByRole('button', { name: /sign in \/ sign up/i })).toHaveCount(0);
    expect(await storedToken(page)).toBe('tok-user@example.com');
  });

  test('the sign-in dialog is an accessible modal that closes on Escape', async ({ page }) => {
    await page.goto('/');
    const { surface, kind } = await openSignIn(page);
    if (kind === 'inline') await surface.getByRole('button', { name: /need an account/i }).click();

    const dialog = page.getByRole('dialog', { name: /supremeai workspace/i });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('aria-modal', 'true');
    await expect(dialog.getByLabel(/email/i)).toHaveAttribute('type', 'email');

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });

  // বাংলা মন্তব্য (#714): Turnstile চালু থাকলে CTA ডায়ালগ খোলে, আর টোকেন ছাড়া কোনো login অনুরোধ যায় না।
  test('with Turnstile enabled no token-less login request is ever sent', async ({ page, api }) => {
    api.captchaSiteKey = '0xE2E-SITE-KEY';
    await page.goto('/');
    await expect.poll(() => api.callsTo('/api/auth/captcha-config').length).toBeGreaterThan(0);
    const { surface, kind } = await openSignIn(page);
    expect(kind).toBe('dialog');

    await signIn(surface, 'user@example.com', 'correct-horse-1');
    await expect(surface.getByRole('alert')).toBeVisible();
    expect(api.callsTo('/api/v1/auth/login', 'POST')).toEqual([]);
  });
});
