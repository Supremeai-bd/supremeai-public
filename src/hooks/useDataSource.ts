import { useCallback, useEffect, useMemo, useState } from 'react';
import { env } from '../config/env';
import type { DataSourceKind } from '../components/common/DataSourceBadge';

/**
 * বাংলা মন্তব্য: প্রশ্নটা "ডেটা লাইভ কি না" — তার উত্তর তিনটে আলাদা সত্যের সংমিশ্রণ,
 * তাই একটামাত্র boolean দিয়ে বলা যায় না:
 *
 *   ১. মক মোড চালু?        → সব ডেটা ডেমো (env.isMockEnabled)
 *   ২. অনুরোধ সফল হয়েছে?  → না হলে degraded/unknown
 *   ৩. ডেটা পুরনো?         → live হলেও stale হতে পারে
 *
 * আগে ভিউগুলো নিঃশব্দে ফলব্যাক ডেটা দেখাত। এখন প্রতিটি ভিউ বলতে বাধ্য —
 * `reason` বাধ্যতামূলক, তাই "DEMO" লেখা থাকলে কেন, সেটাও জানা যায়।
 */
export interface DataSourceState {
  source: DataSourceKind;
  /** ব্যবহারকারীকে দেখানোর মতো ব্যাখ্যা — সবসময় খালি নয় */
  reason: string;
  ageMs?: number;
  isMock: boolean;
}

export interface UseDataSourceOptions {
  /** সেই ভিউয়ের ডেটা অনুরোধ সফল হয়েছে কি না (false = ব্যর্থ) */
  loaded: boolean;
  /** শেষ সফল লোড কবে (epoch ms) */
  lastUpdatedMs?: number;
  /** ব্যর্থ হলে দেখানোর মেসেজ */
  error?: string | null;
  /** মক মোডে ভিউ-নির্দিষ্ট ব্যাখ্যা */
  demoReason?: string;
  /** এর বেশি পুরনো হলে degraded ধরা হবে (ডিফল্ট ৫ মিনিট) */
  staleAfterMs?: number;
  /**
   * বাংলা মন্তব্য: ভিউ এখন কোনো ডেটা দেখাচ্ছে কি না। `false` + error হলে স্ক্রিনে
   * ফলব্যাক ডেটাই নেই — তখন "DEGRADED (ফলব্যাক দেখানো হচ্ছে)" বলা মিথ্যা, তাই UNKNOWN।
   * না দিলে আগের আচরণ (error → degraded) অপরিবর্তিত।
   */
  hasData?: boolean;
}

const DEFAULT_STALE_MS = 5 * 60 * 1000;

export function useDataSource(options: UseDataSourceOptions): DataSourceState {
  const {
    loaded,
    lastUpdatedMs,
    error,
    demoReason,
    staleAfterMs = DEFAULT_STALE_MS,
    hasData,
  } = options;

  // বাংলা মন্তব্য: বয়স দেখাতে ঘড়ি দরকার। ৩০ সেকেন্ডে একবার আপডেট — প্রতি রেন্ডারে নয়,
  // নাহলে ব্যাজ নিজেই পারফরম্যান্স সমস্যা হয়ে দাঁড়াবে।
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!lastUpdatedMs) return;
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [lastUpdatedMs]);

  return useMemo<DataSourceState>(() => {
    const isMock = env.isMockEnabled;

    if (isMock) {
      return {
        source: 'demo',
        isMock,
        reason:
          demoReason ??
          'মক মোড চালু (VITE_USE_MOCK বা রানটাইম override) — সার্ভার API কল হয়নি, src/data/* এর নমুনা দেখানো হচ্ছে।',
      };
    }

    if (error && hasData === false) {
      return {
        source: 'unknown',
        isMock,
        reason: `লাইভ API ব্যর্থ: ${error} — কোনো ডেটা দেখানো হচ্ছে না।`,
      };
    }

    if (error) {
      return {
        source: 'degraded',
        isMock,
        reason: `লাইভ API ব্যর্থ: ${error}`,
      };
    }

    if (!loaded) {
      return {
        source: 'unknown',
        isMock,
        reason: 'ডেটা এখনো লোড হয়নি।',
      };
    }

    if (lastUpdatedMs) {
      const ageMs = Math.max(0, now - lastUpdatedMs);
      if (ageMs > staleAfterMs) {
        return {
          source: 'degraded',
          isMock,
          ageMs,
          reason: `ডেটা ${Math.round(ageMs / 60000)} মিনিট পুরনো — রিফ্রেশ দরকার।`,
        };
      }
      return {
        source: 'live',
        isMock,
        ageMs,
        reason: 'লাইভ সার্ভার API থেকে প্রাপ্ত।',
      };
    }

    return {
      source: 'live',
      isMock,
      reason: 'লাইভ সার্ভার API থেকে প্রাপ্ত (টাইমস্ট্যাম্প নেই)।',
    };
  }, [loaded, lastUpdatedMs, error, demoReason, staleAfterMs, now, hasData]);
}

