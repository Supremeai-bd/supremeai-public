import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('.', import.meta.url)) } },
  test: {
    // বাংলা মন্তব্য: একক রুট টেস্ট কনফিগ — Vitest 2.x/3.x/4.x ও Windows/Linux সব রানারের সাথে শতভাগ সামঞ্জস্যপূর্ণ;
    // সার্ভার/এজ/শেয়ার্ড টেস্টগুলো নিজস্ব `// @vitest-environment node` প্র্যাগমায় দ্রুত চলে।
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['{src,functions}/**/*.test.{ts,tsx}'],
    exclude: [...configDefaults.exclude, 'src/shared/productionHardening.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary', 'json-summary'],
      // বাংলা: কভারেজ শুধু সেই কোডে মাপা হয় যেটা ইউনিট-টেস্ট করার কথা।
      // বড় React ভিউ (src/components/**) ইচ্ছাকৃতভাবে বাদ — ওগুলো E2E/Playwright-এর
      // বিষয়, jsdom-এ ওগুলোর কভারেজ মাপলে সংখ্যাটা ২০%-এ নেমে যায় এবং গেট অর্থহীন হয়।
      include: [
        'src/services/**/*.{ts,tsx}',
        'src/utils/**/*.{ts,tsx}',
        'src/stores/**/*.{ts,tsx}',
        'src/shared/**/*.{ts,tsx}',
        'src/server/**/*.{ts,tsx}',
        'src/api/**/*.{ts,tsx}',
        'src/lib/**/*.{ts,tsx}',
        'src/data/**/*.{ts,tsx}',
        'functions/**/*.{ts,tsx}',
      ],
      exclude: [
        ...configDefaults.exclude,
        '**/*.test.{ts,tsx}',
        '**/*.d.ts',
        'src/test/**',
        // বাংলা: শুধু টাইপ/কনস্ট্যান্ট ডিক্লারেশন — রানটাইম লজিক নেই
        'src/**/types.ts',
        'src/**/*.types.ts',
      ],
      // বাংলা মন্তব্য: পাথ-ভিত্তিক ও গ্লোবাল কভারেজ র‍্যাচেট (Sprint +1: ৪২% -> ৫০% গ্লোবাল, লক্ষ্য ৭০%)।
      // থ্রেশহোল্ড কেবল ধাপে ধাপে বাড়ানো যাবে, কখনো কমানো যাবে না।
      thresholds: {
        'src/api/**': {
          lines: 78,
          statements: 76,
          functions: 75,
          branches: 62,
        },
        'src/shared/**': {
          lines: 78,
          statements: 74,
          functions: 78,
          branches: 60,
        },
        'src/utils/**': {
          lines: 69,
          statements: 67,
          functions: 75,
          branches: 56,
        },
        'functions/api/**': {
          lines: 54,
          statements: 51,
          functions: 45,
          branches: 41,
        },
        'src/server/routes/auth*': {
          lines: 52,
          statements: 49,
          functions: 40,
          branches: 42,
        },
        lines: 50,
        statements: 49,
        functions: 50,
        branches: 41,
      },
    },
  },
});
