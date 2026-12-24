/**
 * "Photo Pack" লাইভ থিম — Celestial Lake, Golden Sahara, Agent Orbit, Neural Core।
 *
 * বাংলা মন্তব্য: আগের ১১টা থিম `themePresets.ts`-এ হাতে লেখা টোকেন ব্লক; নতুন চারটা থিমে একই
 * কাঠামো আবার কপি করলে ফাইল ২৫০০+ লাইনে যেত আর jscpd anti-clone গেট ভাঙত। তাই এখানে প্রতিটা থিম
 * একটা ছোট প্যালেট (accent/সারফেস RGB/ইনক) থেকে factory দিয়ে পুরো টোকেন সেট বানায়। টাইপ-only
 * import রাখা হয়েছে, যাতে `themePresets.ts` ⇄ এই ফাইলের মধ্যে runtime cycle না হয়।
 */
import celestialLakeBg from '../assets/images/bg_celestial_lake.jpg';
import saharaSunBg from '../assets/images/bg_sahara_sun.jpg';
import agentOrbitBg from '../assets/images/bg_agent_orbit.jpg';
import neuralCoreBg from '../assets/images/bg_neural_core.jpg';
import type {
  LiveThemeDefinition,
  ResolvedColorScheme,
  ThemeAccentTokens,
  ThemeBackdropConfig,
  ThemeChatTokens,
  ThemeSurfaceTokens,
} from './themePresets';

export type PhotoPackThemeId = 'celestial-lake' | 'sahara-sun' | 'agent-orbit' | 'neural-core';

/** RGB triple হিসেবে লেখা — `rgba()` স্ট্রিং factory বানায়। */
type Rgb = readonly [number, number, number];

interface AccentSpec {
  accent: string;
  hover: string;
  secondary: string;
  contrast: string;
  rgb: Rgb;
}

interface InkSpec {
  primary: string;
  secondary: string;
  muted: string;
  shadow: string;
  codeText: string;
  codeBg: Rgb;
}

interface SchemePalette {
  accent: AccentSpec;
  /** গ্লাস সারফেসের বেস রং (sidebar/input সামান্য শেড-শিফট পায়)। */
  surface: Rgb;
  /** সারফেস গ্লাসের অপাসিটি — উজ্জ্বল/ব্যস্ত ছবিতে বেশি। */
  glassAlpha: number;
  ink: InkSpec;
}

interface PhotoPackSpec {
  definition: Omit<LiveThemeDefinition, 'tokens' | 'surfaces'>;
  light: SchemePalette;
  dark: SchemePalette;
  backdrop: Pick<ThemeBackdropConfig, 'aesthetic' | 'baseGradient' | 'radialOverlays' | 'vignette'>;
  /** [count, secondaryCount, glowIntensity] */
  particles: readonly [number, number, number];
  /** [canvasSpeed, gradientDurationSec, photoBreathScale, photoDriftPx] */
  motion: readonly [number, number, number, number];
}

const rgba = ([r, g, b]: Rgb, a: number) => `rgba(${r}, ${g}, ${b}, ${a.toFixed(2)})`;
const shift = ([r, g, b]: Rgb, d: number): Rgb => [
  Math.max(0, Math.min(255, r + d)),
  Math.max(0, Math.min(255, g + d)),
  Math.max(0, Math.min(255, b + d)),
];

const PACK_DARK_TEXT_SHADOW = '0 1px 10px rgba(0, 0, 0, 0.80), 0 1px 2px rgba(0, 0, 0, 0.88)';
const PACK_BRIGHT_PHOTO_TEXT_SHADOW =
  '0 1px 10px rgba(255, 255, 255, 0.92), 0 0 18px rgba(255, 255, 255, 0.80)';
const PACK_SOFT_TEXT_SHADOW = '0 1px 6px rgba(255, 255, 255, 0.55)';

const buildAccent = (a: AccentSpec, scheme: ResolvedColorScheme): ThemeAccentTokens => ({
  accent: a.accent,
  accentHover: a.hover,
  accentSoft: rgba(a.rgb, scheme === 'dark' ? 0.17 : 0.12),
  accentRing: rgba(a.rgb, scheme === 'dark' ? 0.44 : 0.36),
  accentContrast: a.contrast,
  accentGradient: `linear-gradient(135deg, ${a.accent} 0%, ${a.secondary} 100%)`,
  accentSecondary: a.secondary,
});

