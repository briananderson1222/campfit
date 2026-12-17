import { expect, it } from 'vitest';
import { iconCandidates, iconType, ICON_MAX_BYTES } from '@/lib/provider-icons';

const bytes = (head: number[], length = 200) => Uint8Array.from([...head, ...Array(length - head.length).fill(1)]);

it('accepts raster images by their first bytes and refuses everything else', () => {
  expect(iconType(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('image/png');
  expect(iconType(bytes([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
  expect(iconType(bytes([0x47, 0x49, 0x46, 0x38, 0x39]))).toBe('image/gif');
  expect(iconType(bytes([0x52, 0x49, 0x46, 0x46, 1, 1, 1, 1, 0x57, 0x45, 0x42, 0x50]))).toBe('image/webp');
  expect(iconType(bytes([0, 0, 1, 0]))).toBe('image/x-icon');
  // SVG and HTML can carry script. An error page is not an icon.
  expect(iconType(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg">' + 'x'.repeat(100)))).toBeUndefined();
  expect(iconType(new TextEncoder().encode('<!doctype html><html>' + 'x'.repeat(100)))).toBeUndefined();
  expect(iconType(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 20))).toBeUndefined();
  expect(iconType(bytes([0xff, 0xd8, 0xff], ICON_MAX_BYTES + 1))).toBeUndefined();
});

it('prefers a touch icon, then the largest icon, and stays on the provider’s own secure site', () => {
  const html = `
    <link rel="icon" href="/small.png" sizes="16x16">
    <link rel="shortcut icon" href="https://www.camp.example/big.png" sizes="192x192">
    <link rel="apple-touch-icon" sizes="180x180" href="/touch.png">
    <link rel="icon" type="image/svg+xml" href="/logo.svg">
    <link rel="mask-icon" href="/mask.png">
    <link rel="icon" href="https://tracker.example/pixel.png" sizes="512x512">
    <link rel="icon" href="http://camp.example/plain.png" sizes="256x256">
    <link rel="icon" href="https://cdn.camp.example/cdn.png" sizes="96x96">
    <link rel="stylesheet" href="/site.css">`;
  expect(iconCandidates(html, 'https://camp.example/summer/')).toEqual([
    'https://camp.example/touch.png',
    'https://www.camp.example/big.png',
    'https://cdn.camp.example/cdn.png',
    'https://camp.example/small.png',
  ]);
  expect(iconCandidates('<p>No icons</p>', 'https://www.camp.example/a/b')).toEqual([
    'https://www.camp.example/favicon.ico',
  ]);
});
