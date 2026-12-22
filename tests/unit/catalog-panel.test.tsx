// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Finding } from '@/lib/admin/catalog-checks';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock('@/app/admin/catalog-actions', () => ({ applyFix: vi.fn(), markWithheld: vi.fn() }));
vi.mock('@/app/admin/camps/[campId]/check-links', () => ({ checkLinks: vi.fn() }));

const checkSaved = vi.fn();
vi.mock('@/app/admin/source-checks/venue-snapshot-action', () => ({ checkVenueSnapshot: checkSaved }));
const { CatalogPanel } = await import('@/app/admin/source-checks/catalog-panel');
afterEach(cleanup);

const finding = (patch: Partial<Finding>): Finding => ({
  id: 'c1', name: 'Museum Camp', area: 'denver', kind: 'address', detail: 'State missing', edit: '#camp-address', ...patch,
});

it('shows reviewed venues with current and reviewed values, held reasons and deep links, and filters by kind', () => {
  const findings: Finding[] = [
    finding({
      kind: 'correction', detail: 'Reviewed venue held · Address', url: 'https://museum.example/visit', checked: '2026-12-21',
      compare: [{ field: 'Address', current: 'Museum', proposed: 'Museum, 100 W 14th Ave Pkwy' }],
      notes: [
        { icon: 'proposal', held: true, href: '/admin/changes/p1', text: 'Pending review changes address' },
        { icon: 'history', href: '/admin/camps/c1', text: 'Other fields edited since check · description' },
      ],
    }),
    finding({ id: 'c2', name: 'Pottery', kind: 'provider', detail: 'No provider linked', edit: '#camp-provider',
      notes: [{ icon: 'lead', text: 'Lead “River Arts” awaiting review', href: '/admin/drafts?tab=leads&community=denver&q=River%20Arts' },
        { icon: 'flag', text: 'Flag · 2026-06-01 · Confirm the fee', href: '/admin/flags?flag=f1' }] }),
    finding({ id: 'c3', name: 'Soccer', kind: 'venue', detail: 'Venue to be announced' }),
    finding({ id: 'c4', name: 'Dance' }),
  ];
  render(<CatalogPanel report={{ findings, total: 4, observed: 0 }} />);
  const table = screen.getByRole('table', { name: 'Current and reviewed venue for Museum Camp' });
  expect(within(table).getByRole('row', { name: /Address Museum Museum, 100 W 14th Ave Pkwy/ })).toBeTruthy();
  const context = screen.getByRole('list', { name: 'Context for Museum Camp' });
  expect(within(context).getByRole('link', { name: /Pending review changes address/ }).getAttribute('href')).toBe('/admin/changes/p1');
  expect(screen.getByRole('link', { name: /Source 2026-12-21/ }).getAttribute('href')).toBe('https://museum.example/visit');
  // The evidence page is not one of the listing's links, so it is not rechecked.
  expect(within(screen.getAllByRole('listitem').find((li) => li.textContent?.includes('Museum Camp'))!).queryByRole('button', { name: /Recheck/ })).toBeNull();
  const lead = within(screen.getByRole('list', { name: 'Context for Pottery' }));
  expect(lead.getByRole('link', { name: /awaiting review/ }).getAttribute('href')).toContain('tab=leads');
  expect(lead.getByRole('link', { name: /Confirm the fee/ }).getAttribute('href')).toBe('/admin/flags?flag=f1');

  for (const name of [/^Reviewed venues · 1$/, /^Addresses · 1$/, /^Pending venues · 1$/, /^Providers · 1$/]) screen.getByRole('button', { name });
  fireEvent.click(screen.getByRole('button', { name: /^Addresses · 1$/ }));
  const rows = screen.getByRole('list', { name: 'Catalog findings' });
  expect(rows.textContent).toContain('Dance');
  expect(rows.textContent).not.toContain('Soccer');
  fireEvent.click(screen.getByRole('button', { name: /^Pending venues · 1$/ }));
  expect(rows.textContent).toContain('Soccer');
  expect(rows.textContent).not.toContain('Dance');
});

