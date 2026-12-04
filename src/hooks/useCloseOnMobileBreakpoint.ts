import { useEffect } from 'react';

/** Tailwind `md` breakpoint-এর ঠিক নিচে — sidebar এই width-এ `fixed` drawer হয়ে যায়। */
export const MOBILE_DRAWER_QUERY = '(max-width: 767px)';

/**
 * Desktop → mobile transition-এ drawer বন্ধ করে (Issue #512)।
 *
 * বাংলা মন্তব্য: fresh mobile-এ sidebar আগে থেকেই বন্ধ থাকে, কিন্তু desktop থেকে
 * resize/orientation বদলালে 256px drawer খোলা থেকে কনটেন্ট ঢেকে দিত। এখানে শুধু
 * breakpoint *পার হওয়ার* মুহূর্তে (`change` event, matches=true) `onEnterMobile` চলে —
 * mobile-এ ব্যবহারকারী নিজে খুললে বা desktop-এ থাকলে কোনো হস্তক্ষেপ নেই।
 */
export function useCloseOnMobileBreakpoint(onEnterMobile: () => void): void {
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mobileQuery = window.matchMedia(MOBILE_DRAWER_QUERY);
    const handleChange = (event: MediaQueryListEvent) => {
      if (event.matches) onEnterMobile();
    };
    mobileQuery.addEventListener?.('change', handleChange);
    return () => mobileQuery.removeEventListener?.('change', handleChange);
  }, [onEnterMobile]);
}
