import { describe, expect, it } from 'vitest';
import {
  getAutoRotateSlot,
  isThemeAutoRotate,
  THEME_ROTATION_ORDER,
  TIME_OF_DAY_SCHEDULE,
} from './themeAutoRotate';
import { LIVE_THEMES } from './themePresets';

describe('themeAutoRotate', () => {
  it('rotation order covers every live theme exactly once (new themes must be added)', () => {
    const ids = LIVE_THEMES.map((t) => t.id).sort();
    expect([...THEME_ROTATION_ORDER].sort()).toEqual(ids);
    expect(new Set(THEME_ROTATION_ORDER).size).toBe(THEME_ROTATION_ORDER.length);
  });

  it('never puts the same theme twice in a row, including the wrap-around', () => {
    for (let i = 0; i < THEME_ROTATION_ORDER.length; i++) {
      const next = THEME_ROTATION_ORDER[(i + 1) % THEME_ROTATION_ORDER.length];
      expect(next).not.toBe(THEME_ROTATION_ORDER[i]);
    }
  });

  it('validates persisted/remote values', () => {
    expect(isThemeAutoRotate('hourly')).toBe(true);
    expect(isThemeAutoRotate('time-of-day')).toBe(true);
    expect(isThemeAutoRotate('weekly')).toBe(false);
    expect(isThemeAutoRotate(undefined)).toBe(false);
  });

  it('off yields no slot', () => {
    expect(getAutoRotateSlot('off', new Date())).toBeNull();
  });

  it('time-of-day maps every local hour to a known theme, night themes at night', () => {
    const valid = new Set(LIVE_THEMES.map((t) => t.id));
    for (let hour = 0; hour < 24; hour++) {
      const slot = getAutoRotateSlot('time-of-day', new Date(2026, 11, 4, hour, 30));
      expect(slot && valid.has(slot.theme), `hour ${hour}`).toBe(true);
    }
    const at = (h: number, m = 0) => getAutoRotateSlot('time-of-day', new Date(2026, 11, 4, h, m))!;
    expect(at(0).theme).toBe('nebula');
    expect(at(20, 30).theme).toBe('celestial-lake');
    expect(at(17).theme).toBe('sahara-sun');
    expect(at(23, 59).theme).toBe('cyberpunk');
    // একই ঘণ্টা-ব্লকের ভেতরে key বদলায় না, ব্লক বদলালে বদলায়।
    expect(at(2).key).toBe(at(4, 59).key);
    expect(at(19, 59).key).not.toBe(at(20).key);
  });

  it('time-of-day schedule is sorted and includes every live theme (old and new)', () => {
    const hours = TIME_OF_DAY_SCHEDULE.map((e) => e.fromHour);
    expect(hours[0]).toBe(0);
    expect([...hours].sort((a, b) => a - b)).toEqual(hours);
    expect(new Set(hours).size).toBe(hours.length);
    const scheduled = TIME_OF_DAY_SCHEDULE.map((e) => e.theme).sort();
    expect(scheduled).toEqual(LIVE_THEMES.map((t) => t.id).sort());
  });

  it('15m / hourly slots change exactly on the boundary and step through the order', () => {
    const base = Date.UTC(2026, 11, 4, 10, 0, 0);
    const a = getAutoRotateSlot('15m', new Date(base))!;
    const b = getAutoRotateSlot('15m', new Date(base + 14 * 60_000 + 59_000))!;
    const c = getAutoRotateSlot('15m', new Date(base + 15 * 60_000))!;
    expect(b).toEqual(a);
    expect(c.key).not.toBe(a.key);
    const ia = THEME_ROTATION_ORDER.indexOf(a.theme);
    expect(c.theme).toBe(THEME_ROTATION_ORDER[(ia + 1) % THEME_ROTATION_ORDER.length]);

    const h1 = getAutoRotateSlot('hourly', new Date(base + 59 * 60_000))!;
    const h2 = getAutoRotateSlot('hourly', new Date(base + 60 * 60_000))!;
    expect(h1.key).not.toBe(h2.key);
  });

  it('daily changes at local midnight and is deterministic across calls (devices agree)', () => {
    const lateNight = getAutoRotateSlot('daily', new Date(2026, 11, 4, 23, 59))!;
    const morning = getAutoRotateSlot('daily', new Date(2026, 11, 4, 0, 1))!;
    const nextDay = getAutoRotateSlot('daily', new Date(2026, 11, 5, 0, 1))!;
    expect(lateNight).toEqual(morning);
    expect(nextDay.key).not.toBe(morning.key);
    expect(getAutoRotateSlot('daily', new Date(2026, 11, 5, 9, 0))).toEqual(nextDay);
  });
});
