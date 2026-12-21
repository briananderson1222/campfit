/** Staff input for care sheets (lib/care-sheet.ts). */
import { describe, expect, it } from 'vitest';
import { careSeasons, centsFrom, parseSheetInput, sheetState } from '@/lib/care-sheet';

const ctx = { today: '2026-12-20', seasons: [2026, 2027, 2028], sessions: { 2027: ['w1', 'w2'] } };
const body = (patch: Record<string, unknown> = {}) => ({
  season: 2027, sourceUrl: 'https://camp.example/fees', reviewedOn: '2026-12-19', closedDates: ['2027-07-05'], operatingWeekdays: [1, 2, 3, 4, 5],
  options: [{ key: 'new-1', kind: 'LATE', availability: 'OFFERED', label: '', start: '16:00', end: '17:30', weekdays: null, exceptDates: [], sessions: 'ALL' }],
  fees: [
    { role: 'CARE', label: 'Aftercare', amount: '$1,150.50', unit: 'PER_WEEK', condition: 'ELECTIVE', careOption: 'new-1', sessions: ['w1'] },
    { role: 'MATERIALS', label: 'Materials', amount: '', unit: 'PER_SESSION', condition: 'REQUIRED', sessions: 'ALL' },
  ],
  ...patch,
});
const error = (patch: Record<string, unknown>) => {
  const result = parseSheetInput(body(patch), ctx);
  return 'error' in result ? result.error : null;
};

describe('parseSheetInput', () => {
  it('accepts a sheet, fills option names and keeps unknown amounts unknown', () => {
    const result = parseSheetInput(body(), ctx);
    if ('error' in result) throw new Error(result.error);
    expect(result.value.options[0]).toMatchObject({ label: 'Late care', sessions: 'ALL' });
    expect(result.value.fees.map((f) => f.amountCents)).toEqual([115050, null]);
    expect(result.value.fees[0].sessions).toEqual(['w1']);
  });

  it('rejects what would mislead a family', () => {
    expect(error({ season: 2030 })).toMatch(/season/);
    expect(error({ sourceUrl: 'javascript:alert(1)' })).toMatch(/provider page/);
    expect(error({ reviewedOn: '2026-12-21' })).toMatch(/today or earlier/);
    expect(error({ closedDates: ['2027-02-30'] })).toMatch(/real dates/);
    expect(error({ options: [{ ...body().options[0], start: '18:00' }] })).toMatch(/start before its end/);
    expect(error({ options: [{ ...body().options[0], sessions: ['elsewhere'] }] })).toMatch(/sessions from this season/);
    expect(error({ fees: [{ ...body().fees[0], careOption: null }] })).toMatch(/care fee prices one care option/);
    expect(error({ fees: [{ ...body().fees[1], careOption: 'new-1' }] })).toMatch(/only care fees/);
    expect(error({ fees: [{ ...body().fees[1], creditedToTuition: true }] })).toMatch(/only a deposit/);
    expect(error({ fees: [{ ...body().fees[1], billingKey: 'Provider X' }] })).toMatch(/billing key/);
    expect(error({ fees: [{ ...body().fees[1], amount: '-5' }] })).toMatch(/amount/);
    expect(error({ fees: [{ ...body().fees[1], validFrom: '2027-08-01', validTo: '2027-06-01' }] })).toMatch(/in order/);
  });

  it('allows unclear or unavailable care without times', () => {
    expect(error({ options: [{ ...body().options[0], availability: 'UNKNOWN', start: null, end: null }], fees: [] })).toBeNull();
  });
});

describe('helpers', () => {
  it('reads cents and seasons', () => {
    expect([centsFrom('12.5'), centsFrom(''), centsFrom('abc'), centsFrom(100001)]).toEqual([1250, null, undefined, undefined]);
    expect(careSeasons('2026-12-20')).toEqual([2026, 2027, 2028]);
    expect(careSeasons('2027-03-01')).toEqual([2026, 2027, 2028]);
  });

  it('hides a sheet once the listing’s website changes', () => {
    expect(sheetState({ status: 'PUBLISHED', listingWebsite: 'https://a.example/' }, { websiteUrl: 'https://a.example/' })).toBe('live');
    expect(sheetState({ status: 'PUBLISHED', listingWebsite: 'https://a.example/' }, { websiteUrl: 'https://b.example/' })).toBe('website-changed');
    expect(sheetState({ status: 'DRAFT', listingWebsite: null }, { websiteUrl: null })).toBe('draft');
  });
});
