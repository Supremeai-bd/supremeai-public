import { safeStorage } from '../../utils/safeStorage';
import { buildSmartIdeaVideoSpec } from './smartIdeaPresets';
export { buildSmartIdeaVideoSpec } from './smartIdeaPresets';

// বাংলা মন্তব্য: হাইব্রিড ৩ডি + কাস্টম মিডিয়া/ব্যবসায়িক প্রমোশনাল ভিডিও তৈরির সম্পূর্ণ স্কিমা, স্টোরিবোর্ড হেল্পার এবং প্রম্পট/কোড পার্সার।

export type VideoAspectRatio = '9:16' | '16:9' | '1:1';

export type VideoSceneVisualMode =
  | 'fragmented-convergence'
  | 'neural-genesis'
  | 'ecosystem-benefits'
  | 'modular-future'
  | 'global-finale'
  | 'product-showcase'
  | 'promo-offer'
  | 'educational-explainer'
  | 'testimonial-quote'
  | 'media-backdrop';

export type VideoVoicePreset =
  | 'bn-female-nabanita'
  | 'bn-male-pradeep'
  | 'bn-in-tanishaa'
  | 'bn-in-bashkar'
  | 'en-female-ava'
  | 'en-male-andrew';

export type VideoMusicMood = 'cinematic' | 'corporate' | 'calm' | 'upbeat' | 'none';

export type VideoSubtitleMode = 'karaoke-bn' | 'bn' | 'bilingual' | 'off';

export type VideoExportQuality = '720p' | '1080p';

export type VideoExportFormat = 'mp4' | 'webm';

export type KenBurnsDirection = 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right';

export interface VideoSceneSpec {
  id: string;
  title: string;
  startSec: number;
  endSec: number;
  visualMode: VideoSceneVisualMode;
  headline: string;
  subHeadline?: string;
  keywords?: string[];
  qualifier?: string;
  ctaPrimary?: string;
  ctaSecondary?: string;
  badgeText?: string;
  priceBadge?: string;
  mediaDataUrl?: string;
  mediaFit?: 'cover' | 'contain';
  kenBurns?: KenBurnsDirection;
  voiceoverBn: string;
  accentHex: string;
  secondaryHex: string;
  showBrandEmblem?: boolean;
}

export interface VideoProjectSpec {
  brandName: string;
  brandLogoDataUrl?: string;
  campaignTitle: string;
  sloganPrimary: string;
  sloganSecondary: string;
  aspectRatio: VideoAspectRatio;
  fps: number;
  totalDurationSec: number;
  voicePreset?: VideoVoicePreset;
  voiceSpeed?: number;
  musicMood?: VideoMusicMood;
  customAudioDataUrl?: string;
  customAudioName?: string;
  subtitleMode?: VideoSubtitleMode;
  autoFitVoiceDuration?: boolean;
  scenes: VideoSceneSpec[];
}

export interface VoicePresetMetadata {
  id: VideoVoicePreset;
  label: string;
  voiceName: string;
  gender: 'female' | 'male';
  language: 'bn-BD' | 'bn-IN' | 'en-US';
  accent: 'standard' | 'indian';
  pitch: 'low' | 'normal' | 'high';
}

export const VOICE_PRESET_CATALOG: Record<VideoVoicePreset, VoicePresetMetadata> = {
  'bn-female-nabanita': {
    id: 'bn-female-nabanita',
    label: 'নবনীতা — বাংলাদেশী নারী কণ্ঠ (Nabanita)',
    voiceName: 'bn-BD-NabanitaNeural',
    gender: 'female',
    language: 'bn-BD',
    accent: 'standard',
    pitch: 'normal',
  },
  'bn-male-pradeep': {
    id: 'bn-male-pradeep',
    label: 'প্রদীপ — বাংলাদেশী পুরুষ কণ্ঠ (Pradeep)',
    voiceName: 'bn-BD-PradeepNeural',
    gender: 'male',
    language: 'bn-BD',
    accent: 'standard',
    pitch: 'normal',
  },
  'bn-in-tanishaa': {
    id: 'bn-in-tanishaa',
    label: 'তানিশা — ভারতীয় বাংলা নারী কণ্ঠ (Tanishaa)',
    voiceName: 'bn-IN-TanishaaNeural',
    gender: 'female',
    language: 'bn-IN',
    accent: 'indian',
    pitch: 'normal',
  },
  'bn-in-bashkar': {
    id: 'bn-in-bashkar',
    label: 'ভাস্কর — ভারতীয় বাংলা পুরুষ কণ্ঠ (Bashkar)',
    voiceName: 'bn-IN-BashkarNeural',
    gender: 'male',
    language: 'bn-IN',
    accent: 'indian',
    pitch: 'low',
  },
  'en-female-ava': {
    id: 'en-female-ava',
    label: 'Ava — English Studio Female',
    voiceName: 'en-US-AvaNeural',
    gender: 'female',
    language: 'en-US',
    accent: 'standard',
    pitch: 'normal',
  },
  'en-male-andrew': {
    id: 'en-male-andrew',
    label: 'Andrew — English Studio Male',
    voiceName: 'en-US-AndrewNeural',
    gender: 'male',
    language: 'en-US',
    accent: 'standard',
    pitch: 'normal',
  },
};

