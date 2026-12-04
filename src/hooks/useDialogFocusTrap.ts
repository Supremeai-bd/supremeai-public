import { useEffect, useRef, type RefObject } from 'react';

/**
 * Shared modal dialog keyboard behaviour (Issue #512 / peer supremeai#1424).
 *
 * বাংলা মন্তব্য: প্রতিটি modal আলাদা করে focus-handling লিখলে আচরণ অসঙ্গত হয়।
 * এই hook একবারে চারটি WCAG চাহিদা পূরণ করে:
 *  (১) open হলে initial focus (initialFocusRef, নইলে প্রথম focusable) —
 *  (২) Tab / Shift+Tab dialog-এর ভেতরে আটকে থাকে (containment) —
 *  (৩) Escape → onEscape (caller নিরাপদ মনে করলে; pending action চলাকালীন বন্ধ রাখা যায়) —
 *  (৪) close হলে আগের focused element-এ focus ফিরে যায় (restore)।
 */
const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.hasAttribute('inert') && el.getAttribute('aria-hidden') !== 'true'
  );
}

interface DialogFocusTrapOptions {
  /** dialog খোলা আছে কি না — false হলে কিছুই করে না। */
  active: boolean;
  /** Escape চাপলে কী হবে; undefined হলে Escape উপেক্ষিত (যেমন pending destructive action)। */
  onEscape?: () => void;
  /** যে element-এ প্রথমে focus যাবে; না দিলে dialog-এর প্রথম focusable। */
  initialFocusRef?: RefObject<HTMLElement | null>;
}

export function useDialogFocusTrap<T extends HTMLElement>({
  active,
  onEscape,
  initialFocusRef,
}: DialogFocusTrapOptions): RefObject<T | null> {
  const containerRef = useRef<T | null>(null);
  // বাংলা মন্তব্য: callback ref-এ রাখা হয় যাতে প্রতি render-এ নতুন onEscape এলে
  // effect আবার না চলে (চললে focus restore/initial-focus ভুল সময়ে ঘটত)।
  const onEscapeRef = useRef(onEscape);
  useEffect(() => {
    onEscapeRef.current = onEscape;
  }, [onEscape]);

  useEffect(() => {
    if (!active) return;
    const container = containerRef.current;
    if (!container) return;

    const previouslyFocused =
      typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;

    const initial = initialFocusRef?.current ?? getFocusableElements(container)[0] ?? container;
    initial.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (onEscapeRef.current) {
          event.stopPropagation();
          event.preventDefault();
          onEscapeRef.current();
        }
        return;
      }
      if (event.key !== 'Tab') return;
      const focusables = getFocusableElements(container);
      if (focusables.length === 0) {
        event.preventDefault();
        container.focus();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const current = document.activeElement as HTMLElement | null;
      const outside = !current || !container.contains(current);
      if (event.shiftKey && (current === first || outside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (current === last || outside)) {
        event.preventDefault();
        first.focus();
      }
    };

    container.addEventListener('keydown', handleKeyDown);
    return () => {
      container.removeEventListener('keydown', handleKeyDown);
      // বাংলা মন্তব্য: trigger DOM-এ থাকলে তবেই focus ফেরত (মুছে যাওয়া row-এ নয়)।
      if (previouslyFocused && previouslyFocused.isConnected) previouslyFocused.focus();
    };
  }, [active, initialFocusRef]);

  return containerRef;
}
