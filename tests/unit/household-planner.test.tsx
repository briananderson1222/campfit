// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { HouseholdPlanner } from '@/components/household-planner';
import { LangProvider } from '@/lib/i18n/lang-context';
import type { PlanOption, SchoolCalendar } from '@/lib/household-plan';

// The temporary planner in a browser: nothing is sent until the parent keeps it.
// Synthetic district and camp; a summer far enough ahead that every day is upcoming.
const SEASON = 2031;
const calendar: SchoolCalendar = {
  id: 'cal', district: 'synthetic', name: 'Synthetic Schools', community: 'denver', schoolYear: '2030-31', zone: '', timeZone: 'America/Denver',
  season: SEASON, revision: 1, status: 'PUBLISHED', summerStart: '2031-06-09', summerEnd: '2031-06-20', days: [], partial: true,
  sourceUrl: 'https://calendar.example', reviewedOn: '2030-12-01',
};
const option: PlanOption = {
  save: 'save-1',
  camp: { id: 'camp', name: 'Synthetic Camp', campType: 'SUMMER_DAY', ageGroups: [{ id: 'g', label: 'K–8', minAge: null, maxAge: null, minGrade: 0, maxGrade: 8 }], pricing: [] },
  session: { id: 's1', label: 'Week one', startDate: '2031-06-09', endDate: '2031-06-13', startTime: '8:00 AM', endTime: '5:00 PM', earlyDropOff: null, latePickup: null },
};
const planner = ({ calendars = [calendar], markets = ['denver'] }: { calendars?: SchoolCalendar[]; markets?: string[] } = {}) => render(
  <LangProvider><HouseholdPlanner season={SEASON} options={[option]} calendars={calendars} initial={null} rules={{}} markets={markets} findHref="/c/denver" /></LangProvider>,
);

afterEach(() => {
  cleanup();
  window.history.replaceState({}, '', '/');
  document.cookie = 'lang=; max-age=0; path=/';
  vi.unstubAllGlobals();
});