export interface VideoThemePalette {
  id: string;
  label: string;
  accentHex: string;
  secondaryHex: string;
}

export const VIDEO_THEME_PALETTES: VideoThemePalette[] = [
  { id: 'cyber-cyan', label: 'Cyber Cyan', accentHex: '#38bdf8', secondaryHex: '#818cf8' },
  { id: 'emerald-growth', label: 'Emerald Growth', accentHex: '#10b981', secondaryHex: '#06b6d4' },
  { id: 'royal-gold', label: 'Royal Gold', accentHex: '#f59e0b', secondaryHex: '#fb7185' },
  { id: 'crimson-promo', label: 'Promo Coral', accentHex: '#f43f5e', secondaryHex: '#f97316' },
  { id: 'violet-luxe', label: 'Violet Luxe', accentHex: '#a78bfa', secondaryHex: '#ec4899' },
];

export const DEFAULT_SORA_PROMPT_TEXT = `# Sora AI Video Generation Prompt — SupremeAI

Create a premium, cinematic, emotionally engaging social media promotional video for SupremeAI — The Next Evolution of Personal AI Intelligence.

## Scene 1 — The Hook (0–6 seconds)
On-screen text:
"WHAT IF AI COULD EVOLVE?"
Bengali Voiceover:
"AI প্রতিদিন বদলাচ্ছে। কিন্তু AI ব্যবহারের অভিজ্ঞতা কেন সীমাবদ্ধ থাকবে?"

## Scene 2 — Introducing SupremeAI (6–14 seconds)
On-screen text:
"INTRODUCING SUPREMEAI"
Bengali Voiceover:
"পরিচিত হও SupremeAI-এর সঙ্গে। একটি নতুন প্রজন্মের AI ইকোসিস্টেমের স্বপ্ন।"

## Scene 3 — User Benefits (14–27 seconds)
On-screen keywords:
"ONE INTELLIGENT ECOSYSTEM"
"COLLABORATIVE AI AGENTS"
"CONTINUOUS LEARNING"
"CONNECTED INTELLIGENCE"
"SIMPLE USER EXPERIENCE"
Bengali Voiceover:
"একাধিক AI সক্ষমতার সমন্বয়, একসঙ্গে কাজ করা ইন্টেলিজেন্ট এজেন্ট, নিজের জ্ঞান ও মেমোরি ব্যবস্থাপনা—সবকিছুর লক্ষ্য একটাই: AI-কে আরও কার্যকর, সহজ এবং মানুষের প্রয়োজন অনুযায়ী তৈরি করা।"

## Scene 4 — The Future Vision (27–42 seconds)
On-screen text:
"MODEL INDEPENDENCE"
"SELF-EVOLVING INTELLIGENCE"
"DYNAMIC AI ECOSYSTEM"
"THE FUTURE IS MODULAR"
Bengali Voiceover:
"আমাদের ভবিষ্যৎ পরিকল্পনা আরও বড়—মডেল নির্ভরতা কমানো, স্মার্ট এজেন্টের সহযোগিতা, ডাইনামিক লার্নিং এবং এমন একটি ইকোসিস্টেম গড়ে তোলা, যা সময়ের সঙ্গে আরও উন্নত হতে পারবে।"

## Scene 5 — Emotional Brand Finale (42–55 seconds)
On-screen text:
"SUPREMEAI"
"BEYOND AI LIMITATIONS."
"INTELLIGENCE THAT EVOLVES."
Final CTA:
"DISCOVER THE FUTURE WITH SUPREMEAI"
"FOLLOW OUR JOURNEY"
Bengali Voiceover:
"আমরা শুধু আরেকটি AI টুল তৈরি করতে চাই না। আমরা গড়তে চাই এমন একটি ইন্টেলিজেন্ট ইকোসিস্টেম, যেখানে প্রযুক্তির সীমা নয়, সম্ভাবনাই হবে মূল বিষয়।"`;

