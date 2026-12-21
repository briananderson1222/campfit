/**
 * The shared care quote (roadmap E–G). Synthetic listings modelled on the
 * plan's regression fixtures; amounts are the plan's, names are generic.
 */
import { describe, expect, it } from 'vitest';
import {
  basketSavings,
  careChips,
  DEFAULT_CARE_REQUEST,
  parseCareRequest,
  quoteBasket,
  quoteSession,
  serializeCareRequest,
  withinBudget,
  type CareOption,
  type CareRequest,
  type CareRules,
  type FeeRule,
  type QuotePricing,
  type QuoteSession,
} from '@/lib/care-quote';

const t = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
const request = (patch: Partial<CareRequest> = {}): CareRequest => ({ ...DEFAULT_CARE_REQUEST, dropOff: t('08:00'), pickUp: t('17:00'), ...patch });

const session = (id: string, startDate: string, endDate: string, startTime = '09:00', endTime = '16:00'): QuoteSession =>
  ({ id, startDate, endDate, startTime, endTime, earlyDropOff: null, latePickup: null });
const weekly = (amount: number, scheduleId?: string): QuotePricing =>
  ({ id: `rate-${scheduleId ?? 'camp'}`, scheduleId: scheduleId ?? null, label: 'Weekly tuition', amount, unit: 'PER_WEEK', durationWeeks: null, ageQualifier: null, discountNotes: null });
const option = (id: string, kind: CareOption['kind'], start: string, end: string, patch: Partial<CareOption> = {}): CareOption =>
  ({ id, kind, availability: 'OFFERED', label: id, start: t(start), end: t(end), weekdays: null, exceptDates: [], sessions: 'ALL', separateEnrollment: false, ...patch });
const fee = (id: string, patch: Partial<FeeRule>): FeeRule => ({
  id, role: 'OTHER', label: id, amountCents: 0, currency: 'USD', unit: 'PER_SESSION', condition: 'REQUIRED', eligibility: 'ALL',
  careOption: null, sessions: 'ALL', validFrom: null, validTo: null, weekdays: null, creditedToTuition: false, billingKey: null, ...patch,
});
const rules = (campId: string, options: CareOption[], fees: FeeRule[], patch: Partial<CareRules> = {}): CareRules => ({
  campId, season: 2027, revision: 1, sourceUrl: 'https://provider.example.test/fees', reviewedOn: '2026-12-20',
  closedDates: [], operatingWeekdays: [1, 2, 3, 4, 5], options, fees, ...patch,
});
const dollars = (cents: number) => cents / 100;

describe('two identical five-day weeks with daily care and an annual fee', () => {
  // $749 + 5 × ($10 + $28) + $79 = $1,018 first week; $939 second; $1,957 total.
  const w1 = session('w1', '2027-06-14', '2027-06-18', '09:00', '15:00');
  const w2 = session('w2', '2027-06-21', '2027-06-25', '09:00', '15:00');
  const sheet = rules('lav', [option('am', 'EARLY', '07:30', '09:00'), option('pm', 'LATE', '15:00', '18:00')], [
    fee('am-fee', { role: 'CARE', careOption: 'am', amountCents: 1000, unit: 'PER_DAY', condition: 'ELECTIVE' }),
    fee('pm-fee', { role: 'CARE', careOption: 'pm', amountCents: 2800, unit: 'PER_DAY', condition: 'ELECTIVE' }),
    fee('annual', { role: 'REGISTRATION', amountCents: 7900, unit: 'PER_CHILD_SEASON' }),
  ]);
  const pricing = [weekly(749)];
  const item = (s: QuoteSession, child = 'A') => ({ campId: 'lav', pricing, session: s, rules: sheet, child });

  it('charges the annual fee once, on the first week', () => {
    const basket = quoteBasket([item(w2), item(w1)], request());
    expect(basket.quotes.map((q) => [q.sessionId, dollars(q.knownCents)])).toEqual([['w1', 1018], ['w2', 939]]);
    expect(dollars(basket.knownCents)).toBe(1957);
    expect(basket.complete).toBe(true);
    expect(basket.quotes[1].lines.find((l) => l.ruleId === 'annual')?.status).toBe('counted');
  });

  it('charges a second camper their own annual fee', () => {
    const basket = quoteBasket([item(w1, 'A'), item(w1, 'B')], request());
    expect(basket.quotes.map((q) => dollars(q.knownCents))).toEqual([1018, 1018]);
  });

  it('moves the annual fee to the remaining week when week one is removed', () => {
    expect(dollars(quoteBasket([item(w2)], request()).knownCents)).toBe(1018);
  });

  it('charges daily care only on the days asked for', () => {
    const q = quoteSession({ campId: 'lav', pricing, session: w1, rules: sheet, request: request({ weekdays: [1, 3, 5] }) });
    expect(dollars(q.knownCents)).toBe(749 + 3 * 38 + 79);
  });
});

