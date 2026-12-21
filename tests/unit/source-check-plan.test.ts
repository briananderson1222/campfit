import { expect, it } from 'vitest';
import { coverageSummary, dailySelection, planSource } from '@/lib/admin/refresh-plan';

const now = Date.parse('2026-12-21T18:00:00Z');
const hour = 3600000;
const ago = (hours: number) => new Date(now - hours * hour);
const camp: Parameters<typeof planSource>[0] = {
  id: '1', name: 'Music', area: 'boulder', websiteUrl: 'https://camp.example/',
  draft: false, visible: true, named: true, valid: true, eligible: true,
  changed: false, dates: true, interest: false, pending: false, conflict: false,
  error: null, opens: ago(1), completed: ago(4), tried: ago(4),
};

it('advances one read for registration, respecting attempts, cooldowns and review holds', () => {
  expect(planSource(camp, now)).toMatchObject({ due: true, next: now - hour });
  expect(planSource({ ...camp, tried: ago(1.5) }, now)).toMatchObject({ due: false, next: now + hour / 2 });
  expect(planSource({ ...camp, tried: ago(1) }, now)).toMatchObject({ due: false, next: now + 23 * hour });
  expect(planSource({ ...camp, pending: true }, now)).toMatchObject({ due: false, next: null });
  expect(planSource({ ...camp, eligible: false }, now).due).toBe(false);
});

it('keeps limited evidence distinct and forgets the old cooldown after a source change', () => {
  const partial = { ...camp, tried: ago(0.5), completed: ago(0.5), lastRead: { model: 'test', partial: true } };
  expect(planSource(partial, now)).toMatchObject({ due: false, limited: 'Only part of the page was read' });
  expect(planSource({ ...partial, changed: true }, now)).toMatchObject({ due: true, next: now });
});

it('defers a crawl recorded after the planning clock without disrupting the batch', () => {
  const future = { ...camp, tried: ago(-1) };
  expect([future, camp].map(row => planSource(row, now).due)).toEqual([false, true]);
});

it('keeps the last successful read’s scope without treating invalid or changed evidence as recent', () => {
  const lastRead = { model: 'test', partial: true, url: camp.websiteUrl, run: 'run-1' };
  for (const [state, change] of [
    ['invalid', { completed: ago(-1), tried: ago(-1) }],
    ['changed', { websiteUrl: 'https://new.example', tried: ago(1) }],
  ] as const) {
    expect(planSource({ ...camp, lastRead, ...change }, now)).toMatchObject({
      limited: 'Only part of the page was read', recent: false, evidenceRun: null,
      health: { evidence: { state, observedAt: null, verifiedAt: null } },
    });
  }
  expect(planSource({ ...camp, lastRead, completed: null }, now).limited).toBeNull();
  expect(planSource(camp, now).limited).toBeNull();
});

it('ties a successful observation to the saved page even after a later failed attempt', () => {
  const success = { model: 'test', partial: false, url: camp.websiteUrl, run: 'run-1' };
  const current = planSource({ ...camp, lastRead: success }, now);
  expect(current.health.evidence).toMatchObject({ state: 'current', verifiedAt: null });
  expect(planSource(camp, now).health.evidence.state).toBe('limited');
  expect(current.evidenceRun).toBe('run-1');
  for (const change of [{ evidenceChanged: true }, { websiteUrl: 'https://new.example' }, { changed: true }]) {
    const row = planSource({ ...camp, tried: ago(1), lastRead: success, ...change }, now);
    expect(row.health.evidence.state).toBe('changed');
    expect(row.recent).toBe(false);
    expect(row.evidenceRun).toBeNull();
  }
  expect(planSource({ ...camp, lastRead: { ...success, partial: true } }, now).health.evidence.state).toBe('limited');
  expect(planSource({ ...camp, pending: true }, now).health.action).toBe('review');
});

it('keeps unpriced reads out of limited batches and preserves priority and no-model work', () => {
  const row = planSource(camp, now);
  const priced = { ...row, record: { ...row.record, cost: 0.015 } };
  const plan = [priced, { ...priced, id: 'over' }, { ...row, id: 'unknown' }, { ...row, id: 'free', dateOnly: true }];
  const options = { priority: 'stale' as const, batchSize: 5 };
  expect(dailySelection(plan, options).selected).toEqual(plan);
  const limited = dailySelection(plan, { ...options, plannedCents: 2 });
  expect(limited.selected.map(r => r.id)).toEqual(['1', 'free']);
  expect(limited.reserved).toBe(15000);
  expect(limited.overBudget).toBe(2);
  expect(dailySelection(plan, { ...options, plannedCents: 0 }).selected.map(r => r.id)).toEqual(['free']);
  expect(() => dailySelection(plan, { ...options, plannedCents: -1 })).toThrow();
});

it('only counts current, complete source evidence toward full public coverage', () => {
  const lastRead = { model: 'test', partial: false, url: camp.websiteUrl, run: 'run-1' };
  const plan = [
    planSource({ ...camp, lastRead }, now),
    planSource({ ...camp, lastRead, visible: false }, now),
    planSource({ ...camp, lastRead, changed: true }, now),
    planSource({ ...camp, lastRead: { ...lastRead, partial: true } }, now),
    planSource(camp, now), // No log to establish full scope.
  ];
  expect(coverageSummary(plan)).toMatchObject({ public: 4, full: 1, recent: 3, limited: 2 });
});
