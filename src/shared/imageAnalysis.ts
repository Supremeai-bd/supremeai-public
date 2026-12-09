import { isBanglaAppLanguage } from '../utils/appLanguage';

/**
 * বাংলা মন্তব্য: **ভিজ্যুয়াল (নন-OCR) বুদ্ধিমত্তা** — ছবির *পিক্সেল* থেকে আসল দৃশ্য-বিশ্লেষণ।
 *
 * WHY (root problem)
 *   আগে ছবি দিলে পুরো সিস্টেমের একমাত্র উত্তর ছিল "লেখা পড়া" (OCR)। grep করলে দেখা যায়
 *   image pipeline-এ dominantColor / palette / brightness / getImageData জাতীয় কিছুই
 *   ছিল না — অর্থাৎ ছবিটা *কী*, কী রঙ, উজ্জ্বল না অন্ধকার, স্ক্রিনশট না ফটো, কী ধরনের
 *   কনটেন্ট (ডকুমেন্ট/চার্ট/ছবি) — এসবের একটি বাইটও কখনো পড়া হয়নি। ফলে লেখা-নেই এমন
 *   ছবিতে ব্যবহারকারী শুধু "কোনো লেখা পাওয়া যায়নি" দেখত।
 *
 * এই মডিউল ঠিক সেটাই করে — **কোনো নেটওয়ার্ক/API/ব্রাউজার-নির্ভরতা ছাড়াই**:
 *   - ইনপুট পিক্সেল (RGBA) শুধু; তাই একই কোড ব্রাউজার, Node টেস্ট, Edge/Worker-এ চলে,
 *   - বিশ্লেষণ: গড় ও প্রভাবশালী রঙ (k-means), উজ্জ্বলতা, কনট্রাস্ট, satuation, এজ-ঘনত্ব,
 *     রঙের বৈচিত্র্য, অনুভূমিক/উল্লম্ব প্রান্ত-প্রাধান্য (টেক্সট-ঘন স্ক্রিনশট বনাম প্রাকৃতিক দৃশ্য),
 *   - ফলাফল থেকে **বর্ণনামূলক, সত্যবাদী সারাংশ** (bn/en) — যা মডেলকে প্রম্পট-হিন্ট হিসেবে
 *     দেওয়া যায়, আর OCR ব্যর্থ হলেও ব্যবহারকারী ছবি সম্পর্কে বাস্তব তথ্য পায়।
 *
 * নীতি: এটা কোনো "AI অনুমান" নয় — যা মাপা যায় কেবল সেটাই রিপোর্ট করে, বাকিটা খোলাখুলি
 * অজানা রাখে (OCR/ভিশন মডেল পরে আসবে)।
 */

/** এক পিক্সেল = [r, g, b, a?] (0–255)। অ্যাফা ছাড়া RGBA-ও চলবে। */
export type RgbaPixel = readonly number[];

export interface ImageAnalysisResult {
  /** মোট কত পিক্সেল পড়া হয়েছে। */
  pixelCount: number;
  /** গড় RGB (0–255, পূর্ণসংখ্যা)। */
  averageColor: { r: number; g: number; b: number };
  /** প্রভাবশালী রঙগুলো (শেয়ার অনুযায়ী নামানো, ০–১ ভগ্নাংশ)। */
  dominantColors: Array<{ r: number; g: number; b: number; share: number; hex: string }>;
  /** গড় উজ্জ্বলতা ০–১ (WCAG relative luminance)। */
  brightness: number;
  /** উজ্জ্বলতার আদর্শ বিচ্যুতি ০–১ — কনট্রাস্টের মোটামুটি মাপ। */
  contrast: number;
  /** গড় HSL saturation ০–১। */
  saturation: number;
  /** রঙের বৈচিত্র্য ০–১ (কতটা ভিন্ন hue আছে)। */
  colorVariety: number;
  /** প্রান্ত-ঘনত্ব ০–১ (Sobel-ধাঁচের গ্রেডিয়েন্ট) — বিস্তারিত/পূর্ণ কনটেন্ট বনাম সমতল। */
  edgeDensity: number;
  /** অনুভূমিক ও উল্লম্ব প্রান্তের ভগ্নাংশ — টেক্সট-লাইন/স্ক্রিনশট প্রাধান্য বোঝায়। */
  horizontalEdgeRatio: number;
  verticalEdgeRatio: number;
  /** ছবির ধরন (heuristic, সত্যবাদী বিকল্প-নামসহ)। */
  sceneType: ImageSceneType;
  /** সত্যবাদী, প্রম্পট-হিন্ট হিসেবে ব্যবহারযোগ্য সারাংশ। */
  summary: string;
}

