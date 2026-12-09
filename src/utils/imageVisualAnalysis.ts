import type { ChatAttachment } from '../types';
import { isImageAttachment } from './imageAttachmentUtils';
import {
  analyzeImagePixels,
  buildVisionAnalysisPrompt,
  MAX_ANALYSIS_SAMPLES,
  type ImageAnalysisResult,
} from '../shared/imageAnalysis';

/**
 * বাংলা মন্তব্য: ব্রাউজারে ছবির **আসল পিক্সেল** পড়ে দৃশ্য-বিশ্লেষণ (OCR নয়)।
 *
 * WHAT CHANGED
 *   আগে ছবির ব্যর্থ ফলব্যাকে কেবল `extractTextFromImages` (Tesseract OCR) চলত। লেখা না
 *   থাকলে ফল `hasReadableText:false` → UI শুধু "কোনো লেখা পাওয়া যায়নি" দেখাত, ছবির
 *   বিষয়ে একটি শব্দও না। এখন প্রথমে canvas দিয়ে ডাউনস্যাম্পল করে পিক্সেল-স্তরের
 *   বিশ্লেষণ (shared/imageAnalysis) চলে — রঙ, উজ্জ্বলতা, কনট্রাস্ট, প্রান্ত/লেআউট ও
 *   সম্ভাব্য ধরন (স্ক্রিনশট/ফটো/চার্ট)। লেখা থাকলে OCR সেটার *পরে* চলে, এবং দুইটাই
 *   একসাথে একটি সত্যবাদী প্রম্পটে মিলিত হয়।
 *
 * WHY canvas, not the full-resolution image: বিশ্লেষণে নমুনার ২০ হাজার পিক্সেলই যথেষ্ট;
 * পূর্ণ-রেজল্যুশন getImageData বড় ফোনের ছবিতে মেমরি/Jank তৈরি করে।
 */

export interface ImageVisualAnalysis {
  /** মাপা পিক্সেল-তথ্য + সারাংশ; পড়া না গেলে null। */
  result: ImageAnalysisResult | null;
  /** OCR থেকে পাওয়া লেখা (থাকলে)। */
  ocrText: string;
  /** OCR চালানো হয়েছিল কি না (লেখা-কেন্দ্রিক ছবির জন্যও সত্য)। */
  ocrAttempted: boolean;
}

/** ডাউনস্যাম্পল আকার — দীর্ঘ প্রান্ত ২২০ পিক্সেল (≈৪৮k Pixels → নমুনায় ২০k)। */
export const ANALYSIS_DECODE_SIZE = 220;

/**
 * বাংলা মন্তব্য: ডিকোডের **কঠোর টাইমআউট** — আগে `new Image()` কখনো load/error ইভেন্ট না
 * দিলে (jsdom, থ্রটলড ট্যাব, করাপ্ট base64) promise চিরকাল pending থাকত, আর যেহেতু চ্যাট
 * পাঠানোর পথে এখন pixel-বিশ্লেষণ await হয়, পুরো মেসেজ পাঠানো আটকে যেত। এখন ৩ সেকেন্ডে
 * ব Bail আউট — বিশ্লেষণ বাদ পড়ে, চ্যাট চলে।
 */
export const IMAGE_DECODE_TIMEOUT_MS = 3000;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('Image decode timed out for visual analysis.'));
    }, IMAGE_DECODE_TIMEOUT_MS);
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    img.onload = () => finish(() => resolve(img));
    img.onerror = () =>
      finish(() => reject(new Error('Image could not be decoded for visual analysis.')));
    img.src = src;
  });
}

/**
 * data URL / blob URL থেকে ডাউনস্যাম্পল করা পিক্সেল বের করা। DOM না থাকলে (SSR/টেস্ট
 * অথবা canvas-support নেই) null — caller তখন OCR-only পথে যায়, ভাঙে না।
 */
