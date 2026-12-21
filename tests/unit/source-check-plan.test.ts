import { expect, it } from 'vitest';
import { planSource } from '@/lib/admin/refresh-plan';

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
