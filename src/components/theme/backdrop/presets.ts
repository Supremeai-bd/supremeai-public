import type { LiveThemeId } from '../../../data/themePresets';

// বাংলা মন্তব্য: theme-keyed mist model; canvas lifecycle থেকে স্বাধীন।
export interface MistPreset {
  yMin: number;
  yMax: number;
  speedScale: number;
  opacityLight: number;
  opacityDark: number;
  rgbLight: string;
  rgbDark: string;
  count: number;
}

export const MIST_PRESETS: Partial<Record<LiveThemeId, MistPreset>> = {
  'misty-fjords': {
    yMin: 0.28,
    yMax: 0.6,
    speedScale: 1.0,
    opacityLight: 0.52,
    opacityDark: 0.3,
    rgbLight: '245, 250, 255',
    rgbDark: '186, 230, 253',
    count: 14,
  },
  'alpine-dunes': {
    yMin: 0.42,
    yMax: 0.82,
    speedScale: 1.15,
    opacityLight: 0.44,
    opacityDark: 0.24,
    rgbLight: '255, 255, 255',
    rgbDark: '191, 219, 254',
    count: 12,
  },
  'emerald-highlands': {
    yMin: 0.34,
    yMax: 0.7,
    speedScale: 0.9,
    opacityLight: 0.5,
    opacityDark: 0.26,
    rgbLight: '240, 253, 248',
    rgbDark: '167, 243, 208',
    count: 14,
  },
  'amber-canyon': {
    yMin: 0.36,
    yMax: 0.72,
    speedScale: 0.95,
    opacityLight: 0.36,
    opacityDark: 0.22,
    rgbLight: '255, 244, 224',
    rgbDark: '251, 146, 60',
    count: 10,
  },
  'celestial-lake': {
    yMin: 0.5,
    yMax: 0.62,
    speedScale: 0.7,
    opacityLight: 0.3,
    opacityDark: 0.2,
    rgbLight: '224, 231, 255',
    rgbDark: '165, 180, 252',
    count: 8,
  },
  'sahara-sun': {
    yMin: 0.44,
    yMax: 0.62,
    speedScale: 1.2,
    opacityLight: 0.3,
    opacityDark: 0.18,
    rgbLight: '255, 237, 213',
    rgbDark: '251, 191, 36',
    count: 9,
  },
  'midnight-peaks': {
    yMin: 0.5,
    yMax: 0.8,
    speedScale: 0.85,
    opacityLight: 0.44,
    opacityDark: 0.34,
    rgbLight: '241, 245, 249',
    rgbDark: '165, 180, 252',
    count: 14,
  },
};
