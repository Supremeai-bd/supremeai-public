import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatAttachment } from '../types';

/**
 * বাংলা মন্তব্য: ব্রাউজার-সাইড ভিজ্যুয়াল বিশ্লেষণ — canvas ডিকোড → ডাউনস্যাম্পল →
 * shared analyzer। এখানে canvas/DOM মক করা হয়, যাতে টেস্ট ব্রাউজার ছাড়াই চলে।
 */

const mocks = vi.hoisted(() => ({
  getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(0) })),
  drawImage: vi.fn(),
  createOcrWorkerText: vi.fn(async () => ({ hasReadableText: true, text: 'OCR TEXT' })),
  extractTextFromImages: vi.fn(async () => ({ hasReadableText: true, text: 'OCR TEXT' })),
}));

vi.mock('./browserOcr', () => ({
  extractTextFromImages: (...args: unknown[]) => mocks.extractTextFromImages(...(args as [])),
}));

function imageAttachment(): ChatAttachment {
  return {
    name: 'cat.png',
    mimeType: 'image/png',
    data: 'data:image/png;base64,AAAA',
  };
}

/**
 * jsdom-এ Image লোড হয় না — তাই `Image` ও canvas কনটেক্সট উভয়ই stub করা হয়।
 * 4×4 ছবি: উপরের অর্ধেক কালো, নিচের অর্ধেক সাদা (অনুভূমিক প্রান্ত তৈরি করে)।
 */
function stubDomForImage() {
  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = 4;
      naturalHeight = 4;
      width = 4;
      height = 4;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        setTimeout(() => this.onload?.(), 0);
      }
    }
  );

  const pixels = new Uint8ClampedArray(4 * 4 * 4);
  for (let i = 0; i < 16; i++) {
    const dark = i < 8;
    const v = dark ? 20 : 240;
    pixels[i * 4] = v;
    pixels[i * 4 + 1] = v;
    pixels[i * 4 + 2] = v;
    pixels[i * 4 + 3] = 255;
  }
  mocks.getImageData.mockReturnValue({ data: pixels } as never);

  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'medium',
    drawImage: mocks.drawImage,
    getImageData: mocks.getImageData,
  } as unknown as CanvasRenderingContext2D);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  mocks.extractTextFromImages.mockClear();
  mocks.getImageData.mockClear();
  mocks.drawImage.mockClear();
});

describe('sampleImagePixels', () => {
  it('decodes, downsamples and returns real RGBA samples', async () => {
    stubDomForImage();
    const { sampleImagePixels } = await import('./imageVisualAnalysis');
    const sampled = await sampleImagePixels('data:image/png;base64,AAAA');
    expect(sampled).not.toBeNull();
    expect(sampled!.width).toBe(4);
    expect(sampled!.height).toBe(4);
    expect(sampled!.pixels).toHaveLength(16);
    expect(sampled!.pixels[0]).toEqual([20, 20, 20, 255]);
    expect(mocks.drawImage).toHaveBeenCalled();
  });

  it('returns null instead of throwing when the image cannot be decoded', async () => {
    vi.stubGlobal(
      'Image',
      class {
        naturalWidth = 0;
        naturalHeight = 0;
        width = 0;
        height = 0;
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_value: string) {
          setTimeout(() => this.onerror?.(), 0);
        }
      }
    );
    const { sampleImagePixels } = await import('./imageVisualAnalysis');
    await expect(sampleImagePixels('data:image/png;base64,BAD')).resolves.toBeNull();
  });
});

