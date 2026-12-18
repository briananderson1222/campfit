/**
 * The Camps list owns every "which camps are missing X" view, and Drafts and
 * leads owns new records. Earlier Season readiness links must land on the
 * matching view with their filters, inside the caller's communities.
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';

const requireAdminAccess = vi.fn();
vi.mock('@/lib/admin/access', () => ({
  requireAdminAccess: (...args: unknown[]) => requireAdminAccess(...args),
}));
class Redirect extends Error {}
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Redirect(url);
  },
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => '/admin/camps',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/form', () => ({
  default: ({ children, action }: { children: unknown; action: string }) =>
    createElement('form', { action }, children as never),
}));

import AdminCampsPage from '@/app/admin/camps/page';
import DirectoryPage from '@/app/admin/directory/page';
import { SeasonView } from '@/app/admin/camps/season-view';
import { campView, campViewHref, campViews, viewForFilter } from '@/app/admin/camps/views';
import { summerYear } from '@/lib/types';

const year = summerYear(new Date());
const moderator = { access: { isAdmin: false, isModerator: true, communities: ['denver'], email: 'mod@campfit.test', userId: 'mod' } };
const admin = { access: { isAdmin: true, isModerator: false, communities: [] as string[], email: 'admin@campfit.test', userId: 'admin' } };

async function clear() {
  await getTestPool().query('TRUNCATE "Camp","Provider","ProviderCandidate","CrawlRun" CASCADE');
}

beforeAll(async () => {
  await assertTestDatabase();
  await clear();
});
beforeEach(async () => {
  await getTestPool().query(
    `INSERT INTO "Camp"(id,slug,name,"websiteUrl","communitySlug","campType",category,"directoryStatus",city) VALUES
      ('dated','dated','Dated Studio','https://arts.example/dated','denver','SUMMER_DAY','ARTS','PUBLISHED','Denver'),
      ('undated','undated','Undated Studio','https://arts.example/undated','denver','SUMMER_DAY','ARTS','PUBLISHED','Denver'),
      ('draft','draft','Draft Studio','https://arts.example/draft','denver','SUMMER_DAY','ARTS','DRAFT','Denver'),
      ('away','away','Away Studio','https://away.example/camp','boulder','SUMMER_DAY','ARTS','PUBLISHED','Boulder');
    INSERT INTO "CampSchedule"(id,"campId",label,"startDate","endDate","startTime") VALUES
      ('dated-week','dated','Week one','${year}-06-14','${year}-06-18','9:00 AM');
    INSERT INTO "ProviderCandidate"(id,name,"normalizedName","websiteUrl",domain,"sourceKey","sourceLabel","retrievedAt","communitySlug") VALUES
      ('ranch','Cedar Ranch','cedar ranch','https://ranch.example/camps','ranch.example','camp-crawl','Camp website',now(),'denver'),
      ('farm','Maple Farm','maple farm','https://farm.example/camps','farm.example','camp-crawl','Camp website',now(),'denver')`,
  );
});
afterEach(async () => {
  vi.clearAllMocks();
  await clear();
});
afterAll(closeTestPool);

async function redirected(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    if (error instanceof Redirect) return error.message;
    throw error;
  }
  return null;
}

it('names each view once and maps an earlier season filter to its view', () => {
  expect(campView('dates')).toBe('dates');
  expect(campView('all')).toBeUndefined();
  expect(campView(['dates'])).toBeUndefined();
  expect(campView('constructor')).toBeUndefined();
  expect(viewForFilter(undefined)).toBe('public');
  expect(viewForFilter('all')).toBe('public');
  expect(viewForFilter('sources')).toBe('sources');
  expect(campViewHref('hours', { community: 'denver', q: '', page: undefined, year: 2027 })).toBe(
    '/admin/camps?view=hours&community=denver&year=2027',
  );
  expect(Object.keys(campViews)).toHaveLength(15);
});

it('sends earlier Season readiness links to the matching Camps view with their filters', async () => {
  requireAdminAccess.mockResolvedValue(moderator);
  const open = (params: Record<string, string>) =>
    redirected(() => DirectoryPage({ searchParams: Promise.resolve(params) }));
  expect(await open({})).toBe('/admin/camps?view=public');
  expect(await open({ tab: 'season', filter: 'all' })).toBe('/admin/camps?view=public');
  expect(await open({ filter: 'hours', community: 'denver', year: '2028', q: ' Clay ', page: '3' })).toBe(
    '/admin/camps?view=hours&community=denver&year=2028&q=Clay&page=3',
  );
  expect(await open({ filter: 'sources', year: 'next' })).toBe('/admin/camps?view=sources');
  expect(await open({ tab: 'unknown', filter: 'nothing' })).toBe('/admin/camps?view=public');
  // Staff flags moved earlier and keep their own redirect.
  expect(await open({ tab: 'flags', community: 'denver', q: 'closing' })).toBe(
    '/admin/trust?community=denver&q=closing',
  );
  expect(await open({ tab: 'drafts' })).toBeNull();
});

it('lists public camps missing dates in the Camps page, within the moderator’s communities', async () => {
  requireAdminAccess.mockResolvedValue(moderator);
  const page = (await AdminCampsPage({ searchParams: Promise.resolve({ view: 'dates' }) })) as ReactElement<{
    view: string;
  }>;
  expect(page.type).toBe(SeasonView);
  expect(page.props.view).toBe('dates');

  const html = renderToStaticMarkup(await SeasonView({ access: moderator.access, view: 'dates', params: {} }));
  expect(html).toContain('>Camps</h1>');
  expect(html).toContain(`1 of 2 public camps have ${year} dates`);
  const results = html.slice(html.indexOf('role="status"'));
  expect(results).toContain('Undated Studio');
  expect(results).not.toContain('Dated Studio</a>');
  expect(html).not.toContain('Draft Studio');
  expect(html).not.toContain('Away Studio');
  // One picker holds the record table and every view, with counts.
  const picker = html.slice(html.indexOf('aria-label="Camp views"'), html.indexOf('</nav>', html.indexOf('aria-label="Camp views"')));
  expect(picker).toContain('href="/admin/camps"');
  expect(picker).toContain(`href="/admin/camps?view=hours&amp;year=${year}"`);
  expect(picker).toMatch(/aria-current="page"[^>]*>Missing dates<span[^>]*>1<\/span>/);
  expect(picker).toMatch(/>Public camps<span[^>]*>2<\/span>/);
  expect(picker).toContain('AI source checks');
  // A moderator with one community has nothing to compare.
  expect(html).not.toContain('Compare community coverage');
  expect(html).toContain('Return to drafts');
  expect(html).toContain('name="view" value="dates"');
});

it('keeps search, community and the hours action in a view, and refuses another community', async () => {
  await getTestPool().query(
    `INSERT INTO "CampSchedule"(id,"campId",label,"startDate","endDate","startTime") VALUES
      ('half','undated','Half day','${year}-07-05','${year}-07-09',NULL)`,
  );
  const hours = renderToStaticMarkup(
    await SeasonView({ access: moderator.access, view: 'hours', params: { q: 'undated', community: 'denver' } }),
  );
  expect(hours).toContain('2 sessions have no start or end time');
  expect(hours).toContain('href="/admin/camps/undated#schedule-half"');
  expect(hours).toContain('Review missing hours');
  expect(hours.slice(hours.indexOf('role="status"'))).not.toContain('Dated Studio');
  expect(hours).toContain(`href="/admin/camps?view=dates&amp;year=${year}&amp;community=denver&amp;q=undated"`);

  const refused = renderToStaticMarkup(
    await SeasonView({ access: moderator.access, view: 'public', params: { community: 'boulder' } }),
  );
  expect(refused).toContain('Choose an assigned community');
  expect(refused).not.toContain('Away Studio');

  const everything = renderToStaticMarkup(await SeasonView({ access: admin.access, view: 'public', params: {} }));
  expect(everything).toContain('Away Studio');
});

it('keeps the record table as the default and for archived camps', async () => {
  requireAdminAccess.mockResolvedValue(moderator);
  for (const params of [{}, { view: 'nothing' }, { archived: '1', view: 'dates' }]) {
    const page = (await AdminCampsPage({ searchParams: Promise.resolve(params) })) as ReactElement;
    expect(page.type, JSON.stringify(params)).toBe('div');
  }
  requireAdminAccess.mockResolvedValue({ error: 'Unauthorized', status: 401 });
  expect(await AdminCampsPage({ searchParams: Promise.resolve({ view: 'dates' }) })).toBeNull();
});

it('shows drafts, leads, duplicates and history as tabs and narrows leads by search', async () => {
  requireAdminAccess.mockResolvedValue(moderator);
  const render = async (params: Record<string, string>) =>
    renderToStaticMarkup((await DirectoryPage({ searchParams: Promise.resolve(params) })) as ReactElement);

  const drafts = await render({ tab: 'drafts' });
  expect(drafts).toContain('>Drafts and leads</h1>');
  const tabs = drafts.slice(drafts.indexOf('aria-label="Sections"'), drafts.indexOf('</nav>', drafts.indexOf('aria-label="Sections"')));
  expect(tabs.match(/<a /g)).toHaveLength(4);
  for (const label of ['Camp drafts', 'Provider leads', 'Duplicates', 'Decision history']) expect(tabs).toContain(label);
  expect(tabs).toMatch(/aria-current="page"[^>]*>Camp drafts<span[^>]*>1<\/span>/);
  expect(tabs).toMatch(/>Provider leads<span[^>]*>2<\/span>/);
  expect(drafts).not.toContain('Staff flags');
  expect(drafts).not.toContain('Parent reports');
  expect(drafts).not.toContain('Season readiness');
  expect(drafts).toContain('Draft Studio');
  expect(drafts).toContain('Review draft');
  expect(drafts).not.toContain('Undated Studio');
  expect(drafts).toContain('Add camp');

  const leads = await render({ tab: 'providers' });
  expect(leads).toContain('Cedar Ranch');
  expect(leads).toContain('Maple Farm');
  const one = await render({ tab: 'providers', q: 'Cedar Ranch' });
  expect(one).toContain('Cedar Ranch ·');
  expect(one).not.toContain('Maple Farm');
  expect(one).toContain('1 results');

  expect(await render({ tab: 'history' })).toContain('0 results');
  expect(await render({ tab: 'duplicates', community: 'boulder' })).toContain('Choose an assigned community');
});
