// বাংলা মন্তব্য: relative-time লেবেলের একমাত্র canonical implementation (#1281)।
// আগে দুটো drifting copy ছিল — mission-control (floor rounding + 15s just-now)
// বনাম federation (round + 1.5s just-now)। এখন একটাই ঘর; আচরণ-পার্থক্য
// options-এ স্পষ্টভাবে পাস হয়, silently duplicate হয় না।

export interface RelativeTimeOptions {
  /** 'just now' window (ms)। Default 1500 (federation semantics)। */
  justNowMs?: number;
  /** rounding পদ্ধতি: 'round' (default, federation) বা 'floor' (mission-control)। */
  rounding?: 'round' | 'floor';
}

export function formatRelativeTime(
  timestamp: number | null | undefined,
  now = Date.now(),
  options: RelativeTimeOptions = {}
): string {
  if (!timestamp) return 'never';
  const justNowMs = options.justNowMs ?? 1500;
  const delta = Math.max(0, now - timestamp);
  if (delta < justNowMs) return 'just now';
  if (options.rounding === 'floor') {
    const diffSec = Math.floor(delta / 1000);
    if (diffSec < 60) return `${diffSec}s ago`;
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    return `${Math.floor(hrs / 24)}d ago`;
  }
  if (delta < 60_000) return `${Math.round(delta / 1000)}s ago`;
  if (delta < 3_600_000) return `${Math.round(delta / 60_000)}m ago`;
  if (delta < 86_400_000) return `${Math.round(delta / 3_600_000)}h ago`;
  return `${Math.round(delta / 86_400_000)}d ago`;
}
