// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  analyzeImagePixels,
  buildVisionAnalysisPrompt,
  buildVisualSummary,
  classifyImageScene,
  extractDominantColors,
  hasExplicitImageQuestion,
  measureEdgeProfile,
  relativeLuminance,
} from './imageAnalysis';

/**
 * বাংলা মন্তব্য: ছবির আসল (পিক্সেল-ভিত্তিক) বিশ্লেষণের রিগ্রেশন।
 *
 * যে বাগটা ধরা পড়েছিল: পুরো image pipeline-এ (chatService, geminiVision, stream,
 * useChatStore, ChatThread) একমাত্র "লেখা পড়া" (OCR) ছিল — pixel/রঙ/আলো/লেআউট কখনো
 * মাপা হতো না, এবং সব প্রম্পট বলত "transcribe visible text before explaining"।
 * তাই লেখা-নেই ছবিতে শুধু "কোনো লেখা পাওয়া যায়নি" আসত।
 */

/** সহজ সিন্থেটিক ইমেজ: একক রঙ দিয়ে ভরা width×height পিক্সেল। */
function solid(w: number, h: number, rgb: [number, number, number]) {
  const out: number[][] = [];
  for (let i = 0; i < w * h; i++) out.push([rgb[0], rgb[1], rgb[2], 255]);
  return { pixels: out, width: w, height: h };
}

/** অনুভূমিক ডোরাকাটা (টেক্সট-লাইনের মতো): প্রতি ২ সারিতে একবার কালো। */
function stripes(w: number, h: number) {
  const out: number[][] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dark = y % 4 < 2;
      out.push(dark ? [20, 20, 20, 255] : [250, 250, 250, 255]);
    }
  }
  return { pixels: out, width: w, height: h };
}

/** উল্লম্ব ডোরাকাটা — অনুভূমিকের সাথে তুলনা করার জন্য। */
function verticalStripes(w: number, h: number) {
  const out: number[][] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dark = x % 4 < 2;
      out.push(dark ? [20, 20, 20, 255] : [250, 250, 250, 255]);
    }
  }
  return { pixels: out, width: w, height: h };
}

/** বহু-রঙা (গ্রাফিক/চার্ট-সদৃশ) নমুনা। */
function rainbow(w: number, h: number) {
  const out: number[][] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const r = (x * 255) / w;
      const g = (y * 255) / h;
      const b = 128;
      out.push([r, g, b, 255]);
    }
  }
  return { pixels: out, width: w, height: h };
}

describe('relativeLuminance', () => {
  it('matches WCAG anchors for black and white', () => {
    expect(relativeLuminance(0, 0, 0)).toBeCloseTo(0, 5);
    expect(relativeLuminance(255, 255, 255)).toBeCloseTo(1, 5);
    // সবুজ মানুষের চোখে সবচেয়ে উজ্জ্বল (0.7152 coefficient)
    expect(relativeLuminance(0, 255, 0)).toBeGreaterThan(relativeLuminance(255, 0, 0));
  });
});

describe('extractDominantColors', () => {
  it('finds the palette of a two-tone image and reports share as a fraction', () => {
    const half = 50;
    const pixels: number[][] = [];
    for (let i = 0; i < 100; i++) {
      pixels.push(i < half ? [255, 0, 0, 255] : [0, 0, 255, 255]);
    }
    const palette = extractDominantColors(pixels, 2);
    expect(palette).toHaveLength(2);
    expect(palette[0].share + palette[1].share).toBeCloseTo(1, 5);
    expect(palette.map((c) => c.hex).sort()).toEqual(['#0000ff', '#ff0000']);
  });

  it('is deterministic (no Math.random in seeding) and skips transparent pixels', () => {
    const pixels: number[][] = [
      [10, 20, 30, 255],
      [10, 20, 30, 255],
      [200, 210, 220, 255],
      [0, 0, 0, 0], // transparent -> ignored
    ];
    const a = extractDominantColors(pixels, 2);
    const b = extractDominantColors(pixels, 2);
    expect(a).toEqual(b);
    const totalShare = a.reduce((acc, c) => acc + c.share, 0);
    expect(totalShare).toBeCloseTo(1, 5);
  });

  it('returns an empty palette for a fully transparent image', () => {
    expect(
      extractDominantColors(
        [
          [0, 0, 0, 0],
          [1, 2, 3, 2],
        ],
        3
      )
    ).toEqual([]);
  });
});

describe('measureEdgeProfile', () => {
  it('detects horizontal edges for text-like striping', () => {
    const img = stripes(40, 40);
    const profile = measureEdgeProfile(img.pixels, img.width, img.height);
    expect(profile.edgeDensity).toBeGreaterThan(0.3);
    expect(profile.horizontalEdgeRatio).toBeGreaterThan(0.8);
  });

  it('detects vertical edges for column striping', () => {
    const img = verticalStripes(40, 40);
    const profile = measureEdgeProfile(img.pixels, img.width, img.height);
    expect(profile.edgeDensity).toBeGreaterThan(0.3);
    expect(profile.verticalEdgeRatio).toBeGreaterThan(0.8);
  });

  it('reports near-zero density for a flat image and degrades safely on bad input', () => {
    const flat = solid(20, 20, [128, 128, 128]);
    expect(measureEdgeProfile(flat.pixels, 20, 20).edgeDensity).toBeLessThan(0.01);
    expect(measureEdgeProfile([], 0, 0).edgeDensity).toBe(0);
  });
});