export const SUPREMEAI_CAMPAIGN_SPEC: VideoProjectSpec = {
  brandName: 'SUPREMEAI',
  campaignTitle: 'SupremeAI — The Next Evolution of Personal AI Intelligence',
  sloganPrimary: 'BEYOND AI LIMITATIONS.',
  sloganSecondary: 'INTELLIGENCE THAT EVOLVES.',
  aspectRatio: '9:16',
  fps: 30,
  totalDurationSec: 55,
  voicePreset: 'bn-female-nabanita',
  voiceSpeed: 1.0,
  musicMood: 'cinematic',
  subtitleMode: 'karaoke-bn',
  autoFitVoiceDuration: true,
  scenes: [
    {
      id: 'scene-1',
      title: '01. The Hook',
      startSec: 0,
      endSec: 6,
      visualMode: 'fragmented-convergence',
      headline: 'WHAT IF AI COULD EVOLVE?',
      voiceoverBn: 'AI প্রতিদিন বদলাচ্ছে। কিন্তু AI ব্যবহারের অভিজ্ঞতা কেন সীমাবদ্ধ থাকবে?',
      accentHex: '#38bdf8',
      secondaryHex: '#6366f1',
      showBrandEmblem: false,
    },
    {
      id: 'scene-2',
      title: '02. Introducing SupremeAI',
      startSec: 6,
      endSec: 14,
      visualMode: 'neural-genesis',
      headline: 'INTRODUCING SUPREMEAI',
      subHeadline: 'A NEXT-GENERATION AI ECOSYSTEM',
      voiceoverBn: 'পরিচিত হও SupremeAI-এর সঙ্গে। একটি নতুন প্রজন্মের AI ইকোসিস্টেমের স্বপ্ন।',
      accentHex: '#22d3ee',
      secondaryHex: '#3b82f6',
      showBrandEmblem: true,
    },
    {
      id: 'scene-3',
      title: '03. User Benefits',
      startSec: 14,
      endSec: 27,
      visualMode: 'ecosystem-benefits',
      headline: 'ONE INTELLIGENT ECOSYSTEM',
      keywords: [
        'ONE INTELLIGENT ECOSYSTEM',
        'COLLABORATIVE AI AGENTS',
        'CONTINUOUS LEARNING',
        'CONNECTED INTELLIGENCE',
        'SIMPLE USER EXPERIENCE',
      ],
      voiceoverBn:
        'একাধিক AI সক্ষমতার সমন্বয়, একসঙ্গে কাজ করা ইন্টেলিজেন্ট এজেন্ট, নিজের জ্ঞান ও মেমোরি ব্যবস্থাপনা—সবকিছুর লক্ষ্য একটাই: AI-কে আরও কার্যকর, সহজ এবং মানুষের প্রয়োজন অনুযায়ী তৈরি করা।',
      accentHex: '#38bdf8',
      secondaryHex: '#818cf8',
      showBrandEmblem: false,
    },
    {
      id: 'scene-4',
      title: '04. The Future Vision',
      startSec: 27,
      endSec: 42,
      visualMode: 'modular-future',
      headline: 'THE FUTURE IS MODULAR',
      qualifier: 'FUTURE VISION · DEVELOPMENT ROADMAP',
      keywords: [
        'MODEL INDEPENDENCE',
        'SELF-EVOLVING INTELLIGENCE',
        'DYNAMIC AI ECOSYSTEM',
        'THE FUTURE IS MODULAR',
      ],
      voiceoverBn:
        'আমাদের ভবিষ্যৎ পরিকল্পনা আরও বড়—মডেল নির্ভরতা কমানো, স্মার্ট এজেন্টের সহযোগিতা, ডাইনামিক লার্নিং এবং এমন একটি ইকোসিস্টেম গড়ে তোলা, যা সময়ের সঙ্গে আরও উন্নত হতে পারবে।',
      accentHex: '#60a5fa',
      secondaryHex: '#8b5cf6',
      showBrandEmblem: false,
    },
    {
      id: 'scene-5',
      title: '05. Emotional Brand Finale',
      startSec: 42,
      endSec: 55,
      visualMode: 'global-finale',
      headline: 'SUPREMEAI',
      subHeadline: 'BEYOND AI LIMITATIONS. INTELLIGENCE THAT EVOLVES.',
      ctaPrimary: 'DISCOVER THE FUTURE WITH SUPREMEAI',
      ctaSecondary: 'FOLLOW OUR JOURNEY',
      voiceoverBn:
        'আমরা শুধু আরেকটি AI টুল তৈরি করতে চাই না। আমরা গড়তে চাই এমন একটি ইন্টেলিজেন্ট ইকোসিস্টেম, যেখানে প্রযুক্তির সীমা নয়, সম্ভাবনাই হবে মূল বিষয়।',
      accentHex: '#38bdf8',
      secondaryHex: '#a78bfa',
      showBrandEmblem: true,
    },
  ],
};