it('plans two campers on the page, shows gaps in words, and sends nothing until kept', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  planner();
  expect(screen.getByText('On this page only')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Fall grade'), { target: { value: '3' } });
  fireEvent.change(screen.getByLabelText('Pickup'), { target: { value: '17:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Add camper' }));
  fireEvent.change(screen.getByLabelText('Fall grade'), { target: { value: '5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await screen.findByRole('button', { name: 'Edit Camper 2' });

  const monday = () => screen.getByRole('button', { name: /^Camper 1, Monday, June 9: / });
  expect(monday().getAttribute('aria-label')).toMatch(/: Gap$/);
  expect(screen.getByRole('table')).toBeTruthy();
  expect(screen.getByText(/✓ covered \(registered\)/)).toBeTruthy();
  // Two campers short on the same ten days: ten gap days, not twenty.
  expect(screen.getByRole('status', { name: 'Plan totals' }).textContent).toMatch(/✕ 10 gap days/);

  const choose = (camper: number, value: string) => fireEvent.change(screen.getByLabelText(new RegExp(`Camper ${camper}, Synthetic Camp`)), { target: { value } });
  choose(1, 'REGISTERED');
  choose(2, 'BACKUP');
  expect(monday().getAttribute('aria-label')).toMatch(/: Covered\. Synthetic Camp · Week one$/);
  expect(screen.getByRole('button', { name: /^Camper 2, Monday, June 9: / }).getAttribute('aria-label')).toMatch(/: Gap$/);
  // No price is known: a dash and "check fees", never $0.
  const totals = screen.getByRole('status', { name: 'Plan totals' });
  expect(totals.textContent).toMatch(/\$ — check fees/);
  expect(totals.textContent).not.toMatch(/\$0/);

  // The phone view: one day, both campers, a backup named but not counted.
  const day = screen.getByRole('region', { name: /June/ });
  expect(within(day).getByText('Camper 1')).toBeTruthy();
  expect(within(day).getByText('Backup: Synthetic Camp · Week one')).toBeTruthy();
  fireEvent.click(within(day).getByRole('button', { name: 'Next day' }));
  expect(within(screen.getByRole('region', { name: /June/ })).getByRole('heading').textContent).toMatch(/Tuesday, June 10/);

  // Family care on a day is outside coverage, chosen per camper.
  fireEvent.change(within(screen.getByRole('region', { name: /June/ })).getAllByLabelText('This day')[1], { target: { value: 'FAMILY' } });
  expect(screen.getByRole('button', { name: /^Camper 2, Tuesday, June 10: / }).getAttribute('aria-label')).toMatch(/: Family care$/);

  expect(screen.getByRole('heading', { name: 'Keep this plan in your account?' })).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
});

it('keeps the plan only when asked, sending numbers, hours and choices', async () => {
  const fetch = vi.fn(async (_url: string, init: RequestInit) => new Response(JSON.stringify({
    household: { ...JSON.parse(String(init.body)).draft, id: 'h', season: SEASON, expiresOn: '2031-09-30' },
  })));
  vi.stubGlobal('fetch', fetch);
  planner();
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Keep in my account' }));
  await screen.findByText('Saved privately until September 30');
  const body = JSON.parse(String(fetch.mock.calls[0][1].body));
  expect(body.keep).toBe(true);
  expect(Object.keys(body.draft.campers[0]).sort()).toEqual(['age', 'calendar', 'dropOff', 'grade', 'id', 'ordinal', 'pickup', 'summerEnd', 'summerStart', 'weekdays']);
  expect(screen.getByRole('button', { name: 'Delete household plan' })).toBeTruthy();
});

it('adds a day off the district list leaves out, for every camper', async () => {
  planner();
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await screen.findByRole('button', { name: 'Add camper' });
  const form = screen.getByRole('form', { name: 'Add a day off school' });
  fireEvent.change(within(form).getByLabelText('Add a day off school'), { target: { value: '2031-04-04' } });
  fireEvent.click(within(form).getByRole('button', { name: 'Add day' }));
  expect((await screen.findByRole('button', { name: /^Camper 1, Friday, April 4: / })).getAttribute('aria-label')).toMatch(/: Gap$/);
  expect(screen.getByRole('region', { name: /April 4/ })).toBeTruthy();
});

it('speaks Spanish', async () => {
  window.history.replaceState({}, '', '/?lang=es');
  planner();
  expect(await screen.findByRole('heading', { level: 1, name: 'Plan familiar' })).toBeTruthy();
  expect(screen.getByText('Solo en esta página')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
  expect((await screen.findAllByRole('button', { name: /^Campista 1, .*: Hueco$/ })).length).toBeGreaterThan(0);
  expect(screen.getByText(/✓ cubierto \(inscrito\)/)).toBeTruthy();
});

// One Monday of summer care in a week with no saved session, so "Find camps" shows.
const oneDay = (community: string): SchoolCalendar => ({ ...calendar, id: community, community, summerStart: '2031-06-16', summerEnd: '2031-06-16' });

it('finds camps where the chosen calendar is, only when it lists camps', async () => {
  const { unmount } = planner({ calendars: [oneDay('albuquerque')], markets: ['austin', 'albuquerque'] });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect((await screen.findByRole('status', { name: 'Plan totals' })).textContent).toMatch(/✕ 1 gap day$/);
  expect(screen.getByRole('link', { name: 'Find camps' }).getAttribute('href')).toBe('/c/albuquerque');
  unmount();

  planner({ calendars: [oneDay('albuquerque')], markets: ['austin'] });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect((await screen.findByRole('link', { name: 'Find camps' })).getAttribute('href')).toBe('/');
});

it('counts one gap day in Spanish', async () => {
  window.history.replaceState({}, '', '/?lang=es');
  planner({ calendars: [oneDay('albuquerque')], markets: ['albuquerque'] });
  fireEvent.click(await screen.findByRole('button', { name: 'Guardar' }));
  expect((await screen.findByRole('status', { name: 'Totales del plan' })).textContent).toMatch(/✕ 1 día con hueco$/);
});