export type ImageSceneType =
  'screenshot_or_document' | 'photo' | 'graphic_or_chart' | 'dark_flat' | 'light_flat' | 'unknown';

/** বিশ্লেষণের সীমা — বড় ছবিতে GPU/CPU ফাঁদ এড়াতে ন্যূনতম নমুনা। */
export const MAX_ANALYSIS_SAMPLES = 20_000;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function toHex(r: number, g: number, b: number): string {
  const part = (n: number) =>
    Math.min(255, Math.max(0, Math.round(n)))
      .toString(16)
      .padStart(2, '0');
  return `#${part(r)}${part(g)}${part(b)}`;
}

/** WCAG relative luminance (sRGB → linear)। */
export function relativeLuminance(r: number, g: number, b: number): number {
  const channel = (raw: number) => {
    const v = Math.min(255, Math.max(0, raw)) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const delta = max - min;
  if (delta === 0) return { h: 0, s: 0, l };
  const s = l > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  let h: number;
  if (max === rn) h = ((gn - bn) / delta) % 6;
  else if (max === gn) h = (bn - rn) / delta + 2;
  else h = (rn - gn) / delta + 4;
  h *= 60;
  if (h < 0) h += 360;
  return { h, s, l };
}

/**
 * k-means (k=4, max 8 iteration) — dominant palette। ঠিক determinism-এর জন্য সিড
 * centroid হিসেবে কোয়ান্টাইজড রঙ ব্যবহার করা হয় (Math.random নয় → টেস্ট reproducible)।
 */
export function extractDominantColors(
  pixels: readonly RgbaPixel[],
  k = 4
): Array<{ r: number; g: number; b: number; share: number; hex: string }> {
  const usable = pixels.filter((p) => p && p.length >= 3 && (p[3] === undefined || p[3] > 8));
  if (usable.length === 0) return [];

  const clusters = Math.max(1, Math.min(k, usable.length));
  // সিড: নির্ধারিত অর্ডারে নেওয়া নমুনা (ইনপুট-নির্ভর, র‍্যান্ডম নয়)।
  const centroids: Array<[number, number, number]> = [];
  for (let i = 0; i < clusters; i++) {
    const sample = usable[Math.floor((i * usable.length) / clusters)];
    centroids.push([sample[0], sample[1], sample[2]]);
  }

  const assign = new Int32Array(usable.length);
  for (let iter = 0; iter < 8; iter++) {
    let moved = false;
    for (let i = 0; i < usable.length; i++) {
      const [r, g, b] = usable[i];
      let best = 0;
      let bestDist = Infinity;
      for (let c = 0; c < centroids.length; c++) {
        const [cr, cg, cb] = centroids[c];
        const dist = (r - cr) ** 2 + (g - cg) ** 2 + (b - cb) ** 2;
        if (dist < bestDist) {
          bestDist = dist;
          best = c;
        }
      }
      if (assign[i] !== best) {
        assign[i] = best;
        moved = true;
      }
    }
    const sums = centroids.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < usable.length; i++) {
      const c = assign[i];
      sums[c][0] += usable[i][0];
      sums[c][1] += usable[i][1];
      sums[c][2] += usable[i][2];
      sums[c][3] += 1;
    }
    for (let c = 0; c < centroids.length; c++) {
      if (sums[c][3] > 0) {
        centroids[c] = [sums[c][0] / sums[c][3], sums[c][1] / sums[c][3], sums[c][2] / sums[c][3]];
      }
    }
    if (!moved) break;
  }

  const counts = new Array(centroids.length).fill(0);
  for (let i = 0; i < usable.length; i++) counts[assign[i]] += 1;

  return centroids
    .map((c, idx) => ({
      r: Math.round(c[0]),
      g: Math.round(c[1]),
      b: Math.round(c[2]),
      share: usable.length > 0 ? counts[idx] / usable.length : 0,
      hex: toHex(c[0], c[1], c[2]),
    }))
    .filter((c) => c.share > 0.02)
    .sort((a, b) => b.share - a.share);
}

