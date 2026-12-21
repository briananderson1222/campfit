// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

// Usage counts: event names only, never arguments beyond the name.
const growth = vi.hoisted(() => vi.fn());
vi.mock('@/components/growth', () => ({ growth }));
import { HouseholdPlanner } from '@/components/household-planner';
import { LangProvider } from '@/lib/i18n/lang-context';
import { snapshot, type Household, type PlanOption, type SchoolCalendar } from '@/lib/household-plan';
import type { Signals } from '@/lib/household-premium';

// Premium extras in the planner, decided by the server and passed in. Synthetic data, summer 2031.
const SEASON = 2031;
const calendar: SchoolCalendar = {
  id: 'cal', district: 'synthetic', name: 'Synthetic Schools', community: 'denver', schoolYear: '2030-31', zone: '', timeZone: 'America/Denver',
  season: SEASON, revision: 1, status: 'PUBLISHED', summerStart: '2031-06-09', summerEnd: '2031-06-20', days: [], partial: false,
  sourceUrl: 'https://calendar.example', reviewedOn: '2030-12-01',
};
const option = (save: string, id: string, start: string, end: string, name: string): PlanOption => ({
  save,
  camp: { id: 'camp-' + save, name, campType: 'SUMMER_DAY', ageGroups: [{ id: 'g', label: 'K–8', minAge: null, maxAge: null, minGrade: 0, maxGrade: 8 }], pricing: [] },
  session: { id, label: id, startDate: start, endDate: end, startTime: '8:00 AM', endTime: '5:00 PM', earlyDropOff: null, latePickup: null },
});
const week1 = option('a', 'a1', '2031-06-09', '2031-06-13', 'Creek Camp');
const week2 = option('b', 'b2', '2031-06-16', '2031-06-20', 'Mesa Camp');
const week2Open = option('c', 'c2', '2031-06-16', '2031-06-20', 'River Camp');
const household: Household = {
  id: null, season: SEASON, expiresOn: null, overrides: [], pickupsResolved: [],
  campers: [{ id: 'c1', ordinal: 1, age: null, grade: 3, calendar: 'cal', summerStart: null, summerEnd: null, dropOff: 480, pickup: 1020, weekdays: 31 }],
  assignments: [{ camper: 'c1', save: 'a', session: 'a1', status: 'PLANNED', seen: snapshot(week1.session) }],
};
const signals: Signals = { b2: { kind: 'full', watchable: true, watch: null }, c2: { kind: 'waitlist', watchable: false, watch: null } };
const planner = (premium: { signals: Signals } | null) => render(
  <LangProvider><HouseholdPlanner season={SEASON} options={[week1, week2, week2Open]} calendars={[calendar]} initial={household} rules={{}}
    markets={['denver']} findHref="/c/denver" premium={premium} /></LangProvider>,
);

afterEach(() => {
  cleanup();
  growth.mockClear();
  document.cookie = 'lang=; max-age=0; path=/';
  vi.unstubAllGlobals();
});

it('Free sees one line about Premium and no alternatives', () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
  planner(null);
  expect(screen.queryByRole('heading', { name: 'Fill the gaps' })).toBeNull();
  const link = screen.getByRole('link', { name: 'See Premium' });
  expect(link.getAttribute('href')).toBe('/premium');
});