describe('a full day built from weekly care options', () => {
  // $550 + $50 + $100 = $700 for 8 AM–5 PM.
  const s = session('uf1', '2027-06-14', '2027-06-18', '09:00', '16:00');
  const sheet = rules('uf', [option('am', 'EARLY', '08:00', '09:00'), option('pm', 'LATE', '16:00', '17:00')], [
    fee('am-fee', { role: 'CARE', careOption: 'am', amountCents: 5000, unit: 'PER_WEEK', condition: 'ELECTIVE' }),
    fee('pm-fee', { role: 'CARE', careOption: 'pm', amountCents: 10000, unit: 'PER_WEEK', condition: 'ELECTIVE' }),
  ]);
  const quote = (r: CareRequest) => quoteSession({ campId: 'uf', pricing: [weekly(550)], session: s, rules: sheet, request: r });

  it('covers 8 to 5 for $700', () => {
    const q = quote(request());
    expect(dollars(q.knownCents)).toBe(700);
    expect(q.coverage).toBe('full');
    expect(q.status).toBe('complete');
    expect(careChips(q)).toEqual(['works-with-care']);
  });

  it('still leaves a 30-minute gap for a 5:30 pickup', () => {
    const q = quote(request({ pickUp: t('17:30') }));
    expect(q.pickupGap).toBe(30);
    expect(q.coverage).toBe('gap');
    expect(q.days[0].gaps).toEqual([{ start: t('17:00'), end: t('17:30') }]);
    expect(careChips(q)).toContain('pickup-gap');
  });

  it('never prorates weekly care for a three-day schedule', () => {
    expect(dollars(quote(request({ weekdays: [1, 2, 3] })).knownCents)).toBe(700);
  });

  it('adds no care when the regular day already covers the hours', () => {
    const q = quote(request({ dropOff: t('09:00'), pickUp: t('16:00') }));
    expect(dollars(q.knownCents)).toBe(550);
    expect(q.careUsed).toEqual([]);
    expect(careChips(q)).toEqual(['fits-hours']);
  });
});

describe('weekly care with a bundle', () => {
  // $475 tuition; AM $60, PM $150, before-and-after bundle $185, weekly only.
  const sheet = rules('bun', [
    option('am', 'EARLY', '08:00', '09:00'),
    option('pm', 'LATE', '16:00', '17:30'),
    option('both', 'EXTENDED', '08:00', '17:30'),
  ], [
    fee('am-fee', { role: 'CARE', careOption: 'am', amountCents: 6000, unit: 'PER_WEEK', condition: 'ELECTIVE' }),
    fee('pm-fee', { role: 'CARE', careOption: 'pm', amountCents: 15000, unit: 'PER_WEEK', condition: 'ELECTIVE' }),
    fee('both-fee', { role: 'CARE', careOption: 'both', amountCents: 18500, unit: 'PER_WEEK', condition: 'ELECTIVE' }),
  ]);
  const s = session('b1', '2027-06-14', '2027-06-18', '09:00', '16:00');

  it('selects the bundle for 8 to 5: $660, not $685', () => {
    const q = quoteSession({ campId: 'bun', pricing: [weekly(475)], session: s, rules: sheet, request: request() });
    expect(dollars(q.knownCents)).toBe(660);
    expect(q.careUsed).toEqual(['both']);
  });

  it('takes only the afternoon when the morning is covered', () => {
    const q = quoteSession({ campId: 'bun', pricing: [weekly(475)], session: s, rules: sheet, request: request({ dropOff: t('09:00') }) });
    expect(dollars(q.knownCents)).toBe(625);
    expect(q.careUsed).toEqual(['pm']);
  });

  it('never bridges a gap between the regular day and aftercare', () => {
    // Ends 3:30; aftercare 3:45–5:30.
    const late = rules('gap', [option('after', 'LATE', '15:45', '17:30')], [
      fee('after-fee', { role: 'CARE', careOption: 'after', amountCents: 9000, unit: 'PER_WEEK', condition: 'ELECTIVE' }),
    ]);
    const q = quoteSession({ campId: 'gap', pricing: [weekly(400)], session: session('g1', '2027-06-14', '2027-06-18', '08:00', '15:30'),
      rules: late, request: request() });
    expect(q.days[0].gaps).toEqual([{ start: t('15:30'), end: t('15:45') }]);
    expect(q.coverage).toBe('gap');
    expect(q.pickupGap).toBe(0); // the gap is mid-afternoon, not at pickup
    expect(careChips(q)).toContain('pickup-gap');
  });
});

