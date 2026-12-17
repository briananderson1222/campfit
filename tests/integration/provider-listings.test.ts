import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { getCampBySlug, getProviderListings } from '@/lib/camp-repository';
import { orderProviderListings } from '@/lib/provider-listings';
import { ProviderListings } from '@/components/provider-listings';

const query = (sql: string) => getTestPool().query(sql);

beforeAll(assertTestDatabase);
afterAll(closeTestPool);
beforeEach(async () => {
  await query(`INSERT INTO "Provider"(id,slug,name,"websiteUrl",domain,"communitySlug") VALUES
      ('zoo','zoo','  City Zoo ','https://zoo.example/','zoo.example','denver'),
      ('zoo-b','zoo-b','City Zoo','https://zoo.example/','zoo.example','boulder'),
      ('solo','solo','Solo','https://solo.example/','solo.example','denver');
    INSERT INTO "Camp"(id,slug,name,"providerId","communitySlug","campType",category,"websiteUrl",city,"directoryStatus") VALUES
      ('summer','zoo-summer','Zoo Summer Camp','zoo','denver','SUMMER_DAY','NATURE','https://zoo.example/summer','Denver','PUBLISHED'),
      ('safari','zoo-safari','Safari Nights','zoo','denver','SUMMER_DAY','NATURE','https://zoo.example/safari','Denver','PUBLISHED'),
      ('later','zoo-later','Later Summer Camp','zoo','denver','SUMMER_DAY','NATURE','https://zoo.example/later','Denver','PUBLISHED'),
      ('breaks','zoo-breaks','Zoo School Days Off','zoo','denver','SCHOOL_BREAK','NATURE','https://zoo.example/breaks','Denver','PUBLISHED'),
      ('draft','zoo-draft','Zoo Draft','zoo','denver','SUMMER_DAY','NATURE','https://zoo.example/draft','Denver','DRAFT'),
      ('gone','zoo-gone','Zoo Gone','zoo','denver','SUMMER_DAY','NATURE','https://zoo.example/gone','Denver','PUBLISHED'),
      ('other','zoo-boulder','Zoo Boulder','zoo-b','boulder','SUMMER_DAY','NATURE','https://zoo.example/boulder','Boulder','PUBLISHED'),
      ('alone','solo-camp','Solo Camp','solo','denver','SUMMER_DAY','ARTS','https://solo.example/','Denver','PUBLISHED'),
      ('loose','loose-camp','Loose Camp',NULL,'denver','SUMMER_DAY','ARTS','https://loose.example/','Denver','PUBLISHED');
    UPDATE "Camp" SET "archivedAt"=now() WHERE id='gone';
    INSERT INTO "CampSchedule"(id,"campId",label,"startDate","endDate") VALUES
      ('s1','safari','Week 1',current_date+30,current_date+34),
      ('s2','later','Week 9',current_date+90,current_date+94),
      ('s3','breaks','Spring break',current_date+60,current_date+64),
      ('s4','breaks','Last year',current_date-300,current_date-296)`);
});
afterEach(async () => {
  await query('TRUNCATE "Camp", "Provider" CASCADE');
});

it('lists only the same provider’s other public listings in the same community', async () => {
  const camp = (await getCampBySlug('zoo-summer'))!;
  const found = await getProviderListings(camp);
  expect(found?.provider).toBe('City Zoo');
  expect(found?.listings.map(l => l.slug).sort()).toEqual(['zoo-breaks', 'zoo-later', 'zoo-safari']);
  // Past sessions are projected away exactly as on every other public page.
  expect(found?.listings.find(l => l.slug === 'zoo-breaks')?.schedules.map(s => s.label)).toEqual(['Spring break']);
});

it('shows nothing for a single listing, an unlinked listing or a retired provider', async () => {
  expect(await getProviderListings((await getCampBySlug('solo-camp'))!)).toBeNull();
  expect(await getProviderListings((await getCampBySlug('loose-camp'))!)).toBeNull();
  const camp = (await getCampBySlug('zoo-summer'))!;
  await query(`UPDATE "Provider" SET "archivedAt"=now() WHERE id='zoo'`);
  expect(await getProviderListings(camp)).toBeNull();
});

it('puts the other kind of program first, then the soonest session, and links each listing', async () => {
  const camp = (await getCampBySlug('zoo-summer'))!;
  const { provider, listings } = (await getProviderListings(camp))!;
  expect(orderProviderListings(camp, listings).map(l => l.slug)).toEqual(['zoo-breaks', 'zoo-safari', 'zoo-later']);
  const html = renderToStaticMarkup(ProviderListings({ camp, provider, listings }));
  expect(html).toContain('More from City Zoo');
  expect(html).toContain('href="/c/denver/camps/zoo-breaks"');
  expect(html).toContain('School Break');
  expect(html).not.toContain('Show ');
  const many = Array.from({ length: 9 }, (_, i) => ({ ...listings[0], id: 'x' + i, slug: 'x' + i, name: 'Extra ' + i }));
  expect(renderToStaticMarkup(ProviderListings({ camp, provider, listings: many }))).toContain('Show 3 more');
});
