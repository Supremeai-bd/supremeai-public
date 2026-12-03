import { afterEach, describe, expect, it, vi } from 'vitest';
const { createWorker } = vi.hoisted(() => ({ createWorker: vi.fn(async () => ({})) }));
vi.mock('tesseract.js', () => ({ createWorker, OEM: { LSTM_ONLY: 1 } }));
import { createBrowserOcrWorker } from './browserOcrWorker';
afterEach(() => vi.clearAllMocks());

describe('Shared browser OCR factory', () => {
  it('preserves the library default logger when none was supplied', async () => {
    await createBrowserOcrWorker('ben+eng');
    const options = (createWorker.mock.calls[0] as unknown as [string, number, object])[2];
    // বাংলা মন্তব্য: logger: undefined-ও default override করে; property সম্পূর্ণ অনুপস্থিত থাকা চাই।
    expect(options).not.toHaveProperty('logger');
    expect(options).toEqual(expect.objectContaining({ workerBlobURL: false }));
  });
  it('forwards an image OCR progress callback unchanged', async () => {
    const logger = vi.fn();
    await createBrowserOcrWorker('eng', logger);
    expect(createWorker).toHaveBeenCalledWith('eng', 1, expect.objectContaining({ logger }));
  });
});
