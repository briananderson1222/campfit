import { describe, expect, it } from 'vitest';
import { planSource, type RefreshRow } from '@/lib/admin/refresh-plan';
import {
  adaptiveNotes,
  lastAttempt,
  refreshAction,
  refreshEvidenceAnchor,
  refreshEvidenceHref,
  refreshKind,
  refreshNext,
  refreshTarget,
} from '@/lib/admin/refresh-action';
import { ageSummary, buildWork, groupByKind, parseLane, type WorkInput } from '@/lib/admin/work-queue';
import { resolution } from '@/lib/admin/work-repository';
import { share, tokensPerSuccess } from '@/lib/admin/outcome-metrics';

const now = Date.now();
const hours = (n: number) => new Date(now - n * 3600000);
const days = (n: number) => hours(24 * n);

function row(id: string, patch: Record<string, unknown> = {}) {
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
      dates: true,
      interest: false,
      pending: false,
      conflict: false,
      error: null,
      opens: null,
      completed: days(2),
      tried: days(2),
      ...patch,
    },
    now,
  );
}

function input(patch: Partial<WorkInput>): WorkInput {
  return {
    plan: [],
    checks: new Set(),
    year: 2027,
    proposals: [],
    providers: [],
    corrections: [],
    flags: [],
    deferred: [],
    failing: new Map(),
    ...patch,
  };
}

describe('work lanes', () => {
  it('lists every open proposal once and never duplicates its listing', () => {
    const pending = row('art', { pending: true, fields: [['pricing'], ['schedules']] });
    const work = buildWork(
      input({
        plan: [pending, row('quiet')],
        proposals: [
          { id: 'p1', campId: 'art', name: 'Camp art', area: 'denver', createdAt: days(3), fields: ['pricing'], started: false, runStarted: null },
          { id: 'p2', campId: 'art', name: 'Camp art', area: 'denver', createdAt: days(1), fields: ['schedules'], started: true, runStarted: null },
          // A proposal whose listing is outside the plan still counts.
          { id: 'p3', campId: 'gone', name: 'Draft', area: 'denver', createdAt: days(9), fields: [], started: false, runStarted: days(9) },
        ],
      }),
    );
    expect(work.needs.map((item) => item.key)).toEqual(['proposal:p3', 'proposal:p1', 'proposal:p2']);
    expect(work.needs.find((item) => item.key === 'proposal:p2')).toMatchObject({
      started: true,
      next: { kind: 'action', label: 'Continue review', href: '/admin/review/p2?campId=art' },
    });
    expect(work.needs.find((item) => item.key === 'proposal:p3')).toMatchObject({
      why: 'Proposed changes',
      last: { label: 'Crawl proposed changes' },
    });
    expect(work.handled.map((item) => item.key)).toEqual(['listing:quiet']);
    expect([...work.needs, ...work.handled].filter((item) => item.title === 'Camp art')).toHaveLength(2);
  });

  it('explains why, the last attempt and a direct action for listing checks', () => {
    const failed = row('broken', { error: 'http-error: HTTP 404 not found', tried: hours(5) });
    const unnamed = row('blank', { named: false, name: '' });
    const work = buildWork(input({ plan: [failed, unnamed], checks: new Set(['broken']), failing: new Map([['broken', days(4)]]) }));
    const broken = work.needs.find((item) => item.key === 'listing:broken')!;
    expect(broken).toMatchObject({ kind: 'listing', since: days(4), next: { kind: 'action', href: '/admin/crawl-failures?campId=broken' } });
    expect(broken.last?.label).toMatch(/^Crawl failed · /);
    // No recorded failure means no invented start date.
    expect(work.needs.find((item) => item.key === 'listing:blank')).toMatchObject({
      title: 'Unnamed listing',
      why: 'Name missing',
      since: null,
      next: { kind: 'action', label: 'Edit listing', href: '/admin/camps/blank' },
    });
  });

  it('gives monitored listings the next automatic step and keeps staff reminders out of Needs you', () => {
    const due = row('due', { tried: days(20), completed: days(20) });
    const later = row('later');
    const work = buildWork(input({ plan: [due, later], deferred: [{ camp: 'later', revisit: days(-3), actor: 'mod@campfit.test' }] }));
    expect(work.needs).toEqual([]);
    expect(work.handled.find((item) => item.key === 'listing:due')!.next).toEqual({
      kind: 'auto',
      label: 'Full crawl is due',
      at: null,
    });
    expect(work.handled.find((item) => item.key === 'listing:later')).toMatchObject({
      why: expect.stringMatching(/^Staff asked to check later/),
      next: { kind: 'auto', label: 'Returns to Listing checks', at: days(-3) },
    });
  });

  it('puts registration openings first, then the oldest work', () => {
    const opening = row('open', { opens: hours(-24), error: 'http-error: HTTP 404', tried: hours(30) });
    const work = buildWork(
      input({
        plan: [opening],
        checks: new Set(['open']),
        flags: [{ id: 'f', entityType: 'CAMP', name: 'Old', area: 'denver', comment: 'x'.repeat(200), createdAt: days(40), href: null }],
        corrections: [{ id: 'r', campId: 'open', name: 'Camp open', area: 'denver', type: 'CAMP_CLOSED', createdAt: days(2) }],
        providers: [{ id: 'pp', providerId: 'p', name: 'Studio', area: null, createdAt: days(10), fields: ['address'] }],
      }),
    );
    expect(work.needs.map((item) => item.kind)).toEqual(['listing', 'flag', 'provider', 'correction']);
    expect(work.needs[1].why).toHaveLength(140);
    expect(work.needs[3]).toMatchObject({ why: 'Family reported the camp closed', next: { href: '/admin/review?tab=reports' } });
    expect(groupByKind(work.needs).map((group) => group.kind)).toEqual(['listing', 'flag', 'provider', 'correction']);
  });
});