/**
 * গ্রিড-ভিত্তিক প্রান্ত (edge) পরিমাপ। ইনপুট পিক্সেল array কে width×height ধরে নিয়ে
 * অনুভূমিক ও উল্লম্ব উজ্জ্বলতা-পার্থক্য দেখে। এটা "এজ ডিটেকশন লাইব্রেরি" নয় — কিন্তু
 * স্ক্রিনশট/টেক্সট-ভারী বনাম মসৃণ ফটো আলাদা করার জন্য যথেষ্ট এবং সম্পূর্ণ pure।
 */
export function measureEdgeProfile(
  pixels: readonly RgbaPixel[],
  width: number,
  height: number
): { edgeDensity: number; horizontalEdgeRatio: number; verticalEdgeRatio: number } {
  if (width < 2 || height < 2 || pixels.length < width * height) {
    return { edgeDensity: 0, horizontalEdgeRatio: 0.5, verticalEdgeRatio: 0.5 };
  }
  let strongEdges = 0;
  let horizontal = 0;
  let vertical = 0;
  let samples = 0;
  // প্রতি ২ পিক্সেলে নমুনা — বড় ছবিতেও দ্রুত, আর পরিসংখ্যান একই থাকে।
  for (let y = 1; y < height - 1; y += 2) {
    for (let x = 1; x < width - 1; x += 2) {
      const idx = y * width + x;
      const up = relativeLuminance(
        pixels[idx - width][0],
        pixels[idx - width][1],
        pixels[idx - width][2]
      );
      const down = relativeLuminance(
        pixels[idx + width][0],
        pixels[idx + width][1],
        pixels[idx + width][2]
      );
      const left = relativeLuminance(pixels[idx - 1][0], pixels[idx - 1][1], pixels[idx - 1][2]);
      const right = relativeLuminance(pixels[idx + 1][0], pixels[idx + 1][1], pixels[idx + 1][2]);
      const gy = Math.abs(down - up) / 2;
      const gx = Math.abs(right - left) / 2;
      const magnitude = Math.hypot(gx, gy);
      if (magnitude > 0.06) {
        strongEdges++;
        if (gy > gx * 1.4) horizontal++;
        else if (gx > gy * 1.4) vertical++;
      }
      samples++;
    }
  }
  if (samples === 0) return { edgeDensity: 0, horizontalEdgeRatio: 0.5, verticalEdgeRatio: 0.5 };
  const directed = Math.max(1, horizontal + vertical);
  return {
    edgeDensity: clamp01(strongEdges / samples),
    horizontalEdgeRatio: horizontal / directed,
    verticalEdgeRatio: vertical / directed,
  };
}

/** hue-গুলোর কতটা ছড়িয়ে আছে (circular mean resultant length থেকে ০–১)। */
function measureColorVariety(saturations: number[], hues: number[]): number {
  let sumX = 0;
  let sumY = 0;
  let weight = 0;
  for (let i = 0; i < hues.length; i++) {
    const w = saturations[i];
    if (w <= 0.08) continue;
    const rad = (hues[i] * Math.PI) / 180;
    sumX += Math.cos(rad) * w;
    sumY += Math.sin(rad) * w;
    weight += w;
  }
  if (weight === 0) return 0;
  const resultant = Math.hypot(sumX, sumY) / weight;
  return clamp01(1 - resultant);
}

