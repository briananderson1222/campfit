import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { captureImageLinks, imageLinkPreview, listingPictures, PAGE_CHECK } from '@/lib/listing-images';
import { getCampBySlug, getDirectoryCamps } from '@/lib/camp-repository';

const query = (sql: string) => getTestPool().query(sql);
beforeAll(assertTestDatabase);
afterAll(closeTestPool);
beforeEach(async () => {
  // The image job scans the entire public catalog, including fixtures left by other suites.
  await query('TRUNCATE "Camp", "Provider", "ReviewFlag" CASCADE');
  await query(`INSERT INTO "Provider"(id,slug,name,"websiteUrl",domain,"communitySlug","requiresRender") VALUES
      ('zoo','zoo','Zoo','https://zoo.example/','zoo.example','denver',false),
      ('app','app','App','https://app.example/','app.example','denver',true);
    INSERT INTO "Camp"(id,slug,name,"providerId","communitySlug","campType",category,"websiteUrl",city,"directoryStatus") VALUES
      ('a','zoo-summer','Zoo Summer','zoo','denver','SUMMER_DAY','NATURE','https://zoo.example/camps','Denver','PUBLISHED'),
      ('b','zoo-winter','Zoo Winter','zoo','denver','WINTER_BREAK','NATURE','https://zoo.example/camps','Denver','PUBLISHED'),
      ('c','art','Art Camp',NULL,'boulder','SUMMER_DAY','ARTS','https://art.example/','Boulder','PUBLISHED'),
      ('d','down','Down Camp',NULL,'denver','SUMMER_DAY','ARTS','https://down.example/','Denver','PUBLISHED'),
      ('e','draft','Draft Camp',NULL,'denver','SUMMER_DAY','ARTS','https://draft.example/','Denver','DRAFT'),
      ('f','old','Old Camp',NULL,'denver','SUMMER_DAY','ARTS','http://old.example/','Denver','PUBLISHED'),
      ('g','app','App Camp','app','denver','SUMMER_DAY','ARTS','https://app.example/','Denver','PUBLISHED')`);
});
afterEach(async () => {
  await query('TRUNCATE "Camp", "Provider", "ReviewFlag" CASCADE');
});
const reader = (asked: string[], offline = false) => ({
  async page(url: string) {
    asked.push(url);
    if (offline || url.includes('down')) return undefined;
    return url.includes('zoo') ? '<meta property="og:image" content="/share.jpg"><meta property="og:image:alt" content="Giraffes">' : '<p>no picture</p>';
  },
});

it('records one link per page for public listings and shows them to staff only', async () => {
  const asked: string[] = [];
  expect(await captureImageLinks(reader(asked), 10)).toEqual({ pages: 3, listings: 4, linked: 1, none: 1, unreachable: 1, flagged: 0 });
  // Each page once. Drafts, insecure links and browser-only sites are not asked.
  expect(asked.sort()).toEqual(['https://art.example/', 'https://down.example/', 'https://zoo.example/camps']);
  const preview = await imageLinkPreview();
  expect(preview.counts).toEqual({ listings: 6, checked: 4, linked: 2, none: 2, pictures: 1, hosts: 1 });
  expect(preview.listings.map(l => [l.slug, l.url, l.alt, l.shared])).toEqual([
    ['zoo-summer', 'https://zoo.example/share.jpg', 'Giraffes', 2], ['zoo-winter', 'https://zoo.example/share.jpg', 'Giraffes', 2]]);
  expect((await imageLinkPreview(['boulder'])).counts).toMatchObject({ listings: 1, checked: 1, linked: 0 });
  // The pictures API gets public listings' pictures by camp, never a draft's.
  await query(`INSERT INTO "ListingImageLink"(camp,url,page) VALUES ('e','https://draft.example/x.jpg','https://draft.example/')`);
  expect(await listingPictures()).toEqual({
    a: [{ url: 'https://zoo.example/share.jpg', alt: 'Giraffes' }], b: [{ url: 'https://zoo.example/share.jpg', alt: 'Giraffes' }] });
  await query(`DELETE FROM "ListingImageLink" WHERE camp='e'`);
  // Nothing about the picture reaches a public page.
  expect(JSON.stringify([await getCampBySlug('zoo-summer'), await getDirectoryCamps('denver')])).not.toContain('share.jpg');

  // Nobody is asked again for a month, and a page limit is a limit on pages.
  expect(await captureImageLinks(reader([]), 10)).toEqual({ pages: 0, listings: 0, linked: 0, none: 0, unreachable: 0, flagged: 0 });
  await query(`DELETE FROM "ListingImageLink"`);
  const few: string[] = [];
  expect(await captureImageLinks(reader(few), 1)).toMatchObject({ pages: 1 });
  expect(few).toHaveLength(1);
});

it('keeps the link on file when the page is unreachable on a later look', async () => {
  await captureImageLinks(reader([]), 10);
  await query(`UPDATE "ListingImageLink" SET checked=now()-interval '40 days'`);
  expect(await captureImageLinks(reader([], true), 10)).toEqual({ pages: 3, listings: 4, linked: 0, none: 0, unreachable: 3, flagged: 0 });
  expect((await imageLinkPreview()).counts).toMatchObject({ linked: 2 });
  // A page that drops its picture loses the link.
  await query(`UPDATE "ListingImageLink" SET checked=now()-interval '40 days'`);
  await captureImageLinks({ page: async () => '<p>gone</p>' }, 10);
  expect((await imageLinkPreview()).counts).toMatchObject({ linked: 0, none: 4 });
});

it('raises one staff flag per listing when a page carries gambling-spam links', async () => {
  const spam = '<a href="https://first.example/">slot gacor</a> <a href="https://second.example/">toto 4d</a>';
  const flags = async () => (await query(`SELECT "entityId", status, comment, "createdBy" FROM "ReviewFlag" ORDER BY "entityId"`)).rows;
  expect(await captureImageLinks({ page: async (url) => (url.includes('zoo') ? spam : '<p>fine</p>') }, 10)).toMatchObject({ flagged: 2 });
  expect(await flags()).toMatchObject([
    { entityId: 'a', status: 'OPEN', createdBy: PAGE_CHECK }, { entityId: 'b', status: 'OPEN', createdBy: PAGE_CHECK }]);
  expect((await flags())[0].comment).toContain('“slot gacor”');
  // A month later every page carries it. The two already flagged are not flagged again.
  await query(`UPDATE "ListingImageLink" SET checked=now()-interval '40 days'`);
  expect(await captureImageLinks({ page: async () => spam }, 10)).toMatchObject({ flagged: 2 });
  expect((await flags()).map(f => f.entityId)).toEqual(['a', 'b', 'c', 'd']);
  // Nor is anyone asked again for 90 days after staff close a flag.
  await query(`UPDATE "ListingImageLink" SET checked=now()-interval '40 days'; UPDATE "ReviewFlag" SET status='RESOLVED', "resolvedAt"=now()`);
  expect(await captureImageLinks({ page: async () => spam }, 10)).toMatchObject({ flagged: 0 });
  await query(`UPDATE "ListingImageLink" SET checked=now()-interval '40 days'; UPDATE "ReviewFlag" SET "resolvedAt"=now()-interval '100 days'`);
  expect(await captureImageLinks({ page: async () => spam }, 10)).toMatchObject({ flagged: 4 });
});
