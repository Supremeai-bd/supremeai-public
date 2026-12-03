// বাংলা মন্তব্য: এই মডিউল শুধু PDF upload-এর সময় লোড হয়; সাধারণ chat startup-এ নয়।
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import type { Worker as OcrWorker } from 'tesseract.js';

const MAX_PDF_BYTES = 20 * 1024 * 1024;
const MAX_PAGES = 24;
const MAX_OCR_PAGES = 4;
const MAX_CANVAS_PIXELS = 4_000_000;
const STEP_TIMEOUT_MS = 30_000;

async function deadline<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('PDF extraction timed out')), STEP_TIMEOUT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function createOcrWorker(): Promise<OcrWorker> {
  const { createBrowserOcrWorker } = await import('./browserOcrWorker');
  const pending = createBrowserOcrWorker('ben+eng');
  try {
    return await deadline(pending);
  } catch (error) {
    // বাংলা মন্তব্য: initialization দেরিতে শেষ হলেও অনাথ worker রেখে দেব না।
    void pending.then((worker) => worker.terminate()).catch(() => {});
    throw error;
  }
}

export async function extractPdfDocumentText(bytes: Uint8Array, maxChars: number): Promise<string> {
  if (bytes.byteLength > MAX_PDF_BYTES) throw new Error('PDF exceeds 20 MiB extraction limit');
  GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  const loading = getDocument({
    // বাংলা মন্তব্য: PDF.js worker buffer transfer করে; caller-এর byte array detach করা চলবে না।
    data: bytes.slice(),
    useSystemFonts: true,
    maxImageSize: 20_000_000,
    canvasMaxAreaInBytes: 16 * 1024 * 1024,
    stopAtErrors: true,
  });
  let ocr: OcrWorker | undefined;
  let ocrUnavailable = false;
  let scannedPages = 0;
  let result = '';
  try {
    const pdf = await deadline(loading.promise);
    for (
      let index = 1;
      index <= Math.min(pdf.numPages, MAX_PAGES) && result.length < maxChars;
      index++
    ) {
      const page = await deadline(pdf.getPage(index));
      try {
        const content = await deadline(page.getTextContent());
        let text = content.items
          .map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : ''))
          .join('')
          .trim();
        // বাংলা মন্তব্য: digital text থাকলে OCR নয়; mixed PDF-এ শুধু text-বিহীন পেজ render হবে।
        if (!text && !ocrUnavailable && scannedPages < MAX_OCR_PAGES) {
          scannedPages++;
          const canvas = document.createElement('canvas');
          let render: ReturnType<typeof page.render> | undefined;
          try {
            const base = page.getViewport({ scale: 1 });
            const scale = Math.min(2, Math.sqrt(MAX_CANVAS_PIXELS / (base.width * base.height)));
            const viewport = page.getViewport({ scale });
            canvas.width = Math.max(1, Math.floor(viewport.width));
            canvas.height = Math.max(1, Math.floor(viewport.height));
            const context = canvas.getContext('2d');
            if (!context) throw new Error('Canvas unavailable for PDF OCR');
            render = page.render({ canvas, canvasContext: context, viewport });
            await deadline(render.promise);
            ocr ??= await createOcrWorker();
            const recognized = await deadline(ocr.recognize(canvas));
            text = recognized.data.text.trim();
          } catch (error) {
            // বাংলা মন্তব্য: OCR/network ব্যর্থতায় আগে পাওয়া digital text হারাব না; বাকি text layer চলবে।
            ocrUnavailable = true;
            console.warn('PDF OCR unavailable:', error);
          } finally {
            render?.cancel();
            canvas.width = canvas.height = 0;
          }
        }
        if (text) result = (result + (result ? '\n\n' : '') + text).slice(0, maxChars);
      } finally {
        page.cleanup();
      }
    }
    return result;
  } finally {
    // বাংলা মন্তব্য: একটি cleanup ব্যর্থ হলেও অন্য worker-এর cleanup অবশ্যই চেষ্টা হবে।
    try {
      await ocr?.terminate();
    } finally {
      await loading.destroy();
    }
  }
}