export const VISUAL_MODE_LABELS: Record<VideoSceneVisualMode, string> = {
  'product-showcase': 'Product / E-Commerce Showcase Card',
  'promo-offer': 'Special Offer / Discount Banner',
  'educational-explainer': 'Educational / Step-by-Step Explainer',
  'testimonial-quote': 'Customer Review / Quote Spotlight',
  'media-backdrop': 'Full Custom Photo Backdrop (Ken Burns)',
  'fragmented-convergence': '3D Fragmented Streams → Convergence',
  'neural-genesis': '3D Neural Genesis & Brand Emblem',
  'ecosystem-benefits': '3D Collaborative Agents & Lattice',
  'modular-future': '3D Modular Intelligence Architecture',
  'global-finale': '3D Planetary Network & Finale',
};

export const MUSIC_MOOD_LABELS: Record<VideoMusicMood, string> = {
  cinematic: 'Cinematic Sci-Fi',
  corporate: 'Modern Corporate',
  calm: 'Ambient Calm',
  upbeat: 'Upbeat Energetic',
  none: 'No Background Music',
};

export const SUBTITLE_MODE_LABELS: Record<VideoSubtitleMode, string> = {
  'karaoke-bn': 'Karaoke বাংলা (Word Highlight)',
  bn: 'বাংলা সাবটাইটেল (Standard)',
  bilingual: 'Bilingual (বাংলা + Headline)',
  off: 'Subtitles Off',
};

export function getVideoDimensions(
  aspectRatio: VideoAspectRatio,
  quality: 'preview' | 'hd' | VideoExportQuality = 'preview'
): { width: number; height: number } {
  const isFullHd = quality === 'hd' || quality === '1080p';
  if (aspectRatio === '16:9') {
    return isFullHd ? { width: 1920, height: 1080 } : { width: 1280, height: 720 };
  }
  if (aspectRatio === '1:1') {
    return isFullHd ? { width: 1080, height: 1080 } : { width: 720, height: 720 };
  }
  return isFullHd ? { width: 1080, height: 1920 } : { width: 720, height: 1280 };
}

export function getActiveSceneAtTime(
  spec: VideoProjectSpec,
  timeSec: number
): { scene: VideoSceneSpec; index: number; localTime: number; progress: number } {
  const clamped = Math.max(0, Math.min(spec.totalDurationSec, timeSec));
  for (let i = 0; i < spec.scenes.length; i += 1) {
    const s = spec.scenes[i];
    if (clamped >= s.startSec && (clamped < s.endSec || i === spec.scenes.length - 1)) {
      const duration = Math.max(0.1, s.endSec - s.startSec);
      const localTime = Math.max(0, clamped - s.startSec);
      return {
        scene: s,
        index: i,
        localTime,
        progress: Math.min(1, localTime / duration),
      };
    }
  }
  const fallback = spec.scenes[0] || SUPREMEAI_CAMPAIGN_SPEC.scenes[0];
  return { scene: fallback, index: 0, localTime: 0, progress: 0 };
}

export function resolveVoicePreset(candidate?: string): VideoVoicePreset {
  if (!candidate) return 'bn-female-nabanita';
  if (candidate in VOICE_PRESET_CATALOG) return candidate as VideoVoicePreset;
  if (candidate === 'bn-male') return 'bn-male-pradeep';
  if (candidate === 'bn-female') return 'bn-female-nabanita';
  return 'bn-female-nabanita';
}

export function normalizeVideoSpec(spec: VideoProjectSpec): VideoProjectSpec {
  const scenes = spec.scenes.length > 0 ? spec.scenes : SUPREMEAI_CAMPAIGN_SPEC.scenes;
  let cursor = 0;
  const normalizedScenes = scenes.map((scene, idx) => {
    const duration = Math.max(
      2,
      Number.isFinite(scene.endSec - scene.startSec) ? scene.endSec - scene.startSec : 8
    );
    const startSec = idx === 0 ? 0 : cursor;
    const endSec = Number((startSec + duration).toFixed(2));
    cursor = endSec;
    return {
      ...scene,
      id: scene.id || `scene-${idx + 1}`,
      startSec,
      endSec,
    };
  });
  return {
    ...spec,
    fps: Math.max(24, Math.min(60, Math.round(spec.fps || 30))),
    totalDurationSec: Math.max(2, Number(cursor.toFixed(2))),
    voicePreset: resolveVoicePreset(spec.voicePreset),
    voiceSpeed:
      typeof spec.voiceSpeed === 'number' && Number.isFinite(spec.voiceSpeed)
        ? Math.max(0.75, Math.min(1.35, Number(spec.voiceSpeed.toFixed(2))))
        : 1.0,
    musicMood: spec.musicMood && spec.musicMood in MUSIC_MOOD_LABELS ? spec.musicMood : 'cinematic',
    subtitleMode:
      spec.subtitleMode && spec.subtitleMode in SUBTITLE_MODE_LABELS
        ? spec.subtitleMode
        : 'karaoke-bn',
    autoFitVoiceDuration:
      typeof spec.autoFitVoiceDuration === 'boolean' ? spec.autoFitVoiceDuration : true,
    scenes: normalizedScenes,
  };
}

