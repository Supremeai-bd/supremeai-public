import { afterEach, describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { env } from '../config/env';
import {
  combineDataSources,
  useDataSource,
  useLastLoadDataSource,
  type DataSourceState,
} from './useDataSource';

// বাংলা মন্তব্য (#582): ব্যাজের সিদ্ধান্ত-নিয়মের সরাসরি টেস্ট — এতদিন hook-টার নিজস্ব টেস্ট ছিল না।
const originalMock = env.isMockEnabled;
afterEach(() => {
  env.isMockEnabled = originalMock;
});

const live = (ageMs?: number): DataSourceState => ({
  source: 'live',
  isMock: false,
  ageMs,
  reason: 'লাইভ',
});

describe('useDataSource', () => {
  it('error with data on screen → DEGRADED (stale data is being shown)', () => {
    env.isMockEnabled = false;
    const { result } = renderHook(() =>
      useDataSource({ loaded: true, lastUpdatedMs: Date.now(), error: 'boom', hasData: true })
    );
    expect(result.current.source).toBe('degraded');
    expect(result.current.reason).toContain('boom');
  });

  it('error with no data at all → UNKNOWN, never a false "fallback shown"', () => {
    env.isMockEnabled = false;
    const { result } = renderHook(() =>
      useDataSource({ loaded: false, error: 'boom', hasData: false })
    );
    expect(result.current.source).toBe('unknown');
    expect(result.current.reason).toContain('boom');
    expect(result.current.reason).toContain('কোনো ডেটা দেখানো হচ্ছে না');
  });

  it('keeps the legacy behaviour when hasData is not provided', () => {
    env.isMockEnabled = false;
    const { result } = renderHook(() => useDataSource({ loaded: false, error: 'boom' }));
    expect(result.current.source).toBe('degraded');
  });

  it('staleAfterMs: Infinity shows the age but never decays to DEGRADED on time alone', () => {
    env.isMockEnabled = false;
    const hourAgo = Date.now() - 60 * 60 * 1000;
    const { result } = renderHook(() =>
      useDataSource({ loaded: true, lastUpdatedMs: hourAgo, staleAfterMs: Infinity })
    );
    expect(result.current.source).toBe('live');
    expect(result.current.ageMs).toBeGreaterThanOrEqual(60 * 60 * 1000 - 1000);

    const { result: defaulted } = renderHook(() =>
      useDataSource({ loaded: true, lastUpdatedMs: hourAgo })
    );
    expect(defaulted.current.source).toBe('degraded');
  });

  it('mock mode always wins → DEMO', () => {
    env.isMockEnabled = true;
    const { result } = renderHook(() => useDataSource({ loaded: true, lastUpdatedMs: Date.now() }));
    expect(result.current.source).toBe('demo');
  });
});

describe('useLastLoadDataSource', () => {
  it('is LIVE only after markLoaded, and a later failure keeps the old stamp → DEGRADED', () => {
    env.isMockEnabled = false;
    const { result, rerender } = renderHook(
      (p: { hasData: boolean; error: string | null }) => useLastLoadDataSource(p),
      { initialProps: { hasData: false, error: null } }
    );
    expect(result.current.dataSource.source).toBe('unknown');
    rerender({ hasData: true, error: null });
    act(() => result.current.markLoaded());
    expect(result.current.dataSource.source).toBe('live');
    expect(typeof result.current.dataSource.ageMs).toBe('number');
    rerender({ hasData: true, error: 'db down' });
    expect(result.current.dataSource.source).toBe('degraded');
  });
});

describe('combineDataSources', () => {
  it('is LIVE only when every part is live, with the oldest age', () => {
    const out = combineDataSources([
      { label: 'A', state: live(1_000) },
      { label: 'B', state: live(90_000) },
    ]);
    expect(out.source).toBe('live');
    expect(out.ageMs).toBe(90_000);
  });

  it('never calls a partially live view LIVE and names the failing part', () => {
    const out = combineDataSources([
      { label: 'Audit trail', state: live(1_000) },
      {
        label: 'Deploys',
        state: { source: 'degraded', isMock: false, reason: 'deployment status unavailable' },
      },
      { label: 'Security', state: { source: 'unknown', isMock: false, reason: 'not loaded' } },
    ]);
    expect(out.source).toBe('degraded');
    expect(out.reason).toContain('3টির মধ্যে 1টি উৎস লাইভ');
    expect(out.reason).toContain('Deploys: deployment status unavailable');
    expect(out.reason).not.toContain('Security');
  });

  it('UNKNOWN beats LIVE when one source has not arrived yet', () => {
    const out = combineDataSources([
      { label: 'A', state: live(1_000) },
      { label: 'B', state: { source: 'unknown', isMock: false, reason: 'not loaded' } },
    ]);
    expect(out.source).toBe('unknown');
  });

  it('DEMO wins and a shared reason is written once', () => {
    const demo: DataSourceState = { source: 'demo', isMock: true, reason: 'মক মোড' };
    const out = combineDataSources([
      { label: 'A', state: demo },
      { label: 'B', state: demo },
      { label: 'C', state: live(5) },
    ]);
    expect(out.source).toBe('demo');
    expect(out.isMock).toBe(true);
    expect(out.ageMs).toBeUndefined();
    expect(out.reason.match(/মক মোড/g)).toHaveLength(1);
    expect(out.reason).toContain('A, B: মক মোড');
  });

  it('an empty list is UNKNOWN, not LIVE', () => {
    expect(combineDataSources([]).source).toBe('unknown');
  });
});
