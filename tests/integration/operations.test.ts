import { afterAll, afterEach, beforeAll, it, expect } from 'vitest';
import { operationDays } from '@/lib/admin/operations';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { programReader } from '@/lib/ingestion/date-programs';

beforeAll(assertTestDatabase);
afterAll(closeTestPool);
afterEach(async () => {
  await getTestPool().query('TRUNCATE "Camp","CrawlRun" CASCADE');
});

it('keeps mixed runs scoped, includes empty Denver days and separates dates, partial reads and protected decisions', async () => {
  const db = getTestPool();
  await db.query(`INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category)
 VALUES ('a','alpha','Alpha','denver','SUMMER_DAY','ARTS'),('b','beta','Beta','boulder','SUMMER_DAY','ARTS');
 INSERT INTO "DateWatch"(camp,binding,actor,kind,proof) VALUES
 ('a','1','test','check','[{"error":"blocked"}]'),('b','2','test','check','[]');
 INSERT INTO "CampChangeProposal"("campId","sourceUrl","reviewedAt",status,"createdAt")
 VALUES ('a','https://example.com',now(),'APPROVED',now()-interval '40 days')`);
  await db.query(
    `INSERT INTO "CrawlRun" ("campLog","startedAt") VALUES ($1,((now() AT TIME ZONE 'America/Denver')::date-interval '1 minute') AT TIME ZONE 'America/Denver')`,
    [
      JSON.stringify([
        { campId: 'a', status: 'no_changes', model: 'traverse:' + programReader },
        { campId: 'a', status: 'error', error: 'review-preserved: private' },
        { campId: 'a', status: 'ok', incomplete: { reason: 'partial' } },
        { campId: 'b', status: 'error', budget: { calls: 4, cutoffs: 1 } },
        { campId: 'b', status: 'ok', budget: { calls: 'bad' } },
      ]),
    ],
  );
  const all = await operationDays();
  expect(all).toHaveLength(14);
  expect(all[0]).toMatchObject({ reads: 0, errors: 0, dates: 0 });
  expect(all[12]).toMatchObject({
    reads: 1,
    errors: 1,
    dates: 1,
    partial: 1,
    protected: 1,
    calls: 4,
    cutoffs: 1,
  });
  expect(all[13]).toMatchObject({ unreadable: 1, observed: 1, approved: 1, opened: 0 });
  const area = await operationDays(['denver']);
  expect(area[12]).toMatchObject({
    reads: 0,
    errors: 0,
    dates: 1,
    partial: 1,
    protected: 1,
    calls: 0,
    cutoffs: 0,
  });
  expect(area[13]).toMatchObject({ unreadable: 1, observed: 0 });
  expect(
    (await operationDays([])).every(
      ({ day, ...values }) => day && Object.values(values).every((n) => n === 0),
    ),
  ).toBe(true);
});