/**
 * বাংলা মন্তব্য: সিন যোগ, ডিলিট, ডুপ্লিকেট, থিম পরিবর্তন ও ক্রম পরিবর্তনের (Reorder) পিওর স্টোরিবোর্ড হেল্পার।
 */
export function addSceneToSpec(spec: VideoProjectSpec, afterSceneId?: string): VideoProjectSpec {
  const defaultModes: VideoSceneVisualMode[] = [
    'product-showcase',
    'educational-explainer',
    'promo-offer',
    'neural-genesis',
    'global-finale',
  ];
  const nextNum = spec.scenes.length + 1;
  const firstScene = spec.scenes[0];
  const newScene: VideoSceneSpec = {
    id: `scene-${Date.now().toString(36)}-${nextNum}`,
    title: `${String(nextNum).padStart(2, '0')}. নতুন দৃশ্য`,
    startSec: 0,
    endSec: 7,
    visualMode: defaultModes[(nextNum - 1) % defaultModes.length],
    headline: `KEY HIGHLIGHT ${nextNum}`,
    subHeadline: spec.brandName,
    keywords: ['PREMIUM QUALITY', 'FAST DELIVERY', 'TRUSTED BRAND'],
    voiceoverBn: 'এখানে আপনার এই দৃশ্যের বাংলা ভয়েসওভার বা মূল বার্তা লিখুন।',
    accentHex: firstScene?.accentHex || '#38bdf8',
    secondaryHex: firstScene?.secondaryHex || '#818cf8',
    kenBurns: 'zoom-in',
    showBrandEmblem: false,
  };

  const idx = afterSceneId ? spec.scenes.findIndex((s) => s.id === afterSceneId) : -1;
  const nextScenes =
    idx >= 0
      ? [...spec.scenes.slice(0, idx + 1), newScene, ...spec.scenes.slice(idx + 1)]
      : [...spec.scenes, newScene];

  return normalizeVideoSpec({ ...spec, scenes: nextScenes });
}

export function duplicateSceneInSpec(spec: VideoProjectSpec, sceneId: string): VideoProjectSpec {
  const idx = spec.scenes.findIndex((s) => s.id === sceneId);
  if (idx < 0) return spec;
  const source = spec.scenes[idx];
  const copy: VideoSceneSpec = {
    ...source,
    id: `${source.id}-copy-${Date.now().toString(36)}`,
    title: `${source.title} (Copy)`,
    keywords: source.keywords ? [...source.keywords] : undefined,
  };
  const nextScenes = [...spec.scenes.slice(0, idx + 1), copy, ...spec.scenes.slice(idx + 1)];
  return normalizeVideoSpec({ ...spec, scenes: nextScenes });
}

export function removeSceneFromSpec(spec: VideoProjectSpec, sceneId: string): VideoProjectSpec {
  if (spec.scenes.length <= 1) return spec;
  const nextScenes = spec.scenes.filter((s) => s.id !== sceneId);
  if (nextScenes.length === 0) return spec;
  return normalizeVideoSpec({ ...spec, scenes: nextScenes });
}

export function moveSceneInSpec(
  spec: VideoProjectSpec,
  sceneId: string,
  direction: 'up' | 'down'
): VideoProjectSpec {
  const idx = spec.scenes.findIndex((s) => s.id === sceneId);
  if (idx < 0) return spec;
  const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= spec.scenes.length) return spec;
  const nextScenes = [...spec.scenes];
  const [moved] = nextScenes.splice(idx, 1);
  nextScenes.splice(targetIdx, 0, moved);
  return normalizeVideoSpec({ ...spec, scenes: nextScenes });
}

export function applyThemePaletteToSpec(
  spec: VideoProjectSpec,
  accentHex: string,
  secondaryHex: string
): VideoProjectSpec {
  return {
    ...spec,
    scenes: spec.scenes.map((s) => ({
      ...s,
      accentHex,
      secondaryHex,
    })),
  };
}

/**
 * বাংলা মন্তব্য: সিনথেসাইজড বাংলা ভয়েসওভারের আসল দৈর্ঘ্য অনুযায়ী প্রতি সিনের ডিউরেশন স্বয়ংক্রিয়ভাবে মিলিয়ে দেয় (প্যাডিংসহ),
 * যাতে ভয়েসওভার কখনোই মাঝপথে কেটে না যায় বা পরের সিনের ওপর ওভারল্যাপ না করে।
 */
