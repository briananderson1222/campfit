import fs from 'node:fs';
import { expect, it } from 'vitest';
import { AD_CLIENT, adPage } from '@/lib/ads';

it('limits ads to home, community and camp pages', () => {
  for (const path of ['/', '/c/denver', '/c/denver/camps/clay']) expect(adPage(path)).toBe(true);
  for (const path of ['/dashboard', '/plan', '/premium', '/privacy', '/terms', '/contact', '/auth/login', '/provider/x',
    '/invite/abc', '/c/denver/compare', '/c/denver/calendar', '/admin']) expect(adPage(path)).toBe(false);
});

it('names the same publisher in ads.txt', () => {
  expect(fs.readFileSync('public/ads.txt', 'utf8').trim()).toBe(
    `google.com, ${AD_CLIENT.replace('ca-', '')}, DIRECT, f08c47fec0942fa0`);
});
