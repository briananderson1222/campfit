// Screenshot evidence limits and checks for the admin investigation chat.
// Pure functions only: safe to import from client components and unit tests.

export const SCREENSHOT_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type ScreenshotType = (typeof SCREENSHOT_TYPES)[number];

/** Largest screenshot file accepted, before anything is decoded. */
export const MAX_SCREENSHOT_BYTES = 10 * 1024 * 1024;
/** Longest decoded side in pixels (tall full-page phone captures fit). */
export const MAX_SCREENSHOT_SIDE = 16_384;
/** Decoded pixel budget, keeping OCR memory bounded on phones. */
export const MAX_SCREENSHOT_PIXELS = 20_000_000;
/** Evidence text accepted for extraction, after trimming. */
export const MAX_EVIDENCE_CHARS = 12_000;

export type ScreenshotHeader = { type: ScreenshotType; width: number; height: number };

const u16be = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
const u32be = (b: Uint8Array, i: number) => ((b[i] << 24) >>> 0) + ((b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]);
const u24le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
const ascii = (b: Uint8Array, i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));

/**
 * Reads the image type and pixel dimensions from the file header, without
 * decoding. Detection uses the file bytes, never the claimed MIME type, so a
 * renamed or mislabelled file is judged by what it really is.
 */
export function readScreenshotHeader(bytes: Uint8Array): ScreenshotHeader | null {
  const b = bytes;
  // PNG: signature, then IHDR width/height.
  if (b.length >= 24 && u32be(b, 0) === 0x89504e47 && u32be(b, 4) === 0x0d0a1a0a && ascii(b, 12, 4) === 'IHDR') {
    return { type: 'image/png', width: u32be(b, 16), height: u32be(b, 20) };
  }
  // JPEG: walk the marker segments to the first start-of-frame.
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1];
      if (marker === 0xff) { i += 1; continue; } // fill byte
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
      if (marker === 0xd9 || marker === 0xda) return null; // end or scan data before any frame
      const length = u16be(b, i + 2);
      if (length < 2) return null;
      const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isFrame) return { type: 'image/jpeg', height: u16be(b, i + 5), width: u16be(b, i + 7) };
      i += 2 + length;
    }
    return null;
  }
  // WebP: RIFF container with a VP8, VP8L or VP8X first chunk.
  if (b.length >= 30 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') {
    const chunk = ascii(b, 12, 4);
    if (chunk === 'VP8 ' && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) {
      return { type: 'image/webp', width: (b[26] | (b[27] << 8)) & 0x3fff, height: (b[28] | (b[29] << 8)) & 0x3fff };
    }
    if (chunk === 'VP8L' && b[20] === 0x2f) {
      return {
        type: 'image/webp',
        width: 1 + (b[21] | ((b[22] & 0x3f) << 8)),
        height: 1 + ((b[22] >> 6) | (b[23] << 2) | ((b[24] & 0x0f) << 10)),
      };
    }
    if (chunk === 'VP8X') return { type: 'image/webp', width: 1 + u24le(b, 24), height: 1 + u24le(b, 27) };
  }
  return null;
}

/** Problem with an image's size, or null when it is within the limits. */
export function screenshotDimensionProblem(width: number, height: number): string | null {
  if (!(width > 0 && height > 0)) return 'This image has no readable size. Try a different screenshot.';
  if (width > MAX_SCREENSHOT_SIDE || height > MAX_SCREENSHOT_SIDE || width * height > MAX_SCREENSHOT_PIXELS) {
    return `This screenshot is too large to read (${width.toLocaleString('en-US')} × ${height.toLocaleString('en-US')}). Crop it, or split it into smaller screenshots.`;
  }
  return null;
}

/** Checks a file's claimed type and byte size before it is read. */
export function screenshotFileProblem(file: { size: number; type: string }): string | null {
  if (file.type && !(SCREENSHOT_TYPES as readonly string[]).includes(file.type)) {
    return 'Choose a PNG, JPEG or WebP screenshot.';
  }
  if (file.size === 0) return 'This file is empty. Choose a different screenshot.';
  if (file.size > MAX_SCREENSHOT_BYTES) {
    return `This screenshot is ${formatBytes(file.size)}. Choose one under ${formatBytes(MAX_SCREENSHOT_BYTES)}, or crop it.`;
  }
  return null;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`;
}

/** Tidies OCR output: unified newlines, no trailing spaces, at most one blank line. */
export function normalizeOcrText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Problem with evidence text, or null when it can be sent for extraction. */
export function evidenceTextProblem(text: string): string | null {
  const length = text.trim().length;
  if (length === 0) return 'Add the provider text to extract.';
  if (length > MAX_EVIDENCE_CHARS) {
    return `Shorten the text by ${(length - MAX_EVIDENCE_CHARS).toLocaleString('en-US')} characters. Extraction accepts up to ${MAX_EVIDENCE_CHARS.toLocaleString('en-US')}.`;
  }
  return null;
}

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}/gi;
const PHONE = /(?<![\d-])(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}(?![\d-])/g;

/**
 * Counts contact details that may be private. Provider contact details are
 * fine to keep; the reviewer decides. Used only for an on-screen reminder.
 */
export function privateDetailCounts(text: string): { emails: number; phones: number } {
  return { emails: text.match(EMAIL)?.length ?? 0, phones: text.match(PHONE)?.length ?? 0 };
}
