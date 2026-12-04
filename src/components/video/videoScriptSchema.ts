// বাংলা মন্তব্য: টেক্সট ও কোড থেকে ৩ডি প্রমোশনাল ভিডিও তৈরির স্কিমা, ডিফল্ট SupremeAI ক্যাম্পেইন এবং প্রম্পট/কোড পার্সার।

export type VideoAspectRatio = '9:16' | '16:9' | '1:1';

export type VideoSceneVisualMode =
  | 'fragmented-convergence'
  | 'neural-genesis'
  | 'ecosystem-benefits'
  | 'modular-future'
  | 'global-finale';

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
  voiceoverBn: string;
  accentHex: string;
  secondaryHex: string;
  showBrandEmblem?: boolean;
}

export interface VideoProjectSpec {
  brandName: string;
  campaignTitle: string;
  sloganPrimary: string;
  sloganSecondary: string;
  aspectRatio: VideoAspectRatio;
  fps: number;
  totalDurationSec: number;
  scenes: VideoSceneSpec[];
}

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
  'fragmented-convergence': 'Fragmented Streams → Convergence',
  'neural-genesis': 'Neural Network Genesis & Emblem',
  'ecosystem-benefits': 'Collaborative Agents & Memory Lattice',
  'modular-future': 'Modular Intelligence Expansion',
  'global-finale': 'Planetary Network & Radiant Finale',
};

export function getVideoDimensions(
  aspectRatio: VideoAspectRatio,
  quality: 'preview' | 'hd' = 'preview'
): { width: number; height: number } {
  const scale = quality === 'hd' ? 1.5 : 1;
  if (aspectRatio === '16:9') {
    return {
      width: Math.round(1280 * (quality === 'hd' ? 1.5 : 1)),
      height: Math.round(720 * (quality === 'hd' ? 1.5 : 1)),
    };
  }
  if (aspectRatio === '1:1') {
    return { width: Math.round(900 * scale), height: Math.round(900 * scale) };
  }
  return { width: Math.round(720 * scale), height: Math.round(1280 * scale) };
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
    totalDurationSec: Math.max(4, cursor),
    scenes: normalizedScenes,
  };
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
]);

export function parseCodeToVideoSpec(code: string): { spec?: VideoProjectSpec; error?: string } {
  try {
    const trimmed = code.trim();
    const jsonBody = trimmed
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

    const scenes: VideoSceneSpec[] = parsed.scenes.map((raw, idx) => {
      const modeCandidate = raw?.visualMode as VideoSceneVisualMode;
      const defaultModes: VideoSceneVisualMode[] = [
        'fragmented-convergence',
        'neural-genesis',
        'ecosystem-benefits',
        'modular-future',
        'global-finale',
      ];
      return {
        id: typeof raw?.id === 'string' && raw.id.trim() ? raw.id.trim() : `scene-${idx + 1}`,
        title:
          typeof raw?.title === 'string' && raw.title.trim()
            ? raw.title.trim()
            : `Scene ${idx + 1}`,
        startSec:
          typeof raw?.startSec === 'number' && Number.isFinite(raw.startSec)
            ? raw.startSec
            : idx * 10,
        endSec:
          typeof raw?.endSec === 'number' && Number.isFinite(raw.endSec)
            ? raw.endSec
            : (idx + 1) * 10,
        visualMode: VALID_MODES.has(modeCandidate)
          ? modeCandidate
          : defaultModes[idx % defaultModes.length],
        headline: typeof raw?.headline === 'string' ? raw.headline : `SCENE ${idx + 1}`,
        subHeadline: typeof raw?.subHeadline === 'string' ? raw.subHeadline : undefined,
        keywords: Array.isArray(raw?.keywords)
          ? raw.keywords.filter((k): k is string => typeof k === 'string' && k.trim().length > 0)
          : undefined,
        qualifier: typeof raw?.qualifier === 'string' ? raw.qualifier : undefined,
        ctaPrimary: typeof raw?.ctaPrimary === 'string' ? raw.ctaPrimary : undefined,
        ctaSecondary: typeof raw?.ctaSecondary === 'string' ? raw.ctaSecondary : undefined,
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
 * বাংলা মন্তব্য: স্ট্রাকচার্ড প্রম্পট টেক্সট (যেমন Sora/ভিডিও স্ক্রিপ্ট) থেকে দৃশ্য, সময়, ইংরেজি হেডলাইন ও বাংলা ভয়েসওভার পার্স করে।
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

  if (parsedScenes.length === 0) {
    return base;
  }

  const aspectRatio: VideoAspectRatio = /16:9/i.test(clean)
    ? '16:9'
    : /1:1/i.test(clean)
      ? '1:1'
      : '9:16';

  return normalizeVideoSpec({
    ...base,
    aspectRatio,
    scenes: parsedScenes,
  });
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
