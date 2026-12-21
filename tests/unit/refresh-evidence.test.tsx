// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { planSource, type RefreshRow } from '@/lib/admin/refresh-plan';
import { refreshEvidenceAnchor, refreshEvidenceHref } from '@/lib/admin/refresh-action';
import { summerYear } from '@/lib/types';

const state = vi.hoisted(() => ({ plan: [] as unknown[], communities: null as string[] | null, enabled: true, checks: [] as string[] }));

vi.mock('@/lib/admin/access', () => ({
  requireAdminAccess: async () => ({ access: { isAdmin: false, communities: ['denver'] } }),
}));
vi.mock('@/lib/admin/refresh-plan', async (load) => ({
  ...(await load<typeof import('@/lib/admin/refresh-plan')>()),
  // The plan is already scoped to the moderator's communities.
  refreshPlan: async (communities?: string[]) => {
    state.communities = communities ?? null;
    return state.plan;
  },
}));
vi.mock('@/lib/admin/schedule-repository', () => ({
  getSchedule: async () => ({ id: 'default', enabled: state.enabled, priority: 'stale', batchSize: 37, updatedAt: '', updatedBy: 'admin@campfit.test' }),
}));
vi.mock('@/lib/admin/source-decisions', () => ({ sourceReviewIds: async () => state.checks }));
vi.mock('@/app/admin/crawls/refresh/date-controls', () => ({ DateControls: () => null }));

const { default: RefreshQueuePage } = await import('@/app/admin/crawls/refresh/page');

const now = Date.now();
const ago = (h: number) => new Date(now - h * 3600000);

function row(id: string, patch: Record<string, unknown> = {}): RefreshRow {
  return planSource(
    {
      id,
      name: 'Camp ' + id,
      area: 'denver',
      slug: id,
      websiteUrl: 'https://camp.example/' + id,
      draft: false,
      visible: true,
      named: true,
      valid: true,
      eligible: true,
      changed: false,
      dates: false,
      interest: false,
      pending: false,
      conflict: false,
      error: null,
      opens: null,
      completed: ago(48),
      tried: ago(48),
      checked: ago(2),
      proof: [],
      ...patch,
    } as Parameters<typeof planSource>[0],
    now,
  );
}

async function show(params: { view?: string; campId?: string | string[] }) {
  render(await RefreshQueuePage({ searchParams: Promise.resolve(params) }));
}

const year = summerYear(new Date());

beforeEach(() => {
  const lead = row('lead', { proof: [{ url: 'https://camp.example/lead', dates: [year + '-06-08'] }] });
  const browser = row('reprobe', { proof: [{ url: 'https://camp.example/reprobe', error: 'browser' }] });
  state.enabled = true;
  state.checks = [];
  state.plan = [
    lead,
    { ...browser, watch: { ...browser.watch, readPreference: 'reprobe' } },
    row('other'),
  ];
});
afterEach(cleanup);

it('opens only the linked listing, expanded at its anchor, without linking to itself', async () => {
  await show({ campId: 'lead' });
  expect(state.communities).toEqual(['denver']);
  const items = screen.getAllByRole('listitem').filter((li) => li.id.startsWith('refresh-'));
  expect(items.map((li) => li.id)).toEqual([refreshEvidenceAnchor('lead')]);
  const details = items[0].querySelector('details')!;
  expect(details.open).toBe(true);
  expect(screen.queryByText('Camp other')).toBeNull();
  // Existing edit controls stay inside the details.
  expect(within(details).getByRole('link', { name: 'Edit camp' }).getAttribute('href')).toBe('/admin/camps/lead');
  // No link back to this page's own evidence.
  const self = refreshEvidenceHref('lead');
  expect(screen.queryAllByRole('link').some((a) => a.getAttribute('href') === self)).toBe(false);
  expect(screen.getByRole('link', { name: 'Show all listings' }).getAttribute('href')).toBe('/admin/crawls/refresh');
});

it.each([
  ['an unknown id', { campId: 'missing' }],
  ['an id outside this moderator’s communities', { campId: 'elsewhere' }],
  ['repeated ids', { campId: ['lead', 'other'] }],
  ['an empty id', { campId: '' }],
])('shows nothing unrelated for %s', async (_, params) => {
  await show({ view: 'check', ...params });
  expect(screen.queryAllByRole('listitem').filter((li) => li.id.startsWith('refresh-'))).toEqual([]);
  expect(screen.getByText(/This listing is not in your refresh queue/)).toBeTruthy();
});

it('explains an actual adaptive exception inside the existing details only', async () => {
  await show({ campId: 'reprobe' });
  const item = document.getElementById(refreshEvidenceAnchor('reprobe'))!;
  const note = within(item).getByText(/^Next date check tries a standard read first/);
  expect(note.closest('details')).not.toBeNull();
  cleanup();
  await show({ campId: 'lead' });
  expect(screen.queryByText(/standard read first|browser first|Estimate, not a confirmed date/)).toBeNull();
});

it('shows moderators a paused daily refresh without its settings', async () => {
  state.enabled = false;
  await show({ campId: 'other' });
  const item = document.getElementById(refreshEvidenceAnchor('other'))!;
  expect(within(item).getByText(/^Paused · Full crawl eligible /)).toBeTruthy();
  expect(screen.queryByText(/Manage schedule|Daily limit|37 crawls|37 date/)).toBeNull();
  cleanup();
  state.enabled = true;
  await show({ campId: 'other' });
  expect(screen.queryByText(/^Paused/)).toBeNull();
  expect(screen.getByText(/^Full crawl eligible /)).toBeTruthy();
});

it('lists refresh problems without the camps that wait in Source checks', async () => {
  state.checks = ['other'];
  const ids = () =>
    screen.getAllByRole('listitem').filter((li) => li.id.startsWith('refresh-')).map((li) => li.id.slice('refresh-'.length));
  await show({ view: 'check' });
  expect(ids().sort()).toEqual(['lead', 'other', 'reprobe']);
  cleanup();
  await show({ view: 'problems' });
  expect(screen.getByRole('heading', { name: 'Refresh problems' })).toBeTruthy();
  expect(ids().sort()).toEqual(['lead', 'reprobe']);
  const note = screen.getByText(/The crawler needs a person/);
  expect(note.textContent).toContain('have their own queue · 1 open');
  expect(within(note).getByRole('link', { name: 'Source checks' }).getAttribute('href')).toBe('/admin/source-checks');
  // The finding filter carries the same count Work shows for this kind.
  const filter = screen.getByRole('link', { name: 'Refresh problems (2)' });
  expect(filter.getAttribute('href')).toBe('/admin/crawls/refresh?view=problems');
  expect(filter.getAttribute('aria-current')).toBe('page');
});

it('keeps the public due count and limited evidence links scoped to the same public rows', async () => {
  state.plan = [row('public', { completed: ago(24 * 28), tried: ago(24 * 28) }),
    row('draft', { visible: false, draft: true, completed: null, tried: null })];
  await show({ view: 'public-due' });
  expect(screen.getByText('Camp public')).toBeTruthy();
  expect(screen.queryByText('Camp draft')).toBeNull();
  expect(screen.getByRole('link', { name: 'Review limited checks (1)' }).getAttribute('href')).toBe('/admin/crawls/refresh?view=limited');
});
