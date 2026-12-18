// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import {
  CAMP_SECTIONS,
  PROVIDER_SECTIONS,
  RecordNav,
  RecordOpenWork,
  RecordSection,
  RecordWorkList,
  recordSections,
} from '@/components/admin/record-sections';
import { campChangeItems, providerWorkItems } from '@/components/admin/record-work';

afterEach(cleanup);

it('camp and provider records list the same sections in the same order', () => {
  const labels = (sections: readonly { label: string }[]) => sections.map((section) => section.label);
  expect(labels(CAMP_SECTIONS)).toEqual(['Open work', 'Details', 'Sessions', 'Crawling', 'History']);
  expect(labels(PROVIDER_SECTIONS)).toEqual(['Open work', 'Details', 'Camps', 'Crawling', 'History']);

  render(<RecordNav sections={recordSections(CAMP_SECTIONS, 2)} />);
  const nav = screen.getByRole('navigation', { name: 'Record sections' });
  const links = within(nav).getAllByRole('link');
  expect(links.map((link) => link.getAttribute('href'))).toEqual([
    '#open-work',
    '#details',
    '#sessions',
    '#crawling',
    '#history',
  ]);
  // Only open work carries a count, and it says what the number means.
  expect(links[0].textContent).toBe('Open work2 waiting');
  expect(links[1].textContent).toBe('Details');
  // Phone targets stay 44px tall.
  for (const link of links) expect(link.className).toContain('min-h-11');
});

it('the section links leave out the count when nothing is waiting', () => {
  render(<RecordNav sections={recordSections(PROVIDER_SECTIONS, 0)} />);
  expect(screen.getByRole('link', { name: 'Open work' }).textContent).toBe('Open work');
});

it('each section is a named region whose id the links point at', () => {
  render(
    <RecordSection id="history" title="History">
      <p>Decisions</p>
    </RecordSection>,
  );
  const region = screen.getByRole('region', { name: 'History' });
  expect(region.id).toBe('history');
  expect(within(region).getByRole('heading', { level: 2, name: 'History' })).toBeTruthy();
});

it('open work says so when nothing is waiting, for a camp and for a provider', () => {
  render(
    <RecordOpenWork kind="camp" waiting={0}>
      <RecordWorkList items={[]} />
    </RecordOpenWork>,
  );
  const region = screen.getByRole('region', { name: 'Open work' });
  expect(within(region).getByText('Nothing is waiting on you for this camp.')).toBeTruthy();
  expect(within(region).queryByRole('list')).toBeNull();
  cleanup();

  render(<RecordOpenWork kind="provider" waiting={0} />);
  expect(screen.getByText('Nothing is waiting on you for this provider.')).toBeTruthy();
});

it('open work lists each waiting item with one action and no empty note', () => {
  const items = providerWorkItems(
    { id: 'arts', name: 'Maple Arts' },
    [
      {
        id: 'clay-review',
        campName: 'Clay Explorers',
        createdAt: '2026-12-01T18:00:00Z',
        overallConfidence: 0.8,
        proposedChanges: { city: { new: 'Aurora', confidence: 0.8 }, description: { new: 'Wheel throwing.' } },
      },
    ],
    [
      {
        id: 'arts-review',
        createdAt: '2026-12-02T18:00:00Z',
        overallConfidence: null,
        proposedChanges: { address: { new: '123 Oak St' }, city: { new: 'Denver' } },
      },
    ],
  );
  render(
    <RecordOpenWork kind="provider" waiting={items.length}>
      <RecordWorkList items={items} />
    </RecordOpenWork>,
  );
  const region = screen.getByRole('region', { name: 'Open work' });
  expect(within(region).queryByTestId('record-work-empty')).toBeNull();
  const rows = within(region).getAllByRole('listitem');
  expect(rows).toHaveLength(2);
  // Each row says which kind of change it is.
  expect(rows[0].textContent).toContain('Clay Explorers');
  expect(rows[0].textContent).toContain('Camp changes · 2 fields · Suggested Dec 1, 2026 · 80% crawler confidence');
  expect(rows[1].textContent).toContain('Maple Arts');
  expect(rows[1].textContent).toContain('Provider changes · Address, City · Suggested Dec 2, 2026');
  for (const row of rows) expect(within(row).getAllByRole('link')).toHaveLength(1);
});

it('a change to a provider’s camp opens in the camp review, never the provider review', () => {
  const [camp, provider] = providerWorkItems(
    { id: 'maple arts', name: 'Maple Arts' },
    [{ id: 'clay-review', campName: 'Clay Explorers', createdAt: '2026-12-01T18:00:00Z', proposedChanges: {} }],
    [{ id: 'arts-review', createdAt: '2026-12-02T18:00:00Z', proposedChanges: {} }],
  );
  // The two proposal kinds have separate ids. The provider review cannot find a camp change.
  expect(camp.action).toEqual({
    label: 'Review camp changes',
    href: '/admin/changes/clay-review?providerId=maple%20arts',
  });
  expect(provider.action).toEqual({
    label: 'Review provider changes',
    href: '/admin/provider-changes/arts-review?providerId=maple%20arts',
  });
  expect(provider.why).toContain('No fields');
});

it('a camp’s own page counts only the fields still to review', () => {
  const [partly, fresh] = campChangeItems('clay', [
    { id: 'a', createdAt: '2026-12-03T18:00:00Z', overallConfidence: 0.9, fieldCount: 3, appliedFields: ['city'] },
    { id: 'b', createdAt: '2026-12-04T18:00:00Z', overallConfidence: null, fieldCount: 1, appliedFields: null },
  ]);
  expect(partly).toMatchObject({
    title: 'Camp changes',
    why: '2 fields to review · 1 already applied · Suggested Dec 3, 2026 · 90% crawler confidence',
    action: { label: 'Review camp changes', href: '/admin/changes/a?campId=clay' },
  });
  expect(fresh.why).toBe('1 field to review · Suggested Dec 4, 2026');
  expect(campChangeItems('clay', [])).toEqual([]);
});
