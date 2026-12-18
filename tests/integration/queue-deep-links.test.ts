/**
 * Work rows link to one correction (`/admin/review?tab=reports&report=<id>`)
 * and one staff flag (`/admin/trust?flag=<id>`). Each page shows the linked
 * item first and marked, and falls back to its normal list when the id is
 * unknown, closed or outside a moderator's communities. The same pages share
 * one set of tabs for camp changes, provider changes and corrections.
 *
 * Pages are called directly and rendered to static markup against the real
 * repositories. Only access and navigation are replaced.
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';

const access = vi.hoisted(() => ({ isAdmin: true, communities: [] as string[] }));
vi.mock('@/lib/admin/access', () => ({
  requireAdminAccess: async ({ communitySlug }: { communitySlug?: string } = {}) =>
    communitySlug && !access.isAdmin && !access.communities.includes(communitySlug)
      ? { error: 'Forbidden', status: 403 }
      : { access: { ...access, email: 'staff@campfit.test', userId: 'staff' } },
}));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error('REDIRECT ' + url);
  },
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
  useRouter: () => ({ refresh: () => {}, replace: () => {}, push: () => {} }),
  usePathname: () => '/admin',
  useSearchParams: () => new URLSearchParams(),
}));

import ReviewQueuePage from '@/app/admin/review/page';
import ProviderReviewQueuePage from '@/app/admin/provider-review/page';
import AdminTrustPage from '@/app/admin/trust/page';
import { getStaffFlag } from '@/lib/admin/flag-repository';
import { getPendingReport, getPendingReportCount } from '@/lib/admin/report-repository';

beforeAll(assertTestDatabase);
afterAll(closeTestPool);
beforeEach(async () => {
  access.isAdmin = true;
  access.communities = [];
  await getTestPool().query(`
    INSERT INTO "Provider"(id,slug,name,"websiteUrl",domain,"communitySlug") VALUES
      ('qd-arts','qd-arts','Queue Arts','https://arts.example','arts.example','denver');
    INSERT INTO "Camp"(id,slug,name,"providerId","campType",category,"websiteUrl","communitySlug") VALUES
      ('qd-denver','qd-denver','Queue Denver Pottery','qd-arts','SUMMER_DAY','ARTS','https://arts.example/pottery','denver'),
      ('qd-boulder','qd-boulder','Queue Boulder Climbing',NULL,'SUMMER_DAY','SPORTS','https://rock.example/climb','boulder');
    INSERT INTO "CampReport"(id,"campId",type,description,status,"createdAt") VALUES
      ('qd-old','qd-denver','WRONG_INFO','Oldest Denver note','PENDING',now()-interval '9 days'),
      ('qd-new','qd-denver','OTHER','Newest Denver note','PENDING',now()-interval '1 day'),
      ('qd-far','qd-boulder','CAMP_CLOSED','Boulder note','PENDING',now()-interval '2 days'),
      ('qd-done','qd-denver','OTHER','Handled Denver note','REVIEWED',now()-interval '3 days');
    INSERT INTO "ReviewFlag"(id,"entityType","entityId",comment,"createdBy",status,"createdAt","resolvedBy","resolvedAt") VALUES
      ('qd-flag-old','CAMP','qd-denver','Oldest Denver flag','staff','OPEN',now()-interval '9 days',NULL,NULL),
      ('qd-flag-new','PROVIDER','qd-arts','Newest Denver flag','staff','OPEN',now()-interval '1 day',NULL,NULL),
      ('qd-flag-far','CAMP','qd-boulder','Boulder flag','staff','OPEN',now()-interval '2 days',NULL,NULL),
      ('qd-flag-done','CAMP','qd-denver','Closed Denver flag','staff','RESOLVED',now()-interval '5 days','staff',now()-interval '4 days');
    INSERT INTO "CampChangeProposal"(id,"campId","sourceUrl","proposedChanges") VALUES
      ('qd-change','qd-denver','https://arts.example/pottery','{"description":{"old":"","new":"Wheel throwing.","mode":"update"}}'),
      ('qd-change-far','qd-boulder','https://rock.example/climb','{"description":{"old":"","new":"Bouldering.","mode":"update"}}');
    INSERT INTO "ProviderChangeProposal"(id,"providerId","sourceUrl","proposedChanges") VALUES
      ('qd-provider','qd-arts','https://arts.example','{"city":{"old":"","new":"Denver"}}');`);
});
afterEach(async () => {
  await getTestPool().query('TRUNCATE "Provider","Camp","ReviewFlag" CASCADE');
});

function moderator(...communities: string[]) {
  access.isAdmin = false;
  access.communities = communities;
}
const html = async (page: Promise<ReactElement | null>) => renderToStaticMarkup((await page)!);
const review = (params: Record<string, string>) => html(ReviewQueuePage({ searchParams: Promise.resolve(params) }));
const flags = (params: Record<string, string>) => html(AdminTrustPage({ searchParams: Promise.resolve(params) }));
/** Ids of the listed items, in page order. */
const order = (markup: string, prefix: string) =>
  [...markup.matchAll(new RegExp('<article[^>]* id="' + prefix + '([^"]+)"', 'g'))].map((match) => match[1]);
