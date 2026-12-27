import { expect, it } from 'vitest';
import { reviewSessions } from '@/lib/admin/session-monitor';

const scope = { providerId: 'fictional-provider', campId: 'test-camp', seasonYear: 2027, sourceBinding: 'full-week/standard' };
const session = {
  label: 'Kite design', startDate: '2027-06-07', endDate: '2027-06-11',
  startTime: '09:00', endTime: '12:00', feeCents: 15000,
};
const expected = { scope, sessions: [session], extent: 'full' as const };
const read = { scope: { ...scope }, observedAt: 950, extent: 'full' as const, sessions: [{ ...session }] };
type Row = (Parameters<typeof reviewSessions>[0])['sessions'][number];
function compare(sessions: Row[], saved: Row[] = [session]) {
  return reviewSessions({ ...expected, sessions: saved }, { ...read, sessions }, 1000, 100);
}

it('uses the same label normalization as Review Apply and keeps a time change on one row', () => {
  expect(compare([{ ...session, label: '  **KITE design** ' }])).toEqual({ state: 'same', matched: 1, exceptions: [] });
  expect(compare([{ ...session, startTime: '10:00', feeCents: 0 }])).toEqual({
    state: 'review', matched: 0,
    exceptions: [{ state: 'changed', expected: [0], observed: [0], changed: ['startTime', 'feeCents'], unknown: [] }],
  });
});

it.each([null, -1, 1.5, NaN])('keeps a missing or invalid fee (%s) unknown even when hours change', feeCents => {
  expect(compare([{ ...session, endTime: '13:00', feeCents }]).exceptions).toEqual([
    { state: 'uncertain', expected: [0], observed: [0], changed: ['endTime'], unknown: ['feeCents'] },
  ]);
});

it('uses times to resolve collisions on either side and preserves duplicate ambiguity', () => {
  const later = { ...session, startTime: '13:00', endTime: '16:00' };
  expect(compare([later, session], [session, later]).matched).toBe(2);
  expect(compare([session], [later, session]).exceptions).toEqual([{ state: 'expectedOnly', expected: [0], observed: [] }]);
  expect(compare([session, session]).exceptions).toEqual([{ state: 'ambiguous', expected: [0], observed: [0, 1] }]);
});

it.each([{ label: ' ' }, { label: 'A|B' }, { startDate: null }, { endDate: '2027-06-31' },
  { startDate: '2027-06-12' }, { startDate: '2026-06-07' }])('does not pair two incomplete identities %o', patch => {
  const row = { ...session, ...patch };
  expect(compare([row], [row]).exceptions.map(item => item.state)).toEqual(['unidentified', 'unidentified']);
});

it('a shifted date needs review on both sides even if a local ID was copied', () => {
  const local = { ...session, id: 'internal-only' };
  expect(compare([{ ...local, startDate: '2027-06-08' }], [local]).exceptions).toEqual([
    { state: 'expectedOnly', expected: [0], observed: [] },
    { state: 'observedOnly', expected: [], observed: [0] },
  ]);
  expect(compare([])).toEqual({ state: 'review', matched: 0, exceptions: [{ state: 'expectedOnly', expected: [0], observed: [] }] });
  expect(compare([], []).state).toBe('empty');
});

it.each([{ providerId: 'other' }, { campId: 'other' }, { seasonYear: 2028 }, { sourceBinding: 'member' }])(
  'blocks reused identities across scopes %o', change => {
    expect(reviewSessions(expected, { ...read, scope: { ...scope, ...change } }, 1000, 100)).toEqual({
      state: 'blocked', reason: 'changed', matched: 0, exceptions: [],
    });
  });

it('blocks missing scope even when both snapshots lack the same identifier', () => {
  const incomplete = { ...scope, providerId: '' };
  expect(reviewSessions({ ...expected, scope: incomplete }, { ...read, scope: incomplete }, 1000, 100).state).toBe('blocked');
});

it('rejects unusable reads before scanning even one session', () => {
  const unreadable = { ...session, get label(): string { throw new Error('read before scope check'); } };
  const saved = { ...expected, sessions: [unreadable] };
  for (const [capture, reason] of [
    [null, 'missing'], [{ ...read, extent: 'limited' }, 'limited'], [{ ...read, observedAt: 900 }, 'stale'],
    [{ ...read, observedAt: 1001 }, 'invalid'], [{ ...read, scope: { ...scope, campId: 'other' } }, 'changed'],
  ] as const) {
    expect(reviewSessions(saved, capture, 1000, 100)).toEqual({ state: 'blocked', reason, matched: 0, exceptions: [] });
  }
});

it('does not report changes against an incomplete saved list or truncated capture', () => {
  const unreadable = { ...session, get label(): string { throw new Error('index built too soon'); } };
  const saved = { ...expected, sessions: [unreadable] };
  for (const result of [
    reviewSessions({ ...saved, extent: 'limited' }, read, 1000, 100),
    reviewSessions({ ...saved, count: 2 }, read, 1000, 100),
    reviewSessions(saved, { ...read, count: 2 }, 1000, 100),
  ]) expect(result).toEqual({ state: 'blocked', reason: 'limited', matched: 0, exceptions: [] });
});

it.each([null, '  '])('keeps a repeated group together when one end time is missing (%s)', endTime => {
  const later = { ...session, startTime: '13:00', endTime: '16:00' };
  const partial = { ...later, endTime, feeCents: 0 };
  for (const [incoming, saved] of [
    [[partial, session], [session, later]],
    [[session, later], [partial, session]],
  ] as const) {
    expect(compare([...incoming], [...saved])).toEqual({
      state: 'review', matched: 0,
      exceptions: [{ state: 'ambiguous', expected: [0, 1], observed: [0, 1] }],
    });
  }
});
