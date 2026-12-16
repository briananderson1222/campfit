import { afterEach, describe, expect, it, vi } from 'vitest';
import { factRecheck, type CrawlRead } from '@/lib/admin/fact-rechecks';
import { planSource } from '@/lib/admin/refresh-plan';
import { ageCheck } from '@/lib/ingestion/program-headings';

const day = 86400000;
const now = Date.parse('2026-12-16T18:00:00Z');
const url = 'https://camp.example/summer';
const ago = (n: number) => new Date(now - n * day).toISOString();
const full = (n: number): CrawlRead => ({ at: ago(n), status: 'no_changes', model: 'gpt', partial: false, url });
const ages = (n: number): CrawlRead => ({ at: ago(n), status: 'no_changes', model: ageCheck, partial: false, url });
const check = (reads: CrawlRead[], reviews: string[][] = []) =>
  factRecheck({ reads, url, now, maxAge: 14 * day, reviews });

describe('fact rechecks', () => {
  it('rechecks only facts a limited read did not confirm', () => {
    const result = check([ages(1.5), full(20)]);
    expect(result?.fields).toContain('schedules');
    expect(result?.fields).toContain('pricing');
    expect(result?.fields).not.toContain('ageGroups');
    expect(result?.from).toBe(Date.parse(ago(20)));
    // A partial read confirms nothing, so everything from the full read is due.
    expect(check([{ ...full(1.5), partial: true }, full(20)])?.fields).toContain('ageGroups');
  });

  it('stays inert without complete evidence or after any failure', () => {
    expect(check([])).toBeNull();
    expect(check([ages(1.5)])).toBeNull();
    expect(check([ages(1.5), { ...full(20), partial: true }])).toBeNull();
    expect(check([{ ...full(1.5), status: 'error' }, full(20)])).toBeNull();
    // At most one extra full read per complete one.
    expect(check([ages(1.5), ages(3), full(20)])).toBeNull();
    expect(check([ages(1.5), full(5)])).toBeNull();
    // A changed page restarts the evidence.
    expect(check([ages(1.5), { ...full(20), url: 'https://camp.example/old' }])).toBeNull();
  });

  it('uses only the newest uninterrupted reads of this URL', () => {
    const other = 'https://camp.example/old';
    // Switching away and back never bridges the older full read.
    expect(check([ages(1.5), { ...full(10), url: other }, full(20)])).toBeNull();
    expect(check([ages(1.5), { ...ages(5), url: other }, full(20)])).toBeNull();
    expect(check([ages(1.5), { ...ages(5), url: null }, full(20)])).toBeNull();
    // Reads of another URL before the full read are not evidence either way.
    expect(check([ages(1.5), full(20), { ...full(30), url: other }])?.fields).toContain('pricing');
  });

  it('fails closed on ties and malformed history', () => {
    expect(check([ages(1.5), full(20), { ...ages(20) }])).toBeNull();
    expect(check([ages(1.5), full(20), { ...full(30), at: ago(1.5) }])).toBeNull();
    for (const bad of [
      { at: 'not a date' },
      { at: ago(-1) },
      { at: 12 as unknown as string },
      { partial: 'false' as unknown as boolean },
      { status: 1 as unknown as string },
      { facts: 'pricing' as unknown as string[] },
      { facts: [1] as unknown as string[] },
    ])
      expect(check([ages(1.5), full(20), { ...full(30), ...bad }])).toBeNull();
    expect(check([ages(1.5), full(20), null as unknown as CrawlRead])).toBeNull();
    expect(factRecheck({ reads: [ages(1.5), full(20)], url: null, now, maxAge: 14 * day, reviews: [] })).toBeNull();
  });

  it('never follows a focused recheck with another early read', () => {
    expect(check([{ ...full(1.5), facts: ['pricing'] }, full(20)])).toBeNull();
    expect(check([{ ...full(1.5), facts: [] }, full(20)])).toBeNull();
    expect(check([{ ...full(1.5), facts: ['pricing'], partial: true }, full(20)])).toBeNull();
  });

  it('holds facts under review and everything under an identity review', () => {
    const held = check([ages(1.5), full(20)], [['pricing']]);
    expect(held?.held).toEqual(['pricing']);
    expect(held?.fields).not.toContain('pricing');
    expect(check([ages(1.5), full(20)], [['address']])).toBeNull();
    expect(check([ages(1.5), full(20)], [[]])).toBeNull();
  });
});

describe('full refresh timing', () => {
  const row = (extra: Record<string, unknown> = {}) => ({
    id: 'r',
    name: 'River',
    area: 'denver',
    websiteUrl: url,
    draft: false,
    visible: true,
    named: true,
    valid: true,
    eligible: true,
    changed: false,
    dates: true,
    interest: false,
    pending: false,
    conflict: false,
    error: null,
    opens: null,
    completed: new Date(ago(1.5)),
    tried: new Date(ago(1.5)),
    ...extra,
  });

  it('does not let a limited read postpone expired facts', () => {
    expect(planSource(row(), now)).toMatchObject({ due: false, facts: null });
    const plan = planSource(row({ reads: [ages(1.5), full(20)] }), now);
    expect(plan).toMatchObject({ due: true, reason: 'Recheck expired facts', facts: { early: true } });
    expect(plan.facts?.due).not.toContain('ageGroups');
  });

  afterEach(() => vi.unstubAllEnvs());

  it('never labels a routine read that is already due as early', () => {
    const routine = planSource(row({ reads: [ages(15), full(40)], tried: new Date(ago(15)), completed: new Date(ago(15)) }), now);
    expect(routine.due).toBe(true);
    expect(routine.reason).not.toBe('Recheck expired facts');
    expect(routine.facts).toMatchObject({ early: false });
    expect(routine.focus).toBeNull();
  });

  it('keeps the ordinary cadence under Lookout', () => {
    vi.stubEnv('LOOKOUT_RECRAWL', '1');
    const plan = planSource(row({ reads: [ages(1.5), full(20)] }), now);
    expect(plan).toMatchObject({ due: false, facts: null, focus: null });
    expect(plan.next).toBe(Date.parse(ago(1.5)) + 14 * day);
  });

  it('keeps cooldowns, holds, failures and source changes', () => {
    expect(planSource(row({ reads: [ages(0.5), full(20)], tried: new Date(ago(0.5)) }), now).due).toBe(false);
    expect(planSource(row({ reads: [ages(1.5), full(20)], pending: true, fields: [['description']] }), now).due).toBe(false);
    expect(planSource(row({ reads: [ages(1.5), full(20)], error: 'extraction-failed: x' }), now).facts).toBeNull();
    expect(planSource(row({ reads: [ages(1.5), full(20)], eligible: false }), now).due).toBe(false);
    expect(planSource(row({ reads: [ages(1.5), full(20)], websiteUrl: url + '-new' }), now).due).toBe(false);
  });
});
