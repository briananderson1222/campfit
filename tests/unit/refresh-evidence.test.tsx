// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { planSource, type RefreshRow } from '@/lib/admin/refresh-plan';
import { refreshEvidenceAnchor, refreshEvidenceHref } from '@/lib/admin/refresh-action';
import { summerYear } from '@/lib/types';

const state = vi.hoisted(() => ({ plan: [] as unknown[], communities: null as string[] | null, enabled: true }));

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
vi.mock('@/lib/admin/source-decisions', () => ({ sourceReviewIds: async () => [] }));
vi.mock('@/app/admin/crawls/coverage/date-controls', () => ({ DateControls: () => null }));

const { default: CoveragePage } = await import('@/app/admin/crawls/coverage/page');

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
  render(await CoveragePage({ searchParams: Promise.resolve(params) }));
}

const year = summerYear(new Date());

beforeEach(() => {
  const lead = row('lead', { proof: [{ url: 'https://camp.example/lead', dates: [year + '-06-08'] }] });
  const browser = row('reprobe', { proof: [{ url: 'https://camp.example/reprobe', error: 'browser' }] });
  state.enabled = true;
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
  expect(within(details).getByRole('link', { name: 'Edit listing' }).getAttribute('href')).toBe('/admin/camps/lead');
  // No link back to this page's own evidence.
  const self = refreshEvidenceHref('lead');
  expect(screen.queryAllByRole('link').some((a) => a.getAttribute('href') === self)).toBe(false);
  expect(screen.getByRole('link', { name: 'Show all listings' }).getAttribute('href')).toBe('/admin/crawls/coverage');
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
  expect(screen.queryByText(/Manage schedule|Daily limit|37/)).toBeNull();
  cleanup();
  state.enabled = true;
  await show({ campId: 'other' });
  expect(screen.queryByText(/^Paused/)).toBeNull();
  expect(screen.getByText(/^Full crawl eligible /)).toBeTruthy();
});
