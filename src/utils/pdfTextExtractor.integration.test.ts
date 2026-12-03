// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { makeTextPdf } from '../test/pdfFixture';
// বাংলা মন্তব্য: Node fake-worker-এর জন্য আসল package path; production-এ Vite hashed worker URL।
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url', () => ({
  default: 'pdfjs-dist/legacy/build/pdf.worker.mjs',
}));
import { extractPdfDocumentText } from './pdfTextExtractor';

describe('Real PDF.js extraction', () => {
  it('decodes Identity-H CID text using a Bengali ToUnicode CMap', async () => {
    const bytes = makeTextPdf('বাংলা নথি English');
    const before = bytes.slice();
    expect(await extractPdfDocumentText(bytes, 16000)).toBe('বাংলা নথি English');
    expect(bytes).toEqual(before);
  });
  it('rejects malformed PDFs instead of extracting random operator-like strings', async () => {
    await expect(
      extractPdfDocumentText(new TextEncoder().encode('BT (not a PDF) Tj ET'), 16000)
    ).rejects.toThrow();
  });
});
