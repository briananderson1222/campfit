import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { insightWindow } from '@/lib/insight-signals';
import { collectRollout, markCollected, pruneInsights, recordSignal } from '@/lib/insight-store';
import { providerInsights } from '@/lib/provider-insights';
import { readRollout } from '@/lib/rollout';
import { POST } from '@/app/api/insights/route';

const db = () => getTestPool();
const director = { id: 'dir', email: 'dir@zoo.example' };
const env = { ...process.env };
const today = '2026-12-21';
const window = insightWindow(today);
const on = (extra: Record<string, string> = {}) => readRollout('C', { C: 'on', ...extra });

beforeAll(assertTestDatabase);
afterAll(async () => {
  process.env = env;
  await closeTestPool();
});
beforeEach(async () => {
  process.env.CAMPFIT_PROVIDER_INSIGHTS = 'on';
  await db().query(`
    INSERT INTO "User"(id,email) VALUES ('dir','dir@zoo.example');
    INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category,"websiteUrl",city,"directoryStatus") VALUES
      ('a','zoo-a','Zoo Art','denver','SUMMER_DAY','ARTS','https://zoo.example/art','Denver','PUBLISHED'),
      ('b','zoo-b','Zoo Bugs','denver','SUMMER_DAY','NATURE','https://zoo.example/bugs','Denver','PUBLISHED'),
      ('d','zoo-d','Zoo Draft','denver','SUMMER_DAY','NATURE','https://zoo.example/draft','Denver','DRAFT');
    INSERT INTO "CampSchedule"(id,"campId",label,"startDate","endDate") VALUES ('a1','a','Week 1','2027-06-07','2027-06-11');
    INSERT INTO "ListingAccess"(camp,member,email,website,area,reviewer,evidence,approved)
    SELECT id,'dir','dir@zoo.example',"websiteUrl","communitySlug",'rev','https://zoo.example/contact',now()
    FROM "Camp" WHERE id IN ('a','b')`);
});
afterEach(async () => {
  process.env = { ...env };
  await db().query('TRUNCATE "Camp","User","AreaDemandDaily","InsightCollectionDay" CASCADE');
});

async function seedDays(listings: string[], communities: string[] = [], count = 28) {
  for (let i = 0; i < count; i++) {
    await db().query(`INSERT INTO "InsightCollectionDay"(day,everywhere,listings,communities) VALUES ($1::date+$2::int,false,$3,$4)`,
      [window.start, i, listings, communities]);
  }
}
async function seedClicks(camp: string, perWeek: number[]) {
  for (const [i, total] of perWeek.entries()) {
    if (total) await db().query(`INSERT INTO "ListingReferralDaily"(day,camp,total) VALUES ($1::date+$2::int,$3,$4)`, [window.start, i * 7, camp, total]);
  }
}

describe('collection', () => {
  it('counts only validated public listings and sessions within the collection scope', async () => {
    const scoped = on({ C_LISTINGS: 'a' });
    expect(await recordSignal({ kind: 'referral', area: 'denver', listing: 'zoo-a', session: '' }, scoped)).toBe(true);
    expect(await recordSignal({ kind: 'referral', area: 'denver', listing: 'zoo-a', session: 'a1' }, scoped)).toBe(true);
    expect(await recordSignal({ kind: 'referral', area: 'denver', listing: 'zoo-a', session: 'b9' }, scoped)).toBe(false);
    expect(await recordSignal({ kind: 'referral', area: 'denver', listing: 'zoo-b', session: '' }, scoped)).toBe(false);
    expect(await recordSignal({ kind: 'referral', area: 'boulder', listing: 'zoo-a', session: '' }, scoped)).toBe(false);
    expect(await recordSignal({ kind: 'referral', area: 'denver', listing: 'zoo-d', session: '' }, on())).toBe(false);
    expect(await recordSignal({ kind: 'referral', area: 'denver', listing: 'zoo-a', session: '' }, readRollout('C', { C: 'staff' }))).toBe(false);
    // A listing-only scope collects no area searches.
    expect(await recordSignal({ kind: 'demand', area: 'denver', week: '', activity: 'STEM' }, scoped)).toBe(false);
    expect(await recordSignal({ kind: 'demand', area: 'denver', week: '', activity: 'STEM' }, on({ C_COMMUNITIES: 'denver' }))).toBe(true);
    const { rows } = await db().query(`SELECT camp,session,total::int FROM "ListingReferralDaily" ORDER BY session`);
    expect(rows).toEqual([{ camp: 'a', session: '', total: 1 }, { camp: 'a', session: 'a1', total: 1 }]);
  });

  it('keeps only what both scopes covered when the scope changes during a day', async () => {
    await markCollected(db(), on({ C_LISTINGS: 'a' }));
    await markCollected(db(), on({ C_LISTINGS: 'a,b' }));
    expect((await db().query(`SELECT everywhere,listings,communities FROM "InsightCollectionDay"`)).rows)
      .toEqual([{ everywhere: false, listings: ['a'], communities: [] }]);
    await markCollected(db(), on());
    expect((await db().query(`SELECT everywhere,listings FROM "InsightCollectionDay"`)).rows).toEqual([{ everywhere: false, listings: ['a'] }]);
  });

  it('deletes counts after 90 days', async () => {
    await db().query(`INSERT INTO "ListingReferralDaily"(day,camp) VALUES (current_date-120,'a'),(current_date-10,'a')`);
    await db().query(`INSERT INTO "AreaDemandDaily"(day,community,activity) VALUES (current_date-120,'denver','STEM')`);
    await db().query(`INSERT INTO "InsightCollectionDay"(day,everywhere) VALUES (current_date-120,true)`);
    await pruneInsights(db(), readRollout('C', {}));
    expect((await db().query(`SELECT count(*)::int AS n FROM "ListingReferralDaily"`)).rows[0].n).toBe(1);
    expect((await db().query(`SELECT count(*)::int AS n FROM "AreaDemandDaily"`)).rows[0].n).toBe(0);
    expect((await db().query(`SELECT count(*)::int AS n FROM "InsightCollectionDay"`)).rows[0].n).toBe(0);
  });
});