it('Premium lists saved alternatives for the open week, plans one in a click, and watches full ones', async () => {
  const fetch = vi.fn(async (url: string) => (url === '/api/household/watches'
    ? new Response(JSON.stringify({ results: { b2: 'ACTIVE' } }), { status: 200 })
    : new Response('{}')));
  vi.stubGlobal('fetch', fetch);
  planner({ signals });
  const panel = screen.getByRole('heading', { name: 'Fill the gaps' }).closest('section')!;
  expect(screen.queryByRole('link', { name: 'See Premium' })).toBeNull();
  // Week of June 16 is open for Camper 1: both saved sessions fill it; waitlist ranks above full.
  const rows = [...panel.querySelectorAll('[data-alternative]')].map((r) => r.getAttribute('data-alternative'));
  expect(rows).toEqual(['c2', 'b2']);
  expect(within(panel).getByText('Full')).toBeTruthy();
  // Only the session the server allowed can be watched.
  expect(within(panel).getAllByRole('button', { name: /^Watch: / })).toHaveLength(1);

  fireEvent.click(within(panel).getByRole('button', { name: 'Watch 1 full session' }));
  expect(await within(panel).findByRole('status')).toBeTruthy();
  expect(fetch).toHaveBeenCalledWith('/api/household/watches', expect.objectContaining({ body: JSON.stringify({ sessions: ['b2'] }) }));
  expect(within(panel).getByRole('link', { name: /Watching/ }).getAttribute('href')).toBe('/alerts');
  expect(growth.mock.calls).toEqual([['bulk_watch_started'], ['bulk_watch_success']]);

  // Plan River Camp for Camper 1: the temporary plan changes on the page and the open week disappears.
  fireEvent.click(within(panel).getByRole('button', { name: 'Plan for Camper 1: River Camp · c2' }));
  expect(screen.queryByRole('heading', { name: 'Fill the gaps' })).toBeNull();
  expect(screen.getByRole('status', { name: 'Plan totals' }).textContent).toMatch(/✕ 0 gap days/);
  await waitFor(() => expect(growth.mock.calls.at(-1)).toEqual(['planner_suggestion_used']));
  expect(growth.mock.calls.every((c) => c.length === 1)).toBe(true);
});

it('counts a failed watch as an error, never a success, and counts opening a conflict', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ results: { b2: 'unavailable' } }), { status: 200 })));
  const overlap = option('d', 'd1', '2031-06-09', '2031-06-13', 'Pine Camp');
  render(<LangProvider><HouseholdPlanner season={SEASON} options={[week1, week2, week2Open, overlap]} calendars={[calendar]} rules={{}}
    initial={{ ...household, assignments: [...household.assignments, { camper: 'c1', save: 'd', session: 'd1', status: 'PLANNED', seen: snapshot(overlap.session) }] }}
    markets={['denver']} findHref="/c/denver" premium={{ signals }} /></LangProvider>);
  const panel = screen.getByRole('heading', { name: 'Fill the gaps' }).closest('section')!;
  fireEvent.click(within(panel).getByRole('button', { name: 'Watch 1 full session' }));
  await waitFor(() => expect(growth).toHaveBeenCalledWith('bulk_watch_error'));
  expect(growth).not.toHaveBeenCalledWith('bulk_watch_success');
  growth.mockClear();
  // Clicking a week's "Show day" is not a conflict; a listed conflict is.
  fireEvent.click(within(panel).getAllByRole('button', { name: 'Show day' }).at(-1)!);
  expect(growth.mock.calls).toEqual([['planner_conflict_opened']]);
});

it('speaks Spanish in both panels', () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
  window.history.replaceState({}, '', '/?lang=es');
  planner(null);
  expect(screen.getByRole('link', { name: 'Ver Premium' }).getAttribute('href')).toBe('/premium');
  cleanup();
  planner({ signals });
  const panel = screen.getByRole('heading', { name: 'Cubrir los huecos' }).closest('section')!;
  expect(within(panel).getByRole('button', { name: 'Seguir 1 sesión llena' })).toBeTruthy();
  expect(within(panel).getByText('Llena')).toBeTruthy();
  window.history.replaceState({}, '', '/');
});

it('folds weeks with no saved fit into week chips that each open their day, with one Find camps link', () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
  render(<LangProvider><HouseholdPlanner season={SEASON} options={[week1]} calendars={[calendar]} rules={{}}
    initial={{ ...household, campers: [...household.campers, { ...household.campers[0], id: 'c2', ordinal: 2 }] }}
    markets={['denver']} findHref="/c/denver" premium={{ signals: {} }} /></LangProvider>);
  const panel = screen.getByRole('heading', { name: 'Fill the gaps' }).closest('section')!;
  const nofit = panel.querySelector('[data-household-nofit]') as HTMLElement;
  // Camper 1 and Camper 2 both have nothing saved for June 16–20.
  expect(within(nofit).getByText('No saved session fits these 2 weeks')).toBeTruthy();
  expect(within(nofit).getAllByRole('link', { name: 'Find camps' })).toHaveLength(1);
  expect(within(nofit).getByRole('button', { name: 'Show day: Camper 1, Jun 16–Jun 20, 5 open days' })).toBeTruthy();
  fireEvent.click(within(nofit).getByRole('button', { name: /^Show day: Camper 2, / }));
  // Camper 2's week one still has a saved fit, listed as before.
  expect(panel.querySelector('[data-alternative="a1"]')).toBeTruthy();
});
