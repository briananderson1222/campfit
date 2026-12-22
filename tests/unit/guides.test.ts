import { expect, it, vi } from 'vitest';
import { adPage } from '@/lib/ads';
import {
  formatCheckedDate,
  GUIDE_PATHS,
  GUIDES,
  JANUARY_GUIDE_SLUG,
  WORKDAY_GUIDE_SLUG,
} from '@/lib/guides/catalog';
import {
  buildJanuaryOpeningRows,
  type GuideOpeningListing,
} from '@/lib/guides/january-registration';
import { WORKDAY_CAMPS } from '@/lib/guides/workday-data';

function listing(overrides: Partial<GuideOpeningListing>): GuideOpeningListing {
  return {
    slug: 'denver-zoo',
    name: 'Denver Zoo',
    communitySlug: 'denver',
    registrationOpenDate: '2027-01-13',
    registrationOpenTime: '9:00 AM',
    registrationStatus: 'COMING_SOON',
    ...overrides,
  };
}

it('builds live January rows in chronological order, omits missing camps, and marks undated ones Check site', () => {
  const now = new Date('2026-12-21T17:00:00Z'); // 10:00 AM MT
  const rows = buildJanuaryOpeningRows(
    [
      listing({
        slug: 'denver-zoo',
        name: 'Denver Zoo Safari Camp (Renamed)',
        communitySlug: 'denver',
        registrationOpenDate: '2027-01-13',
        registrationOpenTime: '9:00 AM',
      }),
      listing({
        slug: 'cu-science-discovery-grades-k-1',
        name: 'CU Science Discovery',
        communitySlug: 'boulder',
        registrationOpenDate: '2027-01-04',
        registrationOpenTime: null,
      }),
      listing({
        slug: 'bluff-lake-camp',
        name: 'Bluff Lake Camp',
        communitySlug: 'denver',
        registrationOpenDate: null,
        registrationOpenTime: '10:00 AM',
      }),
      listing({
        slug: 'colorado-academy',
        name: 'Colorado Academy',
        communitySlug: 'denver',
        registrationOpenDate: '2027-01-13',
        registrationOpenTime: '8:30 AM',
      }),
    ],
    now,
  );

  // Unpublished/missing entries from JANUARY_GUIDE_ENTRIES are omitted.
  expect(rows.map((r) => r.slug)).toEqual([
    'cu-science-discovery-grades-k-1',
    'colorado-academy',
    'denver-zoo',
    'bluff-lake-camp',
  ]);

  // Uses live listing name and community URL.
  expect(rows[0]).toMatchObject({
    href: '/c/boulder/camps/cu-science-discovery-grades-k-1',
    qualifier: 'Boulder',
    dateLabel: 'Mon, Jan 4',
    timeLabel: 'Check site',
    phase: 'upcoming',
    statusLabel: 'Upcoming',
  });
  expect(rows[1]).toMatchObject({
    dateLabel: 'Wed, Jan 13',
    timeLabel: '8:30 AM MT',
    phase: 'upcoming',
    statusLabel: 'Upcoming',
  });
  expect(rows[2]).toMatchObject({
    name: 'Denver Zoo Safari Camp (Renamed)',
    note: 'Members Jan 12, 9 AM',
    timeLabel: '9 AM MT',
    phase: 'upcoming',
  });
  // Published camp that lost its date still renders safely with Check site.
  expect(rows[3]).toMatchObject({
    dateLabel: 'Check site',
    timeLabel: 'Check site',
    phase: 'unknown',
    statusLabel: null,
  });
});

it('transitions openings from upcoming to today to opened in the community time zone', () => {
  const entries = [
    { slug: 'timed-mt' },
    { slug: 'date-only-mt' },
    { slug: 'timed-ct' },
    { slug: 'unknown-zone' },
  ];
  const listings: GuideOpeningListing[] = [
    listing({
      slug: 'timed-mt',
      name: 'Mountain Timed',
      communitySlug: 'denver',
      registrationOpenDate: '2027-01-13',
      registrationOpenTime: '9:00 AM',
    }),
    listing({
      slug: 'date-only-mt',
      name: 'Mountain Date Only',
      communitySlug: 'denver',
      registrationOpenDate: '2027-01-13',
      registrationOpenTime: null,
    }),
    listing({
      slug: 'timed-ct',
      name: 'Austin Timed',
      communitySlug: 'austin',
      registrationOpenDate: '2027-01-13',
      registrationOpenTime: '9:00 AM',
    }),
    listing({
      slug: 'unknown-zone',
      name: 'Legacy Zone',
      communitySlug: 'legacy-town',
      registrationOpenDate: '2027-01-13',
      registrationOpenTime: '9:00 AM',
    }),
  ];

  // 2027-01-13 15:30 UTC = 8:30 AM MST (Denver) / 9:30 AM CST (Austin)
  const midMorning = buildJanuaryOpeningRows(
    listings,
    new Date('2027-01-13T15:30:00Z'),
    entries,
  );
  const bySlug = Object.fromEntries(midMorning.map((r) => [r.slug, r]));
  expect(bySlug['timed-mt']).toMatchObject({
    timeLabel: '9 AM MT',
    phase: 'today',
    statusLabel: 'Opens today',
  });
  expect(bySlug['date-only-mt']).toMatchObject({
    timeLabel: 'Check site',
    phase: 'today',
    statusLabel: 'Opens today',
  });
  // Already past 9:00 AM Central in Austin.
  expect(bySlug['timed-ct']).toMatchObject({
    timeLabel: '9 AM CT',
    phase: 'opened',
    statusLabel: 'Opened',
  });
  // Unknown community refuses to invent a time zone label.
  expect(bySlug['unknown-zone']).toMatchObject({
    timeLabel: 'Check site',
    phase: 'today',
  });

  // 2027-01-13 16:05 UTC = 9:05 AM MST: timed-mt has now passed.
  const afterNineMt = buildJanuaryOpeningRows(
    listings,
    new Date('2027-01-13T16:05:00Z'),
    entries,
  );
  expect(afterNineMt.find((r) => r.slug === 'timed-mt')).toMatchObject({
    phase: 'opened',
    statusLabel: 'Opened',
  });

  // Next day (2027-01-14 08:00 UTC = 1:00 AM MST): date-only opening is also opened.
  const nextDay = buildJanuaryOpeningRows(
    listings,
    new Date('2027-01-14T08:00:00Z'),
    entries,
  );
  expect(nextDay.find((r) => r.slug === 'date-only-mt')).toMatchObject({
    phase: 'opened',
    statusLabel: 'Opened',
  });
});

it('includes guide pages in sitemap and excludes them from ads', async () => {
  vi.resetModules();
  vi.doMock('@/lib/db-config', () => ({ resolvePgConfig: () => null }));
  const { default: sitemap } = await import('@/app/sitemap');
  const urls = (await sitemap()).map((entry) => entry.url);

  expect(urls).toContain('https://camp.fit/guides');
  expect(urls).toContain(`https://camp.fit/guides/${WORKDAY_GUIDE_SLUG}`);
  expect(urls).toContain(`https://camp.fit/guides/${JANUARY_GUIDE_SLUG}`);

  for (const path of GUIDE_PATHS) {
    expect(adPage(path), path).toBe(false);
  }
  expect(GUIDES).toHaveLength(2);
  expect(WORKDAY_CAMPS).toHaveLength(9);
  expect(formatCheckedDate('2026-12-21')).toBe('December 21, 2026');
});
