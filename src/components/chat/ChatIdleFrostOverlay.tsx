import React, { useEffect, useState } from 'react';

export interface ChatIdleFrostOverlayProps {
  /** Only arm the idle frost timer when the composer is empty & inactive. */
  armed: boolean;
  /** Milliseconds of inactivity before the frost overlay appears (default 45s). */
  idleMs?: number;
  /** Called when the user clicks/taps the frosted overlay to thaw & focus input. */
  onThaw?: () => void;
}

/**
 * বাংলা মন্তব্য: চ্যাটবক্সে নির্দিষ্ট সময় (ডিফল্ট ৪৫ সেকেন্ড) কোনো ইনপুট না থাকলে
 * হালকা ফ্রস্টেড-আইস ওভারলে ও ছোট্ট ক্যাম্পফায়ার কম্প্যানিয়ন দেখায়; ক্লিক বা টাইপ
 * করলেই স্মুথলি গলে যায় (zero external dependency, prefers-reduced-motion safe)।
 */
export const ChatIdleFrostOverlay: React.FC<ChatIdleFrostOverlayProps> = ({
  armed,
  idleMs = 45_000,
  onThaw,
}) => {
  const [frosted, setFrosted] = useState(false);

  useEffect(() => {
    if (!armed) {
      setFrosted(false);
      return;
    }

    let timer: ReturnType<typeof setTimeout> | null = null;

    const resetTimer = () => {
      setFrosted(false);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        setFrosted(true);
      }, idleMs);
    };

    resetTimer();

    const events: Array<keyof WindowEventMap> = ['keydown', 'pointerdown', 'touchstart'];
    for (const evt of events) {
      window.addEventListener(evt, resetTimer, { passive: true });
    }

    return () => {
      if (timer) clearTimeout(timer);
      for (const evt of events) {
        window.removeEventListener(evt, resetTimer);
      }
    };
  }, [armed, idleMs]);

  if (!frosted) return null;

  const handleThaw = () => {
    setFrosted(false);
    onThaw?.();
  };

  return (
    <div
      data-testid="chat-idle-frost-overlay"
      role="button"
      tabIndex={-1}
      aria-label="Wake chat composer"
      onPointerDown={handleThaw}
      onClick={handleThaw}
      className="absolute inset-0 z-20 rounded-2xl @[640px]/input:rounded-3xl overflow-hidden cursor-text select-none transition-opacity duration-500 animate-in fade-in bg-gradient-to-br from-sky-200/30 via-cyan-300/20 to-slate-900/35 dark:from-sky-300/15 dark:via-cyan-400/15 dark:to-slate-950/45 backdrop-blur-[2.5px] ring-1 ring-inset ring-sky-200/60 dark:ring-sky-300/35 shadow-[inset_0_0_26px_rgba(125,211,252,0.32)]"
    >
      {/* Frost cracks & ice crystals (pure inline SVG) */}
      <svg
        aria-hidden="true"
        viewBox="0 0 600 120"
        preserveAspectRatio="none"
        className="absolute inset-0 w-full h-full pointer-events-none opacity-65"
      >
        <defs>
          <radialGradient id="frostGlow" cx="15%" cy="80%" r="30%">
            <stop offset="0%" stopColor="#fbbf24" stopOpacity="0.32" />
            <stop offset="60%" stopColor="#38bdf8" stopOpacity="0.12" />
            <stop offset="100%" stopColor="#0f172a" stopOpacity="0" />
          </radialGradient>
        </defs>
        <rect width="600" height="120" fill="url(#frostGlow)" />
        {/* Top-right frost fracture */}
        <path
          d="M 598 4 L 545 28 L 515 24 M 545 28 L 520 52 M 575 14 L 560 40"
          stroke="rgba(224,242,254,0.75)"
          strokeWidth="1.2"
          fill="none"
          strokeLinecap="round"
        />
        {/* Bottom-left frost fracture */}
        <path
          d="M 168 118 L 195 78 L 210 60 M 195 78 L 222 88"
          stroke="rgba(224,242,254,0.65)"
          strokeWidth="1.1"
          fill="none"
          strokeLinecap="round"
        />
        {/* Subtle ice crystal dots */}
        <circle cx="310" cy="28" r="1.5" fill="rgba(224,242,254,0.8)" />
        <circle cx="348" cy="42" r="1" fill="rgba(186,230,253,0.7)" />
        <circle cx="420" cy="22" r="1.3" fill="rgba(224,242,254,0.75)" />
        <circle cx="485" cy="54" r="1.1" fill="rgba(186,230,253,0.65)" />
      </svg>

      {/* Playful idle campfire + mini bot companion on the bottom-left frost ledge */}
      <div className="absolute bottom-2 left-3.5 flex items-end gap-1.5 pointer-events-none">
        <svg
          aria-hidden="true"
          width="54"
          height="32"
          viewBox="0 0 54 32"
          className="drop-shadow-[0_2px_6px_rgba(0,0,0,0.45)]"
        >
          {/* Mini snow-covered AI bot */}
          <rect
            x="4"
            y="12"
            width="16"
            height="14"
            rx="4"
            fill="#e2e8f0"
            stroke="#7dd3fc"
            strokeWidth="1.2"
          />
          <rect x="7" y="16" width="10" height="5" rx="2" fill="#0f172a" />
          <circle cx="10" cy="18.5" r="1.1" fill="#38bdf8" />
          <circle cx="14" cy="18.5" r="1.1" fill="#38bdf8" />
          <line x1="12" y1="12" x2="12" y2="8" stroke="#7dd3fc" strokeWidth="1.2" />
          <circle
            cx="12"
            cy="7"
            r="1.6"
            fill="#38bdf8"
            className="animate-pulse motion-reduce:animate-none"
          />
          {/* Campfire logs */}
          <line
            x1="25"
            y1="27"
            x2="37"
            y2="23"
            stroke="#92400e"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <line
            x1="25"
            y1="23"
            x2="37"
            y2="27"
            stroke="#78350f"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          {/* Warm campfire flame */}
          <path
            d="M31 14 C34 18 35 22 31 24 C27 22 28 18 31 14 Z"
            fill="#f59e0b"
            className="animate-pulse motion-reduce:animate-none"
          />
          <path d="M31 17 C32.8 19.5 33 22 31 23.2 C29 22 29.2 19.5 31 17 Z" fill="#fef08a" />
          {/* Glowing portal orb */}
          <circle cx="46" cy="21" r="5" fill="#0f172a" stroke="#38bdf8" strokeWidth="1.5" />
          <circle
            cx="46"
            cy="21"
            r="2"
            fill="#7dd3fc"
            className="animate-ping motion-reduce:animate-none"
          />
        </svg>
      </div>
    </div>
  );
};