describe('an eligible full week, and a short one', () => {
  // $675 + $40 + $115 = $830.
  const sheet = rules('avid', [option('am', 'EARLY', '07:30', '09:00'), option('pm', 'LATE', '15:30', '17:30')], [
    fee('am-fee', { role: 'CARE', careOption: 'am', amountCents: 4000, unit: 'PER_WEEK', condition: 'ELECTIVE' }),
    fee('pm-fee', { role: 'CARE', careOption: 'pm', amountCents: 11500, unit: 'PER_WEEK', condition: 'ELECTIVE' }),
  ], { closedDates: ['2027-07-05'] });
  const quote = (s: QuoteSession) => quoteSession({ campId: 'avid', pricing: [weekly(675)], session: s, rules: sheet, request: request() });

  it('quotes a full week at $830', () => {
    const q = quote(session('full', '2027-06-14', '2027-06-18', '09:00', '15:30'));
    expect(dollars(q.knownCents)).toBe(830);
    expect(q.status).toBe('complete');
  });

  it('asks to confirm a short week instead of assuming the weekly rate applies', () => {
    const q = quote(session('short', '2027-07-05', '2027-07-09', '09:00', '15:30'));
    expect(q.unresolved).toContain('confirm-short-week');
    expect(q.status).toBe('partial');
    expect(q.days[0]).toMatchObject({ date: '2027-07-05', status: 'closed' });
    expect(q.lines.filter((l) => l.role === 'CARE').every((l) => l.status === 'confirm')).toBe(true);
  });
});

describe('a credited deposit and an unknown late fee', () => {
  const sheet = rules('dep', [option('pm', 'LATE', '16:00', '17:30')], [
    fee('pm-fee', { role: 'CARE', careOption: 'pm', amountCents: null, unit: 'PER_DAY', condition: 'ELECTIVE' }),
    fee('deposit', { role: 'DEPOSIT', amountCents: 10000, creditedToTuition: true }),
  ]);
  const q = quoteSession({ campId: 'dep', pricing: [{ ...weekly(500), unit: 'PER_SESSION', label: 'Tuition' }],
    session: session('d1', '2027-06-14', '2027-06-18'), rules: sheet, request: request({ dropOff: t('09:00') }) });

  it('shows $500 known and $100 due at signup, never $600 or a free late fee', () => {
    expect(dollars(q.knownCents)).toBe(500);
    expect(dollars(q.dueAtSignupCents)).toBe(100);
    expect(q.status).toBe('partial');
    expect(q.unresolved).toContain('care-cost-unknown');
    expect(q.lines.find((l) => l.ruleId === 'pm-fee')).toMatchObject({ status: 'unknown', cents: null });
    expect(careChips(q)).toContain('check-fees');
  });
});