describe('refresh helpers', () => {
  it('keeps the queue links used by the refresh page', () => {
    const r = row('x', { pending: true, singleReview: 'only one', fields: [['pricing']] });
    expect(refreshTarget(r, refreshAction(r, false, 2027))).toEqual({ label: 'Review evidence', href: '/admin/review/only%20one?campId=x' });
    const d = row('y', { error: 'http-error: HTTP 500', dates: true });
    expect(refreshTarget(d, refreshAction(d, false, 2027))?.href).toBe('/admin/crawl-failures?show=diagnostics&campId=y');
    expect(refreshTarget(row('z'), refreshAction(row('z'), false, 2027))).toBeNull();
  });

  it('reports the latest attempt and never invents one', () => {
    expect(lastAttempt(row('never', { tried: null, completed: null }))).toBeNull();
    expect(lastAttempt(row('ok'))).toEqual({ at: days(2), label: 'Full crawl completed' });
    // A successful limited read says what it covered, not a full crawl.
    expect(lastAttempt({ ...row('ok'), limited: 'Only part of the page was read' })).toEqual({
      at: days(2),
      label: 'Limited read · Only part of the page was read',
    });
  });

  it('names what the scheduler will run without promising limits', () => {
    const r = { ...row('kind', { tried: days(20), completed: days(20) }) };
    const decision = refreshAction(r, false, 2027);
    expect(refreshNext({ ...r, dateOnly: true }, decision)).toMatchObject({ label: 'Saved date comparison is due' });
    expect(refreshNext({ ...r, facts: { due: ['pricing'], held: [], early: true } }, decision)).toMatchObject({
      label: 'Expired facts recheck is due',
    });
    expect(refreshKind({ dateOnly: false, facts: { due: ['pricing'], held: [], early: false } })).toBe('Full crawl');
  });

  it('names the date check when it is the next automatic step', () => {
    const missing = row('m', { dates: false, tried: hours(3), completed: hours(3), checked: hours(1), proof: [] });
    const next = refreshNext(missing, refreshAction(missing, false, 2027));
    expect(next.kind).toBe('auto');
    expect(next.kind === 'auto' && next.label).toMatch(/Date check|Full crawl eligible/);
  });

  it('opens the exact listing evidence for date leads and unreadable pages, never Edit listing', () => {
    const leads = row('lead/1', {
      dates: false,
      checked: hours(2),
      proof: [{ url: 'https://camp.example/lead', dates: ['2027-06-08'] }],
    });
    const unreadable = row('gone', {
      dates: false,
      checked: hours(2),
      proof: [{ url: 'https://camp.example/gone', error: 'browser' }],
    });
    for (const [r, reason] of [
      [leads, 'Possible session dates'],
      [unreadable, 'Date page unreadable'],
    ] as const) {
      const decision = refreshAction(r, false, 2027);
      expect(decision).toMatchObject({ group: 'check', action: 'details', reason });
      // The refresh queue itself never shows a button that links back to it.
      expect(refreshTarget(r, decision)).toBeNull();
    }
    expect(refreshNext(leads, refreshAction(leads, false, 2027))).toEqual({
      kind: 'action',
      label: 'Open date evidence',
      href: '/admin/crawls/coverage?campId=lead%2F1#refresh-lead%2F1',
    });
    expect(refreshEvidenceHref('gone')).toBe('/admin/crawls/coverage?campId=gone#refresh-gone');
    expect(refreshEvidenceAnchor('gone')).toBe('refresh-gone');
    // Other check actions keep their own direct links.
    const unnamed = row('blank', { named: false, name: '' });
    expect(refreshNext(unnamed, refreshAction(unnamed, false, 2027))).toMatchObject({ href: '/admin/camps/blank' });
  });
});