export function fitSceneDurationsToAudio(
  spec: VideoProjectSpec,
  sceneAudioDurationsSec: Record<string, number>,
  paddingSec = 0.85
): VideoProjectSpec {
  const speed = spec.voiceSpeed && spec.voiceSpeed > 0 ? spec.voiceSpeed : 1.0;
  let changed = false;
  const updatedScenes = spec.scenes.map((scene) => {
    const rawAudioSec = sceneAudioDurationsSec[scene.id];
    if (typeof rawAudioSec !== 'number' || !Number.isFinite(rawAudioSec) || rawAudioSec <= 0) {
      return scene;
    }
    const effectiveSec = rawAudioSec / speed;
    const fittedDuration = Math.max(
      3,
      Math.min(45, Number((effectiveSec + paddingSec).toFixed(1)))
    );
    const currentDuration = Number((scene.endSec - scene.startSec).toFixed(1));
    if (Math.abs(currentDuration - fittedDuration) < 0.25) {
      return scene;
    }
    changed = true;
    return {
      ...scene,
      endSec: scene.startSec + fittedDuration,
    };
  });
  if (!changed) return spec;
  return normalizeVideoSpec({ ...spec, scenes: updatedScenes });
}

const VIDEO_DRAFT_STORAGE_KEY = 'supremeai_video_studio_draft_v2';

export function saveVideoSpecDraft(spec: VideoProjectSpec): boolean {
  return safeStorage.setItem(VIDEO_DRAFT_STORAGE_KEY, JSON.stringify(spec));
}

export function loadVideoSpecDraft(): VideoProjectSpec | null {
  const raw = safeStorage.getItem(VIDEO_DRAFT_STORAGE_KEY);
  if (!raw) return null;
  const parsed = parseCodeToVideoSpec(raw);
  return parsed.spec || null;
}

export function clearVideoSpecDraft(): void {
  safeStorage.removeItem(VIDEO_DRAFT_STORAGE_KEY);
}

export function serializeVideoSpecToCode(spec: VideoProjectSpec): string {
  return JSON.stringify(spec, null, 2);
}

const VALID_MODES = new Set<VideoSceneVisualMode>([
  'fragmented-convergence',
  'neural-genesis',
  'ecosystem-benefits',
  'modular-future',
  'global-finale',
  'product-showcase',
  'promo-offer',
  'educational-explainer',
  'testimonial-quote',
  'media-backdrop',
]);

const VALID_KEN_BURNS = new Set<KenBurnsDirection>([
  'zoom-in',
  'zoom-out',
  'pan-left',
  'pan-right',
]);

