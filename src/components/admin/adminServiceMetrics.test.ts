import { describe, expect, it } from 'vitest';
import { serviceResourceMetrics } from './adminServiceMetrics';

describe('serviceResourceMetrics', () => {
  it('formats zero and populated resource values', () => {
    expect(serviceResourceMetrics({ cpuPercent: 0, memoryMb: 256 })).toEqual([
      { label: 'CPU', value: '0%' },
      { label: 'Memory', value: '256 MB' },
    ]);
  });
  it('does not invent unavailable values', () => {
    expect(serviceResourceMetrics({})).toEqual([
      { label: 'CPU', value: '—' },
      { label: 'Memory', value: '—' },
    ]);
  });
});
