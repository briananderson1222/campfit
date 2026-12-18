import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { AUTOMATIC_CHECK_NOTE, recentResolutions } from '@/lib/admin/work-repository';
import { extractionCost, outcomeMetrics } from '@/lib/admin/outcome-metrics';
import { resolveRedundantReviews } from '@/lib/admin/review-resolution';

beforeAll(assertTestDatabase);
afterAll(closeTestPool);
afterEach(async () => {
  await getTestPool().query('TRUNCATE "Camp","Provider","CrawlRun","CrawlMetric" RESTART IDENTITY CASCADE');
});

const URL = 'https://studio.example/clay';

async function camps() {
  await getTestPool().query(`
    INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category,city,"websiteUrl","registrationStatus") VALUES
      ('clay','clay','Clay','denver','SUMMER_DAY','ARTS','Florissant','${URL}','OPEN'),
      ('moved','moved','Moved','boulder','SUMMER_DAY','ARTS','Boulder','https://moved.example/','OPEN'),
      ('arrived','arrived','Arrived','denver','SUMMER_DAY','ARTS','Denver','https://arrived.example/','OPEN');`);
}

it('computes model cost for a site admin without an ambiguous telemetry column', async () => {
  await camps();
  const db = getTestPool();
  const entries = (list: object[]) => JSON.stringify(list);
  await db.query(
    `INSERT INTO "CrawlRun"(id,"startedAt",status,trigger,"campLog") VALUES
       ('early',now()-interval '10 days','COMPLETED','SCHEDULED',$1),
       ('metered',now()-interval '3 days','COMPLETED','SCHEDULED',$2)`,
    [
      // Before telemetry began. Not a success in the denominator.
      entries([{ campId: 'clay', status: 'ok' }]),
      entries([
        { campId: 'clay', status: 'ok', budget: { calls: 2, reported: 2, tokens: 800 } },
        { campId: 'moved', status: 'no_changes' },
      ]),
    ],
  );
  const cost = await extractionCost();
  expect(cost).toMatchObject({ successes: 2, modelSuccesses: 1, attempts: 1, calls: 2, reported: 2, tokens: 800 });
  expect(cost.since).toBeInstanceOf(Date);
  const admin = await outcomeMetrics(undefined);
  expect(admin.cost).toMatchObject({ successes: 2, tokens: 800 });
  expect((await outcomeMetrics(['denver'])).cost).toBeNull();
});

it('hides source decisions on a listing that moved out of or into a moderator area', async () => {
  await camps();
  await getTestPool().query(`
    INSERT INTO "CampSourceDecision"(id,camp,run,attempted,area,outcome,actor,note) VALUES
      ('00000000-0000-0000-0000-000000000001','clay','r',now(),'denver','checked','mod@campfit.test','Still right'),
      ('00000000-0000-0000-0000-000000000002','moved','r',now(),'denver','corrected','mod@campfit.test','Fixed link'),
      ('00000000-0000-0000-0000-000000000003','arrived','r',now(),'boulder','hidden','other@campfit.test','Closed');`);
  const keys = async (scope?: string[]) =>
    (await recentResolutions(scope)).filter((r) => r.kind === 'source').map((r) => r.title).sort();

  // "Moved" was decided in Denver but is now in Boulder; "Arrived" the reverse.
  expect(await keys(['denver'])).toEqual(['Clay']);
  expect(await keys(['boulder'])).toEqual([]);
  expect(await keys(['denver', 'boulder'])).toEqual(['Arrived', 'Clay', 'Moved']);
  expect(await keys()).toEqual(['Arrived', 'Clay', 'Moved']);
  expect(await keys([])).toEqual([]);
});

it('shows genuine automatic skips as automatic and never as staff', async () => {
  await camps();
  const db = getTestPool();
  await db.query(`INSERT INTO "CrawlRun"(id,"triggeredBy",trigger,"totalCamps",status,"completedAt")
    VALUES ('run','test','MANUAL',1,'COMPLETED',now())`);
  await db.query(
    `INSERT INTO "CampChangeProposal"(id,"campId","crawlRunId","sourceUrl","proposedChanges","createdAt")
     VALUES ('same','clay','run',$1,'{"registrationStatus":{"new":"OPEN"}}',now()-interval '2 days')`,
    [URL],
  );
  // The real worker closes the proposal. Its note must carry the prefix.
  expect(await resolveRedundantReviews(20, false)).toMatchObject({ skipped: 1 });
  const closed = (await db.query('SELECT status,"reviewedBy","reviewedAt","reviewerNotes" FROM "CampChangeProposal" WHERE id=$1', ['same'])).rows[0];
  expect(closed).toMatchObject({ status: 'SKIPPED', reviewedBy: null });
  expect(closed.reviewedAt).toBeInstanceOf(Date);
  expect(closed.reviewerNotes.startsWith(AUTOMATIC_CHECK_NOTE)).toBe(true);

  await db.query(`
    INSERT INTO "CampChangeProposal"(id,"campId","sourceUrl",status,"reviewedAt","reviewedBy","reviewerNotes") VALUES
      ('retired','clay','${URL}','SKIPPED',now(),NULL,'[Automatic check] Closed as out of date. No fields applied.'),
      ('superseded','clay','${URL}','SKIPPED',now(),NULL,'[Superseded by newer crawl]'),
      ('spaced','clay','${URL}','SKIPPED',now(),NULL,' [Automatic check] not written by a worker'),
      ('blank','clay','${URL}','SKIPPED',now(),NULL,NULL),
      ('undated','clay','${URL}','SKIPPED',NULL,NULL,'[Automatic check] No time recorded'),
      ('rejected','clay','${URL}','REJECTED',now(),NULL,'[Automatic check] Not a skip'),
      ('staff','clay','${URL}','SKIPPED',now(),'mod@campfit.test','[Automatic check] typed by staff'),
      ('elsewhere','moved','https://moved.example/','SKIPPED',now(),NULL,'[Automatic check] Other area');`);

  const proposals = (await recentResolutions(['denver'])).filter((r) => r.kind === 'proposal');
  expect(proposals.map((r) => r.key).sort()).toEqual(['proposal:retired', 'proposal:same', 'proposal:staff']);
  for (const key of ['proposal:same', 'proposal:retired'])
    expect(proposals.find((r) => r.key === key)).toMatchObject({
      by: 'Automatic check',
      automatic: true,
      outcome: 'Closed',
      trail: { href: '/admin/changes/' + key.slice('proposal:'.length) },
    });
  expect(proposals.find((r) => r.key === 'proposal:staff')).toMatchObject({ by: 'mod@campfit.test', automatic: false });
  expect(proposals.every((r) => r.by !== 'Staff')).toBe(true);

  expect((await recentResolutions(['boulder'])).map((r) => r.key)).toEqual(['proposal:elsewhere']);
});
