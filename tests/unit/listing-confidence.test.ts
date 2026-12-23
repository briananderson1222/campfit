// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { cleanup, render } from '@testing-library/react';
import { ConfidenceNote, ConfirmLine, TrustLegend } from '@/components/listing-confidence';
import { fireEvent } from '@testing-library/react';
import { DateEvidence, TrustPill } from '@/components/date-evidence';
import { denverDate, SUMMER_YEAR } from '@/lib/types';
import type { BrowseCamp } from '@/lib/browse-camp';

const daysAgo = (n: number) => denverDate(new Date(Date.now() - n * 86_400_000));
const sessions = [
  { id: 'a', startDate: `${SUMMER_YEAR}-06-07`, endDate: `${SUMMER_YEAR}-06-11` },
  { id: 'b', startDate: `${SUMMER_YEAR}-06-14`, endDate: `${SUMMER_YEAR}-06-18` },
] as unknown as BrowseCamp['schedules'];
const camp = {
  dataConfidence: 'PLACEHOLDER', lastVerifiedAt: null, registrationStatus: 'OPEN',
  schedules: sessions, ageGroups: [{ label: 'Ages 6-10' }], pricing: [{ amount: 200, unit: 'PER_WEEK' }],
} as unknown as BrowseCamp;

afterEach(() => {
  cleanup();
  delete process.env.NEXT_PUBLIC_TRUST_DISPLAY;
});

describe('browse card cue', () => {
  it('names what to confirm in one line, leaving out items the card already shows', () => {
    const { container } = render(createElement(ConfirmLine, {
      camp: { ...camp, pricing: [] }, sessions, omit: ['price'],
    }));
    expect(container.textContent).toBe('Check with provider: dates · open spots');
  });

  it('asks a verified listing only about open spots', () => {
    const verified = { ...camp, dataConfidence: 'VERIFIED' as const, lastVerifiedAt: new Date().toISOString() };
    const { container } = render(createElement(ConfirmLine, { camp: verified, sessions }));
    expect(container.textContent).toBe('Check with provider: open spots');
  });
});

describe('date evidence badge', () => {
  it('keeps a recent automatic check distinct from staff verification', () => {
    const day = daysAgo(2);
    const { container } = render(createElement(DateEvidence, {
      camp: { ...camp, dateChecks: { a: day, b: day } }, dates: sessions,
    }));
    const badge = container.querySelector('[data-trust]')!;
    expect(badge.getAttribute('data-trust')).toBe('unverified');
    expect(badge.getAttribute('data-date-evidence')).toBe('checked');
    expect(badge.textContent).toMatch(/^Dates checked · .+ automatically, not staff verified$/);
  });

  it('dates an old automatic check instead of presenting it as current', () => {
    const { container } = render(createElement(DateEvidence, {
      camp: { ...camp, dateChecks: { a: daysAgo(45), b: daysAgo(1) } }, dates: sessions,
    }));
    const badge = container.querySelector('[data-trust]')!;
    expect(badge.getAttribute('data-date-evidence')).toBe('stale');
    expect(badge.textContent).toMatch(/^Dates last checked \w{3} \d{1,2} automatically, not staff verified/);
  });
});

describe('trust pill note', () => {
  it('separates what was checked from what to confirm', () => {
    const { container, getByRole } = render(createElement(ConfidenceNote, {
      camp: { ...camp, dateChecks: { a: daysAgo(1) } },
    }));
    expect(container.textContent).toContain('We automatically matched 1 of 2 session dates');
    expect(container.textContent).toContain('Staff haven’t verified them.');
    expect([...container.querySelectorAll('[data-confirm-item]')].map((el) => el.getAttribute('data-confirm-item')))
      .toEqual(['dates-partial', 'spots']);
    expect(getByRole('link', { name: 'How CampFit checks listings' }).getAttribute('href')).toBe('/bot#date-checks');
  });

  it('says plainly when nothing has been verified', () => {
    const { container } = render(createElement(ConfidenceNote, { camp: { ...camp, schedules: [] } }));
    expect(container.textContent).toContain('Staff haven’t verified these details yet.');
    expect(container.textContent).toContain(`${SUMMER_YEAR} session dates aren’t posted yet.`);
  });

  it('opens from the verified pill on a tap', () => {
    const verified = { ...camp, dataConfidence: 'VERIFIED' as const, lastVerifiedAt: new Date().toISOString() };
    const { container, getByRole } = render(createElement(DateEvidence, { camp: verified, dates: sessions }));
    expect(container.querySelector('[data-trust=verified]')).not.toBeNull();
    // The pill is named by what it shows, and its note is the only tooltip.
    const pill = getByRole('button', { name: /^Verified/, expanded: false });
    expect(container.querySelector('[data-trust=verified]')?.getAttribute('title')).toBeNull();
    fireEvent.click(pill);
    expect(pill.getAttribute('aria-expanded')).toBe('true');
    expect(document.body.textContent).toContain('Staff verified the listing and session details');
  });

  it('gives the camp page Verified or Unverified, never an automatic check in its place', () => {
    const { container } = render(createElement(TrustPill, { camp: { ...camp, dateChecks: { a: daysAgo(1), b: daysAgo(1) } }, dates: sessions }));
    expect(container.querySelector('[data-trust=unverified]')?.textContent).toContain('Unverified');
    expect(container.querySelector('[data-date-evidence]')).toBeNull();
    expect(render(createElement(DateEvidence, { camp: { ...camp, schedules: [] }, dates: [] })).container.textContent).toBe('');
  });
});

it('renders nothing when the trust display rollback flag is off', () => {
  process.env.NEXT_PUBLIC_TRUST_DISPLAY = 'off';
  const { container } = render(createElement('div', null,
    createElement(ConfirmLine, { camp, sessions }),
    createElement(TrustLegend),
    createElement(DateEvidence, { camp, dates: sessions })));
  expect(container.textContent).toBe('');
});

it('explains the calendar markers', () => {
  const { container } = render(createElement(TrustLegend));
  expect(container.textContent).toBe('Staff verifiedNot verified yetConfirm dates and open spots with each provider.');
});