describe('day-specific, unknown and scoped rules', () => {
  const s = session('s1', '2027-06-14', '2027-06-18', '09:00', '16:00');

  it('leaves Friday open when aftercare runs Monday to Thursday', () => {
    const sheet = rules('d', [option('pm', 'LATE', '16:00', '17:30', { weekdays: [1, 2, 3, 4] })], [
      fee('pm-fee', { role: 'CARE', careOption: 'pm', amountCents: 2000, unit: 'PER_DAY', condition: 'ELECTIVE' }),
    ]);
    const q = quoteSession({ campId: 'd', pricing: [weekly(400)], session: s, rules: sheet, request: request({ dropOff: t('09:00') }) });
    expect(q.days.map((d) => d.status)).toEqual(['covered', 'covered', 'covered', 'covered', 'gap']);
    expect(q.pickupGap).toBe(60);
    expect(dollars(q.knownCents)).toBe(400 + 4 * 20);
  });

  it('skips an excepted date', () => {
    const sheet = rules('d', [option('pm', 'LATE', '16:00', '17:30', { exceptDates: ['2027-06-16'] })], [
      fee('pm-fee', { role: 'CARE', careOption: 'pm', amountCents: 2000, unit: 'PER_DAY', condition: 'ELECTIVE' }),
    ]);
    const q = quoteSession({ campId: 'd', pricing: [weekly(400)], session: s, rules: sheet, request: request({ dropOff: t('09:00') }) });
    expect(q.days[2].status).toBe('gap');
    expect(dollars(q.knownCents)).toBe(480);
  });

  it('treats care of unknown availability as uncertain, and explicit unavailability as a gap', () => {
    const unknown = rules('u', [option('pm', 'LATE', '16:00', '17:30', { availability: 'UNKNOWN' })], []);
    const q = quoteSession({ campId: 'u', pricing: [weekly(400)], session: s, rules: unknown, request: request({ dropOff: t('09:00') }) });
    expect(q.coverage).toBe('unknown');
    expect(q.unresolved).toContain('care-availability-unknown');
    const none = rules('u', [option('pm', 'LATE', '16:00', '17:30', { availability: 'UNAVAILABLE' })], []);
    const r = quoteSession({ campId: 'u', pricing: [weekly(400)], session: s, rules: none, request: request({ dropOff: t('09:00') }) });
    expect(r.coverage).toBe('gap');
    expect(r.status).toBe('complete');
  });

  it('lets a session-specific fee replace the camp-wide one for that session only', () => {
    const sheet = rules('sc', [], [
      fee('wide', { role: 'MATERIALS', label: 'Materials', amountCents: 2500 }),
      fee('narrow', { role: 'MATERIALS', label: 'Materials', amountCents: 4000, sessions: ['s1'] }),
    ]);
    const q1 = quoteSession({ campId: 'sc', pricing: [weekly(400)], session: s, rules: sheet, request: request({ dropOff: t('09:00'), pickUp: t('16:00') }) });
    expect(q1.ruleIds).toEqual(['narrow']);
    const other = session('s2', '2027-06-21', '2027-06-25');
    const q2 = quoteSession({ campId: 'sc', pricing: [weekly(400)], session: other, rules: sheet, request: request({ dropOff: t('09:00'), pickUp: t('16:00') }) });
    expect(q2.ruleIds).toEqual(['wide']);
  });

  it('applies a fee scoped to no sessions to none', () => {
    const sheet = rules('sc', [], [fee('orphan', { amountCents: 2500, sessions: [] })]);
    const q = quoteSession({ campId: 'sc', pricing: [weekly(400)], session: s, rules: sheet, request: request({ dropOff: t('09:00'), pickUp: t('16:00') }) });
    expect(q.ruleIds).toEqual([]);
  });

  it('asks about membership only when it changes the price, and never assumes a discount', () => {
    const sheet = rules('m', [], [
      fee('member', { role: 'REGISTRATION', amountCents: 2000, eligibility: 'MEMBER' }),
      fee('public', { role: 'REGISTRATION', amountCents: 4000, eligibility: 'NON_MEMBER' }),
    ]);
    const base = { campId: 'm', pricing: [weekly(400)], session: s, rules: sheet };
    const asked = quoteSession({ ...base, request: request({ dropOff: t('09:00'), pickUp: t('16:00') }) });
    expect(asked.unresolved).toEqual(['ask-membership']);
    expect(dollars(asked.knownCents)).toBe(400);
    expect(dollars(quoteSession({ ...base, request: request({ dropOff: t('09:00'), pickUp: t('16:00'), member: false }) }).knownCents)).toBe(440);
    expect(dollars(quoteSession({ ...base, request: request({ dropOff: t('09:00'), pickUp: t('16:00'), member: true }) }).knownCents)).toBe(420);
  });

  it('counts optional extras only when asked', () => {
    const sheet = rules('o', [], [fee('lunch', { role: 'LUNCH', amountCents: 800, unit: 'PER_DAY', condition: 'ELECTIVE' })]);
    const base = { campId: 'o', pricing: [weekly(400)], session: s, rules: sheet };
    const r = request({ dropOff: t('09:00'), pickUp: t('16:00') });
    expect(dollars(quoteSession({ ...base, request: r }).knownCents)).toBe(400);
    expect(quoteSession({ ...base, request: r }).status).toBe('complete');
    expect(dollars(quoteSession({ ...base, request: { ...r, includeOptional: true } }).knownCents)).toBe(440);
  });
});