const buildSurfaces = (p: SchemePalette, scheme: ResolvedColorScheme): ThemeSurfaceTokens => {
  const dark = scheme === 'dark';
  const step = dark ? 4 : 5;
  return {
    surfaceGlass: rgba(p.surface, p.glassAlpha),
    surfaceStrong: rgba(shift(p.surface, step), 0.92),
    surfaceSidebar: rgba(shift(p.surface, -step), Math.min(0.9, p.glassAlpha + 0.02)),
    surfaceInput: rgba(shift(p.surface, step * 2), dark ? 0.84 : 0.86),
    surfaceBorder: rgba(p.accent.rgb, dark ? 0.24 : 0.34),
    // Dark scrim 0.72: agent-orbit/neural-core-এর মতো bright-center photo-তে
    // সাদা chat text যাতে photo-র উজ্জ্বল অংশেও পড়া যায় (0.60-এ center-এ ~3:1 ছিল)।
    scrimOverlay: rgba(shift(p.surface, dark ? -6 : -10), dark ? 0.72 : 0.5),
    cardShadow: `0 8px 30px -6px ${rgba(p.accent.rgb, dark ? 0.2 : 0.14)}`,
  };
};

const buildChat = (p: SchemePalette, scheme: ResolvedColorScheme): ThemeChatTokens => {
  const dark = scheme === 'dark';
  const tint = p.accent.rgb;
  return {
    textPrimary: p.ink.primary,
    textSecondary: p.ink.secondary,
    textMuted: p.ink.muted,
    textShadow: p.ink.shadow,
    userBg: rgba(tint, dark ? 0.055 : 0.05),
    userBorder: rgba(tint, dark ? 0.24 : 0.22),
    inlineCodeBg: rgba(p.ink.codeBg, dark ? 0.52 : 0.12),
    inlineCodeText: p.ink.codeText,
    blockquoteBg: rgba(tint, dark ? 0.11 : 0.09),
    tableHeaderBg: rgba(tint, dark ? 0.1 : 0.09),
    hoverBg: rgba(tint, dark ? 0.13 : 0.1),
  };
};

const buildAdminGlass = (p: SchemePalette, scheme: ResolvedColorScheme) => {
  const dark = scheme === 'dark';
  return {
    card: rgba(dark ? p.surface : shift(p.surface, 3), dark ? 0.24 : 0.2),
    subtle: rgba(shift(p.surface, dark ? 6 : -6), dark ? 0.16 : 0.12),
    header: rgba(shift(p.surface, dark ? -3 : 1), dark ? 0.22 : 0.18),
    border: rgba(p.accent.rgb, dark ? 0.26 : 0.24),
  };
};

const buildBackdrop = (spec: PhotoPackSpec): ThemeBackdropConfig => ({
  ...spec.backdrop,
  noiseOverlay: {
    enabled: true,
    opacityLight: 0.04,
    opacityDark: 0.055,
    blendMode: 'overlay',
    baseFrequency: 0.82,
  },
  particleDensity: {
    count: spec.particles[0],
    secondaryCount: spec.particles[1],
    glowIntensity: spec.particles[2],
  },
  animationSpeed: {
    canvasSpeed: spec.motion[0],
    gradientDurationSec: spec.motion[1],
    gridDurationSec: 8,
    photoBreathScale: spec.motion[2],
    photoDriftPx: spec.motion[3],
  },
});

/** রাতের/ডার্ক ছবির থিমে light scheme কার্যত অপ্রাপ্য (recommendedScheme: 'dark'), তবু টাইপ ও টেস্টের জন্য গাঢ় ইনক। */
const NIGHT_LIGHT_INK = (codeText: string, codeBg: Rgb): InkSpec => ({
  primary: '#111827',
  secondary: '#273244',
  muted: '#475569',
  shadow: PACK_SOFT_TEXT_SHADOW,
  codeText,
  codeBg,
});