describe('adaptive notes', () => {
  const missing = row('m', { dates: false, checked: hours(1), proof: [] });
  const watch = (patch: Partial<RefreshRow['watch']>, base: RefreshRow = missing): RefreshRow => ({
    ...base,
    watch: { ...base.watch, ...patch },
  });

  it('stays silent when nothing differs from the ordinary schedule', () => {
    expect(adaptiveNotes(row('quiet'))).toEqual([]);
    expect(adaptiveNotes(watch({ readPreference: 'insufficient', release: { status: 'insufficient', phase: null, within: false } }))).toEqual([]);
  });

  it('names the expired facts behind an earlier full crawl', () => {
    const r = row('f');
    expect(adaptiveNotes({ ...r, facts: { due: ['ageGroups', 'pricing'], held: [], early: true } })).toEqual([
      'Recheck moved earlier · Expired facts: Age Groups, Pricing',
    ]);
    // Due facts that did not change the schedule are not an exception.
    expect(adaptiveNotes({ ...r, facts: { due: ['pricing'], held: [], early: false } })).toEqual([]);
  });

  it('explains browser-first and reprobe date reads', () => {
    expect(adaptiveNotes(watch({ readPreference: 'preferred', readOrder: ['browser', 'static'] }))).toEqual([
      'Date checks open the page in a browser first · Recent standard reads were incomplete',
    ]);
    // A preferred ordinary read is the normal order.
    expect(adaptiveNotes(watch({ readPreference: 'preferred', readOrder: ['static', 'browser'] }))).toEqual([]);
    expect(adaptiveNotes(watch({ readPreference: 'reprobe' }))[0]).toMatch(/^Next date check tries a standard read first/);
    // Listings with dates have no date checks to steer.
    expect(adaptiveNotes(watch({ readPreference: 'reprobe' }, row('dated')))).toEqual([]);
  });

  it('labels a predicted release window as an estimate only while it matters', () => {
    const within = adaptiveNotes(watch({ release: { status: 'predicted', phase: 'within', within: true } }));
    const before = adaptiveNotes(watch({ release: { status: 'predicted', phase: 'before', within: false } }));
    for (const notes of [within, before]) {
      expect(notes).toHaveLength(1);
      expect(notes[0]).toMatch(/^Estimate, not a confirmed date · /);
      // An estimate never promises when or how often checks run.
      expect(notes[0]).not.toMatch(/days|run|follow/);
    }
    expect(adaptiveNotes(watch({ release: { status: 'predicted', phase: 'after', within: false } }))).toEqual([]);
    // A paused date check is not steered by the estimate.
    expect(adaptiveNotes(watch({ hold: 'Source blocked', release: { status: 'predicted', phase: 'within', within: true } }))).toEqual([]);
  });
});

describe('age and missing data', () => {
  it('reports median and oldest age and leaves undated items out', () => {
    const items = buildWork(
      input({
        corrections: [1, 3, 10, 45].map((n) => ({ id: 'c' + n, campId: 'c', name: 'C', area: 'denver', type: 'OTHER', createdAt: days(n) })),
        plan: [row('u', { named: false })],
      }),
    ).needs;
    const age = ageSummary(items, now);
    expect(age).toMatchObject({ open: 5, dated: 4, undated: 1, over7: 2, over30: 1 });
    expect(age.median).toBeCloseTo(6.5);
    expect(age.oldest).toBeCloseTo(45);
    expect(ageSummary([], now)).toMatchObject({ open: 0, median: null, oldest: null, kinds: [] });
  });

  it('never turns a missing denominator into zero', () => {
    expect(share(0, 0)).toBeNull();
    expect(share(1, 3)).toBe(33);
    const cost = { successes: 4, modelSuccesses: 0, attempts: 2, calls: 3, reported: 0, tokens: 0, since: null };
    expect(tokensPerSuccess(cost)).toBeNull();
    expect(tokensPerSuccess({ ...cost, modelSuccesses: 2, reported: 3, tokens: 1001 })).toBe(501);
  });

  it('falls back to the work lane for unknown input', () => {
    expect(parseLane('resolved')).toBe('resolved');
    expect(parseLane('../admin')).toBe('needs');
    expect(parseLane(undefined)).toBe('needs');
  });
});

describe('resolutions', () => {
  const base = { title: 'Clay', area: 'denver', outcome: 'Approved', by: 'mod@campfit.test', at: days(1), detail: null, run: null };
  it('links each decision to its evidence and audit trail', () => {
    expect(resolution({ ...base, key: 'proposal:p', kind: 'proposal', ref: 'p 1', source: 'https://clay.example/' })).toMatchObject({
      automatic: false,
      evidence: { href: 'https://clay.example/' },
      trail: { href: '/admin/review/p%201' },
    });
    expect(
      resolution({ ...base, key: 'recovery:x', kind: 'recovery', ref: 'clay', source: null, by: null as never, run: 'ok-run bad-run' }),
    ).toMatchObject({
      automatic: true,
      by: 'Automatic refresh',
      evidence: { href: '/admin/crawls?runId=ok-run' },
      trail: { href: '/admin/crawls?runId=bad-run' },
    });
    expect(resolution({ ...base, key: 'source:s', kind: 'source', outcome: 'checked', ref: 'clay', source: null, run: 'r' })).toMatchObject({
      outcome: 'Listing confirmed correct',
      evidence: { href: '/admin/crawls?runId=r' },
    });
  });

  it('drops unsafe evidence links', () => {
    expect(resolution({ ...base, key: 'dates:1', kind: 'dates', ref: 'clay', source: 'javascript:alert(1)' }).evidence).toBeNull();
    expect(resolution({ ...base, key: 'correction:1', kind: 'correction', ref: 'clay', source: null }).by).toBe('Staff · name not recorded');
  });
});