describe('analyzeImagesForChat', () => {
  it('analyzes image pixels WITHOUT requiring OCR (the actual bug)', async () => {
    stubDomForImage();
    const { analyzeImagesForChat } = await import('./imageVisualAnalysis');
    const out = await analyzeImagesForChat({
      attachments: [imageAttachment()],
      language: 'en',
      runOcr: false,
    });
    expect(out.result).not.toBeNull();
    expect(out.result!.pixelCount).toBe(16);
    expect(out.ocrAttempted).toBe(false);
    expect(out.ocrText).toBe('');
    // OCR কখনো ডাকা হয়নি — এটাই মূল ফিক্স: লেখা-নেই ছবিতেও বিশ্লেষণ হয়
    expect(mocks.extractTextFromImages).not.toHaveBeenCalled();
    expect(out.result!.summary).toContain('pixel');
  });

  it('treats OCR as supporting evidence when explicitly requested', async () => {
    stubDomForImage();
    const { analyzeImagesForChat } = await import('./imageVisualAnalysis');
    const out = await analyzeImagesForChat({
      attachments: [imageAttachment()],
      language: 'en',
      runOcr: true,
    });
    expect(out.ocrAttempted).toBe(true);
    expect(out.ocrText).toBe('OCR TEXT');
    expect(out.result).not.toBeNull();
  });

  it('still analyzes when OCR fails', async () => {
    stubDomForImage();
    mocks.extractTextFromImages.mockRejectedValueOnce(new Error('tesseract unavailable'));
    const { analyzeImagesForChat } = await import('./imageVisualAnalysis');
    const out = await analyzeImagesForChat({
      attachments: [imageAttachment()],
      language: 'en',
      runOcr: true,
    });
    expect(out.ocrText).toBe('');
    expect(out.result!.pixelCount).toBeGreaterThan(0);
  });

  it('ignores non-image attachments and reports multi-image context honestly', async () => {
    stubDomForImage();
    const { analyzeImagesForChat } = await import('./imageVisualAnalysis');
    const out = await analyzeImagesForChat({
      attachments: [
        imageAttachment(),
        { name: 'notes.txt', mimeType: 'text/plain', data: 'data:text/plain;base64,QQ==' },
      ],
      language: 'en',
    });
    expect(out.result).not.toBeNull();
    expect(out.result!.summary).not.toContain('2 images analyzed');
  });
});

describe('buildMeasuredImageNote', () => {
  it('produces a ground-truth note, caches it, and returns null off-DOM', async () => {
    stubDomForImage();
    const { buildMeasuredImageNote } = await import('./imageVisualAnalysis');
    const note = await buildMeasuredImageNote(imageAttachment(), 'en');
    expect(note).toBeTruthy();
    expect(note!).toContain('[MEASURED IMAGE FACTS');
    expect(note!).toContain('brightness');
    expect(note!).toContain('dominant palette');

    const callsBefore = mocks.getImageData.mock.calls.length;
    const cached = await buildMeasuredImageNote(imageAttachment(), 'en');
    expect(cached).toBe(note);
    // ক্যাশ থেকে দেওয়া হয়েছে — আবার canvas পড়া হয়নি
    expect(mocks.getImageData.mock.calls.length).toBe(callsBefore);
  });

  it('returns null for non-image attachments without touching the canvas', async () => {
    const { buildMeasuredImageNote } = await import('./imageVisualAnalysis');
    const note = await buildMeasuredImageNote(
      { name: 'report.pdf', mimeType: 'application/pdf', data: 'data:application/pdf;base64,QQ==' },
      'en'
    );
    expect(note).toBeNull();
  });
});

describe('buildChatImagePrompt', () => {
  it('merges user question, measured facts and OCR into a scene-first prompt', async () => {
    const { buildChatImagePrompt } = await import('./imageVisualAnalysis');
    const prompt = buildChatImagePrompt({
      analysis: {
        result: {
          pixelCount: 16,
          averageColor: { r: 130, g: 130, b: 130 },
          dominantColors: [{ r: 20, g: 20, b: 20, share: 0.5, hex: '#141414' }],
          brightness: 0.4,
          contrast: 0.3,
          saturation: 0,
          colorVariety: 0,
          edgeDensity: 0.2,
          horizontalEdgeRatio: 0.9,
          verticalEdgeRatio: 0.1,
          sceneType: 'screenshot_or_document',
          summary: 'Brightness is mid-brightness, nearly grayscale, highly detailed.',
        },
        ocrText: 'Invoice #42',
        ocrAttempted: true,
      },
      userQuestion: 'What does this show?',
      language: 'en',
    });
    expect(prompt).toContain('First describe what the image actually shows');
    expect(prompt).toContain('Pre-measured pixel facts');
    expect(prompt).toContain('Invoice #42');
    expect(prompt).toContain('What does this show?');
  });
});
