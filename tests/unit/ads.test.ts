import { expect, it } from 'vitest';
import { GET } from '@/app/ads.txt/route';
import { adPage } from '@/lib/ads';

it('limits ads to home, community and camp pages', () => {
  for (const path of ['/', '/c/denver', '/c/denver/camps/clay']) expect(adPage(path)).toBe(true);
  for (const path of ['/dashboard', '/plan', '/premium', '/privacy', '/terms', '/contact', '/auth/login', '/provider/x',
    '/invite/abc', '/c/denver/compare', '/c/denver/calendar', '/admin',
    '/guides', '/guides/denver-full-workday-camps', '/guides/january-camp-registration']) expect(adPage(path)).toBe(false);
});

it('names the publisher in ads.txt', async () => {
  expect(await GET().text()).toBe('google.com, pub-8332505769102683, DIRECT, f08c47fec0942fa0\n');
});
