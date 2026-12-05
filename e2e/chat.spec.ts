import { expect, openSignIn, signIn, test } from './fixtures';

// বাংলা মন্তব্য (#585): chat flow — প্রম্পট পাঠালে SSE স্ট্রিমের টুকরোগুলো জোড়া লেগে উত্তর দেখায়,
// অনুরোধে সঠিক পরিচয় (গেস্ট টোকেন বা সাইন-ইন করা সেশন) যায়, আর সার্ভার-ত্রুটি চুপচাপ হারায় না।
const composer = (page: import('@playwright/test').Page) =>
  page.getByRole('textbox', { name: /ask supremeai/i });

test.describe('chat', () => {
  test('a guest prompt streams the reply into the conversation', async ({ page, api }) => {
    await page.goto('/');
    await expect.poll(() => api.callsTo('/api/v1/auth/guest', 'POST').length).toBeGreaterThan(0);

    const send = page.getByRole('button', { name: /send prompt/i });
    await expect(send).toBeDisabled();
    await composer(page).fill('Say hello in one line');
    await expect(send).toBeEnabled();
    await send.click();

    await expect(page.getByText('Say hello in one line').first()).toBeVisible();
    await expect(page.getByText('Hello from the mocked SupremeAI stream.')).toBeVisible();
    await expect(composer(page)).toHaveValue('');

    const [request] = api.callsTo('/api/v1/stream/chat', 'POST');
    expect(request.authorization).toBe('Bearer guest-token-e2e');
    expect(JSON.stringify(request.body)).toContain('Say hello in one line');
  });

  test('a signed-in user chats with their own session token', async ({ page, api }) => {
    await page.goto('/');
    const { surface } = await openSignIn(page);
    await signIn(surface, 'user@example.com', 'correct-horse-1');
    await expect(surface).toBeHidden();

    await composer(page).fill('Summarise my plan');
    await composer(page).press('Enter');
    await expect(page.getByText('Hello from the mocked SupremeAI stream.')).toBeVisible();
    expect(api.callsTo('/api/v1/stream/chat', 'POST')[0].authorization).toBe(
      'Bearer tok-user@example.com'
    );
  });

  test('a streamed provider error is shown instead of an empty reply', async ({ page, api }) => {
    api.chatError = { message: 'All providers are rate limited, try again shortly', status: 429 };
    await page.goto('/');
    await composer(page).fill('This will fail');
    await composer(page).press('Enter');
    await expect(page.getByText(/rate limited/i).first()).toBeVisible();
  });
});