describe('classifyImageScene', () => {
  it('separates screenshots, photos, flat surfaces and unknown content', () => {
    expect(
      classifyImageScene({
        brightness: 0.8,
        contrast: 0.3,
        saturation: 0.05,
        edgeDensity: 0.3,
        horizontalEdgeRatio: 0.85,
        colorVariety: 0.1,
      })
    ).toBe('screenshot_or_document');

    expect(
      classifyImageScene({
        brightness: 0.45,
        contrast: 0.2,
        saturation: 0.4,
        edgeDensity: 0.05,
        horizontalEdgeRatio: 0.5,
        colorVariety: 0.6,
      })
    ).toBe('photo');

    expect(
      classifyImageScene({
        brightness: 0.03,
        contrast: 0.01,
        saturation: 0.01,
        edgeDensity: 0.001,
        horizontalEdgeRatio: 0.5,
        colorVariety: 0,
      })
    ).toBe('dark_flat');

    expect(
      classifyImageScene({
        brightness: 0.95,
        contrast: 0.01,
        saturation: 0.01,
        edgeDensity: 0.001,
        horizontalEdgeRatio: 0.5,
        colorVariety: 0,
      })
    ).toBe('light_flat');
  });
});

describe('analyzeImagePixels', () => {
  it('measures a real solid image without pretending to know objects', () => {
    const img = solid(30, 30, [200, 40, 40]);
    const result = analyzeImagePixels({ ...img, language: 'en' });

    expect(result.pixelCount).toBe(900);
    expect(result.averageColor).toEqual({ r: 200, g: 40, b: 40 });
    expect(result.brightness).toBeGreaterThan(0.05);
    // লাল প্রধান — সবচেয়ে বড় share নিশ্চিত
    expect(result.dominantColors[0].hex).toBe('#c82828');
    expect(result.edgeDensity).toBeLessThan(0.01);
    // সতর্কতা: বস্তুর নাম অনুমান করা হয় না — সারাংশে স্পষ্ট বলা থাকে
    expect(result.summary).toContain('not text recognition');
  });

  it('derives a different scene type for text-like vs colorful content', () => {
    const doc = analyzeImagePixels({ ...stripes(60, 60), language: 'en' });
    expect(doc.sceneType).toBe('screenshot_or_document');

    const art = analyzeImagePixels({ ...rainbow(40, 40), language: 'en' });
    expect(['graphic_or_chart', 'photo']).toContain(art.sceneType);
    expect(art.colorVariety).toBeGreaterThan(0.3);
  });

  it('answers in Bengali (and dialect codes) when the app language is Bangla', () => {
    const bn = analyzeImagePixels({ ...solid(10, 10, [10, 10, 10]), language: 'bn-ctg' });
    expect(bn.summary).toContain('পিক্সেল-ভিত্তিক');
    expect(bn.summary).toContain('অন্ধকার');
  });

  it('degrades honestly when there is nothing readable', () => {
    const empty = analyzeImagePixels({ pixels: [], width: 0, height: 0, language: 'en' });
    expect(empty.pixelCount).toBe(0);
    expect(empty.sceneType).toBe('unknown');
    expect(empty.summary).toContain('could not be read');
  });
});

describe('buildVisualSummary', () => {
  it('includes palette and coverage but never guesses subjects', () => {
    const result = analyzeImagePixels({ ...solid(10, 10, [0, 0, 255]), language: 'en' });
    const summary = buildVisualSummary(result, 'en');
    expect(summary).toContain('#0000ff');
    expect(summary).toContain('100%');
    expect(summary).toContain('not text recognition');
  });
});

describe('buildVisionAnalysisPrompt', () => {
  it('puts the scene BEFORE text (regression guard for the OCR-first bias)', () => {
    const prompt = buildVisionAnalysisPrompt({});
    const sceneIdx = prompt.indexOf('First describe what the image actually shows');
    const textIdx = prompt.indexOf('If there is readable text, read it after that');
    expect(sceneIdx).toBeGreaterThanOrEqual(0);
    expect(textIdx).toBeGreaterThan(sceneIdx);
    // লেখা না থাকলেও বিশ্লেষণ থামবে না — এটাই মূল বাগ-ফিক্স
    expect(prompt).toContain('never let the absence of text end the analysis');
  });

  it('injects measured pixel facts as ground truth and OCR as uncertain evidence', () => {
    const prompt = buildVisionAnalysisPrompt({
      userQuestion: 'এটা কী?',
      ocrText: 'Invoice #42',
      visual: { summary: 'Brightness is very dark.', sceneType: 'photo' },
      language: 'bn',
    });
    expect(prompt).toContain('পিক্সেল-তথ্য');
    expect(prompt).toContain('Invoice #42');
    expect(prompt).toContain('OCR থেকে পাওয়া লেখা');
    expect(prompt).toContain('এটা কী?');
    // Bengali version must also be scene-first
    expect(prompt.indexOf('প্রথমে ছবিটি আসলে কী')).toBeLessThan(
      prompt.indexOf('ছবিতে লেখা থাকলে *তারপর*')
    );
  });

  it('does not add empty OCR/visual sections when nothing was measured', () => {
    const prompt = buildVisionAnalysisPrompt({ language: 'en' });
    expect(prompt).not.toContain('Text obtained via OCR');
    expect(prompt).not.toContain('Pre-measured pixel facts');
  });
});

describe('hasExplicitImageQuestion', () => {
  it('distinguishes a bare image upload from an actual question', () => {
    expect(hasExplicitImageQuestion('')).toBe(false);
    expect(hasExplicitImageQuestion(null)).toBe(false);
    expect(hasExplicitImageQuestion('ছবিটা কী?')).toBe(true);
    expect(hasExplicitImageQuestion('Describe this screenshot in detail')).toBe(true);
    expect(hasExplicitImageQuestion('এই ছবিতে কী আছে')).toBe(true);
  });
});
