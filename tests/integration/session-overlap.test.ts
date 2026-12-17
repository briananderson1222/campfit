import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { OVERLAPPING_SERIES_SQL, planSource, refreshPlan } from '@/lib/admin/refresh-plan';
import { overlappingSeries } from '@/lib/session-overlap';

beforeAll(assertTestDatabase);
afterAll(closeTestPool);
afterEach(async () => {
  await getTestPool().query('TRUNCATE "Camp" CASCADE');
});

// days from today, so every session is still ahead.
type Row = [label: string, start: number, end: number, from?: string, to?: string];
const cases: Record<string, { sessions: Row[]; flagged: string[] }> = {
  // The provider lists Week 4 inside Week 3.
  typo: { sessions: [['Week 2', 30, 35], ['Week 3', 37, 42], ['Week 4', 38, 42], ['Week 5', 51, 56]], flagged: ['Week 3', 'Week 4'] },
  'in-order': { sessions: [['Week 1', 30, 34], ['Week 2', 37, 41], ['Week 3', 44, 48]], flagged: [] },
  // Morning and afternoon of the same week, and two groups on the same days.
  halves: { sessions: [['Week 1 · Morning', 30, 34, '9:00 AM', '12:00 PM'], ['Week 1 · Afternoon', 30, 34, '1:00 PM', '4:00 PM']], flagged: [] },
  groups: { sessions: [['Group 1', 30, 34], ['Group 2', 30, 34]], flagged: [] },
  'other-hours': { sessions: [['Session 1', 30, 34, '9:00 AM', '12:00 PM'], ['Session 2', 32, 36, '1:00 PM', '4:00 PM']], flagged: [] },
  // Different programs, not one numbered series.
  programs: { sessions: [['Ages 5–8', 30, 34], ['Ages 9–12', 32, 36], ['Mini camp', 30, 32], ['Full week', 30, 34]], flagged: [] },
  spacing: { sessions: [['WEEK  3', 30, 35], ['Week 4 ', 31, 35]], flagged: ['WEEK  3', 'Week 4 '] },
  // Names that carry their own dates, as a crawl writes them.
  dated: { sessions: [['Week 3 - June 21-26', 30, 35], ['Week 4 - June 22-26', 31, 35], ['Session #1: Robots', 60, 64], ['Session #2: Art', 62, 66]],
    flagged: ['Week 3 - June 21-26', 'Week 4 - June 22-26', 'Session #1: Robots', 'Session #2: Art'] },
  'two-kinds': { sessions: [['Week 1', 30, 34], ['Session 2', 32, 36], ['Camp Invention', 30, 34], ['Camp Quest', 32, 36]], flagged: [] },
};

it('flags the same sessions for families and for the re-check schedule', async () => {
  const db = getTestPool();
  for (const [id, { sessions }] of Object.entries(cases)) {
    await db.query(`INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category,"websiteUrl","directoryStatus")
      VALUES ($1,$1,$1,'denver','SUMMER_DAY','ARTS','https://camp.example/'||$1,'PUBLISHED')`, [id]);
    for (const [label, start, end, from, to] of sessions) {
      await db.query(`INSERT INTO "CampSchedule"("campId",label,"startDate","endDate","startTime","endTime")
        VALUES ($1,$2,current_date+$3::int,current_date+$4::int,$5,$6)`, [id, label, start, end, from ?? null, to ?? null]);
    }
  }
  // A session that has finished or was archived no longer counts.
  await db.query(`INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category,"websiteUrl","directoryStatus")
    VALUES ('over','over','over','denver','SUMMER_DAY','ARTS','https://camp.example/over','PUBLISHED');
    INSERT INTO "CampSchedule"("campId",label,"startDate","endDate","archivedAt") VALUES
      ('over','Week 1',current_date-20,current_date-15,NULL),('over','Week 2',current_date-19,current_date-15,NULL),
      ('over','Week 3',current_date+30,current_date+35,NULL),('over','Week 4',current_date+31,current_date+35,now())`);

  const { rows } = await db.query<{ id: string; overlap: boolean }>(`SELECT c.id, ${OVERLAPPING_SERIES_SQL} AS overlap FROM "Camp" c`);
  const flaggedInSql = Object.fromEntries(rows.map(r => [r.id, r.overlap]));
  for (const [id, { flagged }] of Object.entries(cases)) {
    const { rows: sessions } = await db.query(
      `SELECT id,label,"startDate"::text AS "startDate","endDate"::text AS "endDate","startTime","endTime" FROM "CampSchedule" WHERE "campId"=$1`, [id]);
    const found = overlappingSeries(sessions);
    expect(sessions.filter(s => found.has(s.id)).map(s => s.label).sort(), id).toEqual([...flagged].sort());
    expect(flaggedInSql[id], id).toBe(flagged.length > 0);
  }
  expect(flaggedInSql.over).toBe(false);
  const typo = (await db.query(`SELECT id,label,"startDate"::text AS "startDate","endDate"::text AS "endDate","startTime","endTime" FROM "CampSchedule" WHERE "campId"='typo'`)).rows;
  const names = overlappingSeries(typo);
  expect(names.get(typo.find(s => s.label === 'Week 4')!.id)).toBe('Week 3');
  expect(names.get(typo.find(s => s.label === 'Week 3')!.id)).toBe('Week 4');

  await db.query(`UPDATE "Camp" SET "lastCrawledAt"=now()-interval '1 day', "lastCrawlAttemptAt"=now()-interval '1 day'`);
  const plan = await refreshPlan(['denver']);
  expect(plan.filter(r => r.reason === 'Recheck overlapping dates').map(r => r.id).sort()).toEqual(['dated', 'spacing', 'typo']);
});

it('looks again every three days while a listing has overlapping dates', () => {
  const now = Date.now();
  const source = {
    id: '1', name: 'Gym', area: 'denver', websiteUrl: 'https://camp.example/', draft: false, visible: true, named: true, valid: true,
    eligible: true, changed: false, dates: true, interest: false, pending: false, conflict: false, error: null, opens: null,
    completed: new Date(now - 4 * 86400000), tried: new Date(now - 4 * 86400000),
  } as unknown as Parameters<typeof planSource>[0];
  expect(planSource(source, now)).toMatchObject({ due: false, reason: 'Routine check' });
  expect(planSource({ ...source, overlap: true }, now)).toMatchObject({ due: true, reason: 'Recheck overlapping dates' });
  const recent = { ...source, overlap: true, completed: new Date(now - 2 * 86400000), tried: new Date(now - 2 * 86400000) };
  expect(planSource(recent, now)).toMatchObject({ due: false, reason: 'Recheck overlapping dates' });
  // A provider-managed listing is not left for four weeks either.
  expect(planSource({ ...source, overlap: true, managed: true }, now)).toMatchObject({ due: true });
});
