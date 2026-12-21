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
import { ageSummary, buildWork, groupByKind, kindQueues, kindTitles, parseLane, type WorkInput } from '@/lib/admin/work-queue';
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
    expect(work.digest).toEqual({ failure: 0, change: 3, overdue: 1 });
    expect(work.targets.overdue?.key).toBe('proposal:p3');
    expect(work.needs.map((item) => item.key)).toEqual(['proposal:p3', 'proposal:p1', 'proposal:p2']);
    expect(work.needs.find((item) => item.key === 'proposal:p2')).toMatchObject({
      started: true,
      next: { kind: 'action', label: 'Continue review', href: '/admin/changes/p2?campId=art' },
    });
    expect(work.needs.find((item) => item.key === 'proposal:p3')).toMatchObject({
      why: 'Proposed changes',
      last: { label: 'Crawl proposed changes' },
    });
    expect(work.handled.map((item) => item.key)).toEqual(['listing:quiet']);
    expect([...work.needs, ...work.handled].filter((item) => item.title === 'Camp art')).toHaveLength(2);
  });

  it('splits source checks from refresh problems, each with why, the last attempt and a direct action', () => {
    const failed = row('broken', { error: 'http-error: HTTP 404 not found', tried: hours(5) });
    const unnamed = row('blank', { named: false, name: '' });
    const work = buildWork(input({ plan: [failed, unnamed], checks: new Set(['broken']), failing: new Map([['broken', days(4)]]) }));
    // A source check belongs to the Source checks queue, where its action opens.
    expect(work.digest.failure).toBe(1);
    expect(work.targets.failure?.key).toBe('listing:broken');
    const broken = work.needs.find((item) => item.key === 'listing:broken')!;
    expect(broken).toMatchObject({
      kind: 'source',
      since: days(4),
      next: { kind: 'action', label: 'Check this camp', href: '/admin/source-checks?campId=broken' },
    });
    expect(kindQueues.source).toBe('/admin/source-checks');
    expect(broken.last?.label).toMatch(/^Crawl failed · /);
    // No recorded failure means no invented start date.
    expect(work.needs.find((item) => item.key === 'listing:blank')).toMatchObject({
      kind: 'listing',
      title: 'Unnamed camp',
      why: 'Name missing',
      since: null,
      next: { kind: 'action', label: 'Edit camp', href: '/admin/camps/blank' },
    });
    expect(kindQueues.listing).toBe('/admin/crawls/refresh?view=problems');
    // Every kind has exactly one title and one queue.
    expect(Object.keys(kindTitles).sort()).toEqual(Object.keys(kindQueues).sort());
    expect(new Set(Object.values(kindQueues)).size).toBe(Object.keys(kindQueues).length);
    expect(new Set(Object.values(kindTitles)).size).toBe(Object.keys(kindTitles).length);
  });

  it('lists camp drafts, provider leads and private requests, each opening on itself', () => {
    const work = buildWork(
      input({
        plan: [row('fresh', { draft: true, visible: false }), row('blank', { draft: true, visible: false, named: false, name: '' })],
        drafts: [
          { id: 'fresh', name: 'Fresh Camp', area: 'denver', createdAt: days(5), pending: 0, city: true },
          { id: 'blank', name: '', area: 'denver', createdAt: days(1), pending: 0, city: true },
          { id: 'new/1', name: ' ', area: 'boulder', createdAt: null, pending: 2, city: false },
        ],
        leads: [
          { id: 'l1', name: 'Clay & Co', area: 'denver', createdAt: days(8), source: 'City guide', duplicate: false },
          { id: 'l2', name: 'Twin Studio', area: 'denver', createdAt: days(1), source: '', duplicate: true },
        ],
        requests: [
          { id: 'a1', kind: 'access', camp: 'Fresh Camp', area: 'denver', topic: 'Access', createdAt: days(2) },
          { id: 'm1', kind: 'message', camp: null, area: null, topic: 'Privacy', createdAt: days(3) },
          { id: 'm2', kind: 'message', camp: null, area: null, topic: 'Camp', createdAt: days(4) },
          { id: 'm3', kind: 'message', camp: null, area: null, topic: 'Something new', createdAt: days(6) },
        ],
      }),
    );
    const find = (key: string) => work.needs.find((item) => item.key === key)!;
    expect(find('draft:fresh')).toMatchObject({
      kind: 'draft',
      title: 'Fresh Camp',
      why: 'Hidden from families · Check the source, then publish or decline',
      since: days(5),
      last: { label: 'Full crawl completed' },
      next: { kind: 'action', label: 'Review draft', href: '/admin/camps/fresh' },
    });
    expect(find('draft:new/1')).toMatchObject({
      title: 'Unnamed camp',
      why: 'Hidden from families · Review its pending changes before publishing',
      since: null,
      last: null,
      next: { href: '/admin/camps/new%2F1' },
    });
    expect(find('lead:l1')).toMatchObject({
      kind: 'lead',
      why: 'City guide · Add or decline this provider',
      next: { kind: 'action', label: 'Review lead', href: '/admin/drafts?tab=leads&q=Clay+%26+Co' },
    });
    expect(find('lead:l2').why).toBe('Discovery · Possible duplicate of a provider');
    expect(find('request:access:a1')).toMatchObject({
      kind: 'request',
      title: 'Fresh Camp',
      area: 'denver',
      next: { kind: 'action', label: 'Review access request', href: '/admin/requests?view=access' },
    });
    expect(find('request:message:m1')).toMatchObject({ title: 'Privacy request', area: null, next: { href: '/admin/requests' } });
    expect(find('request:message:m2')).toMatchObject({ title: 'Camp suggestion', next: { href: '/admin/requests?view=provider' } });
    // An unknown topic is never repeated.
    expect(find('request:message:m3').title).toBe('Private request');
    expect(groupByKind(work.needs).map((group) => group.kind).sort()).toEqual(['draft', 'lead', 'request']);
    // A draft keeps its place in the refresh schedule, so its row there is not a second decision.
    expect(work.handled.map((item) => item.key)).toEqual(['listing:fresh']);
    // A draft that needs an edit is one row, not a draft and a refresh problem for the same camp.
    expect(find('draft:blank')).toMatchObject({ title: 'Unnamed camp', why: 'Hidden from families · Name missing' });
    expect(work.needs.filter((item) => item.key.endsWith(':blank')).map((item) => item.key)).toEqual(['draft:blank']);
  });

  it('never lists private requests unless the caller passed them', () => {
    const work = buildWork(input({ drafts: [], leads: [] }));
    expect(work.needs.filter((item) => item.kind === 'request')).toEqual([]);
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
      next: { kind: 'auto', label: 'Returns to Source checks', at: days(-3) },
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
    expect(work.needs.map((item) => item.kind)).toEqual(['source', 'flag', 'provider', 'correction']);
    expect(work.needs[1].why).toHaveLength(140);
    // A flag and a correction open on themselves, not on the top of their queue.
    expect(work.needs[1].next).toMatchObject({ href: '/admin/flags?flag=f' });
    expect(work.needs[3]).toMatchObject({ why: 'Family reported the camp closed', next: { href: '/admin/changes?tab=corrections&report=r' } });
    // Groups keep one fixed order, whatever the age of their items.
    expect(groupByKind(work.needs).map((group) => group.kind)).toEqual(['provider', 'correction', 'flag', 'source']);
  });
});

describe('refresh helpers', () => {
  it('keeps the queue links used by the refresh page', () => {
    const r = row('x', { pending: true, singleReview: 'only one', fields: [['pricing']] });
    expect(refreshTarget(r, refreshAction(r, false, 2027))).toEqual({ label: 'Review evidence', href: '/admin/changes/only%20one?campId=x' });
    const d = row('y', { error: 'http-error: HTTP 500', dates: true });
    expect(refreshTarget(d, refreshAction(d, false, 2027))?.href).toBe('/admin/crawls/diagnostics?campId=y');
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

  it('opens the exact listing evidence for date leads and unreadable pages, never Edit camp', () => {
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
      href: '/admin/crawls/refresh?campId=lead%2F1#refresh-lead%2F1',
    });
    expect(refreshEvidenceHref('gone')).toBe('/admin/crawls/refresh?campId=gone#refresh-gone');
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
      trail: { href: '/admin/changes/p%201' },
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
