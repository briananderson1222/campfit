import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { captureProviderIcons } from '@/lib/provider-icons';
import { getCampBySlug } from '@/lib/camp-repository';
import { browseCamp } from '@/lib/browse-camp';
import { GET } from '@/app/provider-icon/[id]/route';

const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array(120).fill(7)]);
const query = (sql: string) => getTestPool().query(sql);
const serve = (id: string) => GET(new Request('https://camp.fit/provider-icon/' + id), { params: Promise.resolve({ id }) });

beforeAll(assertTestDatabase);
afterAll(closeTestPool);
beforeEach(async () => {
  await query(`INSERT INTO "Provider"(id,slug,name,"websiteUrl",domain,"communitySlug") VALUES
      ('arts','arts','Arts','https://arts.example/','arts.example','denver'),
      ('plain','plain','Plain','https://plain.example/','plain.example','denver'),
      ('down','down','Down','https://down.example/','down.example','denver'),
      ('draft','draft','Draft','https://draft.example/','draft.example','denver'),
      ('http','http','Http','http://old.example/','old.example','denver');
    INSERT INTO "Camp"(id,slug,name,"providerId","communitySlug","campType",category,"websiteUrl",city,"directoryStatus") VALUES
      ('a','art-camp','Art Camp','arts','denver','SUMMER_DAY','ARTS','https://arts.example/camp','Denver','PUBLISHED'),
      ('b','plain-camp','Plain Camp','plain','denver','SUMMER_DAY','ARTS','https://plain.example/camp','Denver','PUBLISHED'),
      ('c','down-camp','Down Camp','down','denver','SUMMER_DAY','ARTS','https://down.example/camp','Denver','PUBLISHED'),
      ('d','draft-camp','Draft Camp','draft','denver','SUMMER_DAY','ARTS','https://draft.example/camp','Denver','DRAFT'),
      ('e','old-camp','Old Camp','http','denver','SUMMER_DAY','ARTS','http://old.example/camp','Denver','PUBLISHED')`);
});
afterEach(async () => {
  await query('TRUNCATE "Camp", "Provider" CASCADE');
});

const reader = (asked: string[]) => ({
  async page(url: string) {
    asked.push(url);
    if (url.includes('down')) return undefined;
    return url.includes('arts') ? '<link rel="icon" href="/bad.png"><link rel="apple-touch-icon" href="/touch.png">' : '<p>none</p>';
  },
  async image(url: string) {
    asked.push(url);
    if (url.endsWith('/touch.png')) return new TextEncoder().encode('<html>blocked</html>' + ' '.repeat(80));
    if (url.endsWith('/bad.png')) return png;
    return undefined;
  },
});

it('copies an icon for providers with a public listing and shows it on that provider’s camps', async () => {
  const asked: string[] = [];
  expect(await captureProviderIcons(reader(asked), 10)).toEqual({ checked: 3, saved: 1, none: 1, unreachable: 1 });
  // Only secure sites with a published camp are asked. A page that is not an image is skipped.
  expect(asked).toEqual([
    'https://arts.example/', 'https://arts.example/touch.png', 'https://arts.example/bad.png',
    'https://down.example/',
    'https://plain.example/', 'https://plain.example/favicon.ico',
  ]);
  const camp = (await getCampBySlug('art-camp'))!;
  expect(camp.providerIcon).toMatch(/^\/provider-icon\/arts\?v=[a-f0-9]{12}$/);
  expect(browseCamp(camp).providerIcon).toBe(camp.providerIcon);
  expect((await getCampBySlug('plain-camp'))!.providerIcon).toBeNull();
  expect(browseCamp((await getCampBySlug('plain-camp'))!)).not.toHaveProperty('providerIcon');

  const response = await serve('arts');
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('image/png');
  expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  expect(response.headers.get('content-security-policy')).toContain('sandbox');
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(png);
  for (const id of ['plain', 'down', 'missing', '../etc']) expect((await serve(id)).status).toBe(404);

  // Nobody is asked again for a month, and an unpublished provider's icon is not served.
  expect(await captureProviderIcons(reader([]), 10)).toEqual({ checked: 0, saved: 0, none: 0, unreachable: 0 });
  await query(`UPDATE "Camp" SET "directoryStatus"='DRAFT' WHERE id='a'`);
  expect((await serve('arts')).status).toBe(404);
});

it('keeps the icon on file when the site is unreachable on a later look', async () => {
  await captureProviderIcons(reader([]), 10);
  await query(`UPDATE "ProviderIcon" SET checked=now()-interval '40 days'`);
  const offline = { page: async () => undefined, image: async () => undefined };
  expect(await captureProviderIcons(offline, 10)).toEqual({ checked: 3, saved: 0, none: 0, unreachable: 3 });
  expect((await serve('arts')).status).toBe(200);
});
