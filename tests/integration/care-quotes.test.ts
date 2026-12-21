/**
 * Care sheets against a real throwaway Postgres: the switch and its scope,
 * staff writes and revisions, session scope, the staff route, the helper for
 * provider season updates (H), and row-level security. Synthetic data only.
 * requireAdminAccess is mocked at the import boundary.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';

const { requireAdminAccessMock } = vi.hoisted(() => ({ requireAdminAccessMock: vi.fn() }));
vi.mock('@/lib/admin/access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/admin/access')>()),
  requireAdminAccess: requireAdminAccessMock,
}));

import { POST } from '@/app/api/admin/camps/[campId]/care-quotes/route';
import {
  applyReviewedCareFee,
  CareQuoteConflict,
  CareQuoteInvalid,
  careQuotesRollout,
  careRulesFor,
  getStaffSheets,
  publishedCareRules,
  saveSheet,
  withdrawSheet,
} from '@/lib/care-quote-repository';
import { DEFAULT_CARE_REQUEST, quoteSession, rulesForSession } from '@/lib/care-quote';
import type { SheetInput } from '@/lib/care-sheet';
import { getPool } from '@/lib/db';

const query = (sql: string, params: unknown[] = []) => getTestPool().query(sql, params);
const ON = careQuotesRollout({ CAMPFIT_CARE_QUOTES: 'on' });
const OFF = careQuotesRollout({});
const STAFF_MODE = careQuotesRollout({ CAMPFIT_CARE_QUOTES: 'staff', CAMPFIT_CARE_QUOTES_ACCOUNTS: 'parent-a' });
const DENVER_ONLY = careQuotesRollout({ CAMPFIT_CARE_QUOTES: 'on', CAMPFIT_CARE_QUOTES_COMMUNITIES: 'denver' });
const family = { staff: false, userId: null };
const BY = 'staff@campfit.test';

// The plan's full-day example: $550 tuition, $50 morning and $100 afternoon care per week.
const input = (patch: Partial<SheetInput> = {}): SheetInput => ({
  season: 2027,
  sourceUrl: 'https://camp.example/fees',
  reviewedOn: '2026-12-20',
  closedDates: [],
  operatingWeekdays: [1, 2, 3, 4, 5],
  options: [
    { key: 'new-am', kind: 'EARLY', availability: 'OFFERED', label: 'Morning care', start: '08:00', end: '09:00', weekdays: null, exceptDates: [], sessions: 'ALL', separateEnrollment: false },
    { key: 'new-pm', kind: 'LATE', availability: 'OFFERED', label: 'Afternoon care', start: '16:00', end: '17:00', weekdays: null, exceptDates: [], sessions: 'ALL', separateEnrollment: false },
  ],
  fees: [
    { id: null, role: 'CARE', label: 'Morning care', amountCents: 5000, unit: 'PER_WEEK', condition: 'ELECTIVE', eligibility: 'ALL', careOption: 'new-am', sessions: 'ALL', validFrom: null, validTo: null, weekdays: null, creditedToTuition: false, billingKey: null },
    { id: null, role: 'CARE', label: 'Afternoon care', amountCents: 10000, unit: 'PER_WEEK', condition: 'ELECTIVE', eligibility: 'ALL', careOption: 'new-pm', sessions: 'ALL', validFrom: null, validTo: null, weekdays: null, creditedToTuition: false, billingKey: null },
  ],
  ...patch,
});
const publish = (patch: Partial<SheetInput> = {}) => saveSheet('a', input(patch), { publish: true, checked: true, by: BY });

beforeAll(assertTestDatabase);
afterAll(closeTestPool);
beforeEach(async () => {
  await query(`INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category,"websiteUrl",city,"directoryStatus") VALUES
    ('a','synthetic-a','Synthetic A','denver','SUMMER_DAY','ARTS','https://camp.example/','Denver','PUBLISHED'),
    ('b','synthetic-b','Synthetic B','boulder','SUMMER_DAY','ARTS','https://other.example/','Boulder','PUBLISHED')`);
  await query(`INSERT INTO "CampSchedule"(id,"campId",label,"startDate","endDate","startTime","endTime","latePickup") VALUES
    ('a1','a','Week 1','2027-06-14','2027-06-18','9:00 AM','4:00 PM','5:00 PM'),
    ('a2','a','Week 2','2027-06-21','2027-06-25','9:00 AM','4:00 PM',NULL),
    ('b1','b','Week 1','2027-06-14','2027-06-18','9:00 AM','4:00 PM',NULL)`);
  await query(`INSERT INTO "CampPricing"(id,"campId",label,amount,unit) VALUES ('ap','a','Weekly tuition',550,'PER_WEEK')`);
  requireAdminAccessMock.mockReset();
});
afterEach(async () => {
  await query('TRUNCATE "Camp" CASCADE');
  delete process.env.CAMPFIT_CARE_QUOTES;
});

describe('what families are quoted', () => {
  it('reads nothing while the switch is off, even without the tables', async () => {
    await publish();
    expect(await careRulesFor(['a'], family, { rollout: OFF })).toEqual({});
    await query('ALTER TABLE "CareSheet" RENAME TO "CareSheetAway"');
    try {
      expect(await careRulesFor(['a'], family, { rollout: OFF })).toEqual({});
      // Switched on before the migration: the page loses the quote, not the page.
      expect(await careRulesFor(['a'], family, { rollout: ON })).toEqual({});
    } finally {
      await query('ALTER TABLE "CareSheetAway" RENAME TO "CareSheet"');
    }
  });

  it('quotes a published sheet, never a draft, and the plan’s full day to the cent', async () => {
    await saveSheet('a', input(), { publish: false, by: BY });
    expect((await careRulesFor(['a'], family, { rollout: ON })).a).toEqual({ preview: false, seasons: [] });
    const [draft] = await getStaffSheets('a');
    await saveSheet('a', input(), { publish: true, checked: true, id: draft.id, version: draft.version, by: BY });
    const listing = (await careRulesFor(['a'], family, { rollout: ON })).a;
    expect(listing.seasons).toHaveLength(1);
    const session = { id: 'a1', startDate: '2027-06-14', endDate: '2027-06-18', startTime: '9:00 AM', endTime: '4:00 PM', earlyDropOff: null, latePickup: null };
    const pricing = [{ id: 'ap', label: 'Weekly tuition', amount: 550, unit: 'PER_WEEK' as const, durationWeeks: null, ageQualifier: null, discountNotes: null }];
    const quote = quoteSession({ campId: 'a', pricing, session, rules: rulesForSession(listing, session), request: { ...DEFAULT_CARE_REQUEST, pickUp: 17 * 60 } });
    expect(quote).toMatchObject({ status: 'complete', coverage: 'full', knownCents: 70000 });
    expect(quote.evidence).toMatchObject({ sourceUrl: 'https://camp.example/fees', revision: 1 });
  });

  it('follows the rollout: scope, pilot accounts and staff preview', async () => {
    await publish();
    expect(Object.keys(await careRulesFor(['a', 'b'], family, { rollout: DENVER_ONLY }))).toEqual(['a']);
    expect(await careRulesFor(['a'], family, { rollout: STAFF_MODE })).toEqual({});
    expect((await careRulesFor(['a'], { staff: false, userId: 'parent-a' }, { rollout: STAFF_MODE })).a.preview).toBe(false);
    const staff = (await careRulesFor(['a'], { staff: true, userId: 'admin' }, { rollout: STAFF_MODE })).a;
    expect(staff.preview).toBe(true);
    expect(staff.seasons[0].preview).toBe(true);
    // The viewer is asked only when the answer matters.
    const viewer = vi.fn(async () => family);
    await careRulesFor(['a'], viewer, { rollout: ON });
    expect(viewer).not.toHaveBeenCalled();
  });

  it('hides a sheet when the listing’s website changes, or it is withdrawn, or the listing is not public', async () => {
    const saved = await publish();
    await query(`UPDATE "Camp" SET "websiteUrl"='https://moved.example/' WHERE id='a'`);
    expect((await careRulesFor(['a'], family, { rollout: ON })).a.seasons).toEqual([]);
    expect((await getStaffSheets('a'))[0].state).toBe('website-changed');
    await query(`UPDATE "Camp" SET "websiteUrl"='https://camp.example/' WHERE id='a'`);
    await withdrawSheet('a', { id: saved.id, version: saved.version, by: BY });
    expect((await careRulesFor(['a'], family, { rollout: ON })).a.seasons).toEqual([]);
    await query(`UPDATE "Camp" SET "directoryStatus"='DRAFT' WHERE id='a'`);
    expect(await careRulesFor(['a'], family, { rollout: ON })).toEqual({});
  });
});

describe('staff writes', () => {
  it('starts a new revision only for a published change families would see', async () => {
    const first = await publish();
    const [sheet] = await getStaffSheets('a');
    // The same rules again, with the stored ids: no new revision.
    const same = { ...input(), options: sheet.rules.options.map((o, i) => ({ ...input().options[i], key: o.id })),
      fees: sheet.rules.fees.map((f, i) => ({ ...input().fees[i], id: f.id, careOption: f.careOption })) };
    const again = await saveSheet('a', same, { publish: true, checked: true, id: first.id, version: first.version, by: BY });
    expect(again.revision).toBe(1);
    const cheaper = { ...same, fees: same.fees.map((f, i) => (i === 0 ? { ...f, amountCents: 4500 } : f)) };
    const changed = await saveSheet('a', cheaper, { publish: true, checked: true, id: first.id, version: again.version, by: BY });
    expect(changed.revision).toBe(2);
    const [after] = await getStaffSheets('a');
    // Stable ids survive edits.
    expect(after.rules.fees.map((f) => f.id)).toEqual(sheet.rules.fees.map((f) => f.id));
    expect(after.log.map((l) => l.action)).toEqual(['PUBLISH', 'PUBLISH', 'PUBLISH']);
  });

  it('refuses stale versions, duplicate seasons, unchecked publishing and going back to a draft', async () => {
    const saved = await publish();
    await expect(saveSheet('a', input(), { publish: true, checked: true, id: saved.id, version: saved.version + 5, by: BY })).rejects.toBeInstanceOf(CareQuoteConflict);
    await expect(publish()).rejects.toBeInstanceOf(CareQuoteConflict);
    await expect(saveSheet('a', input(), { publish: true, checked: false, by: BY })).rejects.toBeInstanceOf(CareQuoteInvalid);
    await expect(saveSheet('a', input(), { publish: false, id: saved.id, version: saved.version, by: BY })).rejects.toBeInstanceOf(CareQuoteInvalid);
  });

  it('scopes rules to sessions, never broadens them, and drops archived sessions from quotes', async () => {
    const scoped = input();
    scoped.fees = [...scoped.fees, { ...scoped.fees[0], label: 'Week 1 trip', role: 'OTHER', careOption: null, condition: 'REQUIRED', amountCents: 2000, unit: 'PER_SESSION', sessions: ['a1'] }];
    await publish(scoped);
    const trip = () => (careRulesFor(['a'], family, { rollout: ON })).then((r) => r.a.seasons[0].fees.find((f) => f.label === 'Week 1 trip')!);
    expect((await trip()).sessions).toEqual(['a1']);
    await query(`UPDATE "CampSchedule" SET "archivedAt"=now() WHERE id='a1'`);
    expect((await trip()).sessions).toEqual([]);
    await query(`DELETE FROM "CampSchedule" WHERE id='a1'`);
    expect((await trip()).sessions).toEqual([]);
  });

  it('refuses a session from another listing or season', async () => {
    const wrong = input();
    wrong.options = [{ ...wrong.options[0], sessions: ['b1'] }];
    wrong.fees = [wrong.fees[0]];
    await expect(publish(wrong)).rejects.toBeInstanceOf(CareQuoteConflict);
    expect(await getStaffSheets('a')).toEqual([]);
  });
});

describe('the staff route', () => {
  const request = (body: unknown, type = 'application/json') =>
    new Request('http://localhost/api/admin/camps/a/care-quotes', { method: 'POST', headers: { 'content-type': type }, body: JSON.stringify(body) });
  const params = { params: Promise.resolve({ campId: 'a' }) };
  const body = () => ({ action: 'publish', checked: true, season: 2027, sourceUrl: 'https://camp.example/fees', reviewedOn: '2026-12-20',
    closedDates: ['2027-07-05'], operatingWeekdays: [1, 2, 3, 4, 5],
    options: [{ key: 'new-1', kind: 'LATE', availability: 'OFFERED', label: 'Aftercare', start: '16:00', end: '17:30', weekdays: [1, 2, 3, 4], exceptDates: [], sessions: ['a1'], separateEnrollment: true }],
    fees: [{ role: 'CARE', label: 'Aftercare', amount: '18.50', unit: 'PER_DAY', condition: 'ELECTIVE', eligibility: 'ALL', careOption: 'new-1', sessions: 'ALL' },
      { role: 'DEPOSIT', label: 'Deposit', amount: '100', unit: 'PER_SESSION', condition: 'REQUIRED', eligibility: 'ALL', sessions: 'ALL', creditedToTuition: true }] });

  it('is closed while the switch is off', async () => {
    expect((await POST(request(body()), params)).status).toBe(404);
    expect(requireAdminAccessMock).not.toHaveBeenCalled();
  });

  it('requires staff and JSON, validates, and saves', async () => {
    process.env.CAMPFIT_CARE_QUOTES = 'staff';
    requireAdminAccessMock.mockResolvedValueOnce({ error: 'Forbidden', status: 403 });
    expect((await POST(request(body()), params)).status).toBe(403);
    requireAdminAccessMock.mockResolvedValue({ access: { email: BY } });
    expect((await POST(request(body(), 'text/plain'), params)).status).toBe(415);
    expect((await POST(request({ ...body(), fees: [{ ...body().fees[1], role: 'LUNCH' }] }), params)).status).toBe(400);
    const ok = await POST(request(body()), params);
    expect(ok.status).toBe(200);
    const [sheet] = await getStaffSheets('a');
    expect(sheet).toMatchObject({ status: 'PUBLISHED', reviewedBy: BY, rules: { closedDates: ['2027-07-05'] } });
    expect(sheet.rules.options[0]).toMatchObject({ start: 960, end: 1050, weekdays: [1, 2, 3, 4], sessions: ['a1'], separateEnrollment: true });
    expect(sheet.rules.fees.map((f) => [f.role, f.amountCents, f.careOption === sheet.rules.options[0].id || f.careOption === null])).toEqual([
      ['CARE', 1850, true], ['DEPOSIT', 10000, true]]);
  });
});

describe('applying a reviewed provider fee (for H)', () => {
  const inTx = async <T>(work: (client: import('pg').PoolClient) => Promise<T>, commit = true) => {
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query(commit ? 'COMMIT' : 'ROLLBACK');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  };
  const fee = { campId: 'a', scheduleId: 'a1', care: 'late' as const, cents: 2500, unit: 'day' as const, by: BY, sourceUrl: 'https://camp.example/fees' };

  it('starts a draft sheet when the season has none, so one fee never makes a complete quote', async () => {
    const applied = await inTx((c) => applyReviewedCareFee(c, fee));
    expect(applied).toMatchObject({ status: 'DRAFT', changed: true, recheck: false });
    const [sheet] = await getStaffSheets('a');
    expect(sheet.rules.options[0]).toMatchObject({ kind: 'LATE', start: 960, end: 1020, sessions: ['a1'] });
    expect(sheet.rules.fees[0]).toMatchObject({ amountCents: 2500, unit: 'PER_DAY', sessions: ['a1'] });
    expect((await careRulesFor(['a'], family, { rollout: ON })).a.seasons).toEqual([]);
  });

  it('adds a session fee to a published sheet as a new revision, once', async () => {
    await publish();
    const applied = await inTx((c) => applyReviewedCareFee(c, { ...fee, cents: 12000, unit: 'week' }));
    expect(applied).toMatchObject({ status: 'PUBLISHED', revision: 2, changed: true, recheck: true });
    const again = await inTx((c) => applyReviewedCareFee(c, { ...fee, cents: 12000, unit: 'week' }));
    expect(again).toMatchObject({ revision: 2, changed: false, feeId: applied.feeId });
    const [sheet] = await getStaffSheets('a');
    expect(sheet.recheckReason).toMatch(/differs from the camp-wide fee/);
    expect(sheet.log[0].action).toBe('APPLY');
    // The session fee wins for that session; the camp-wide fee stays for the others.
    const listing = (await careRulesFor(['a'], family, { rollout: ON })).a;
    const pricing = [{ id: 'ap', label: 'Weekly tuition', amount: 550, unit: 'PER_WEEK' as const, durationWeeks: null, ageQualifier: null, discountNotes: null }];
    const at = (id: string, startDate: string, endDate: string) => quoteSession({ campId: 'a', pricing,
      session: { id, startDate, endDate, startTime: '9:00 AM', endTime: '4:00 PM', earlyDropOff: null, latePickup: null },
      rules: rulesForSession(listing, { startDate }), request: { ...DEFAULT_CARE_REQUEST, dropOff: 540, pickUp: 1020 } }).knownCents;
    expect(at('a1', '2027-06-14', '2027-06-18')).toBe(55000 + 12000);
    expect(at('a2', '2027-06-21', '2027-06-25')).toBe(55000 + 10000);
  });

  it('refuses another listing’s session and leaves nothing behind on rollback', async () => {
    await expect(inTx((c) => applyReviewedCareFee(c, { ...fee, scheduleId: 'b1' }))).rejects.toBeInstanceOf(CareQuoteConflict);
    await inTx((c) => applyReviewedCareFee(c, fee), false);
    expect(await getStaffSheets('a')).toEqual([]);
    await expect(inTx((c) => applyReviewedCareFee(c, { ...fee, scheduleId: 'a2' }))).rejects.toBeInstanceOf(CareQuoteInvalid);
  });
});

describe('storage', () => {
  it('has row-level security and no anon or authenticated access', async () => {
    const tables = ['CareSheet', 'CareOption', 'FeeRule', 'CareRuleSession', 'CareSheetLog'];
    const { rows } = await query(`SELECT relname FROM pg_class WHERE relname = ANY($1::text[]) AND relrowsecurity`, [tables]);
    expect(rows.map((r) => r.relname).sort()).toEqual([...tables].sort());
    const grants = await query(`SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated') AND EXISTS (
      SELECT FROM unnest($1::text[]) t(name) WHERE has_table_privilege(rolname, quote_ident(t.name), 'SELECT,INSERT,UPDATE,DELETE'))`, [tables]);
    expect(grants.rows).toEqual([]);
  });

  it('reads published sheets for the baseline, ignoring the switch', async () => {
    await publish();
    expect(Object.keys(await publishedCareRules(['a', 'b']))).toEqual(['a']);
  });
});
