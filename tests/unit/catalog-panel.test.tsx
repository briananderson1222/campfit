// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { Finding } from '@/lib/admin/catalog-checks';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock('@/app/admin/catalog-actions', () => ({ applyFix: vi.fn() }));
vi.mock('@/app/admin/camps/[campId]/check-links', () => ({ checkLinks: vi.fn() }));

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
        { icon: 'flag', text: 'Open flag · 2026-06-01', href: '/admin/flags?flag=f1' }] }),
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
  expect(lead.getByRole('link', { name: /Open flag/ }).getAttribute('href')).toBe('/admin/flags?flag=f1');

  for (const name of [/^Reviewed venues · 1$/, /^Addresses · 1$/, /^Pending venues · 1$/, /^Providers · 1$/]) screen.getByRole('button', { name });
  fireEvent.click(screen.getByRole('button', { name: /^Addresses · 1$/ }));
  const rows = screen.getByRole('list', { name: 'Catalog findings' });
  expect(rows.textContent).toContain('Dance');
  expect(rows.textContent).not.toContain('Soccer');
  fireEvent.click(screen.getByRole('button', { name: /^Pending venues · 1$/ }));
  expect(rows.textContent).toContain('Soccer');
  expect(rows.textContent).not.toContain('Dance');
});