export function parseCodeToVideoSpec(code: string): { spec?: VideoProjectSpec; error?: string } {
  try {
    const trimmed = code.trim();
    const unfenced = trimmed
      .replace(/^```(?:json|ts|typescript|javascript)?\s*/i, '')
      .replace(/\s*```$/, '')
      .trim();
    const jsonBody = unfenced
      .replace(/^export\s+const\s+\w+\s*(?::\s*[\w<>[\]]+\s*)?=\s*/, '')
      .replace(/;\s*$/, '');
    const parsed = JSON.parse(jsonBody) as Partial<VideoProjectSpec>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      !Array.isArray(parsed.scenes) ||
      parsed.scenes.length === 0
    ) {
      return {
        error: 'Video code must be a valid JSON object containing a non-empty "scenes" array.',
      };
    }
    const aspectRatio: VideoAspectRatio =
      parsed.aspectRatio === '16:9' || parsed.aspectRatio === '1:1' ? parsed.aspectRatio : '9:16';

    const defaultModes: VideoSceneVisualMode[] = [
      'fragmented-convergence',
      'neural-genesis',
      'ecosystem-benefits',
      'modular-future',
      'global-finale',
    ];

    const scenes: VideoSceneSpec[] = parsed.scenes.map((raw, idx) => {
      const modeCandidate = raw?.visualMode as VideoSceneVisualMode;
      const kbCandidate = raw?.kenBurns as KenBurnsDirection;
      return {
        id: typeof raw?.id === 'string' && raw.id.trim() ? raw.id.trim() : `scene-${idx + 1}`,
        title:
          typeof raw?.title === 'string' && raw.title.trim()
            ? raw.title.trim()
            : `Scene ${idx + 1}`,
        startSec:
          typeof raw?.startSec === 'number' && Number.isFinite(raw.startSec)
            ? raw.startSec
            : idx * 8,
        endSec:
          typeof raw?.endSec === 'number' && Number.isFinite(raw.endSec)
            ? raw.endSec
            : (idx + 1) * 8,
        visualMode: VALID_MODES.has(modeCandidate)
          ? modeCandidate
          : raw?.mediaDataUrl
            ? 'product-showcase'
            : defaultModes[idx % defaultModes.length],
        headline: typeof raw?.headline === 'string' ? raw.headline : `SCENE ${idx + 1}`,
        subHeadline: typeof raw?.subHeadline === 'string' ? raw.subHeadline : undefined,
        keywords: Array.isArray(raw?.keywords)
          ? raw.keywords.filter((k): k is string => typeof k === 'string' && k.trim().length > 0)
          : undefined,
        qualifier: typeof raw?.qualifier === 'string' ? raw.qualifier : undefined,
        ctaPrimary: typeof raw?.ctaPrimary === 'string' ? raw.ctaPrimary : undefined,
        ctaSecondary: typeof raw?.ctaSecondary === 'string' ? raw.ctaSecondary : undefined,
        badgeText: typeof raw?.badgeText === 'string' ? raw.badgeText : undefined,
        priceBadge: typeof raw?.priceBadge === 'string' ? raw.priceBadge : undefined,
        mediaDataUrl: typeof raw?.mediaDataUrl === 'string' ? raw.mediaDataUrl : undefined,
        mediaFit: raw?.mediaFit === 'contain' ? 'contain' : 'cover',
        kenBurns: VALID_KEN_BURNS.has(kbCandidate) ? kbCandidate : 'zoom-in',
        voiceoverBn: typeof raw?.voiceoverBn === 'string' ? raw.voiceoverBn : '',
        accentHex:
          typeof raw?.accentHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.accentHex)
            ? raw.accentHex
            : '#38bdf8',
        secondaryHex:
          typeof raw?.secondaryHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.secondaryHex)
            ? raw.secondaryHex
            : '#818cf8',
        showBrandEmblem: Boolean(raw?.showBrandEmblem),
      };
    });

    return {
      spec: normalizeVideoSpec({
        brandName:
          typeof parsed.brandName === 'string' && parsed.brandName.trim()
            ? parsed.brandName.trim()
            : 'SUPREMEAI',
        brandLogoDataUrl:
          typeof parsed.brandLogoDataUrl === 'string' ? parsed.brandLogoDataUrl : undefined,
        campaignTitle:
          typeof parsed.campaignTitle === 'string' && parsed.campaignTitle.trim()
            ? parsed.campaignTitle.trim()
            : SUPREMEAI_CAMPAIGN_SPEC.campaignTitle,
        sloganPrimary:
          typeof parsed.sloganPrimary === 'string' && parsed.sloganPrimary.trim()
            ? parsed.sloganPrimary.trim()
            : SUPREMEAI_CAMPAIGN_SPEC.sloganPrimary,
        sloganSecondary:
          typeof parsed.sloganSecondary === 'string' && parsed.sloganSecondary.trim()
            ? parsed.sloganSecondary.trim()
            : SUPREMEAI_CAMPAIGN_SPEC.sloganSecondary,
        aspectRatio,
        fps: typeof parsed.fps === 'number' ? parsed.fps : 30,
        totalDurationSec:
          typeof parsed.totalDurationSec === 'number' ? parsed.totalDurationSec : 55,
        voicePreset: parsed.voicePreset,
        voiceSpeed: parsed.voiceSpeed,
        musicMood: parsed.musicMood,
        customAudioDataUrl:
          typeof parsed.customAudioDataUrl === 'string' ? parsed.customAudioDataUrl : undefined,
        customAudioName:
          typeof parsed.customAudioName === 'string' ? parsed.customAudioName : undefined,
        subtitleMode: parsed.subtitleMode,
        autoFitVoiceDuration: parsed.autoFitVoiceDuration,
        scenes,
      }),
    };
  } catch (err) {
    return {
      error:
        err instanceof Error ? `Invalid JSON syntax: ${err.message}` : 'Invalid video code format.',
    };
  }
}

/**
 * বাংলা মন্তব্য: স্ট্রাকচার্ড প্রম্পট টেক্সট অথবা সাধারণ বাংলা/ইংরেজি আইডিয়া থেকে স্বয়ংক্রিয়ভাবে
 * দৃশ্য, সময়, হেডলাইন ও বাংলা ভয়েসওভার তৈরি করে।
 */