/** ছবির ধরন অনুমান — প্রতিটির পাশে সত্যবাদী সীমাবদ্ধতা মনে রাখা হয়। */
export function classifyImageScene(input: {
  brightness: number;
  contrast: number;
  saturation: number;
  edgeDensity: number;
  horizontalEdgeRatio: number;
  colorVariety: number;
}): ImageSceneType {
  const { brightness, contrast, saturation, edgeDensity, horizontalEdgeRatio, colorVariety } =
    input;
  const flat = edgeDensity < 0.02 && contrast < 0.04;
  if (flat && brightness < 0.18) return 'dark_flat';
  if (flat && brightness > 0.8) return 'light_flat';
  // টেক্সট-ঘন স্ক্রিনশট/ডকুমেন্ট: অনেক প্রান্ত + অনুভূমিক প্রাধান্য + কম রঙের বৈচিত্র্য
  if (edgeDensity > 0.18 && horizontalEdgeRatio > 0.55 && colorVariety < 0.5) {
    return 'screenshot_or_document';
  }
  // চার্ট/গ্রাফিক: পরিষ্কার প্রান্ত, কম saturation কিন্তু hue বৈচিত্র্য মাঝারি-বেশি
  if (edgeDensity > 0.1 && colorVariety > 0.35 && saturation > 0.15) return 'graphic_or_chart';
  if (contrast > 0.12 && saturation > 0.08) return 'photo';
  return 'unknown';
}

/**
 * মূল এন্ট্রি: পিক্সেল + মাপ → পূর্ণ বিশ্লেষণ + ভাষা-সচেতন সারাংশ।
 * `samples` ইতিমধ্যে ডাউনস্যাম্পল করা হতে পারে (ব্রাউজারে canvas থেকে)।
 */
export function analyzeImagePixels(params: {
  pixels: readonly RgbaPixel[];
  width: number;
  height: number;
  language?: string;
}): ImageAnalysisResult {
  const { width, language } = params;
  const pixels = params.pixels;
  const usable = pixels.filter((p) => p && p.length >= 3 && (p[3] === undefined || p[3] > 8));
  const total = usable.length;

  if (total === 0) {
    return {
      pixelCount: 0,
      averageColor: { r: 0, g: 0, b: 0 },
      dominantColors: [],
      brightness: 0,
      contrast: 0,
      saturation: 0,
      colorVariety: 0,
      edgeDensity: 0,
      horizontalEdgeRatio: 0.5,
      verticalEdgeRatio: 0.5,
      sceneType: 'unknown',
      summary: buildVisualSummary(
        {
          pixelCount: 0,
          averageColor: { r: 0, g: 0, b: 0 },
          dominantColors: [],
          brightness: 0,
          contrast: 0,
          saturation: 0,
          colorVariety: 0,
          edgeDensity: 0,
          horizontalEdgeRatio: 0.5,
          verticalEdgeRatio: 0.5,
          sceneType: 'unknown',
        },
        language
      ),
    };
  }

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  const luminances: number[] = [];
  const saturations: number[] = [];
  const hues: number[] = [];
  for (const p of usable) {
    const [r, g, b] = p;
    sumR += r;
    sumG += g;
    sumB += b;
    luminances.push(relativeLuminance(r, g, b));
    const hsl = rgbToHsl(r, g, b);
    saturations.push(hsl.s);
    hues.push(hsl.h);
  }
  const averageColor = {
    r: Math.round(sumR / total),
    g: Math.round(sumG / total),
    b: Math.round(sumB / total),
  };
  const brightness = luminances.reduce((a, v) => a + v, 0) / total;
  const variance = luminances.reduce((acc, v) => acc + (v - brightness) ** 2, 0) / total;
  const contrast = clamp01(Math.sqrt(variance));
  const saturation = saturations.reduce((a, v) => a + v, 0) / total;
  const colorVariety = measureColorVariety(saturations, hues);
  const { edgeDensity, horizontalEdgeRatio, verticalEdgeRatio } = measureEdgeProfile(
    usable,
    Math.min(width, usable.length),
    Math.max(1, Math.floor(usable.length / Math.max(1, Math.min(width, usable.length))))
  );
  const dominantColors = extractDominantColors(usable);
  const sceneType = classifyImageScene({
    brightness,
    contrast,
    saturation,
    edgeDensity,
    horizontalEdgeRatio,
    colorVariety,
  });

  const partial: Omit<ImageAnalysisResult, 'summary'> = {
    pixelCount: total,
    averageColor,
    dominantColors,
    brightness: Number(brightness.toFixed(3)),
    contrast: Number(contrast.toFixed(3)),
    saturation: Number(saturation.toFixed(3)),
    colorVariety: Number(colorVariety.toFixed(3)),
    edgeDensity: Number(edgeDensity.toFixed(3)),
    horizontalEdgeRatio: Number(horizontalEdgeRatio.toFixed(3)),
    verticalEdgeRatio: Number(verticalEdgeRatio.toFixed(3)),
    sceneType,
  };
  return { ...partial, summary: buildVisualSummary(partial, language) };
}

