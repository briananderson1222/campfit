import { describe, expect, it } from 'vitest';
import {
  breakdown,
  covered,
  createLimiter,
  demandRows,
  insightWindow,
  listingPath,
  readSignal,
  shown,
  shownText,
  type CollectionDay,
} from '@/lib/insight-signals';

const allow = { areas: ['denver', 'boulder'], weeks: ['2027-06-07'], activities: ['STEM', 'ARTS'] };
const headers = (values: Record<string, string>) => new Headers(values);

describe('insightWindow', () => {
  it('uses the latest complete fixed block of four Monday–Sunday weeks', () => {
    const w = insightWindow('2026-12-21');
    expect(w).toMatchObject({ start: '2026-11-02', end: '2026-11-29', days: 28 });
    expect(w.weeks.map((x) => x.start)).toEqual(['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23']);
    // The block Nov 30 – Dec 27 is not complete until Dec 28.
    expect(insightWindow('2026-12-27').end).toBe('2026-11-29');
    expect(insightWindow('2026-12-28')).toMatchObject({ start: '2026-11-30', end: '2026-12-27' });
  });

  it('never overlaps two published windows, so totals cannot be subtracted to reveal a week', () => {
    let previous = insightWindow('2026-01-05');
    for (let day = 1; day < 400; day++) {
      const today = new Date(Date.parse('2026-01-05') + day * 86400000).toISOString().slice(0, 10);
      const next = insightWindow(today);
      expect(next.start === previous.start || next.start > previous.end).toBe(true);
      expect(new Date(next.start + 'T00:00:00Z').getUTCDay()).toBe(1);
      previous = next;
    }
  });
});

describe('suppression', () => {
  it('shows zero only for a fully covered period and hides 1–9', () => {
    expect(shown(0, true)).toEqual({ kind: 'count', value: 0 });
    expect(shown(0, false)).toEqual({ kind: 'none' });
    expect(shown(9, true)).toEqual({ kind: 'low' });
    expect(shown(10, true)).toEqual({ kind: 'count', value: 10 });
    expect([shown(9, true), shown(0, false), shown(1200, true)].map(shownText)).toEqual(['Under 10', '—', '1,200']);
  });

  it('withholds a breakdown unless every part reaches the floor', () => {
    expect(breakdown([12, 10, 30, 11], true)).toEqual([12, 10, 30, 11]);
    expect(breakdown([12, 9, 30, 11], true)).toBeNull();
    expect(breakdown([12, 12, 12, 12], false)).toBeNull();
  });

  it('lists only area combinations that reach the floor, with no total', () => {
    const rows = [{ total: 9 }, { total: 30 }, { total: 10 }];
    expect(demandRows(rows)).toEqual([{ total: 30 }, { total: 10 }]);
  });
});

describe('coverage', () => {
  const w = insightWindow('2026-12-21');
  const days = (scope: Partial<CollectionDay>, count = 28) =>
    Array.from({ length: count }, (_, i) => ({
      day: new Date(Date.parse(w.start) + i * 86400000).toISOString().slice(0, 10),
      everywhere: false, listings: [], communities: [], ...scope,
    }));

  it('counts only days whose scope included this listing or its area', () => {
    const onlyA = days({ listings: ['a'] });
    expect(covered(onlyA, { id: 'a', communitySlug: 'denver' }, w)).toBe(true);
    // B was never collected: its zero must not read as measured.
    expect(covered(onlyA, { id: 'b', communitySlug: 'denver' }, w)).toBe(false);
    expect(covered(onlyA, { communitySlug: 'denver' }, w)).toBe(false);
    expect(covered(days({ communities: ['denver'] }), { id: 'b', communitySlug: 'denver' }, w)).toBe(true);
    expect(covered(days({ everywhere: true }), { id: 'b', communitySlug: 'boulder' }, w)).toBe(true);
  });

  it('needs every day of the window, so a listing added mid-window is not covered yet', () => {
    const expanded = [...days({ listings: ['a'] }, 14), ...days({ listings: ['a', 'b'] }).slice(14)];
    expect(covered(expanded, { id: 'a', communitySlug: 'denver' }, w)).toBe(true);
    expect(covered(expanded, { id: 'b', communitySlug: 'denver' }, w)).toBe(false);
    expect(shown(0, covered(expanded, { id: 'b', communitySlug: 'denver' }, w))).toEqual({ kind: 'none' });
  });
});

describe('readSignal', () => {
  it('accepts allowlisted referrals and area searches', () => {
    expect(readSignal(headers({ 'x-campfit-insight': 'referral', 'x-campfit-area': 'denver', 'x-campfit-listing': 'clay-camp' }), allow))
      .toEqual({ kind: 'referral', area: 'denver', listing: 'clay-camp', session: '' });
    expect(readSignal(headers({ 'x-campfit-insight': 'demand', 'x-campfit-area': 'boulder', 'x-campfit-week': '2027-06-07', 'x-campfit-activity': 'STEM' }), allow))
      .toEqual({ kind: 'demand', area: 'boulder', week: '2027-06-07', activity: 'STEM' });
  });

  it('refuses forged or unexpected values', () => {
    const forged: Record<string, string>[] = [
      { 'x-campfit-insight': 'referral', 'x-campfit-area': 'nowhere', 'x-campfit-listing': 'clay' },
      { 'x-campfit-insight': 'referral', 'x-campfit-area': 'denver', 'x-campfit-listing': '../admin' },
      { 'x-campfit-insight': 'referral', 'x-campfit-area': 'denver', 'x-campfit-listing': 'clay', 'x-campfit-session': "1' OR 1=1" },
      { 'x-campfit-insight': 'demand', 'x-campfit-area': 'denver', 'x-campfit-week': '2027-06-08' },
      { 'x-campfit-insight': 'demand', 'x-campfit-area': 'denver', 'x-campfit-activity': 'ROBOTS' },
      { 'x-campfit-insight': 'demand', 'x-campfit-area': 'denver' },
      { 'x-campfit-insight': 'search', 'x-campfit-area': 'denver' },
    ];
    for (const bad of forged) expect(readSignal(headers(bad), allow)).toBeNull();
  });

  it('only reads a listing from a public camp page', () => {
    expect(listingPath('/c/denver/camps/clay-camp')).toEqual({ area: 'denver', listing: 'clay-camp' });
    expect(listingPath('/dashboard')).toBeNull();
    expect(listingPath('/c/denver/compare')).toBeNull();
  });
});

describe('createLimiter', () => {
  it('counts a repeat click once per half hour and caps a key per ten minutes', () => {
    const admit = createLimiter(3);
    expect(admit('k', 'a', 0)).toBe(true);
    expect(admit('k', 'a', 1000)).toBe(false);
    expect(admit('k', 'a', 1800001)).toBe(true);
    const cap = createLimiter(2);
    expect([cap('k', 'a', 0), cap('k', 'b', 1), cap('k', 'c', 2)]).toEqual([true, true, false]);
    expect(cap('k', 'd', 600001)).toBe(true);
  });
});