export function parseTextPromptToVideoSpec(
  promptText: string,
  base: VideoProjectSpec = SUPREMEAI_CAMPAIGN_SPEC
): VideoProjectSpec {
  const clean = promptText.trim();
  if (!clean) return base;

  const sceneRegex =
    /#{2,3}\s*Scene\s*(\d+)\s*[—–-]\s*([^\n(]+?)(?:\((\d+)\s*[—–-]\s*(\d+)\s*seconds?\))?\s*\n([\s\S]*?)(?=(?:#{2,3}\s*Scene\s*\d+)|(?:#{2}\s*\d+\.)|$)/gi;
  const parsedScenes: VideoSceneSpec[] = [];
  const defaultModes: VideoSceneVisualMode[] = [
    'fragmented-convergence',
    'neural-genesis',
    'ecosystem-benefits',
    'modular-future',
    'global-finale',
  ];

  let match: RegExpExecArray | null;
  let runningStart = 0;

  while ((match = sceneRegex.exec(clean)) !== null) {
    const idx = parsedScenes.length;
    const sceneNum = Number(match[1]) || idx + 1;
    const rawTitle = match[2].trim();
    const startSec = match[3] ? Number(match[3]) : runningStart;
    const endSec = match[4] ? Number(match[4]) : startSec + 10;
    const body = match[5] || '';
    runningStart = endSec;

    const voiceMatch = body.match(/Bengali Voiceover:\s*\n+\s*"([^"]+)"/i);
    const voiceoverBn = voiceMatch ? voiceMatch[1].trim() : base.scenes[idx]?.voiceoverBn || '';

    const onScreenBlock = body.match(
      /On-screen (?:text|keywords):\s*\n([\s\S]*?)(?=\n\s*(?:Bengali Voiceover|Final CTA|Important:)|$)/i
    );
    const quotedOnScreen = onScreenBlock
      ? [...onScreenBlock[1].matchAll(/"([^"]+)"/g)].map((m) => m[1].trim()).filter(Boolean)
      : [];

    const ctaBlock = body.match(
      /Final CTA:\s*\n([\s\S]*?)(?=\n\s*(?:Bengali Voiceover|#{2,3})|$)/i
    );
    const quotedCta = ctaBlock
      ? [...ctaBlock[1].matchAll(/"([^"]+)"/g)].map((m) => m[1].trim()).filter(Boolean)
      : [];

    const fallbackScene = base.scenes[idx];
    const headline = quotedOnScreen[0] || fallbackScene?.headline || rawTitle.toUpperCase();
    const isFinale = idx === 4 || /finale/i.test(rawTitle);
    const isFuture = idx === 3 || /future|vision|modular/i.test(rawTitle);
    const isIntro = idx === 1 || /introduc/i.test(rawTitle);

    parsedScenes.push({
      id: `scene-${sceneNum}`,
      title: `${String(sceneNum).padStart(2, '0')}. ${rawTitle}`,
      startSec,
      endSec: Math.max(startSec + 2, endSec),
      visualMode: defaultModes[idx % defaultModes.length],
      headline,
      subHeadline:
        isFinale && quotedOnScreen.length >= 3
          ? `${quotedOnScreen[1]} ${quotedOnScreen[2]}`
          : isIntro
            ? fallbackScene?.subHeadline || 'A NEXT-GENERATION AI ECOSYSTEM'
            : undefined,
      keywords: quotedOnScreen.length >= 2 && !isFinale ? quotedOnScreen : undefined,
      qualifier: isFuture ? 'FUTURE VISION · DEVELOPMENT ROADMAP' : undefined,
      ctaPrimary: quotedCta[0] || (isFinale ? fallbackScene?.ctaPrimary : undefined),
      ctaSecondary: quotedCta[1] || (isFinale ? fallbackScene?.ctaSecondary : undefined),
      voiceoverBn,
      accentHex: fallbackScene?.accentHex || '#38bdf8',
      secondaryHex: fallbackScene?.secondaryHex || '#818cf8',
      showBrandEmblem: isIntro || isFinale,
    });
  }

  const aspectRatio: VideoAspectRatio = /16:9|landscape|youtube/i.test(clean)
    ? '16:9'
    : /1:1|square|instagram/i.test(clean)
      ? '1:1'
      : base.aspectRatio || '9:16';

  if (parsedScenes.length > 0) {
    return normalizeVideoSpec({
      ...base,
      aspectRatio,
      scenes: parsedScenes,
    });
  }

  return buildSmartIdeaVideoSpec(clean, { ...base, aspectRatio });
}

function formatSrtTimestamp(sec: number): string {
  const safe = Math.max(0, sec);
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function exportVideoSpecToSrt(spec: VideoProjectSpec): string {
  return spec.scenes
    .map((scene, idx) => {
      const lines = [
        String(idx + 1),
        `${formatSrtTimestamp(scene.startSec)} --> ${formatSrtTimestamp(scene.endSec)}`,
        scene.voiceoverBn || scene.headline,
      ];
      return lines.join('\n');
    })
    .join('\n\n');
}