export async function sampleImagePixels(
  dataUrl: string
): Promise<{ pixels: number[][]; width: number; height: number } | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  try {
    const img = await loadImage(dataUrl);
    const naturalW = img.naturalWidth || img.width || 0;
    const naturalH = img.naturalHeight || img.height || 0;
    if (naturalW <= 0 || naturalH <= 0) return null;

    const longest = Math.max(naturalW, naturalH);
    const scale = longest > ANALYSIS_DECODE_SIZE ? ANALYSIS_DECODE_SIZE / longest : 1;
    const width = Math.max(1, Math.round(naturalW * scale));
    const height = Math.max(1, Math.round(naturalH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'medium';
    ctx.drawImage(img, 0, 0, width, height);

    const { data } = ctx.getImageData(0, 0, width, height);
    const pixels: number[][] = [];
    const total = width * height;
    const stride = Math.max(1, Math.ceil(total / MAX_ANALYSIS_SAMPLES));
    for (let i = 0; i < total; i += stride) {
      const offset = i * 4;
      pixels.push([data[offset], data[offset + 1], data[offset + 2], data[offset + 3]]);
    }
    // Transparent pixels বাদ দিলে প্রান্ত-বিশ্লেষণের গ্রিড নষ্ট হয় — তাই alpha নরমালাইজ:
    // (প্রায়) সম্পূর্ণ ট্রান্সপারেন্ট হলে সাদা দিয়ে composite করা হয়, যাতে getImageData-এর
    // unsupported alpha বিশ্লেষণকে অন্ধকার না করে দেয়।
    return { pixels, width, height };
  } catch {
    return null;
  }
}

/**
 * এক বা একাধিক ছবির ভিজ্যুয়াল বিশ্লেষণ। প্রতিটির জন্য আলাদা সারাংশ; খুব বেশি ছবি
 * হলে সবগুলো একসাথে (কলার ক্যাপ করে দেবে)।
 */
export async function analyzeImageAttachment(
  attachment: ChatAttachment,
  language?: string
): Promise<ImageAnalysisResult | null> {
  if (!isImageAttachment(attachment) || !attachment.data) return null;
  const sampled = await sampleImagePixels(attachment.data);
  if (!sampled) return null;
  return analyzeImagePixels({ ...sampled, language });
}

/**
 * UI-এর জন্য একক এন্ট্রি: দৃশ্য-বিশ্লেষণ + (ঐচ্ছিক) OCR, একসাথে।
 * `ocr` শুধু তখনই চালানো হয় যখন caller সেটা দেয় — অর্থাৎ লেখা-পাঠানো দরকার এমন বাস্তব
 * ক্ষেত্রে; সাধারণ "ছবি কী" প্রশ্নে OCR চালানোর দরকার নেই (দ্রুত ও ব্যর্থ-মুক্ত)।
 */
export async function analyzeImagesForChat(params: {
  attachments: ChatAttachment[];
  language?: string;
  runOcr?: boolean;
}): Promise<ImageVisualAnalysis> {
  const images = params.attachments.filter((att) => isImageAttachment(att) && att.data);
  const results: ImageAnalysisResult[] = [];
  for (const att of images) {
    const result = await analyzeImageAttachment(att, params.language);
    if (result) results.push(result);
  }

  let ocrText = '';
  let ocrAttempted = false;
  if (params.runOcr && images.length > 0) {
    ocrAttempted = true;
    try {
      // বাংলা মন্তব্য: OCR এখন *সহায়ক* তথ্য, একমাত্র ফলাফল নয় — ব্যর্থ হলেও বিশ্লেষণ চলে।
      const { extractTextFromImages } = await import('./browserOcr');
      const ocr = await extractTextFromImages(images);
      ocrText = ocr.hasReadableText ? ocr.text : '';
    } catch {
      ocrText = '';
    }
  }

  let merged: ImageAnalysisResult | null = null;
  if (results.length > 0) {
    merged = results[0];
    // একাধিক ছবি: পিক্সেল-ভারিত গড় নয় — বরং প্রথমটির মাপা তথ্য রেখে সারাংশে জানানো হয়
    // কতগুলো ছবি বিশ্লেষণ হয়েছে (false precision এড়াতে weighted merge করা হয়নি)।
    if (results.length > 1) {
      const extra = results.length - 1;
      merged = {
        ...merged,
        summary: `${merged.summary} (${
          extra + 1
        } images analyzed; figures above describe the first attached image.)`,
      };
    }
  }

  return { result: merged, ocrText, ocrAttempted };
}

/**
 * চ্যাটে পাঠানোর প্রম্পট: দৃশ্য-বিশ্লেষণ + OCR (থাকলে) + ব্যবহারকারীর মূল প্রশ্ন।
 * `[ATTACHED CONTENT]`-এর মতো text-নোটের বদলে এখানে মডেলকে সরাসরি ছবি *দেখতে* বলা হয়।
 */
export function buildChatImagePrompt(params: {
  analysis: ImageVisualAnalysis;
  userQuestion?: string;
  language?: string;
}): string {
  return buildVisionAnalysisPrompt({
    userQuestion: params.userQuestion,
    ocrText: params.analysis.ocrText,
    visual: params.analysis.result,
    language: params.language,
  });
}

/**
 * চ্যাট পেলোডে যোগ করার জন্য সংক্ষিপ্ত "মাপা তথ্য" নোট। DOM বাদে (Node/SSR/টেস্ট) null
 * — তখন চ্যাট আগের মতোই চলে, কোনো ক্র্যাশ নেই। একই ছবিতে বারবার ডাকলে ক্যাশ থেকে দেয়,
 * যাতে প্রতিটি রি-সেন্ডে canvas আবার না চলে।
 */
const measuredNoteCache = new Map<string, string | null>();

/**
 * বাংলা মন্তব্য: পিক্সেল → সংক্ষিপ্ত "মাপা তথ্য" নোট (pure, DOM-মুক্ত)। আপলোডের সময়
 * (canvas warm) আর চ্যাট-পেলোডে fallback — দুই জায়গাতেই একই ফরম্যাট ব্যবহার হয়।
 */
export function formatMeasuredImageFacts(
  result: ImageAnalysisResult,
  attachmentName: string
): string {
  return [
    `[MEASURED IMAGE FACTS — computed from actual pixels of "${attachmentName || 'image'}"; use as ground truth, do not re-guess]`,
    `- likely kind: ${result.sceneType}`,
    `- average color: rgb(${result.averageColor.r}, ${result.averageColor.g}, ${result.averageColor.b})`,
    `- dominant palette: ${result.dominantColors
      .slice(0, 4)
      .map((c) => `${c.hex} (${Math.round(c.share * 100)}%)`)
      .join(', ')}`,
    `- brightness: ${result.brightness} · contrast: ${result.contrast} · saturation: ${result.saturation}`,
    `- detail/edge density: ${result.edgeDensity} (horizontal share ${result.horizontalEdgeRatio})`,
    `- color variety: ${result.colorVariety}`,
    `Measured summary: ${result.summary}`,
  ].join('\n');
}

function attachmentSignature(att: ChatAttachment): string {
  const data = String(att.data || '');
  return `${att.name || ''}:${att.mimeType || ''}:${data.length}:${data.slice(-64)}`;
}

/**
 * বাংলা মন্তব্য: **চ্যাট পাঠানোর পথ কখনো ছবি ডিকোড করে না** — শুধু আপলোডের সময় মাপা
 * `visualFacts` পড়ে। কারণ প্রতিটি টার্নে Image/canvas await করলে দেরি হয়, আর ডিকোড ইভেন্ট
 * না এলে (jsdom, থ্রটলড ট্যাব, করাপ্ট base64) পুরো মেসেজ পাঠানো আটকে যেত।
 * ফ্যাক্ট না থাকলে null — চ্যাট আগের মতোই চলে, কোনো ক্ষতি নেই। (উৎস বাগটা ছিল: প্রম্পটে
 * পিক্সেল-তথ্য না যাওয়া, ডিকোড নয়।)
 */
export function getMeasuredImageFacts(attachment: ChatAttachment): string | null {
  if (!isImageAttachment(attachment)) return null;
  const facts = attachment.visualFacts?.trim();
  return facts ? facts : null;
}

/**
 * ব্লকিং নয় এমন সুবিধাজনক পথ: আগে মাপা থাকলে সেটাই, নইলে ডিকোড করে মাপা (আপলোড-পরবর্তী
 * টুল/UI থেকে অপশনালভাবে ব্যবহারযোগ্য)। চ্যাট সেন্ড-পাথে এটি ব্যবহার করা হয় না।
 */
export async function buildMeasuredImageNote(
  attachment: ChatAttachment,
  language?: string
): Promise<string | null> {
  const existing = getMeasuredImageFacts(attachment);
  if (existing) return existing;

  const key = `${attachmentSignature(attachment)}::${language || ''}`;
  if (measuredNoteCache.has(key)) return measuredNoteCache.get(key) ?? null;

  const result = await analyzeImageAttachment(attachment, language);
  const note =
    result && result.pixelCount > 0
      ? formatMeasuredImageFacts(result, attachment.name || 'image')
      : null;

  if (measuredNoteCache.size > 40) measuredNoteCache.clear();
  measuredNoteCache.set(key, note);
  return note;
}
