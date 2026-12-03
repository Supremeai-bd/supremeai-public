// বাংলা মন্তব্য: এই মডিউল শুধু PDF upload-এর সময় লোড হয়; সাধারণ chat startup-এ নয়।
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import type { Worker as OcrWorker } from 'tesseract.js';
import { MAX_PDF_BYTES, PDF_TOTAL_TIMEOUT_MS } from './pdfExtractionLimits';

const MAX_PAGES = 24;
const MAX_OCR_PAGES = 4;
const MAX_CANVAS_PIXELS = 4_000_000;
const STEP_TIMEOUT_MS = 30_000;
let extractionActive = false;

function cancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('PDF extraction cancelled', 'AbortError');
}

async function deadline<T>(
  promise: Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        onAbort = () => reject(new DOMException('PDF extraction cancelled', 'AbortError'));
        signal?.addEventListener('abort', onAbort, { once: true });
        if (signal?.aborted) onAbort();
        timer = setTimeout(
          () => reject(new Error('PDF extraction timed out')),
          Math.max(0, timeoutMs)
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
    if (onAbort) signal?.removeEventListener('abort', onAbort);
  }
}

export async function extractPdfDocumentText(
  bytes: Uint8Array,
  maxChars: number,
  signal?: AbortSignal
): Promise<string> {
  cancelled(signal);
  if (bytes.byteLength > MAX_PDF_BYTES) throw new Error('PDF exceeds 20 MiB extraction limit');
  // বাংলা মন্তব্য: queue-তে বড় buffer ধরে না রেখে concurrent extraction স্পষ্টভাবে reject করি।
  if (extractionActive) throw new Error('Another PDF extraction is already in progress');
  extractionActive = true;
  const expires = Date.now() + PDF_TOTAL_TIMEOUT_MS;
  const run = <T>(promise: Promise<T>) =>
    deadline(promise, Math.min(STEP_TIMEOUT_MS, expires - Date.now()), signal);
  let loading: ReturnType<typeof getDocument> | undefined;
  let ocr: OcrWorker | undefined;
  let lateOcrCleanup: Promise<unknown> | undefined;
  let ocrUnavailable = false;
  let scannedPages = 0;
  let result = '';
  try {
    GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
    loading = getDocument({
      data: bytes.slice(),
      useSystemFonts: true,
      maxImageSize: 20_000_000,
      canvasMaxAreaInBytes: 16 * 1024 * 1024,
      stopAtErrors: true,
    });
    const pdf = await run(loading.promise);
    for (
      let index = 1;
      index <= Math.min(pdf.numPages, MAX_PAGES) && result.length < maxChars;
      index++
    ) {
      cancelled(signal);
      if (Date.now() >= expires) throw new Error('PDF extraction timed out');
      const page = await run(pdf.getPage(index));
      try {
        const content = await run(page.getTextContent());
        let text = content.items
          .map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : ''))
          .join('')
          .trim();
        if (!text && !ocrUnavailable && scannedPages < MAX_OCR_PAGES) {
          scannedPages++;
          const canvas = document.createElement('canvas');
          let render: ReturnType<typeof page.render> | undefined;
          try {
            const base = page.getViewport({ scale: 1 });
            if (!Number.isFinite(base.width * base.height) || base.width <= 0 || base.height <= 0) {
              throw new Error('Invalid PDF page dimensions');
            }
            const scale = Math.min(
              2,
              Math.sqrt(MAX_CANVAS_PIXELS / (base.width * base.height)),
              4096 / base.width,
              4096 / base.height
            );
            const viewport = page.getViewport({ scale });
            canvas.width = Math.max(1, Math.floor(viewport.width));
            canvas.height = Math.max(1, Math.floor(viewport.height));
            const context = canvas.getContext('2d');
            if (!context) throw new Error('Canvas unavailable for PDF OCR');
            render = page.render({ canvas, canvasContext: context, viewport });
            await run(render.promise);
            if (!ocr) {
              const { createBrowserOcrWorker } = await run(import('./browserOcrWorker'));
              cancelled(signal);
              const pending = createBrowserOcrWorker('ben+eng');
              try {
                ocr = await run(pending);
              } catch (error) {
                // বাংলা মন্তব্য: timeout/cancel-এর পরে initialize হলেও orphan worker রাখব না।
                lateOcrCleanup = pending.then((worker) => worker.terminate());
                void lateOcrCleanup.catch(() => {});
                throw error;
              }
            }
            const recognized = await run(ocr.recognize(canvas));
            text = recognized.data.text.trim();
          } catch (error) {
            cancelled(signal);
            if (Date.now() >= expires)
              throw new Error('PDF extraction timed out', { cause: error });
            ocrUnavailable = true;
            console.warn('PDF OCR unavailable:', error);
          } finally {
            try {
              render?.cancel();
            } finally {
              canvas.width = canvas.height = 0;
            }
          }
        }
        if (text) result = (result + (result ? '\n\n' : '') + text).slice(0, maxChars);
      } finally {
        page.cleanup();
      }
    }
    return result;
  } finally {
    // বাংলা মন্তব্য: caller সর্বোচ্চ ৫ সেকেন্ড অপেক্ষা করবে, কিন্তু hung/late worker থাকা অবস্থায়
    // নতুন extraction খুলব না—বারবার upload দিয়ে orphan worker জমতে দেওয়া যাবে না।
    const cleanup = Promise.allSettled([
      Promise.resolve().then(() => ocr?.terminate()),
      Promise.resolve().then(() => loading?.destroy()),
      lateOcrCleanup,
    ]).then((results) => {
      if (results.some((result) => result.status === 'rejected')) {
        throw new Error('PDF resource cleanup failed; reload before extracting another PDF');
      }
      extractionActive = false;
    });
    await deadline(cleanup, 5_000);
  }
}
