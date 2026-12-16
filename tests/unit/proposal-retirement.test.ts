import { describe, expect, it } from 'vitest';
import {
  RETIREMENT_MIN_AGE_MS,
  retirementNote,
  retirementVerdict,
  type RetirementFieldRow,
} from '@/lib/admin/proposal-retirement';

const created = Date.UTC(2026, 11, 1);
const now = created + 2 * 86400000;
const decided = created + 86400000;
const matched: RetirementFieldRow = {
  field: 'registrationStatus', proposed: 'OPEN', supported: true, current: 'OPEN', same: true, holds: false, decided: null,
};
const staff: RetirementFieldRow = {
  field: 'city', proposed: 'Boulder', supported: true, current: 'Golden', same: false, holds: true, decided,
};
const verdict = (fields: RetirementFieldRow[] | null, extra: { reviewing?: boolean; created?: number } = {}) =>
  retirementVerdict({ created: extra.created ?? created, now, reviewing: extra.reviewing ?? false, fields });

describe('retirementVerdict', () => {
  it('retires when the rest already match and a field was decided later by staff', () => {
    expect(verdict([staff, matched])).toMatchObject({
      eligible: true, blockers: [], applied: ['registrationStatus'], superseded: ['city'], unknown: [], open: [],
    });
  });

  it('leaves wholly matching proposals to the exact-match path', () => {
    expect(verdict([matched]).eligible).toBe(false);
  });

  it('keeps a field whose decision no longer holds or was never made', () => {
    expect(verdict([{ ...staff, holds: false }, matched])).toMatchObject({ eligible: false, open: ['city'] });
    expect(verdict([{ ...staff, decided: null }, matched])).toMatchObject({ eligible: false, open: ['city'] });
    expect(verdict([{ ...staff, decided: created }, matched])).toMatchObject({ eligible: false, open: ['city'] });
    expect(verdict([{ ...staff, decided: String(decided) }, matched]).eligible).toBe(false);
  });

  it('does not treat a value as applied unless the database agreed', () => {
    expect(verdict([{ ...staff, current: 'Boulder', holds: false }, { ...matched, same: false }])).toMatchObject({
      eligible: false, unknown: ['city', 'registrationStatus'],
    });
  });

  it('never reads an unsupported field or a malformed value as known', () => {
    const relation = { ...staff, field: 'schedules', proposed: [] as unknown, supported: false };
    expect(verdict([staff, relation]).eligible).toBe(false);
    expect(verdict([staff, { ...matched, proposed: { new: 'OPEN' } }])).toMatchObject({ eligible: false, blockers: ['invalid'] });
    expect(verdict([staff, staff])).toMatchObject({ eligible: false, blockers: ['invalid'] });
    expect(verdict(null)).toMatchObject({ eligible: false, blockers: ['invalid'] });
    expect(verdict([])).toMatchObject({ eligible: false, blockers: ['invalid'] });
  });

  it('holds proposals under review or younger than the minimum age', () => {
    expect(verdict([staff, matched], { reviewing: true })).toMatchObject({ eligible: false, blockers: ['reviewing'] });
    expect(verdict([staff, matched], { created: now - RETIREMENT_MIN_AGE_MS + 1 }).blockers).toContain('recent');
  });
});

it('explains a retirement without claiming anything was applied', () => {
  expect(retirementNote({ applied: [], superseded: ['city', 'zip'] })).toBe(
    '[Automatic check] Closed as out of date. Every proposed field was already on the listing or was decided ' +
      'later by staff. Already on the listing: none. Decided later by staff: city, zip. No fields applied.',
  );
});