describe('care priced on only some of the days it is used', () => {
  // M–F 9–3, $475; the family needs 3–5 aftercare all five days.
  const s = session('e1', '2027-06-07', '2027-06-11', '09:00', '15:00');
  const r = request({ dropOff: t('09:00'), pickUp: t('17:00') });
  const quote = (fees: FeeRule[], options = [option('after', 'LATE', '15:00', '17:00')]) =>
    quoteSession({ campId: 'e', pricing: [weekly(475)], session: s, rules: rules('e', options, fees), request: r });

  it('is unknown when the only care fee ended before the session', () => {
    const q = quote([fee('old', { role: 'CARE', careOption: 'after', amountCents: 3000, unit: 'PER_DAY', condition: 'ELECTIVE', validTo: '2027-06-01' })]);
    expect(q.status).toBe('partial');
    expect(q.unresolved).toContain('care-cost-unknown');
    expect(dollars(q.knownCents)).toBe(475);
    expect(q.lines.find((l) => l.key === 'after:unpriced')).toMatchObject({ quantity: 5, cents: null, status: 'unknown' });
  });

  it('charges the priced days and leaves the rest unknown', () => {
    const q = quote([fee('montue', { role: 'CARE', careOption: 'after', amountCents: 3000, unit: 'PER_DAY', condition: 'ELECTIVE', weekdays: [1, 2] })]);
    expect(q.status).toBe('partial');
    expect(dollars(q.knownCents)).toBe(535);
    expect(q.lines.find((l) => l.key === 'after:unpriced')).toMatchObject({ quantity: 3, status: 'unknown' });
  });

  it('prefers an alternative priced on every day', () => {
    const q = quote([
      fee('montue', { role: 'CARE', careOption: 'after', amountCents: 3000, unit: 'PER_DAY', condition: 'ELECTIVE', weekdays: [1, 2] }),
      fee('club-fee', { role: 'CARE', careOption: 'club', amountCents: 20000, unit: 'PER_WEEK', condition: 'ELECTIVE' }),
    ], [option('after', 'LATE', '15:00', '17:00'), option('club', 'LATE', '15:00', '17:30')]);
    expect(q.careUsed).toEqual(['club']);
    expect(q.status).toBe('complete');
    expect(dollars(q.knownCents)).toBe(675);
  });
});

describe('which fees a session-specific fee replaces', () => {
  const s = session('s1', '2027-06-14', '2027-06-18');
  const r = request({ dropOff: t('09:00'), pickUp: t('16:00') });
  const quote = (fees: FeeRule[]) => quoteSession({ campId: 'k', pricing: [weekly(400)], session: s, rules: rules('k', [], fees), request: r });

  it('keeps required fees with different billing keys', () => {
    const q = quote([
      fee('district', { role: 'REGISTRATION', label: 'Registration', amountCents: 2500, billingKey: 'district-2027' }),
      fee('site', { role: 'REGISTRATION', label: 'Registration', amountCents: 1500, sessions: ['s1'], billingKey: 'site-2027' }),
    ]);
    expect(q.ruleIds.sort()).toEqual(['district', 'site']);
    expect(dollars(q.knownCents)).toBe(440);
  });

  it('keeps differently named fees of the same kind', () => {
    const q = quote([
      fee('shirt', { role: 'MATERIALS', label: 'T-shirt', amountCents: 2000 }),
      fee('kit', { role: 'MATERIALS', label: 'Science kit', amountCents: 3000, sessions: ['s1'] }),
    ]);
    expect(dollars(q.knownCents)).toBe(450);
  });
});

describe('amounts as the database returns them', () => {
  it('reads a decimal string as tuition, as the admin loader returns it', () => {
    const sheet = rules('uf', [option('am', 'EARLY', '08:00', '09:00'), option('pm', 'LATE', '16:00', '17:00')], [
      fee('am-fee', { role: 'CARE', careOption: 'am', amountCents: 5000, unit: 'PER_WEEK', condition: 'ELECTIVE' }),
      fee('pm-fee', { role: 'CARE', careOption: 'pm', amountCents: 10000, unit: 'PER_WEEK', condition: 'ELECTIVE' }),
    ]);
    const pricing = [{ ...weekly(550, 'uf1'), amount: '550.00' as unknown as number }];
    const q = quoteSession({ campId: 'uf', pricing, session: session('uf1', '2027-06-14', '2027-06-18'), rules: sheet, request: request() });
    expect(q).toMatchObject({ status: 'complete', knownCents: 70000 });
  });
});

