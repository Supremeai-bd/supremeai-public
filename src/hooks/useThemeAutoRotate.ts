import { useEffect } from 'react';
import { useThemeStore } from '../stores/useThemeStore';
import { getAutoRotateSlot } from '../data/themeAutoRotate';
import { safeStorage } from '../utils/safeStorage';

/** শেষ যে slot প্রয়োগ হয়েছে — reload-এর পরেও slot-এর মাঝখানে বাছা থিম টিকে থাকে। */
export const AUTO_ROTATE_SLOT_KEY = 'supremeai_theme_autorotate_slot';

/** Slot পরীক্ষার ব্যবধান; slot-এর সবচেয়ে ছোট দৈর্ঘ্য ১৫ মিনিট, তাই ৩০ সেকেন্ড যথেষ্ট সূক্ষ্ম। */
export const AUTO_ROTATE_CHECK_MS = 30_000;

/**
 * Auto-changing theme: `autoRotate` চালু থাকলে নতুন slot শুরু হলেই থিম বদলায়।
 *
 * বাংলা মন্তব্য: থিম প্যানেল খোলা (preview চলছে) বা ট্যাব লুকানো থাকলে কিছুই বদলায় না — ইউজার
 * থিম বাছার সময় পেছন থেকে দৃশ্য পাল্টে যাওয়া বিরক্তিকর। ট্যাবে ফিরলে `visibilitychange`
 * সাথে সাথে বাকি slot ধরে ফেলে।
 */
export function useThemeAutoRotate() {
  const autoRotate = useThemeStore((s) => s.autoRotate);
  const isPreviewing = useThemeStore((s) => s.previewSnapshot !== null);

  useEffect(() => {
    if (autoRotate === 'off' || isPreviewing) return;
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    const check = () => {
      if (document.hidden) return;
      const slot = getAutoRotateSlot(autoRotate, new Date());
      if (!slot || safeStorage.getItem(AUTO_ROTATE_SLOT_KEY) === slot.key) return;
      safeStorage.setItem(AUTO_ROTATE_SLOT_KEY, slot.key);
      useThemeStore.getState().applyAutoRotatedTheme(slot.theme);
    };

    check();
    const timer = window.setInterval(check, AUTO_ROTATE_CHECK_MS);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [autoRotate, isPreviewing]);
}