const SCENE_LABEL: Record<ImageSceneType, { bn: string; en: string }> = {
  screenshot_or_document: { bn: 'স্ক্রিনশট বা ডকুমেন্ট', en: 'screenshot or document' },
  photo: { bn: 'ছবি (ফটো)', en: 'photograph' },
  graphic_or_chart: { bn: 'গ্রাফিক/চার্ট', en: 'graphic or chart' },
  dark_flat: { bn: 'অন্ধকার/সমতল', en: 'dark flat surface' },
  light_flat: { bn: 'উজ্জ্বল/সমতল', en: 'light flat surface' },
  unknown: { bn: 'স্পষ্টভাবে শনাক্ত হয়নি', en: 'not confidently identified' },
};

function describeBrightness(brightness: number, bn: boolean): string {
  if (brightness < 0.15) return bn ? 'খুবই অন্ধকার' : 'very dark';
  if (brightness < 0.35) return bn ? 'অন্ধকার' : 'dark';
  if (brightness < 0.62) return bn ? 'মাঝারি উজ্জ্বল' : 'mid-brightness';
  if (brightness < 0.82) return bn ? 'উজ্জ্বল' : 'bright';
  return bn ? 'খুব উজ্জ্বল/সাদা-প্রধান' : 'very bright / mostly white';
}

function describeSaturation(saturation: number, bn: boolean): string {
  if (saturation < 0.08) return bn ? 'প্রায় নিঃশব্দ/গ্রেস্কেল রঙ' : 'nearly grayscale';
  if (saturation < 0.2) return bn ? 'মৃদু রঙ' : 'muted colors';
  if (saturation < 0.45) return bn ? 'স্বাভাবিক রঙ' : 'natural colors';
  return bn ? 'উচ্চ স্যাচুরেশনের প্রাণবন্ত রঙ' : 'highly saturated, vivid colors';
}

function describeDetail(edgeDensity: number, bn: boolean): string {
  if (edgeDensity < 0.02)
    return bn ? 'প্রায় সমতল (খুব কম বিস্তারিত)' : 'almost flat (very little detail)';
  if (edgeDensity < 0.08) return bn ? 'সামান্য বিস্তারিত' : 'lightly detailed';
  if (edgeDensity < 0.2) return bn ? 'স্বাভাবিক বিস্তারিত' : 'moderately detailed';
  return bn ? 'ঘন বিস্তারিত (অনেক প্রান্ত/টেক্সট-ভারী)' : 'highly detailed (many edges / text-heavy)';
}

/**
 * সত্যবাদী সারাংশ — যা মাপা গেছে তাই; কোনো বস্তু/বিষয়বস্তু অনুমান করা হয় না।
 * বাংলা/ইংরেজি, ডায়ালেক্ট কোডসহ (`isBanglaAppLanguage`)।
 */