it('groups a provider’s camps, keeps unlinked camps apart, shows camp-local dates, venue hints and a fast path to upcoming', () => {
  const river = { key: 'p1', name: 'River Arts' };
  const findings: Finding[] = [
    finding({ id: 'u1', name: 'Loose One', kind: 'provider', detail: 'No provider linked', edit: '#camp-provider' }),
    finding({ id: 'u2', name: 'Loose Two', kind: 'provider', detail: 'No provider linked', edit: '#camp-provider' }),
    ...['Clay', 'Paint', 'Print', 'Sculpt'].map((name, i) => finding({ id: 'r' + i, name, group: river, kind: 'venue', detail: 'Venue to be announced' })),
    finding({
      id: 'a1', name: 'Austin Robotics', area: 'austin', kind: 'address', detail: 'No address',
      timing: { opens: { date: '2027-01-05', days: 2, text: 'Opens Jan 5 · 9:00 AM CT' }, session: { date: '2027-06-14', days: 162, ongoing: false, text: 'Starts Jun 14' } },
      hint: { address: '100 Congress Ave', state: 'TX', zip: '78701', source: 'https://robots.example/where', label: 'Same venue as Robotics Lab', kind: 'shared' },
      fix: { action: 'fill-venue', label: 'Fill missing venue details', evidence: [{ icon: 'community', text: 'Austin' }], version: 'v1' },
    }),
    finding({ id: 'a2', name: 'Unsafe Hint', kind: 'address', detail: 'No address',
      hint: { address: '1 Main St', state: 'CO', zip: '80202', source: 'javascript:alert(1)', label: 'Page capture', kind: 'capture' } }),
  ];
  render(<CatalogPanel report={{ findings, total: 8, observed: 0 }} />);
  const list = screen.getByRole('list', { name: 'Catalog findings' });
  // The soonest opening comes first, ahead of report order.
  expect(within(list).getAllByRole('link', { name: /Edit / })[0].getAttribute('aria-label')).toBe('Edit Austin Robotics');

  const dates = within(screen.getByRole('list', { name: 'Dates for Austin Robotics' }));
  expect(dates.getByText('Opens Jan 5 · 9:00 AM CT').getAttribute('dateTime')).toBe('2027-01-05');
  expect(dates.getByText('Starts Jun 14')).toBeTruthy();

  const hint = within(screen.getByRole('group', { name: 'Venue hint for Austin Robotics' }));
  expect(hint.getByText(/100 Congress Ave, TX 78701/)).toBeTruthy();
  expect(hint.getByRole('link', { name: /robots\.example/ }).getAttribute('href')).toBe('https://robots.example/where');
  expect(within(screen.getByRole('group', { name: 'Venue hint for Unsafe Hint' })).queryByRole('link')).toBeNull();
  expect(screen.getByRole('button', { name: 'Apply: Fill missing venue details' })).toBeTruthy();

  // One heading for the provider; the two unlinked camps get none and are never combined.
  const group = within(screen.getByRole('list', { name: 'Findings for River Arts' }));
  expect(screen.getByRole('heading', { name: /River Arts 4 camps · 4 checks/ })).toBeTruthy();
  expect(group.getAllByRole('link', { name: /^Edit / })).toHaveLength(3);
  fireEvent.click(screen.getByRole('button', { name: 'Show 1 more for River Arts' }));
  expect(group.getAllByRole('link', { name: /^Edit / })).toHaveLength(4);
  expect(screen.queryByRole('list', { name: /Findings for (Loose|No provider)/ })).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: /^Upcoming · 1$/ }));
  expect(list.textContent).toContain('Austin Robotics');
  expect(list.textContent).not.toContain('Loose One');
});

it('never folds a ready fix away inside a long provider group', () => {
  const river = { key: 'p1', name: 'River Arts' };
  const findings: Finding[] = ['Clay', 'Paint', 'Print', 'Sculpt'].map((name, i) => finding({
    id: 'r' + i, name, group: river, kind: 'booking', detail: 'Registration link references 2026',
    fix: i === 3 ? { action: 'clear-booking', label: 'Remove the 2026 registration link', evidence: [], version: 'v' } : undefined,
  }));
  render(<CatalogPanel report={{ findings, total: 4, observed: 0 }} />);
  expect(screen.getByRole('button', { name: 'Apply: Remove the 2026 registration link' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /more for River Arts/ })).toBeNull();
});

it('links to verified listings and reads a saved venue only when requested, without applying it', async () => {
  const findings = [finding({ hasSnapshot: true, hint: {
    address: '1 Main St', state: 'CO', zip: '80202', source: '/admin/camps/c-2', label: 'Verified camp', kind: 'shared',
  } }), finding({ id: 'c2', name: 'No saved page' })];
  checkSaved.mockResolvedValueOnce({ status: 'found', venue: 'Cook Park, Denver, CO', source: 'https://camp.example/arts', checked: '2026-12-01' })
    .mockResolvedValueOnce({ status: 'ambiguous' }).mockRejectedValueOnce(new Error('private details'));
  render(<CatalogPanel report={{ findings, total: 2, observed: 0 }} />);
  expect(screen.getByRole('link', { name: 'View verified camp' }).getAttribute('href')).toBe('/admin/camps/c-2');
  expect(checkSaved).not.toHaveBeenCalled();
  const button = screen.getByRole('button', { name: 'Check saved page' });
  await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false));
  fireEvent.click(button);
  expect(await screen.findByText('Cook Park, Denver, CO')).toBeTruthy();
  expect(checkSaved).toHaveBeenCalledWith('c1');
  expect(screen.getByText('Saved 2026-12-01')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Verify on program page' }).getAttribute('href')).toBe('https://camp.example/arts');
  expect(screen.queryByRole('button', { name: /Apply/ })).toBeNull();
  await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false));
  fireEvent.click(button);
  expect(await screen.findByText(/Multiple or conflicting locations/)).toBeTruthy();
  await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false));
  fireEvent.click(button);
  expect(await screen.findByText('Saved page unavailable.')).toBeTruthy();
  expect(screen.queryByText(/private details/)).toBeNull();
});
