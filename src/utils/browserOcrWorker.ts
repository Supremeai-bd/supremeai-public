/** বাংলা মন্তব্য: ছবি ও PDF-এর একক OCR setup; heavy JS/WASM শুধু প্রয়োজনেই লোড। */
export async function createBrowserOcrWorker(
  languages: string,
  logger?: (message: { status?: string; progress?: number }) => void
) {
  const [{ createWorker, OEM }, { default: workerPath }, { default: corePath }] = await Promise.all(
    [
      import('tesseract.js'),
      import('tesseract.js/dist/worker.min.js?url'),
      import('tesseract.js-core/tesseract-core-lstm.wasm.js?url'),
    ]
  );
  // বাংলা মন্তব্য: JS/WASM local asset; শুধু traineddata প্রথমবার Tesseract-এর CDN থেকে আসে।
  return createWorker(languages, OEM.LSTM_ONLY, {
    workerPath: new URL(workerPath, window.location.href).href,
    corePath: new URL(corePath, window.location.href).href,
    workerBlobURL: false,
    // বাংলা মন্তব্য: undefined পাঠালে Tesseract-এর default logger মুছে গিয়ে progress-এ TypeError হয়।
    ...(logger ? { logger } : {}),
  });
}