describe('without a reviewed sheet', () => {
  it('knows tuition, never the required charges', () => {
    const s = { ...session('n1', '2027-06-14', '2027-06-18'), latePickup: '5:30 PM' };
    const q = quoteSession({ campId: 'n', pricing: [weekly(400)], session: s, rules: null, request: request({ dropOff: t('09:00') }) });
    expect(q.status).toBe('partial');
    expect(q.unresolved).toEqual(expect.arrayContaining(['fees-not-reviewed', 'care-cost-unknown']));
    expect(q.coverage).toBe('full'); // listed late pickup covers, at an unknown cost
    expect(q.ruleIds).toEqual([]);
    expect(dollars(q.knownCents)).toBe(400);
  });

  it('has no applicable price without tuition', () => {
    const q = quoteSession({ campId: 'n', pricing: [], session: session('n1', '2027-06-14', '2027-06-18'), rules: null, request: request() });
    expect(q.status).toBe('none');
  });

  it('excludes an archived session from new quotes', () => {
    const q = quoteSession({ campId: 'n', pricing: [weekly(400)], session: { ...session('n1', '2027-06-14', '2027-06-18'), archived: true }, rules: null, request: request() });
    expect(q).toMatchObject({ status: 'none', unresolved: ['session-archived'], knownCents: 0 });
  });
});

describe('shared billing and plan totals', () => {
  const s1 = session('x1', '2027-06-14', '2027-06-18');
  const s2 = session('y1', '2027-06-21', '2027-06-25');
  const annual = (billingKey: string | null) => fee('annual', { role: 'ANNUAL', amountCents: 5000, unit: 'PER_CHILD_SEASON', billingKey });
  const r = request({ dropOff: t('09:00'), pickUp: t('16:00') });

  it('shares a fee across listings only with an explicit billing key', () => {
    const items = (key: string | null) => [
      { campId: 'x', pricing: [weekly(300)], session: s1, rules: rules('x', [], [annual(key)]) },
      { campId: 'y', pricing: [weekly(300)], session: s2, rules: rules('y', [], [annual(key)]) },
    ];
    expect(dollars(quoteBasket(items(null), r).knownCents)).toBe(700);
    expect(dollars(quoteBasket(items('provider-x-2027'), r).knownCents)).toBe(650);
  });

  it('charges a household fee once across campers', () => {
    const sheet = rules('h', [], [fee('family', { amountCents: 3000, unit: 'PER_HOUSEHOLD' })]);
    const basket = quoteBasket([
      { campId: 'h', pricing: [weekly(300)], session: s1, rules: sheet, child: 'A' },
      { campId: 'h', pricing: [weekly(300)], session: s1, rules: sheet, child: 'B' },
    ], r);
    expect(dollars(basket.knownCents)).toBe(630);
  });

  it('claims savings and budget fit only on complete totals', () => {
    const complete = quoteBasket([{ campId: 'x', pricing: [weekly(300)], session: s1, rules: rules('x', [], []) }], r);
    const cheaper = quoteBasket([{ campId: 'y', pricing: [weekly(250)], session: s1, rules: rules('y', [], []) }], r);
    const partial = quoteBasket([{ campId: 'z', pricing: [weekly(100)], session: s1, rules: null }], r);
    expect(basketSavings(complete, cheaper)).toBe(5000);
    expect(basketSavings(complete, partial)).toBeNull();
    expect(withinBudget(partial, 50000)).toBeNull();
    expect(withinBudget(complete, 30000)).toBe(true);
  });
});

describe('the remembered request', () => {
  it('round-trips and falls back on anything malformed', () => {
    const r = request({ weekdays: [1, 3], member: true });
    expect(parseCareRequest(serializeCareRequest(r))).toEqual(r);
    expect(parseCareRequest('nope')).toEqual(DEFAULT_CARE_REQUEST);
    expect(parseCareRequest(JSON.stringify({ dropOff: 900, pickUp: 600 }))).toMatchObject({ dropOff: DEFAULT_CARE_REQUEST.dropOff });
    expect(parseCareRequest(JSON.stringify({ weekdays: [9, 'x'] })).weekdays).toEqual(DEFAULT_CARE_REQUEST.weekdays);
  });
});
