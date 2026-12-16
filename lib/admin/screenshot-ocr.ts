// Browser-only English OCR for screenshot evidence.
//
// Runs tesseract.js in a dedicated Web Worker that loads only same-origin
// files from /vendor/tesseract/ (copied from the installed packages by
// scripts/copy-ocr-assets.mjs). The image never leaves the device, nothing is
// cached in browser storage, and tesseract.js is imported only when a reader
// starts. Each read gets its own worker, terminated when it finishes, fails
// or is cancelled.
import {
  normalizeOcrText,
  readScreenshotHeader,
  screenshotDimensionProblem,
  screenshotFileProblem,
  type ScreenshotHeader,
} from './screenshot';

export const OCR_ASSET_BASE = '/vendor/tesseract';
/** OEM.LSTM_ONLY: loads the small LSTM-only core and English model. */
const LSTM_ONLY = 1;

export class ScreenshotProblem extends Error {}
export class OcrCancelled extends Error {
  constructor() {
    super('Reading was cancelled.');
  }
}

export type CheckedScreenshot = ScreenshotHeader & { file: Blob };

/**
 * Validates a screenshot before preview or OCR: claimed type and size, real
 * format and header dimensions (before decoding), then the browser's decoded
 * dimensions. Throws ScreenshotProblem with a reviewer-facing message.
 */
export async function checkScreenshot(file: Blob): Promise<CheckedScreenshot> {
  const fileProblem = screenshotFileProblem(file);
  if (fileProblem) throw new ScreenshotProblem(fileProblem);
  const header = readScreenshotHeader(new Uint8Array(await file.arrayBuffer()));
  if (!header) throw new ScreenshotProblem('Choose a PNG, JPEG or WebP screenshot.');
  const headerProblem = screenshotDimensionProblem(header.width, header.height);
  if (headerProblem) throw new ScreenshotProblem(headerProblem);
  if (typeof createImageBitmap === 'function') {
    let bitmap: ImageBitmap | undefined;
    try {
      bitmap = await createImageBitmap(file);
    } catch {
      throw new ScreenshotProblem('This image could not be opened. Try a different screenshot.');
    }
    const decodedProblem = screenshotDimensionProblem(bitmap.width, bitmap.height);
    bitmap.close();
    if (decodedProblem) throw new ScreenshotProblem(decodedProblem);
  }
  return { ...header, file };
}

export type OcrProgress = { stage: 'loading' | 'reading'; progress: number };
export type OcrJob = { result: Promise<string>; cancel: () => void };

type TesseractWorker = { recognize: (image: Blob) => Promise<{ data: { text: string } }>; terminate: () => Promise<unknown> };

/** Reads English text from a checked screenshot. `cancel` stops the worker. */
export function readScreenshotText(screenshot: CheckedScreenshot, onProgress?: (p: OcrProgress) => void): OcrJob {
  let cancelled = false;
  let worker: TesseractWorker | null = null;
  let rejectCancelled: (error: Error) => void = () => {};
  const cancelledResult = new Promise<never>((_, reject) => {
    rejectCancelled = reject;
  });
  cancelledResult.catch(() => {});

  const stop = () => {
    const current = worker;
    worker = null;
    void current?.terminate().catch(() => {});
  };

  const run = async () => {
    onProgress?.({ stage: 'loading', progress: 0 });
    // tesseract.js is CommonJS; bundlers expose its exports as `default`.
    const loaded = await import('tesseract.js');
    const { createWorker } = loaded.default ?? loaded;
    if (cancelled) throw new OcrCancelled();
    const created = (await createWorker('eng', LSTM_ONLY, {
      workerPath: `${OCR_ASSET_BASE}/worker.min.js`,
      corePath: `${OCR_ASSET_BASE}/core`,
      langPath: `${OCR_ASSET_BASE}/lang`,
      workerBlobURL: false,
      gzip: true,
      cacheMethod: 'none',
      // Progress only. Never log recognised text or image data.
      logger: (message) => {
        if (cancelled) return;
        const progress = Number.isFinite(message.progress) ? Math.min(1, Math.max(0, message.progress)) : 0;
        onProgress?.({ stage: message.status === 'recognizing text' ? 'reading' : 'loading', progress });
      },
      errorHandler: () => {},
    })) as unknown as TesseractWorker;
    worker = created;
    if (cancelled) {
      stop();
      throw new OcrCancelled();
    }
    try {
      const { data } = await created.recognize(screenshot.file);
      if (cancelled) throw new OcrCancelled();
      return normalizeOcrText(data.text ?? '');
    } finally {
      stop();
    }
  };

  const result = Promise.race([run(), cancelledResult]).catch((error: unknown) => {
    stop();
    if (cancelled || error instanceof OcrCancelled) throw new OcrCancelled();
    throw new ScreenshotProblem('Text could not be read from this screenshot. Type or paste the provider text instead.');
  });

  return {
    result,
    cancel: () => {
      if (cancelled) return;
      cancelled = true;
      stop();
      rejectCancelled(new OcrCancelled());
    },
  };
}