export interface LastLoadSourceOptions {
  /** স্ক্রিনে এখন ডেটা আছে কি না (যেমন `state !== null`) */
  hasData: boolean;
  /** শেষ লোডের ব্যর্থতা — না থাকলে null */
  error: string | null;
  /** পোলিং-এর হার অনুযায়ী stale সীমা; একবার-লোড ভিউতে `Infinity` (বয়স দেখায়, সময়ে DEGRADED নয়) */
  staleAfterMs?: number;
}

/**
 * বাংলা মন্তব্য (#582): নিজে fetch করা admin ভিউয়ের জন্য এক জায়গার নিয়ম — ব্যাজের সত্য
 * = শেষ **সফল** লাইভ লোডের সময়। `markLoaded()` শুধু সফল রেসপন্সের পথে ডাকতে হবে;
 * ব্যর্থ রিফ্রেশ সময়টা বদলায় না, তাই পুরনো ডেটাকে নতুন বলা যায় না। ব্যর্থতায় ডেটা থাকলে
 * DEGRADED, কোনো ডেটাই না থাকলে UNKNOWN (`hasData`)।
 */
export function useLastLoadDataSource(options: LastLoadSourceOptions): {
  dataSource: DataSourceState;
  markLoaded: () => void;
} {
  const { hasData, error, staleAfterMs } = options;
  const [syncedAt, setSyncedAt] = useState<number | undefined>(undefined);
  const markLoaded = useCallback(() => setSyncedAt(Date.now()), []);
  const dataSource = useDataSource({
    loaded: hasData,
    lastUpdatedMs: syncedAt,
    error,
    hasData,
    staleAfterMs,
  });
  return { dataSource, markLoaded };
}

export interface LabeledDataSource {
  /** ব্যবহারকারীকে দেখানোর মতো উৎসের নাম (যেমন "Audit trail") */
  label: string;
  state: DataSourceState;
}

const SOURCE_SEVERITY: Record<DataSourceKind, number> = {
  live: 0,
  unknown: 1,
  degraded: 2,
  demo: 3,
};

/**
 * বাংলা মন্তব্য: একাধিক উৎস মিলিয়ে বানানো ভিউয়ের (যেমন Logs) জন্য একটাই সৎ ব্যাজ।
 * নিয়ম "সবচেয়ে খারাপটা জেতে": একটাও DEMO হলে DEMO, নাহলে কোনোটা DEGRADED হলে
 * DEGRADED, নাহলে কোনোটা এখনো না এলে UNKNOWN, সব LIVE হলেই কেবল LIVE। আংশিক লাইভকে
 * কখনো পুরো LIVE বলা হয় না — reason-এ ঠিক কোন উৎসগুলো সমস্যায়, তার নাম থাকে।
 * বয়স = সবচেয়ে পুরনো লাইভ উৎসের বয়স (তালিকার সবচেয়ে বাসি অংশটাই সত্যিকার বয়স)।
 */
export function combineDataSources(parts: readonly LabeledDataSource[]): DataSourceState {
  if (parts.length === 0) {
    return { source: 'unknown', isMock: false, reason: 'কোনো ডেটা-উৎস নেই।' };
  }
  const worst = parts.reduce((acc, p) => Math.max(acc, SOURCE_SEVERITY[p.state.source]), 0);
  const kind = (Object.keys(SOURCE_SEVERITY) as DataSourceKind[]).find(
    (k) => SOURCE_SEVERITY[k] === worst
  ) as DataSourceKind;
  const isMock = parts.some((p) => p.state.isMock);
  const ages = parts
    .map((p) => p.state.ageMs)
    .filter((a): a is number => typeof a === 'number' && Number.isFinite(a));
  const ageMs = ages.length ? Math.max(...ages) : undefined;

  if (kind === 'live') {
    return {
      source: 'live',
      isMock,
      ageMs,
      reason: `সব ${parts.length}টি উৎস লাইভ: ${parts.map((p) => p.label).join(', ')}।`,
    };
  }

  const offenders = parts.filter((p) => p.state.source === kind);
  const okCount = parts.filter((p) => p.state.source === 'live').length;
  return {
    source: kind,
    isMock,
    ageMs: kind === 'demo' ? undefined : ageMs,
    reason: [
      `${parts.length}টির মধ্যে ${okCount}টি উৎস লাইভ।`,
      // একই কারণ (যেমন মক মোড) ৭ বার লেখা অর্থহীন — এক লাইনে সব উৎসের নাম
      ...(new Set(offenders.map((p) => p.state.reason)).size === 1
        ? [`${offenders.map((p) => p.label).join(', ')}: ${offenders[0].state.reason}`]
        : offenders.map((p) => `${p.label}: ${p.state.reason}`)),
    ].join('\n'),
  };
}

export default useDataSource;