export function buildVisualSummary(
  result: Omit<ImageAnalysisResult, 'summary'>,
  language?: string
): string {
  const bn = isBanglaAppLanguage(language);
  if (result.pixelCount === 0) {
    return bn
      ? 'ছবির পিক্সেল পড়া যায়নি, তাই দৃশ্য-বিশ্লেষণ করা সম্ভব হয়নি।'
      : 'Image pixels could not be read, so no visual analysis was possible.';
  }
  const palette = result.dominantColors
    .slice(0, 3)
    .map((c) => c.hex)
    .join(', ');
  const coverage = Math.round((result.dominantColors[0]?.share ?? 0) * 100);
  if (bn) {
    return [
      `দৃশ্য-বিশ্লেষণ (পিক্সেল-ভিত্তিক): সম্ভাব্য ধরন — ${SCENE_LABEL[result.sceneType].bn}।`,
      `উজ্জ্বলতা ${describeBrightness(result.brightness, true)}, ${describeSaturation(result.saturation, true)}, ${describeDetail(result.edgeDensity, true)}।`,
      palette ? `প্রধান রঙ ${palette} (শীর্ষ রঙ ছবির প্রায় ${coverage}%)।` : '',
      result.colorVariety > 0.5
        ? 'রঙের বৈচিত্র্য বেশি — একটি রঙে সীমাবদ্ধ নয়।'
        : 'রঙের বৈচিত্র্য কম — সীমিত প্যালেট।',
      'এটি লেখা/অক্ষর-ভিত্তিক বিশ্লেষণ নয়; বস্তু বা বিষয়বস্তুর নাম এখানে অনুমান করা হয়নি।',
    ]
      .filter(Boolean)
      .join(' ');
  }
  return [
    `Pixel-based visual analysis: likely ${SCENE_LABEL[result.sceneType].en}.`,
    `Brightness is ${describeBrightness(result.brightness, false)}, ${describeSaturation(result.saturation, false)}, and ${describeDetail(result.edgeDensity, false)}.`,
    palette ? `Dominant colors ${palette} (top color covers ~${coverage}% of the image).` : '',
    result.colorVariety > 0.5
      ? 'High color variety — the image is not limited to one hue.'
      : 'Low color variety — a narrow palette.',
    'This is a pixel/color/layout analysis, not text recognition; object or subject names are deliberately not guessed here.',
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * মডেলের ভিশন-প্রম্পট। **OCR-প্রথম নয়** — ছবি কী দেখায়, তারপর দরকার হলে লেখা।
 *
 * WHY: আগের সব প্রম্পট বলত "transcribe visible text ... before explaining", ফলে লেখা-কম
 * ছবিতে মডেল OCR-মতো উত্তর দিত এবং দৃশ্য/বস্তু/লেআউট বাদ দিত। এখন ক্রম উল্টে দেওয়া হয়:
 * দৃশ্য → গঠন/লেআউট → রঙ/আলো → *তারপর* লেখা (লেখা থাকলে)। আর OCR টেক্সট পেলে সেটাকে
 * "নিশ্চিত তথ্য" নয়, "OCR থেকে পাওয়া, ভুল থাকতে পারে" হিসেবে ধরতে বলা হয়।
 */
export function buildVisionAnalysisPrompt(params: {
  userQuestion?: string;
  ocrText?: string;
  visual?: Pick<ImageAnalysisResult, 'summary' | 'sceneType'> | null;
  language?: string;
}): string {
  const bn = isBanglaAppLanguage(params.language);
  const question = String(params.userQuestion || '').trim();
  const ocr = String(params.ocrText || '').trim();
  const visualSummary = String(params.visual?.summary || '').trim();

  if (bn) {
    return [
      '[ছবি বিশ্লেষণ — OCR-প্রথম নয়]',
      'প্রথমে ছবিটি আসলে কী দেখাচ্ছে বোঝো: দৃশ্য/বস্তু/ব্যক্তি/নকশা, তারপর গঠন ও লেআউট (কী কোথায়, কী আকারে), তারপর রঙ, আলো ও মুড।',
      'ছবিতে লেখা থাকলে *তারপর* লেখাটা পড়ো — কিন্তু লেখা না থাকলেও দৃশ্য-বিশ্লেষণ অবশ্যই দাও; "কোনো লেখা নেই" বলে থামবে না।',
      visualSummary
        ? `আগে থেকেই মাপা পিক্সেল-তথ্য (সত্য হিসেবে ব্যবহার করো, বাইরের অনুমান নয়): ${visualSummary}`
        : '',
      ocr
        ? `OCR থেকে পাওয়া লেখা (ভুল/অসম্পূর্ণ হতে পারে — দৃশ্যমান হলে যাচাই করে ব্যবহার করো; যেখানে স্পষ্ট নয় অনুমান কোরো না):\n"""\n${ocr.slice(0, 4000)}\n"""`
        : '',
      'অনিশ্চিত কিছু হলে সরাসরি বলো "ছবি থেকে নিশ্চিত বোঝা যাচ্ছে না" — বানানো বর্ণনা দিও না।',
      question
        ? `ব্যবহারকারীর মূল প্রশ্ন: ${question}`
        : 'ব্যবহারকারীর প্রশ্ন না থাকলে ছবিটির পরিষ্কার, গঠনমূলক বর্ণনা দাও।',
    ]
      .filter(Boolean)
      .join('\n');
  }
  return [
    '[IMAGE ANALYSIS — SCENE FIRST, NOT OCR FIRST]',
    'First describe what the image actually shows: the scene, objects, people, and design; then its structure and layout (what is where, at what size); then colors, lighting, and mood.',
    'If there is readable text, read it after that — but never let the absence of text end the analysis. A text-free photo, chart, or diagram must still get a real description.',
    visualSummary
      ? `Pre-measured pixel facts (treat as ground truth, not a guess): ${visualSummary}`
      : '',
    ocr
      ? `Text obtained via OCR (may be wrong or partial — verify against what is visible; do not guess unclear parts):\n"""\n${ocr.slice(0, 4000)}\n"""`
      : '',
    'State plainly when something cannot be determined from the image instead of inventing plausible details.',
    question
      ? `User question: ${question}`
      : 'If the user asked no specific question, give a clear, structured description of the image.',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * ছবির সাথে সরাসরি (স্পষ্ট) প্রশ্ন আছে কি না — না থাকলে UI/সার্ভার ডিফল্ট বর্ণনা-প্রম্পট দেয়।
 */
export function hasExplicitImageQuestion(text?: string | null): boolean {
  const t = String(text || '').trim();
  if (!t) return false;
  if (t.length > 8) return true;
  return /[?？]|(কি|কী|কেমন|কেন|কোথায়|বলো|দেখাও|explain|what|why|how|describe|read)/iu.test(t);
}

/**
 * অডিও (ট্রান্সক্রিপ্টহীন) ফলব্যাক প্রম্পট — ছবির মতোই OCR-নয়, বরং "যা শোনা যাচ্ছে তার
 * বর্ণনা"; ট্রান্সক্রিপ্ট না থাকলে অনুমান করতে বারণ করা হয়।
 */
export function buildAudioAnalysisPrompt(params: { language?: string } = {}): string {
  const bn = isBanglaAppLanguage(params.language);
  return bn
    ? '[অডিও বিশ্লেষণ] আওয়াজ, সুর, ভাষা ও প্রেক্ষাপট বর্ণনা করো। ট্রান্সক্রিপ্ট না থাকলে শব্দের বিষয়বস্তু অনুমান কোরো না — অস্পষ্ট হলে সরাসরি বলো।'
    : '[AUDIO ANALYSIS] Describe what can be heard — sound, tone, language and context. Do not guess the spoken content if no transcript is available; say plainly when it is unclear.';
}
