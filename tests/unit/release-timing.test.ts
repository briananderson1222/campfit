import { describe, expect, it } from 'vitest';
import { denverMidnight, releaseObservations, releaseTiming, type ReleaseCheck } from '@/lib/admin/release-timing';
import { dateBatch, planSource } from '@/lib/admin/refresh-plan';

const at = (iso: string) => iso + 'T18:00:00Z';
const miss = (date: string): ReleaseCheck => ({ at: at(date), found: null, clean: true });
const hit = (date: string, year: number, hash = 'h' + year): ReleaseCheck => ({
  at: at(date),
  found: [{ year, hash }],
  clean: true,
});
// Summer 2025 first appeared Feb 2 2025, summer 2026 on Jan 28 2026, each
// within a week of a clean check that did not show them.
const history = [miss('2025-01-25'), hit('2025-02-02', 2025), miss('2026-01-20'), hit('2026-01-28', 2026)];

describe('release evidence', () => {
  it('uses only first sightings bounded by a recent clean miss', () => {
    expect(releaseObservations(history)).toEqual([
      { season: 2025, date: '2025-02-02', capture: 'h2025' },
      { season: 2026, date: '2026-01-28', capture: 'h2026' },
    ]);
    // A first check that already shows dates says only when we looked.
    expect(releaseObservations([hit('2026-01-28', 2026)])).toEqual([]);
    expect(releaseObservations([miss('2026-01-01'), hit('2026-01-28', 2026)])).toEqual([]);
    expect(releaseObservations([{ ...miss('2026-01-20'), clean: false }, hit('2026-01-28', 2026)])).toEqual([]);
    // A miss in the prior season never searched for this season's dates.
    expect(releaseObservations([miss('2025-08-25'), hit('2025-09-02', 2026)])).toEqual([]);
    expect(releaseObservations([...history, miss('2026-02-03'), hit('2026-02-10', 2026, 'later')])).toHaveLength(2);
  });

  it('stays inert until two independent, agreeing seasons exist', () => {
    const now = Date.parse('2026-12-16T18:00:00Z');
    expect(releaseTiming([], now)).toMatchObject({ status: 'insufficient', opening: null, within: false });
    expect(releaseTiming(history.slice(2), now)).toMatchObject({ status: 'insufficient', opening: null });
    const shared = [miss('2025-01-25'), hit('2025-02-02', 2025, 'same'), miss('2026-01-20'), hit('2026-01-28', 2026, 'same')];
    expect(releaseTiming(shared, now)).toMatchObject({ status: 'insufficient', opening: null });
    const apart = [miss('2025-01-25'), hit('2025-02-02', 2025), miss('2026-04-08'), hit('2026-04-15', 2026)];
    expect(releaseTiming(apart, now)).toMatchObject({ status: 'conflicting', opening: null });
  });

  it('predicts a window at Denver midnight and marks the time inside it', () => {
    const before = releaseTiming(history, Date.parse('2026-12-16T18:00:00Z'));
    expect(before).toMatchObject({ status: 'predicted', phase: 'before', start: '2027-01-21', end: '2027-02-09', within: false });
    expect(new Date(before.opening!).toISOString()).toBe('2027-01-21T07:00:00.000Z');
    expect(releaseTiming(history, Date.parse('2027-01-25T18:00:00Z'))).toMatchObject({ phase: 'within', within: true });
    expect(releaseTiming(history, Date.parse('2027-03-01T18:00:00Z'))).toMatchObject({ phase: 'after', opening: null, within: false });
    expect(new Date(denverMidnight('2027-07-01')).toISOString()).toBe('2027-07-01T06:00:00.000Z');
  });
});

describe('date check scheduling', () => {
  const row = (now: number, checked: string, extra: Record<string, unknown> = {}) => ({
    id: 'r',
    name: 'River',
    area: 'denver',
    slug: 'river',
    websiteUrl: 'https://camp.example/summer',
    draft: false,
    visible: true,
    named: true,
    valid: true,
    eligible: false,
    changed: false,
    dates: false,
    interest: false,
    pending: false,
    conflict: false,
    error: null,
    opens: null,
    completed: new Date(now - 2 * 86400000),
    tried: new Date(now - 2 * 86400000),
    checked: new Date(checked),
    ...extra,
  });

  it('brings one check forward to the predicted start and checks more often inside the window', () => {
    const start = Date.parse('2027-01-21T12:00:00Z');
    expect(planSource(row(start, '2027-01-18T12:00:00Z'), start).watch.due).toBe(false);
    expect(planSource(row(start, '2027-01-18T12:00:00Z', { releases: history }), start).watch.due).toBe(true);
    const inside = Date.parse('2027-01-25T12:00:00Z');
    expect(planSource(row(inside, '2027-01-21T12:00:00Z'), inside).watch.due).toBe(false);
    const sooner = planSource(row(inside, '2027-01-21T12:00:00Z', { releases: history }), inside);
    expect(sooner.watch).toMatchObject({ due: true, release: { status: 'predicted', within: true } });
  });

  it('keeps holds, cooldowns and staff revisit dates ahead of a prediction', () => {
    const inside = Date.parse('2027-01-25T12:00:00Z');
    expect(planSource(row(inside, '2027-01-21T12:00:00Z', { releases: history, named: false }), inside).watch.due).toBe(false);
    expect(planSource(row(inside, '2027-01-25T11:00:00Z', { releases: history }), inside).watch.due).toBe(false);
    const revisit = new Date('2027-02-15T19:00:00Z');
    expect(planSource(row(inside, '2027-01-21T12:00:00Z', { releases: history, revisit }), inside).watch.due).toBe(false);
    // Facts never change: no dates, registration or announcement are set.
    const plan = planSource(row(inside, '2027-01-21T12:00:00Z', { releases: history }), inside);
    expect(plan).toMatchObject({ dates: false, openingDate: null, urgent: false });
    expect(plan.watch.announced).toBe(false);
  });

  it('puts checks inside a predicted window first', () => {
    const inside = Date.parse('2027-01-25T12:00:00Z');
    const plain = planSource({ ...row(inside, '2027-01-10T12:00:00Z'), id: 'a' }, inside);
    const predicted = planSource({ ...row(inside, '2027-01-21T12:00:00Z', { releases: history }), id: 'b' }, inside);
    expect(dateBatch([plain, predicted], 2).map((r) => r.id)).toEqual(['b', 'a']);
  });
});
