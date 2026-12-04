/**
 * Auto-changing live theme — pure slot logic (no React, no store).
 *
 * বাংলা মন্তব্য: রোটেশন ঘড়ি-নির্ভর ও deterministic — একই মুহূর্তে সব ডিভাইস/ট্যাব একই থিম
 * হিসাব করে, তাই cross-device sync-এ ডিভাইসগুলো একে অপরের থিম নিয়ে "টানাটানি" করে না, আর
 * প্রতি বদলে সার্ভারে preference PATCH পাঠানোরও দরকার পড়ে না। প্রতিটা slot-এর একটা `key` আছে;
 * hook কেবল key বদলালে থিম বদলায় — ফলে slot-এর মাঝখানে ইউজার নিজে থিম বাছলে সেটা পরের
 * slot পর্যন্ত থাকে।
 */
import type { LiveThemeId } from './themePresets';

export type ThemeAutoRotate = 'off' | 'time-of-day' | '15m' | 'hourly' | 'daily';

export const THEME_AUTO_ROTATE_MODES: readonly ThemeAutoRotate[] = [
  'off',
  'time-of-day',
  '15m',
  'hourly',
  'daily',
];

export const isThemeAutoRotate = (value: unknown): value is ThemeAutoRotate =>
  typeof value === 'string' && (THEME_AUTO_ROTATE_MODES as readonly string[]).includes(value);

/**
 * Interval রোটেশনের ক্রম — পাশাপাশি দুটো থিম যেন দেখতে আলাদা হয় (photo ↔ procedural,
 * উষ্ণ ↔ শীতল) সেভাবে সাজানো। নতুন থিম যোগ হলে এখানেও যোগ করতে হবে (টেস্ট পাহারা দেয়)।
 */
export const THEME_ROTATION_ORDER: readonly LiveThemeId[] = [
  'alpine-dunes',
  'nebula',
  'sahara-sun',
  'aurora-borealis',
  'misty-fjords',
  'neural-core',
  'solar-meadow',
  'celestial-lake',
  'emerald-highlands',
  'cyberpunk',
  'amber-canyon',
  'agent-orbit',
  'oceanic-horizon',
  'midnight-peaks',
  'cyber-studio',
];

/**
 * স্থানীয় ঘণ্টা → দৃশ্য। `fromHour` থেকে পরের এন্ট্রির আগ পর্যন্ত (২৪ ঘণ্টা ঘুরে আসে)।
 * বাংলা মন্তব্য: সব ১৫টা থিমই দিনে একবার আসে — দিনের আলোয় প্রকৃতির ছবি, বিকেলে কাজের
 * (Studio) দৃশ্য, গোধূলিতে উষ্ণ রং, রাতে মহাকাশ/নিয়ন/হলোগ্রাম। নতুন থিম যোগ হলে এখানেও দাও
 * (টেস্ট পাহারা দেয়)।
 */
export const TIME_OF_DAY_SCHEDULE: ReadonlyArray<{ fromHour: number; theme: LiveThemeId }> = [
  { fromHour: 0, theme: 'nebula' },
  { fromHour: 2, theme: 'midnight-peaks' },
  { fromHour: 5, theme: 'solar-meadow' },
  { fromHour: 7, theme: 'alpine-dunes' },
  { fromHour: 9, theme: 'misty-fjords' },
  { fromHour: 11, theme: 'oceanic-horizon' },
  { fromHour: 13, theme: 'emerald-highlands' },
  { fromHour: 15, theme: 'cyber-studio' },
  { fromHour: 16, theme: 'sahara-sun' },
  { fromHour: 18, theme: 'amber-canyon' },
  { fromHour: 19, theme: 'agent-orbit' },
  { fromHour: 20, theme: 'celestial-lake' },
  { fromHour: 21, theme: 'neural-core' },
  { fromHour: 22, theme: 'aurora-borealis' },
  { fromHour: 23, theme: 'cyberpunk' },
];

const INTERVAL_MS: Record<'15m' | 'hourly', number> = {
  '15m': 15 * 60 * 1000,
  hourly: 60 * 60 * 1000,
};

export interface ThemeAutoRotateSlot {
  /** বদলায় কেবল যখন নতুন slot শুরু হয় (বা mode বদলায়)। */
  key: string;
  theme: LiveThemeId;
}

const themeForHour = (hour: number): ThemeAutoRotateSlot => {
  // সবচেয়ে বড় fromHour ≤ hour; না পেলে (০টা) আগের দিনের শেষ এন্ট্রি।
  let index = TIME_OF_DAY_SCHEDULE.length - 1;
  for (let i = 0; i < TIME_OF_DAY_SCHEDULE.length; i++) {
    if (TIME_OF_DAY_SCHEDULE[i].fromHour <= hour) index = i;
  }
  return { key: `time-of-day:${index}`, theme: TIME_OF_DAY_SCHEDULE[index].theme };
};

/** স্থানীয় ক্যালেন্ডার দিন — UTC নয়, যাতে "প্রতিদিন" স্থানীয় মধ্যরাতে বদলায়। */
const localDayNumber = (now: Date) =>
  Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000);

export const getAutoRotateSlot = (
  mode: ThemeAutoRotate,
  now: Date,
  order: readonly LiveThemeId[] = THEME_ROTATION_ORDER
): ThemeAutoRotateSlot | null => {
  if (mode === 'off' || order.length === 0) return null;
  if (mode === 'time-of-day') return themeForHour(now.getHours());
  const slotIndex =
    mode === 'daily' ? localDayNumber(now) : Math.floor(now.getTime() / INTERVAL_MS[mode]);
  return { key: `${mode}:${slotIndex}`, theme: order[slotIndex % order.length] };
};
