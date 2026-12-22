import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { getGuideCampOpenings } from '@/lib/guides/guide-repository';
import {
  buildJanuaryOpeningRows,
  JANUARY_GUIDE_SLUGS,
} from '@/lib/guides/january-registration';
import JanuaryRegistrationGuidePage from '@/app/guides/january-camp-registration/page';
import sitemap from '@/app/sitemap';

const query = (sql: string, params?: unknown[]) => getTestPool().query(sql, params);

beforeAll(assertTestDatabase);
afterAll(closeTestPool);

beforeEach(async () => {
  await query(`
    INSERT INTO "Provider"(id, slug, name, "websiteUrl", domain, "communitySlug") VALUES
      ('zoo-p', 'zoo-p', 'Denver Zoo', 'https://denverzoo.org/', 'denverzoo.org', 'denver'),
      ('retired-p', 'retired-p', 'Retired Provider', 'https://retired.example/', 'retired.example', 'denver');

    INSERT INTO "Camp"(
      id, slug, name, "providerId", "communitySlug", "campType", category,
      "websiteUrl", city, "directoryStatus",
      "registrationStatus", "registrationOpenDate", "registrationOpenTime"
    ) VALUES
      ('c-zoo', 'denver-zoo', 'Denver Zoo', 'zoo-p', 'denver', 'SUMMER_DAY', 'NATURE',
       'https://denverzoo.org/safari-camps/', 'Denver', 'PUBLISHED',
       'COMING_SOON', '2027-01-13', '9:00 AM'),
      ('c-cu', 'cu-science-discovery-grades-k-1', 'CU Science Discovery', NULL, 'boulder', 'SUMMER_DAY', 'STEM',
       'https://www.colorado.edu/sciencediscovery/summer-hub', 'Boulder', 'PUBLISHED',
       'COMING_SOON', '2027-01-04', NULL),
      ('c-draft', 'bluff-lake-camp', 'Bluff Lake Draft', NULL, 'denver', 'SUMMER_DAY', 'NATURE',
       'https://www.blufflake.org/camp-1', 'Denver', 'DRAFT',
       'COMING_SOON', '2027-01-08', '10:00 AM'),
      ('c-archived', 'art-garage', 'The Art Garage', NULL, 'denver', 'SUMMER_DAY', 'ARTS',
       'https://artgaragedenver.com/summer-camp', 'Denver', 'PUBLISHED',
       'COMING_SOON', '2027-01-12', '9:00 AM'),
      ('c-retired-provider', 'friend-assembly-studio', 'Friend Assembly', 'retired-p', 'denver', 'SUMMER_DAY', 'ARTS',
       'https://friendassembly.com/kids-classes', 'Denver', 'PUBLISHED',
       'COMING_SOON', '2027-01-08', '9:00 AM'),
      ('c-nodate', 'colorado-academy', 'Colorado Academy', NULL, 'denver', 'SUMMER_DAY', 'MULTI_ACTIVITY',
       'https://www.coloradoacademysummer.org/', 'Denver', 'PUBLISHED',
       'COMING_SOON', NULL, NULL),
      ('c-past', 'neighborhood-art-studio', 'Neighborhood Art Studio', NULL, 'denver', 'SUMMER_DAY', 'ARTS',
       'https://neighborhoodartstudio.com/summer-camps', 'Denver', 'PUBLISHED',
       'OPEN', '2026-01-01', '9:00 AM');

    UPDATE "Camp" SET "archivedAt" = now() WHERE id = 'c-archived';
    UPDATE "Provider" SET "archivedAt" = now() WHERE id = 'retired-p';
  `);
});

afterEach(async () => {
  await query('TRUNCATE "Camp", "Provider" CASCADE');
});

it('reads live opening dates and times from published camps only', async () => {
  const openings = await getGuideCampOpenings(JANUARY_GUIDE_SLUGS);
  expect(openings.map((o) => o.slug).sort()).toEqual([
    'colorado-academy',
    'cu-science-discovery-grades-k-1',
    'denver-zoo',
    'neighborhood-art-studio',
  ]);

  // Correcting the listing in Postgres updates the guide rows immediately.
  await query(
    `UPDATE "Camp" SET name = $1, "registrationOpenDate" = $2, "registrationOpenTime" = $3 WHERE slug = $4`,
    ['Denver Zoo Safari Camp', '2027-01-15', '10:30 AM', 'denver-zoo'],
  );

  const updated = buildJanuaryOpeningRows(
    await getGuideCampOpenings(JANUARY_GUIDE_SLUGS),
    new Date('2026-12-21T18:00:00Z'),
  );
  expect(updated.find((r) => r.slug === 'denver-zoo')).toMatchObject({
    name: 'Denver Zoo Safari Camp',
    dateLabel: 'Fri, Jan 15',
    timeLabel: '10:30 AM MT',
    phase: 'upcoming',
    statusLabel: 'Upcoming',
  });
  expect(updated.find((r) => r.slug === 'neighborhood-art-studio')).toMatchObject({
    phase: 'opened',
    statusLabel: 'Opened',
  });
  expect(updated.find((r) => r.slug === 'colorado-academy')).toMatchObject({
    dateLabel: 'Check site',
    timeLabel: 'Check site',
    phase: 'unknown',
  });
});

it('renders the January guide page from live listings and lists both guides in sitemap', async () => {
  const html = renderToStaticMarkup(await JanuaryRegistrationGuidePage());
  expect(html).toContain('Denver Zoo');
  expect(html).toContain('9 AM MT');
  expect(html).toContain('CU Science Discovery');
  expect(html).toContain('Check site');
  expect(html).toContain('Opened');
  // Unpublished / archived / retired-provider camps are omitted from the schedule table.
  expect(html).not.toContain('Bluff Lake Draft');
  expect(html).not.toContain('href="/c/denver/camps/art-garage"');
  expect(html).not.toContain('Friend Assembly');

  const urls = (await sitemap()).map((entry) => entry.url);
  expect(urls).toContain('https://camp.fit/guides');
  expect(urls).toContain('https://camp.fit/guides/denver-full-workday-camps');
  expect(urls).toContain('https://camp.fit/guides/january-camp-registration');
});
