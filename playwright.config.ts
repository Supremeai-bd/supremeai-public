import { defineConfig, devices } from '@playwright/test';

/**
 * বাংলা মন্তব্য (#585): মূল login / chat / admin flow-এর Playwright E2E।
 * - CI-তে build-web job-এর তৈরি `dist/` (release-web-bundle artifact) `vite preview` দিয়ে সার্ভ হয় —
 *   আলাদা করে আবার build হয় না, তাই যা deploy হয় ঠিক সেটাই টেস্ট হয়।
 * - সব `/api/*` কল ব্রাউজার-স্তরে mock (e2e/fixtures.ts); বাইরের কোনো host-এ request যায় না,
 *   তাই কোনো secret বা লাইভ backend লাগে না এবং টেস্ট deterministic।
 * - service worker block করা হয়েছে — নইলে SW-এর হাতে যাওয়া fetch `page.route`-কে এড়িয়ে যায়।
 * - লোকাল/স্যান্ডবক্সে বিকল্প Chromium দিতে `PLAYWRIGHT_CHROMIUM_EXECUTABLE` সেট করা যায়।
 */
const PORT = Number(process.env.E2E_PORT || 4173);
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: executablePath ? { executablePath } : {},
  },
  projects: [
    {
      name: 'desktop-chromium',
      testIgnore: /mobile\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    { name: 'mobile-chromium', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: `npx vite preview --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