const marked = (markup: string, prefix: string) =>
  [...markup.matchAll(new RegExp('<article[^>]* id="' + prefix + '([^"]+)"[^>]*aria-current="true"', 'g'))].map(
    (match) => match[1],
  );
const changeNav = (markup: string) => markup.match(/<nav aria-label="Changes"[\s\S]*?<\/nav>/)![0];
/** The current tab's label with its count, e.g. "Corrections3 open". */
const currentTab = (markup: string) =>
  changeNav(markup).match(/aria-current="page"[^>]*>([\s\S]*?)<\/a>/)![1].replace(/<[^>]+>/g, '');
const tabs = (markup: string) =>
  [...changeNav(markup).matchAll(/<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].map(
    (match) => [match[2].replace(/<[^>]+>/g, ''), match[1].replaceAll('&amp;', '&')],
  );

it('finds one open correction only inside the caller’s communities', async () => {
  expect(await getPendingReport('qd-old', undefined)).toMatchObject({ id: 'qd-old', campName: 'Queue Denver Pottery' });
  expect(await getPendingReport('qd-old', ['denver'])).toMatchObject({ communitySlug: 'denver', campSlug: 'qd-denver' });
  expect(await getPendingReport('qd-old', ['boulder'])).toBeNull();
  expect(await getPendingReport('qd-old', [])).toBeNull();
  expect(await getPendingReport('qd-done', undefined)).toBeNull();
  expect(await getPendingReport('missing', undefined)).toBeNull();
  expect(await getPendingReportCount(undefined)).toBe(3);
  expect(await getPendingReportCount(['denver'])).toBe(2);
  expect(await getPendingReportCount([])).toBe(0);
});

it('finds one flag, open or closed, only inside the caller’s communities', async () => {
  expect(await getStaffFlag('qd-flag-old', ['denver'])).toMatchObject({ status: 'OPEN', name: 'Queue Denver Pottery' });
  expect(await getStaffFlag('qd-flag-done', ['denver'])).toMatchObject({ status: 'RESOLVED' });
  expect(await getStaffFlag('qd-flag-far', ['denver'])).toBeNull();
  expect(await getStaffFlag('qd-flag-far', undefined)).toMatchObject({ community: 'boulder' });
  expect(await getStaffFlag('missing', undefined)).toBeNull();
});

it('shows a linked correction first and marked, with or without an origin filter', async () => {
  const plain = await review({ tab: 'reports' });
  expect(order(plain, 'report-')).toEqual(['qd-new', 'qd-far', 'qd-old']);
  expect(marked(plain, 'report-')).toEqual([]);
  expect(plain).toContain('<h1');
  expect(plain).toMatch(/<h1[^>]*>Corrections<\/h1>/);

  const linked = await review({ tab: 'reports', report: 'qd-old' });
  expect(order(linked, 'report-')).toEqual(['qd-old', 'qd-new', 'qd-far']);
  expect(marked(linked, 'report-')).toEqual(['qd-old']);
  expect(linked).toContain('Linked correction');
  expect(linked).not.toContain('no longer open');

  // An origin filter narrows the rest of the list, never the linked item.
  const filtered = await review({ tab: 'reports', origin: 'provider', report: 'qd-old' });
  expect(order(filtered, 'report-')).toEqual(['qd-old']);
  expect(marked(filtered, 'report-')).toEqual(['qd-old']);
});

it('falls back to the open corrections for closed, unknown and out-of-scope links', async () => {
  for (const report of ['qd-done', 'missing']) {
    const page = await review({ tab: 'reports', report });
    expect(order(page, 'report-')).toEqual(['qd-new', 'qd-far', 'qd-old']);
    expect(marked(page, 'report-')).toEqual([]);
    expect(page).toContain('The linked correction is no longer open.');
  }
  moderator('denver');
  const scoped = await review({ tab: 'reports', report: 'qd-far' });
  expect(order(scoped, 'report-')).toEqual(['qd-new', 'qd-old']);
  expect(scoped).not.toContain('Boulder note');
  expect(scoped).toContain('The linked correction is no longer open.');
  // A moderator's own link still works.
  expect(marked(await review({ tab: 'reports', report: 'qd-old' }), 'report-')).toEqual(['qd-old']);
});

it('shares one set of tabs between both review queues, counted in scope', async () => {
  const camps = await review({});
  expect(camps).toMatch(/<h1[^>]*>Camp changes<\/h1>/);
  expect(tabs(camps)).toEqual([
    ['Camp changes2 open', '/admin/review'],
    ['Provider changes1 open', '/admin/provider-review'],
    ['Corrections3 open', '/admin/review?tab=reports'],
  ]);
  expect(currentTab(camps)).toBe('Camp changes2 open');
  expect(currentTab(await review({ tab: 'reports' }))).toBe('Corrections3 open');

  const providers = await html(ProviderReviewQueuePage({ searchParams: Promise.resolve({}) }));
  expect(providers).toMatch(/<h1[^>]*>Provider changes<\/h1>/);
  expect(currentTab(providers)).toBe('Provider changes1 open');
  expect(tabs(providers)).toEqual(tabs(camps));
  // One provider's filter narrows the list, not the tab's count.
  const one = await html(ProviderReviewQueuePage({ searchParams: Promise.resolve({ providerId: 'none' }) }));
  expect(currentTab(one)).toBe('Provider changes1 open');

  // The selected community scopes every count and stays on every tab.
  const boulder = await review({ community: 'boulder' });
  expect(tabs(boulder)).toEqual([
    ['Camp changes1 open', '/admin/review?community=boulder'],
    ['Provider changes', '/admin/provider-review?community=boulder'],
    ['Corrections1 open', '/admin/review?tab=reports&community=boulder'],
  ]);
  const boulderProviders = await html(ProviderReviewQueuePage({ searchParams: Promise.resolve({ community: 'boulder' }) }));
  expect(boulderProviders).not.toContain('Queue Arts');
  expect(tabs(boulderProviders)).toEqual(tabs(boulder));

  moderator('boulder');
  expect(tabs(await review({})).map(([label]) => label)).toEqual(['Camp changes1 open', 'Provider changes', 'Corrections1 open']);
  // A community outside the moderator's assignment renders nothing.
  expect(await ReviewQueuePage({ searchParams: Promise.resolve({ community: 'denver' }) })).toBeNull();
  expect(await ProviderReviewQueuePage({ searchParams: Promise.resolve({ community: 'denver' }) })).toBeNull();
});

it('sends the retired Unverified tab to the Camps view, keeping the community', async () => {
  await expect(review({ tab: 'unverified' })).rejects.toThrow('REDIRECT /admin/camps?view=verification');
  await expect(review({ tab: 'unverified', community: 'boulder' })).rejects.toThrow(
    'REDIRECT /admin/camps?view=verification&community=boulder',
  );
  expect(await review({})).not.toContain('Unverified');
});

it('shows a linked flag first and marked, switching to Closed for a closed flag', async () => {
  const plain = await flags({});
  expect(order(plain, 'flag-')).toEqual(['qd-flag-new', 'qd-flag-far', 'qd-flag-old']);
  expect(marked(plain, 'flag-')).toEqual([]);

  const linked = await flags({ flag: 'qd-flag-old' });
  expect(order(linked, 'flag-')).toEqual(['qd-flag-old', 'qd-flag-new', 'qd-flag-far']);
  expect(marked(linked, 'flag-')).toEqual(['qd-flag-old']);
  expect(linked).toContain('Linked flag');
  expect(linked).toMatch(/aria-current="page"[^>]*>(<svg[\s\S]*?<\/svg>)?Open · 3/);

  const closed = await flags({ flag: 'qd-flag-done' });
  expect(order(closed, 'flag-')).toEqual(['qd-flag-done']);
  expect(marked(closed, 'flag-')).toEqual(['qd-flag-done']);
  expect(closed).toMatch(/aria-current="page"[^>]*>(<svg[\s\S]*?<\/svg>)?Closed · 1/);
});

it('falls back to the open flags for unknown and out-of-scope links', async () => {
  const unknown = await flags({ flag: 'missing' });
  expect(order(unknown, 'flag-')).toEqual(['qd-flag-new', 'qd-flag-far', 'qd-flag-old']);
  expect(unknown).toContain('The linked flag is unavailable. Showing open flags.');

  moderator('denver');
  const scoped = await flags({ flag: 'qd-flag-far' });
  expect(order(scoped, 'flag-')).toEqual(['qd-flag-new', 'qd-flag-old']);
  expect(marked(scoped, 'flag-')).toEqual([]);
  expect(scoped).not.toContain('Boulder flag');
  expect(scoped).toContain('The linked flag is unavailable.');
  expect(marked(await flags({ flag: 'qd-flag-old' }), 'flag-')).toEqual(['qd-flag-old']);
});