const PHOTO_PACK_SPECS: Record<PhotoPackThemeId, PhotoPackSpec> = {
  'celestial-lake': {
    definition: {
      id: 'celestial-lake',
      name: 'Celestial Lake',
      subtitle: 'Milky Way & crescent moon mirrored on a still alpine lake',
      previewImage: celestialLakeBg,
      isNocturnalPhoto: true,
      recommendedScheme: 'dark',
      schemeBadge: 'Best in Dark / Night',
      animationLabel: 'Twinkling Galaxy, Meteors & Moonlit Ripples',
      lightPreviewGradient: 'linear-gradient(165deg, #c7d2fe 0%, #94a3b8 50%, #1e293b 100%)',
      darkPreviewGradient: 'linear-gradient(165deg, #050a1c 0%, #111a3a 50%, #24123a 100%)',
      accentHex: '#6366f1',
    },
    light: {
      accent: {
        accent: '#3730a3',
        hover: '#312e81',
        secondary: '#b45309',
        contrast: '#ffffff',
        rgb: [55, 48, 163],
      },
      surface: [234, 238, 250],
      glassAlpha: 0.8,
      ink: NIGHT_LIGHT_INK('#3730a3', [55, 48, 163]),
    },
    dark: {
      accent: {
        accent: '#a5b4fc',
        hover: '#818cf8',
        secondary: '#fbbf24',
        contrast: '#0c1030',
        rgb: [165, 180, 252],
      },
      surface: [8, 12, 30],
      glassAlpha: 0.76,
      ink: {
        primary: '#f8f6f0',
        secondary: '#dedbd2',
        muted: '#b5b2a8',
        shadow: PACK_DARK_TEXT_SHADOW,
        codeText: '#c7d2fe',
        codeBg: [12, 16, 40],
      },
    },
    backdrop: {
      aesthetic: 'celestial-mirror-lake',
      baseGradient: {
        light: 'linear-gradient(170deg, #c7d2fe 0%, #94a3b8 50%, #1e293b 100%)',
        dark: 'linear-gradient(170deg, #050a1c 0%, #111a3a 50%, #0b1024 100%)',
      },
      radialOverlays: {
        light: [
          'radial-gradient(ellipse 60% 40% at 80% 18%, rgba(254, 243, 199, 0.30) 0%, transparent 70%)',
        ],
        dark: [
          'radial-gradient(ellipse 55% 38% at 82% 20%, rgba(251, 191, 36, 0.10) 0%, transparent 70%)',
          'radial-gradient(ellipse 70% 45% at 45% 26%, rgba(167, 139, 250, 0.12) 0%, transparent 74%)',
        ],
      },
      vignette: {
        light:
          'radial-gradient(ellipse 92% 86% at 50% 50%, transparent 56%, rgba(30, 41, 59, 0.22) 100%)',
        dark: 'radial-gradient(ellipse 92% 86% at 50% 50%, transparent 48%, rgba(2, 4, 14, 0.62) 100%)',
      },
    },
    particles: [70, 10, 0.9],
    motion: [1, 18, 1.05, 12],
  },
  'sahara-sun': {
    definition: {
      id: 'sahara-sun',
      name: 'Golden Sahara',
      subtitle: 'Wind-sculpted dunes under a giant setting sun',
      previewImage: saharaSunBg,
      // বাংলা: ডার্ক ফিল্টারে সোনালি সূর্যাস্ত কাদাটে দেখায় — তাই এটা লাইট-সেরা থিম।
      recommendedScheme: 'light',
      schemeBadge: 'Best in Light / Golden Hour',
      animationLabel: 'Drifting Sand, Sandstorm & Heat Shimmer',
      lightPreviewGradient: 'linear-gradient(165deg, #fde68a 0%, #fbbf24 48%, #b45309 100%)',
      darkPreviewGradient: 'linear-gradient(165deg, #1c1206 0%, #3b2208 52%, #1a1009 100%)',
      accentHex: '#d97706',
    },
    light: {
      accent: {
        accent: '#b45309',
        hover: '#92400e',
        secondary: '#c2410c',
        contrast: '#ffffff',
        rgb: [180, 83, 9],
      },
      surface: [255, 246, 232],
      glassAlpha: 0.8,
      ink: {
        primary: '#111827',
        secondary: '#263142',
        muted: '#465467',
        shadow: PACK_BRIGHT_PHOTO_TEXT_SHADOW,
        codeText: '#92400e',
        codeBg: [180, 83, 9],
      },
    },
    dark: {
      accent: {
        accent: '#fbbf24',
        hover: '#f59e0b',
        secondary: '#fb923c',
        contrast: '#2a1503',
        rgb: [251, 191, 36],
      },
      surface: [30, 19, 9],
      glassAlpha: 0.76,
      ink: {
        primary: '#f2f6fb',
        secondary: '#d4dde8',
        muted: '#a6b4c6',
        shadow: PACK_DARK_TEXT_SHADOW,
        codeText: '#fcd34d',
        codeBg: [40, 24, 10],
      },
    },
    backdrop: {
      aesthetic: 'golden-sahara-dusk',
      baseGradient: {
        light: 'linear-gradient(170deg, #fde68a 0%, #fbbf24 48%, #b45309 100%)',
        dark: 'linear-gradient(170deg, #1c1206 0%, #3b2208 52%, #1a1009 100%)',
      },
      radialOverlays: {
        light: [
          'radial-gradient(ellipse 50% 40% at 50% 34%, rgba(255, 251, 235, 0.36) 0%, transparent 70%)',
        ],
        dark: [
          'radial-gradient(ellipse 50% 40% at 50% 34%, rgba(251, 191, 36, 0.16) 0%, transparent 72%)',
          'radial-gradient(ellipse 80% 40% at 50% 88%, rgba(180, 83, 9, 0.18) 0%, transparent 74%)',
        ],
      },
      vignette: {
        light:
          'radial-gradient(ellipse 92% 86% at 50% 50%, transparent 56%, rgba(146, 64, 14, 0.20) 100%)',
        dark: 'radial-gradient(ellipse 92% 86% at 50% 50%, transparent 46%, rgba(16, 8, 2, 0.62) 100%)',
      },
    },
    particles: [90, 9, 0.8],
    motion: [1.05, 16, 1.06, 16],
  },
  'agent-orbit': {
    definition: {
      id: 'agent-orbit',
      name: 'Agent Orbit',
      subtitle: 'AI agent network on glowing holographic platforms',
      previewImage: agentOrbitBg,
      isNocturnalPhoto: true,
      recommendedScheme: 'dark',
      schemeBadge: 'Best in Dark / Holo',
      animationLabel: 'Data Packets, Holo Rings & Network Bokeh',
      lightPreviewGradient: 'linear-gradient(165deg, #bae6fd 0%, #93c5fd 50%, #1e3a8a 100%)',
      darkPreviewGradient: 'linear-gradient(165deg, #030817 0%, #0a1a3a 52%, #160f33 100%)',
      accentHex: '#0ea5e9',
    },
    light: {
      accent: {
        accent: '#0369a1',
        hover: '#075985',
        secondary: '#6d28d9',
        contrast: '#ffffff',
        rgb: [3, 105, 161],
      },
      surface: [232, 242, 252],
      glassAlpha: 0.8,
      ink: NIGHT_LIGHT_INK('#0369a1', [3, 105, 161]),
    },
    dark: {
      accent: {
        accent: '#38bdf8',
        hover: '#0ea5e9',
        secondary: '#c084fc',
        contrast: '#03182a',
        rgb: [56, 189, 248],
      },
      surface: [6, 12, 30],
      glassAlpha: 0.78,
      ink: {
        primary: '#f7f6f1',
        secondary: '#dddad2',
        muted: '#b4b1a8',
        shadow: PACK_DARK_TEXT_SHADOW,
        codeText: '#7dd3fc',
        codeBg: [8, 18, 42],
      },
    },
    backdrop: {
      aesthetic: 'holographic-agent-network',
      baseGradient: {
        light: 'linear-gradient(160deg, #bae6fd 0%, #93c5fd 50%, #1e3a8a 100%)',
        dark: 'linear-gradient(160deg, #030817 0%, #0a1a3a 52%, #160f33 100%)',
      },
      radialOverlays: {
        light: [
          'radial-gradient(ellipse 60% 40% at 50% 68%, rgba(56, 189, 248, 0.20) 0%, transparent 70%)',
        ],
        dark: [
          'radial-gradient(ellipse 60% 40% at 50% 68%, rgba(34, 211, 238, 0.14) 0%, transparent 72%)',
          'radial-gradient(ellipse 50% 40% at 85% 20%, rgba(192, 132, 252, 0.10) 0%, transparent 70%)',
        ],
      },
      vignette: {
        light:
          'radial-gradient(ellipse 92% 86% at 50% 50%, transparent 56%, rgba(30, 58, 138, 0.22) 100%)',
        dark: 'radial-gradient(ellipse 92% 86% at 50% 50%, transparent 46%, rgba(1, 4, 14, 0.64) 100%)',
      },
    },
    particles: [48, 6, 0.95],
    motion: [1, 14, 1.04, 10],
  },
  'neural-core': {
    definition: {
      id: 'neural-core',
      name: 'Neural Core',
      subtitle: 'Holographic circuit brain humming in a data-center hall',
      previewImage: neuralCoreBg,
      isNocturnalPhoto: true,
      recommendedScheme: 'dark',
      schemeBadge: 'Best in Dark / Lab',
      animationLabel: 'Synapse Fire, Data Stream & Scan Pulse',
      lightPreviewGradient: 'linear-gradient(165deg, #a5f3fc 0%, #67e8f9 46%, #155e75 100%)',
      darkPreviewGradient: 'linear-gradient(165deg, #020c14 0%, #062433 52%, #0a1622 100%)',
      accentHex: '#06b6d4',
    },
    light: {
      accent: {
        accent: '#0e7490',
        hover: '#155e75',
        secondary: '#c2410c',
        contrast: '#ffffff',
        rgb: [14, 116, 144],
      },
      surface: [230, 246, 250],
      glassAlpha: 0.8,
      ink: NIGHT_LIGHT_INK('#0e7490', [14, 116, 144]),
    },
    dark: {
      accent: {
        accent: '#22d3ee',
        hover: '#06b6d4',
        secondary: '#fb923c',
        contrast: '#021a22',
        rgb: [34, 211, 238],
      },
      surface: [4, 16, 24],
      glassAlpha: 0.78,
      ink: {
        primary: '#f7f5f6',
        secondary: '#dcd9dc',
        muted: '#b2aeb5',
        shadow: PACK_DARK_TEXT_SHADOW,
        codeText: '#67e8f9',
        codeBg: [4, 22, 32],
      },
    },
    backdrop: {
      aesthetic: 'neural-core-datacenter',
      baseGradient: {
        light: 'linear-gradient(175deg, #a5f3fc 0%, #67e8f9 46%, #155e75 100%)',
        dark: 'linear-gradient(175deg, #020c14 0%, #062433 52%, #0a1622 100%)',
      },
      radialOverlays: {
        light: [
          'radial-gradient(ellipse 45% 40% at 50% 34%, rgba(103, 232, 249, 0.24) 0%, transparent 70%)',
        ],
        dark: [
          'radial-gradient(ellipse 45% 40% at 50% 34%, rgba(34, 211, 238, 0.14) 0%, transparent 72%)',
          'radial-gradient(ellipse 70% 30% at 50% 92%, rgba(251, 146, 60, 0.06) 0%, transparent 74%)',
        ],
      },
      vignette: {
        light:
          'radial-gradient(ellipse 92% 86% at 50% 50%, transparent 56%, rgba(21, 94, 117, 0.22) 100%)',
        dark: 'radial-gradient(ellipse 92% 86% at 50% 50%, transparent 44%, rgba(1, 6, 10, 0.66) 100%)',
      },
    },
    particles: [56, 6, 0.95],
    motion: [1, 15, 1.04, 9],
  },
};

