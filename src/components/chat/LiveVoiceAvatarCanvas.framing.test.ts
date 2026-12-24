import { describe, expect, it } from 'vitest';
import {
  AVATAR_BASE_ASPECT,
  AVATAR_BASE_FOV_DEG,
  AVATAR_MAX_FOV_DEG,
  fovForAspect,
} from './LiveVoiceAvatarCanvas';

// মোবাইল JARVIS fix (2026-12-24): portrait aspect-এ মাথা crop হওয়ার regression guard.
// Desktop framing (aspect >= base) হুবহু আগের 34° থাকতে হবে; portrait-এ
// horizontal FOV constant রেখে vertical FOV বাড়ে, 62°-এর বেশি নয়।
describe('fovForAspect — portrait-safe avatar framing', () => {
  it('desktop aspect (>=0.7) তে base FOV অপরিবর্তিত', () => {
    expect(fovForAspect(0.7)).toBe(AVATAR_BASE_FOV_DEG);
    expect(fovForAspect(1.2)).toBe(AVATAR_BASE_FOV_DEG);
    expect(fovForAspect(16 / 9)).toBe(AVATAR_BASE_FOV_DEG);
  });

  it('portrait মোবাইল aspect-এ FOV বাড়ে (horizontal framing সংরক্ষিত)', () => {
    const mobile = fovForAspect(0.5);
    expect(mobile).toBeGreaterThan(AVATAR_BASE_FOV_DEG);
    expect(mobile).toBeLessThan(AVATAR_MAX_FOV_DEG);
    // narrower panel => wider vertical FOV (monotonic)
    expect(fovForAspect(0.35)).toBeGreaterThan(mobile);
  });

  it('extremely narrow aspect-এও 62° cap (fisheye নয়)', () => {
    expect(fovForAspect(0.2)).toBe(AVATAR_MAX_FOV_DEG);
    expect(fovForAspect(0.05)).toBeLessThanOrEqual(AVATAR_MAX_FOV_DEG);
  });

  it('boundary aspect 0.69 (portrait-সংলগ্ন) তে FOV base-এর চেয়ে বেশি কিন্তু 62°-এর নিচে', () => {
    // বাংলা মন্তব্য: base-এর একেবারে ঘেঁষে থাকা portrait aspect-এও smooth transition যাচাই।
    const near = fovForAspect(0.69);
    expect(near).toBeGreaterThan(AVATAR_BASE_FOV_DEG);
    expect(near).toBeLessThan(AVATAR_MAX_FOV_DEG);
  });

  it('invalid aspect-এ base fallback', () => {
    expect(fovForAspect(Number.NaN)).toBe(AVATAR_BASE_FOV_DEG);
    expect(fovForAspect(0)).toBe(AVATAR_BASE_FOV_DEG);
    expect(fovForAspect(-1)).toBe(AVATAR_BASE_FOV_DEG);
  });

  it('base aspect ধ্রুবক desktop প্যানেলের সাথে মেলে', () => {
    expect(AVATAR_BASE_ASPECT).toBe(0.7);
    expect(AVATAR_BASE_FOV_DEG).toBe(34);
  });
});
