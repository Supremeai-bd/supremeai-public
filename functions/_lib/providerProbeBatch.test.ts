import { describe, expect, it } from 'vitest';
import { mergeProbeRows } from '../../src/utils/mergeProbeRows';

describe('mergeProbeRows', () => {
  it('keeps an earlier verdict when a later batch reports untested', () => {
    const prev = [
      { id: 'a', status: 'healthy' },
      { id: 'b', status: 'untested' },
    ];
    const next = [
      { id: 'a', status: 'untested' },
      { id: 'b', status: 'unhealthy' },
    ];
    expect(mergeProbeRows(prev, next)).toEqual([
      { id: 'a', status: 'healthy' },
      { id: 'b', status: 'unhealthy' },
    ]);
    expect(mergeProbeRows(undefined, next)).toBe(next);
  });
});
