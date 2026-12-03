import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getDocument: vi.fn(),
  createWorker: vi.fn(),
  options: { workerSrc: '' },
}));
vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => ({
  getDocument: mocks.getDocument,
  GlobalWorkerOptions: mocks.options,
}));
vi.mock('tesseract.js', () => ({ createWorker: mocks.createWorker, OEM: { LSTM_ONLY: 1 } }));
let extractPdfText: typeof import('./documentTextExtractor').extractPdfText;
let extractDocumentTextFromFile: typeof import('./documentTextExtractor').extractDocumentTextFromFile;
let extractPdfDocumentText: typeof import('./pdfTextExtractor').extractPdfDocumentText;

function page(text = '') {
  return {
    getTextContent: vi.fn(async () => ({ items: [{ str: text, hasEOL: false }] })),
    getViewport: vi.fn(({ scale }: { scale: number }) => ({
      width: 1000 * scale,
      height: 2000 * scale,
    })),
    render: vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() })),
    cleanup: vi.fn(),
  };
}
function documentWith(pages: ReturnType<typeof page>[]) {
  const getPage = vi.fn(async (index: number) => pages[index - 1]);
  const task = {
    promise: Promise.resolve({ numPages: pages.length, getPage }),
    destroy: vi.fn(async () => {}),
  };
  mocks.getDocument.mockReturnValue(task);
  return { task, getPage };
}
const bytes = new Uint8Array([1, 2, 3]);
let worker: { recognize: ReturnType<typeof vi.fn>; terminate: ReturnType<typeof vi.fn> };
beforeEach(async () => {
  // বাংলা মন্তব্য: cleanup rejection ইচ্ছাকৃতভাবে module gate বন্ধ রাখে; প্রতি test আলাদা module instance পাবে।
  vi.resetModules();
  ({ extractPdfText, extractDocumentTextFromFile } = await import('./documentTextExtractor'));
  ({ extractPdfDocumentText } = await import('./pdfTextExtractor'));
  vi.clearAllMocks();
  worker = {
    recognize: vi.fn(async () => ({ data: { text: 'বাংলা OCR' } })),
    terminate: vi.fn(async () => {}),
  };
  mocks.createWorker.mockResolvedValue(worker);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    {} as CanvasRenderingContext2D
  );
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Bounded PDF extraction and OCR lifecycle', () => {
  it('routes the public extractor to PDF.js and preserves Unicode without OCR', async () => {
    const first = page('বাংলা নথি');
    const { task } = documentWith([first]);
    expect(await extractPdfText(bytes)).toBe('বাংলা নথি');
    expect(mocks.getDocument.mock.calls[0][0].data).toEqual(bytes);
    expect(mocks.getDocument.mock.calls[0][0].data).not.toBe(bytes);
    expect(mocks.options.workerSrc).toContain('pdf.worker.min.mjs');
    expect(mocks.createWorker).not.toHaveBeenCalled();
    expect(first.cleanup).toHaveBeenCalledOnce();
    expect(task.destroy).toHaveBeenCalledOnce();
  });

  it('OCRs only blank pages, reuses a Bengali/English worker and releases canvas memory', async () => {
    const pages = [page('digital'), page(), page()];
    const { task } = documentWith(pages);
    expect(await extractPdfText(bytes)).toBe('digital\n\nবাংলা OCR\n\nবাংলা OCR');
    expect(mocks.createWorker).toHaveBeenCalledOnce();
    expect(mocks.createWorker).toHaveBeenCalledWith(
      'ben+eng',
      1,
      expect.objectContaining({ workerBlobURL: false })
    );
    expect(pages[0].render).not.toHaveBeenCalled();
    expect(worker.recognize).toHaveBeenCalledTimes(2);
    const rendered = pages[1].render.mock.calls[0] as unknown as [
      { canvas: HTMLCanvasElement; viewport: { width: number; height: number } },
    ];
    expect(rendered[0].viewport.width * rendered[0].viewport.height).toBeLessThanOrEqual(4_000_001);
    expect(rendered[0].canvas.width).toBe(0);
    expect(rendered[0].canvas.height).toBe(0);
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(task.destroy).toHaveBeenCalledOnce();
  });

  it('caps output and stops fetching pages once the character budget is full', async () => {
    const { getPage } = documentWith([page('x'.repeat(20_000)), page('not visited')]);
    expect(await extractPdfText(bytes)).toHaveLength(16_000);
    expect(getPage).toHaveBeenCalledTimes(1);
  });

  it('limits parsing to 24 pages and OCR to four pages', async () => {
    const { getPage } = documentWith(Array.from({ length: 30 }, () => page()));
    await extractPdfText(bytes);
    expect(getPage).toHaveBeenCalledTimes(24);
    expect(worker.recognize).toHaveBeenCalledTimes(4);
  });

  it('rejects oversized input before allocating PDF or OCR workers', async () => {
    await expect(extractPdfText(new Uint8Array(20 * 1024 * 1024 + 1))).rejects.toThrow('20 MiB');
    expect(mocks.getDocument).not.toHaveBeenCalled();
  });

  it('keeps digital text when OCR fails, without retrying OCR on later pages', async () => {
    worker.recognize.mockRejectedValue(new Error('offline'));
    const { task } = documentWith([page('before'), page(), page(), page('after')]);
    expect(await extractPdfText(bytes)).toBe('before\n\nafter');
    expect(worker.recognize).toHaveBeenCalledOnce();
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(task.destroy).toHaveBeenCalledOnce();
  });

  it('destroys the PDF worker and cleans a page on text extraction failure', async () => {
    const first = page();
    first.getTextContent.mockRejectedValue(new Error('bad content'));
    const { task } = documentWith([first]);
    await expect(extractPdfText(bytes)).rejects.toThrow('bad content');
    expect(first.cleanup).toHaveBeenCalledOnce();
    expect(task.destroy).toHaveBeenCalledOnce();
  });

  it('destroys the PDF worker even if OCR termination rejects', async () => {
    worker.terminate.mockRejectedValue(new Error('termination failed'));
    const { task } = documentWith([page()]);
    await expect(extractPdfText(bytes)).rejects.toThrow('PDF resource cleanup failed');
    await expect(extractPdfDocumentText(bytes, 100)).rejects.toThrow('already in progress');
    expect(task.destroy).toHaveBeenCalledOnce();
  });

  it('cancels a stalled render and releases its canvas/page', async () => {
    vi.useFakeTimers();
    const first = page();
    const cancel = vi.fn();
    first.render.mockReturnValue({ promise: new Promise(() => {}), cancel });
    const { task } = documentWith([first]);
    const pending = extractPdfDocumentText(bytes, 100);
    await vi.advanceTimersByTimeAsync(30_001);
    expect(await pending).toBe('');
    expect(cancel).toHaveBeenCalledOnce();
    expect(first.cleanup).toHaveBeenCalledOnce();
    expect(task.destroy).toHaveBeenCalledOnce();
  });

  it('terminates an OCR worker that initializes after the deadline', async () => {
    vi.useFakeTimers();
    let resolve!: (value: typeof worker) => void;
    mocks.createWorker.mockReturnValue(
      new Promise((done) => {
        resolve = done;
      })
    );
    documentWith([page()]);
    const pending = extractPdfDocumentText(bytes, 100);
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(30_001);
    const assertion = expect(pending).rejects.toThrow('timed out');
    await vi.advanceTimersByTimeAsync(5_001);
    await assertion;
    await expect(extractPdfDocumentText(bytes, 100)).rejects.toThrow('already in progress');
    resolve(worker);
    await vi.advanceTimersByTimeAsync(1);
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('times out a stalled document load and destroys its loading task', async () => {
    vi.useFakeTimers();
    const destroy = vi.fn(async () => {});
    mocks.getDocument.mockReturnValue({ promise: new Promise(() => {}), destroy });
    const assertion = expect(extractPdfDocumentText(bytes, 100)).rejects.toThrow('timed out');
    await vi.advanceTimersByTimeAsync(30_001);
    await assertion;
    expect(destroy).toHaveBeenCalledOnce();
  });
  it('rejects oversized File before reading its arrayBuffer', async () => {
    const arrayBuffer = vi.fn();
    const file = {
      name: 'large.pdf',
      type: 'application/pdf',
      size: 21 * 1024 * 1024,
      arrayBuffer,
    } as unknown as File;
    await expect(extractDocumentTextFromFile(file)).rejects.toThrow('20 MiB');
    expect(arrayBuffer).not.toHaveBeenCalled();
    expect(mocks.getDocument).not.toHaveBeenCalled();
  });

  it('aborts a stalled render and cleans all allocated resources', async () => {
    const controller = new AbortController();
    const first = page();
    const cancel = vi.fn();
    first.render.mockReturnValue({ promise: new Promise(() => {}), cancel });
    const { task } = documentWith([first]);
    const pending = extractPdfDocumentText(bytes, 100, controller.signal);
    const assertion = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await vi.dynamicImportSettled();
    controller.abort();
    await assertion;
    expect(cancel).toHaveBeenCalledOnce();
    expect(first.cleanup).toHaveBeenCalledOnce();
    expect(task.destroy).toHaveBeenCalledOnce();
  });

  it('rejects concurrent extraction without allocating another worker', async () => {
    const controller = new AbortController();
    const destroy = vi.fn(async () => {});
    mocks.getDocument.mockReturnValue({ promise: new Promise(() => {}), destroy });
    const first = extractPdfDocumentText(bytes, 100, controller.signal);
    const assertion = expect(first).rejects.toMatchObject({ name: 'AbortError' });
    await expect(extractPdfDocumentText(bytes, 100)).rejects.toThrow('already in progress');
    expect(mocks.getDocument).toHaveBeenCalledOnce();
    controller.abort();
    await assertion;
    documentWith([page('retry')]);
    expect(await extractPdfDocumentText(bytes, 100)).toBe('retry');
  });

  it('enforces one overall deadline across otherwise successful slow pages', async () => {
    vi.useFakeTimers();
    const pages = Array.from({ length: 8 }, () => page('slow'));
    for (const p of pages)
      p.getTextContent.mockImplementation(
        () =>
          new Promise((resolve) => {
            setTimeout(() => resolve({ items: [{ str: 'slow', hasEOL: false }] }), 25_000);
          })
      );
    const { task, getPage } = documentWith(pages);
    const assertion = expect(extractPdfDocumentText(bytes, 1000)).rejects.toThrow('timed out');
    await vi.advanceTimersByTimeAsync(90_001);
    await assertion;
    expect(getPage).toHaveBeenCalledTimes(4);
    expect(task.destroy).toHaveBeenCalledOnce();
  });

  it('bounds stalled cleanup and rejects an already cancelled request before allocation', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    controller.abort();
    await expect(extractPdfDocumentText(bytes, 100, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(mocks.getDocument).not.toHaveBeenCalled();
    const { task } = documentWith([page('text')]);
    let releaseCleanup!: () => void;
    task.destroy.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          releaseCleanup = resolve;
        })
    );
    const assertion = expect(extractPdfDocumentText(bytes, 100)).rejects.toThrow('timed out');
    await vi.advanceTimersByTimeAsync(5_001);
    await assertion;
    expect(task.destroy).toHaveBeenCalledOnce();
    await expect(extractPdfDocumentText(bytes, 100)).rejects.toThrow('already in progress');
    expect(mocks.getDocument).toHaveBeenCalledOnce();
    releaseCleanup();
    await vi.advanceTimersByTimeAsync(1);
    documentWith([page('retry after teardown')]);
    expect(await extractPdfDocumentText(bytes, 100)).toBe('retry after teardown');
  });
  it('bounds extreme aspect ratios and refuses non-finite page dimensions', async () => {
    const wide = page();
    wide.getViewport.mockImplementation(({ scale }) => ({ width: 1e9 * scale, height: scale }));
    documentWith([wide]);
    await extractPdfDocumentText(bytes, 100);
    const options = wide.render.mock.calls[0] as unknown as [
      { viewport: { width: number; height: number } },
    ];
    expect(options[0].viewport.width).toBeLessThanOrEqual(4096);
    expect(options[0].viewport.height).toBeLessThanOrEqual(4096);
    const malformed = page();
    malformed.getViewport.mockReturnValue({ width: Infinity, height: 100 });
    const { task } = documentWith([malformed]);
    await extractPdfDocumentText(bytes, 100);
    expect(malformed.render).not.toHaveBeenCalled();
    expect(task.destroy).toHaveBeenCalledOnce();
  });
});