const PACK_IDS = Object.keys(PHOTO_PACK_SPECS) as PhotoPackThemeId[];

const mapPack = <T>(fn: (spec: PhotoPackSpec) => T): Record<PhotoPackThemeId, T> =>
  Object.fromEntries(PACK_IDS.map((id) => [id, fn(PHOTO_PACK_SPECS[id])])) as Record<
    PhotoPackThemeId,
    T
  >;

export const PHOTO_PACK_THEMES: Record<PhotoPackThemeId, LiveThemeDefinition> = mapPack((spec) => ({
  ...spec.definition,
  tokens: {
    light: buildAccent(spec.light.accent, 'light'),
    dark: buildAccent(spec.dark.accent, 'dark'),
  },
  surfaces: { light: buildSurfaces(spec.light, 'light'), dark: buildSurfaces(spec.dark, 'dark') },
}));

export const PHOTO_PACK_BACKDROPS: Record<PhotoPackThemeId, ThemeBackdropConfig> =
  mapPack(buildBackdrop);

export const PHOTO_PACK_CHAT_TOKENS: Record<
  PhotoPackThemeId,
  { light: ThemeChatTokens; dark: ThemeChatTokens }
> = mapPack((spec) => ({
  light: buildChat(spec.light, 'light'),
  dark: buildChat(spec.dark, 'dark'),
}));

export const PHOTO_PACK_ADMIN_GLASS = mapPack((spec) => ({
  light: buildAdminGlass(spec.light, 'light'),
  dark: buildAdminGlass(spec.dark, 'dark'),
}));

/**
 * বাংলা মন্তব্য: উজ্জ্বল কেন্দ্র (মস্তিষ্ক/রোবট প্ল্যাটফর্ম/সূর্য) থাকা ছবিতে admin glass-এর
 * readability floor — midnight-peaks/amber-canyon-এর মাপা মানের কাছাকাছি, একটু রক্ষণশীল।
 */
export const PHOTO_PACK_READABILITY_FLOOR: Record<
  PhotoPackThemeId,
  Partial<Record<ResolvedColorScheme, number>>
> = {
  'celestial-lake': { light: 0.62, dark: 0.56 },
  'sahara-sun': { light: 0.72, dark: 0.58 },
  'agent-orbit': { light: 0.62, dark: 0.6 },
  'neural-core': { light: 0.62, dark: 0.62 },
};
