import { expect, test } from './fixtures';

// বাংলা মন্তব্য (audit §9, 2026-12-27): মোবাইল-নির্দিষ্ট smoke —
// শুধু mobile-chromium (Pixel 7) প্রজেক্টে চলে; desktop-এ skip।
// যাচাই: ছোট viewport, touch দিয়ে composer ফোকাস, Banglish টাইপ, পাঠানো ও উত্তর দেখা।

const composer = (page: import('@playwright/test').Page) =>
  page.getByRole('textbox', { name: /ask supremeai/i });

test.describe('mobile viewport', () => {
  test('composer works with touch + Banglish typing on a phone viewport', async ({ page, api }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile-chromium', 'mobile-chromium প্রজেক্টের জন্য');

    const viewport = page.viewportSize();
    expect(viewport).not.toBeNull();
    expect(viewport!.width).toBeLessThanOrEqual(430);

    await page.goto('/');
    await expect.poll(() => api.callsTo('/api/v1/auth/guest', 'POST').length).toBeGreaterThan(0);

    const box = await composer(page).boundingBox();
    expect(box).not.toBeNull();
    await page.touchscreen.tap(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.keyboard.type('ekta kobita likho');
    await expect(composer(page)).toHaveValue('ekta kobita likho');

    const send = page.getByRole('button', { name: /send prompt/i });
    await expect(send).toBeEnabled();
    const sendBox = await send.boundingBox();
    expect(sendBox).not.toBeNull();
    await page.touchscreen.tap(sendBox!.x + sendBox!.width / 2, sendBox!.y + sendBox!.height / 2);

    await expect(page.getByText('Hello from the mocked SupremeAI stream.')).toBeVisible();
  });
});
