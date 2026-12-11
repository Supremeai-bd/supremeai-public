import { useEffect, useRef, useState } from 'react';
import type { LiveThemeId } from '../../../data/themePresets';

// বাংলা মন্তব্য: visibility, pointer RAF ও keyboard timer-এর একক lifecycle।
export function useBackdropMotion(
  liveTheme: LiveThemeId,
  motionEnabled: boolean,
  isFullyObscured: boolean
) {
  const [isPageVisible, setIsPageVisible] = useState<boolean>(() =>
    typeof document === 'undefined' ? true : !document.hidden
  );

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleVisibility = () => setIsPageVisible(!document.hidden);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  const shouldAnimate = motionEnabled && isPageVisible && !isFullyObscured;
  const backdropRootRef = useRef<HTMLDivElement | null>(null);
  const mouseRef = useRef({ nx: 0.5, ny: 0.5 });
  const wavePathRef = useRef<SVGPathElement | null>(null);
  const [keyPulse, setKeyPulse] = useState(0);
  useEffect(() => {
    const rootEl = backdropRootRef.current;
    if (!shouldAnimate) {
      if (rootEl) {
        rootEl.style.setProperty('--parallax-x', '0px');
        rootEl.style.setProperty('--parallax-y', '0px');
      }
      return;
    }

    let rafPending = 0;
    const onMove = (e: MouseEvent) => {
      const nx = e.clientX / Math.max(window.innerWidth, 1);
      const ny = e.clientY / Math.max(window.innerHeight, 1);
      mouseRef.current.nx = nx;
      mouseRef.current.ny = ny;

      if (!rafPending) {
        rafPending = window.requestAnimationFrame(() => {
          rafPending = 0;
          const el = backdropRootRef.current;
          if (el) {
            const px = ((mouseRef.current.nx - 0.5) * -18).toFixed(2);
            const py = ((mouseRef.current.ny - 0.5) * -12).toFixed(2);
            el.style.setProperty('--parallax-x', `${px}px`);
            el.style.setProperty('--parallax-y', `${py}px`);
          }
          if (wavePathRef.current) {
            const qx = 300 + (mouseRef.current.nx - 0.5) * 40;
            const qy = 160 - (24 + (mouseRef.current.ny - 0.5) * 36);
            wavePathRef.current.setAttribute(
              'd',
              `M 0 160 Q ${qx.toFixed(1)} ${qy.toFixed(1)}, 600 160 T 1200 160`
            );
          }
        });
      }
    };
    window.addEventListener('mousemove', onMove, { passive: true });
    return () => {
      window.removeEventListener('mousemove', onMove);
      if (rafPending) window.cancelAnimationFrame(rafPending);
    };
  }, [shouldAnimate]);

  useEffect(() => {
    if (!shouldAnimate || liveTheme !== 'cyber-studio') return;
    let timer: ReturnType<typeof setTimeout>;
    const onKey = (e: KeyboardEvent) => {
      if (
        typeof e.key === 'string' &&
        (e.key.length === 1 || e.key === 'Backspace' || e.key === 'Enter')
      ) {
        setKeyPulse((p) => p + 1);
        if (wavePathRef.current) {
          const qx = 300 + (mouseRef.current.nx - 0.5) * 40;
          wavePathRef.current.setAttribute(
            'd',
            `M 0 160 Q ${qx.toFixed(1)} 108, 600 160 T 1200 160`
          );
        }
        clearTimeout(timer);
        timer = setTimeout(() => {
          setKeyPulse(0);
          if (wavePathRef.current) {
            const qx = 300 + (mouseRef.current.nx - 0.5) * 40;
            const qy = 160 - (24 + (mouseRef.current.ny - 0.5) * 36);
            wavePathRef.current.setAttribute(
              'd',
              `M 0 160 Q ${qx.toFixed(1)} ${qy.toFixed(1)}, 600 160 T 1200 160`
            );
          }
        }, 280);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      clearTimeout(timer);
    };
  }, [shouldAnimate, liveTheme]);

  return { shouldAnimate, backdropRootRef, mouseRef, wavePathRef, keyPulse };
}