describe('the insights route', () => {
  const request = (headers: Record<string, string>, body?: string) =>
    new Request('http://localhost/api/insights', {
      method: 'POST', body,
      headers: { 'sec-fetch-site': 'same-origin', 'x-campfit-insight': 'referral', 'x-campfit-area': 'denver', 'x-campfit-listing': 'zoo-a', ...headers },
    });
  const total = async () => Number((await db().query(`SELECT coalesce(sum(total),0) AS n FROM "ListingReferralDaily"`)).rows[0].n);

  it('honors the switch, DNT and GPC, refuses cross-site and bodies, and counts a repeat click once', async () => {
    expect(collectRollout().mode).toBe('off');
    expect((await POST(request({}))).status).toBe(204);
    expect(await total()).toBe(0);
    process.env.CAMPFIT_PROVIDER_INSIGHTS_COLLECT = 'on';
    expect((await POST(request({ 'sec-fetch-site': 'cross-site' }))).status).toBe(403);
    expect((await POST(request({}, 'x=1'))).status).toBe(400);
    expect((await POST(request({ 'x-campfit-listing': 'Zoo A!' }))).status).toBe(400);
    expect((await POST(request({ dnt: '1' }))).status).toBe(204);
    expect((await POST(request({ 'sec-gpc': '1' }))).status).toBe(204);
    expect(await total()).toBe(0);
    expect((await POST(request({ 'cf-connecting-ip': '203.0.113.5' }))).status).toBe(204);
    expect((await POST(request({ 'cf-connecting-ip': '203.0.113.5' }))).status).toBe(204);
    expect(await total()).toBe(1);
  });
});

describe('the director view', () => {
  it('shows fixed four-week totals with suppression, and zero only where this listing was collected all window', async () => {
    await seedDays(['a']);
    await seedClicks('a', [12, 10, 15, 11]);
    const data = (await providerInsights(director, today))!;
    expect(data.window).toMatchObject({ start: '2026-11-02', end: '2026-11-29' });
    const [a, b] = data.camps;
    expect(a).toMatchObject({ id: 'a', covered: true, clicks: { kind: 'count', value: 48 }, weeks: [12, 10, 15, 11] });
    // B was never collected: no measured zero.
    expect(b).toMatchObject({ id: 'b', covered: false, clicks: { kind: 'none' }, weeks: null });
    expect(a.missing.map((m) => m.key)).toContain('link');
  });

  it('hides counts under 10, withholds a sparse breakdown, and shows a measured zero', async () => {
    await seedDays(['a', 'b']);
    await seedClicks('a', [12, 3, 15, 11]);
    await seedClicks('b', [2, 0, 0, 0]);
    let [a, b] = (await providerInsights(director, today))!.camps;
    expect(a).toMatchObject({ clicks: { kind: 'count', value: 41 }, weeks: null });
    expect(b).toMatchObject({ clicks: { kind: 'low' }, weeks: null });
    await db().query(`DELETE FROM "ListingReferralDaily" WHERE camp='b'`);
    [a, b] = (await providerInsights(director, today))!.camps;
    expect(b.clicks).toEqual({ kind: 'count', value: 0 });
  });

  it('rechecks access on every read and shows only area combinations that reach the floor', async () => {
    await seedDays([], ['denver']);
    await db().query(`INSERT INTO "AreaDemandDaily"(day,community,week,activity,total) VALUES
      ($1,'denver','2027-06-07','STEM',14),($1,'denver','2027-06-14','ARTS',4),($1,'boulder','2027-06-07','STEM',50)`, [window.start]);
    let data = (await providerInsights(director, today))!;
    expect(data.areas).toEqual([{ community: 'denver', covered: true, rows: [{ community: 'denver', week: '2027-06-07', activity: 'STEM', total: 14 }] }]);
    await db().query(`UPDATE "ListingAccess" SET closed=now(),email=NULL,"closedBy"='staff' WHERE camp='b'`);
    data = (await providerInsights(director, today))!;
    expect(data.camps.map((c) => c.id)).toEqual(['a']);
    await db().query(`UPDATE "Camp" SET "websiteUrl"='https://new.example/' WHERE id='a'`);
    expect((await providerInsights(director, today))!.camps).toEqual([]);
    process.env.CAMPFIT_PROVIDER_INSIGHTS = 'off';
    expect(await providerInsights(director, today)).toBeNull();
  });
});
