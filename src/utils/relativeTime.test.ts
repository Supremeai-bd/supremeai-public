import { describe, expect, it } from 'vitest';
import { formatRelativeTime } from './relativeTime';
import { formatRelativeTime as formatMissionRelativeTime } from '../components/admin/mission-control/missionControlHelpers';

const NOW = 1_700_000_000_000;

describe('formatRelativeTime (canonical, federation semantics by default)', () => {
  it('returns never for falsy timestamps', () => {
    expect(formatRelativeTime(null, NOW)).toBe('never');
    expect(formatRelativeTime(undefined, NOW)).toBe('never');
    expect(formatRelativeTime(0, NOW)).toBe('never');
  });

  it('uses a 1.5s just-now window and round-based tiers', () => {
    expect(formatRelativeTime(NOW - 1000, NOW)).toBe('just now');
    expect(formatRelativeTime(NOW - 1499, NOW)).toBe('just now');
    // Math.round(1.5) === 2 — পুরনো federation আচরণ হুবহু
    expect(formatRelativeTime(NOW - 1500, NOW)).toBe('2s ago');
    expect(formatRelativeTime(NOW - 12_000, NOW)).toBe('12s ago');
    expect(formatRelativeTime(NOW - 59_999, NOW)).toBe('60s ago');
    expect(formatRelativeTime(NOW - 60_000, NOW)).toBe('1m ago');
    expect(formatRelativeTime(NOW - 90_000, NOW)).toBe('2m ago');
    expect(formatRelativeTime(NOW - 120_000, NOW)).toBe('2m ago');
    expect(formatRelativeTime(NOW - 3_600_000, NOW)).toBe('1h ago');
    expect(formatRelativeTime(NOW - 5_400_000, NOW)).toBe('2h ago');
    expect(formatRelativeTime(NOW - 7_200_000, NOW)).toBe('2h ago');
    expect(formatRelativeTime(NOW - 86_400_000, NOW)).toBe('1d ago');
    expect(formatRelativeTime(NOW - 129_600_000, NOW)).toBe('2d ago');
  });

  it('clamps future timestamps to just now', () => {
    expect(formatRelativeTime(NOW + 5000, NOW)).toBe('just now');
  });
});

describe('mission-control semantics via helpers wrapper (floor + 15s just-now)', () => {
  it('returns never for falsy timestamps', () => {
    expect(formatMissionRelativeTime(null, NOW)).toBe('never');
  });

  it('uses a 15s just-now window and floor-based tiers', () => {
    expect(formatMissionRelativeTime(NOW - 5000, NOW)).toBe('just now');
    expect(formatMissionRelativeTime(NOW - 14_999, NOW)).toBe('just now');
    expect(formatMissionRelativeTime(NOW - 15_000, NOW)).toBe('15s ago');
    expect(formatMissionRelativeTime(NOW - 59_999, NOW)).toBe('59s ago');
    expect(formatMissionRelativeTime(NOW - 60_000, NOW)).toBe('1m ago');
    expect(formatMissionRelativeTime(NOW - 90_000, NOW)).toBe('1m ago');
    expect(formatMissionRelativeTime(NOW - 120_000, NOW)).toBe('2m ago');
    expect(formatMissionRelativeTime(NOW - 3_599_999, NOW)).toBe('59m ago');
    expect(formatMissionRelativeTime(NOW - 3_600_000, NOW)).toBe('1h ago');
    expect(formatMissionRelativeTime(NOW - 3 * 3_600_000, NOW)).toBe('3h ago');
    expect(formatMissionRelativeTime(NOW - 86_399_999, NOW)).toBe('23h ago');
    expect(formatMissionRelativeTime(NOW - 86_400_000, NOW)).toBe('1d ago');
    expect(formatMissionRelativeTime(NOW - 129_600_000, NOW)).toBe('1d ago');
  });
});
