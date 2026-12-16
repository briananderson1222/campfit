import { describe, expect, it } from 'vitest';
import {
  evidenceTextProblem,
  MAX_EVIDENCE_CHARS,
  MAX_SCREENSHOT_BYTES,
  normalizeOcrText,
  privateDetailCounts,
  readScreenshotHeader,
  screenshotDimensionProblem,
  screenshotFileProblem,
} from '@/lib/admin/screenshot';

const bytes = (...parts: (number[] | string)[]) =>
  new Uint8Array(parts.flatMap((part) => (typeof part === 'string' ? [...part].map((c) => c.charCodeAt(0)) : part)));
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le24 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255];

function png(width: number, height: number) {
  return bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], be32(13), 'IHDR', be32(width), be32(height), [8, 6, 0, 0, 0]);
}

function jpeg(width: number, height: number, frameMarker = 0xc0) {
  return bytes(
    [0xff, 0xd8],
    [0xff, 0xe1, 0, 8], 'Exif', [0, 0], // APP1 that must be skipped
    [0xff, 0xc4, 0, 4, 0, 0], // DHT is not a frame
    [0xff, frameMarker, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3],
    new Array(12).fill(0),
  );
}

describe('readScreenshotHeader', () => {
  it('reads PNG dimensions from IHDR', () => {
    expect(readScreenshotHeader(png(1170, 2532))).toEqual({ type: 'image/png', width: 1170, height: 2532 });
  });

  it('walks JPEG segments to the frame header', () => {
    expect(readScreenshotHeader(jpeg(1920, 1080))).toEqual({ type: 'image/jpeg', width: 1920, height: 1080 });
    expect(readScreenshotHeader(jpeg(640, 480, 0xc2))).toEqual({ type: 'image/jpeg', width: 640, height: 480 });
  });

  it('reads the three WebP layouts', () => {
    const riff = (chunk: string, body: number[]) => bytes('RIFF', [0, 0, 0, 0], 'WEBP', chunk, [0, 0, 0, 0], body);
    expect(readScreenshotHeader(riff('VP8X', [0, 0, 0, 0, ...le24(2999), ...le24(19999)]))).toEqual({
      type: 'image/webp', width: 3000, height: 20000,
    });
    // VP8L: 14-bit width-1 and height-1 packed little-endian after 0x2f.
    const w = 1079, h = 2399;
    const packed = w | (h << 14);
    expect(readScreenshotHeader(riff('VP8L', [0x2f, packed & 255, (packed >>> 8) & 255, (packed >>> 16) & 255, (packed >>> 24) & 255, 0, 0, 0, 0, 0]))).toEqual({
      type: 'image/webp', width: 1080, height: 2400,
    });
    expect(readScreenshotHeader(riff('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, 800 & 255, 800 >> 8, 600 & 255, 600 >> 8]))).toEqual({
      type: 'image/webp', width: 800, height: 600,
    });
  });

  it('rejects other formats and truncated or malformed headers', () => {
    expect(readScreenshotHeader(bytes('GIF89a', new Array(30).fill(0)))).toBeNull();
    expect(readScreenshotHeader(bytes('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
    expect(readScreenshotHeader(png(10, 10).subarray(0, 20))).toBeNull();
    expect(readScreenshotHeader(bytes([0xff, 0xd8, 0xff, 0xda, 0, 2], new Array(10).fill(0)))).toBeNull();
    expect(readScreenshotHeader(bytes([0xff, 0xd8, 0x00, 0x00], new Array(10).fill(0)))).toBeNull();
    expect(readScreenshotHeader(new Uint8Array())).toBeNull();
  });
});

describe('screenshot limits', () => {
  it('accepts screenshots within the side and pixel limits', () => {
    expect(screenshotDimensionProblem(1290, 15000)).toBeNull();
    expect(screenshotDimensionProblem(3840, 2160)).toBeNull();
  });

  it('rejects oversized or empty dimensions before OCR', () => {
    expect(screenshotDimensionProblem(20000, 100)).toMatch(/too large/);
    expect(screenshotDimensionProblem(5000, 5000)).toMatch(/too large/);
    expect(screenshotDimensionProblem(0, 100)).toMatch(/no readable size/);
  });

  it('checks claimed type and byte size before reading', () => {
    expect(screenshotFileProblem({ size: 1000, type: 'image/png' })).toBeNull();
    expect(screenshotFileProblem({ size: 1000, type: '' })).toBeNull();
    expect(screenshotFileProblem({ size: 1000, type: 'image/gif' })).toMatch(/PNG, JPEG or WebP/);
    expect(screenshotFileProblem({ size: 1000, type: 'image/svg+xml' })).toMatch(/PNG, JPEG or WebP/);
    expect(screenshotFileProblem({ size: 0, type: 'image/png' })).toMatch(/empty/);
    expect(screenshotFileProblem({ size: MAX_SCREENSHOT_BYTES + 1, type: 'image/png' })).toMatch(/under 10 MB/);
  });
});

describe('evidence text', () => {
  it('requires 1 to 12,000 characters after trimming', () => {
    expect(evidenceTextProblem('  \n ')).toMatch(/Add the provider text/);
    expect(evidenceTextProblem('a')).toBeNull();
    expect(evidenceTextProblem(` ${'a'.repeat(MAX_EVIDENCE_CHARS)} `)).toBeNull();
    expect(evidenceTextProblem('a'.repeat(MAX_EVIDENCE_CHARS + 5))).toMatch(/Shorten the text by 5 characters/);
  });

  it('tidies OCR output', () => {
    expect(normalizeOcrText('  Week 1  \r\nJune 9\r\n\n\n\nAges 6-9 \n')).toBe('Week 1\nJune 9\n\nAges 6-9');
  });

  it('counts contact details for the privacy reminder', () => {
    expect(privateDetailCounts('Call (303) 555-0142 or 720.555.0199, email jo.parent@example.com. Ages 6-9, $350, 2026-06-09.'))
      .toEqual({ emails: 1, phones: 2 });
    expect(privateDetailCounts('June 9-13, 9am-3pm, $425')).toEqual({ emails: 0, phones: 0 });
  });
});
