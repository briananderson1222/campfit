import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { getUncrawlableCamps } from '@/lib/admin/crawl-failure-repository';
import { summerYear } from '@/lib/types';
import { DUE_SQL } from '@/lib/admin/crawl-queue';
import { getDirectoryCamps } from '@/lib/camp-repository';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import {
  decideSource,
  sourceReview,
  sourceReviewIds,
  sourceHistory,
  sourceIssues,
  listingSummary,
} from '@/lib/admin/source-decisions';

beforeAll(assertTestDatabase);
afterAll(closeTestPool);
const staff = 'reviewer@example.test';
const scope = ['denver'];
const failures = [
  {
    campId: 'farm',
    url: 'https://farm.example/summer',
    error: 'traverse-recrawl:ambiguous-multi-item: page has 5 items and 0 name-matched private-text',
  },
];
beforeEach(async () => {
  const db = getTestPool();
  await db.query(`INSERT INTO "Camp" (id,slug,name,"websiteUrl","communitySlug","campType",category,"directoryStatus")
 VALUES ('farm','farm','Garden Club','https://farm.example/summer','denver','SUMMER_DAY','ARTS','PUBLISHED')`);
  await db.query(
    `INSERT INTO "CrawlRun" (id,"campIds",status,"errorLog") VALUES ('source-review',ARRAY['farm'],'FAILED',$1)`,
    [JSON.stringify(failures)],
  );
});
afterEach(async () => {
  await getTestPool().query('TRUNCATE "Camp","CrawlRun" CASCADE');
});
async function review() {
  const camp = await sourceReview('farm', scope);
  expect(camp?.finding.label).toBe('No name match');
  expect(JSON.stringify(camp)).not.toContain('private-text');
  return { id: 'farm', version: camp!.version, outcome: 'checked', confirmed: true };
}

it('shows the prior season on the matching failed read and drops it on a changed URL', async () => {
  const db = getTestPool();
  const year = summerYear(new Date());
  const entry = { ...failures[0], status: 'error', calendarWarning: `The page heading is for ${year - 1}. Check the provider’s ${year} schedule.` };
  await db.query(`UPDATE "CrawlRun" SET "campLog"=$1 WHERE id='source-review'`, [JSON.stringify([entry])]);
  const [row] = await sourceIssues(scope);
  expect(listingSummary(row).reason).toBe(`${year - 1} schedule`);
  expect((await sourceReview('farm', scope))?.finding.title).toContain(String(year));
  expect((await getUncrawlableCamps({ campId: 'farm' }))[0].priorHeading).toBe(String(year - 1));
  await db.query(`UPDATE "Camp" SET "websiteUrl"='https://farm.example/new' WHERE id='farm'`);
  expect((await sourceReview('farm', scope))?.finding.label).toBe('Link changed');
  expect((await getUncrawlableCamps({ campId: 'farm' }))[0].priorHeading).toBeNull();
});

it('scopes reviews, resolves once without attestation and reopens for a different failure', async () => {
  const db = getTestPool();
  const cmd = await review();
  expect(await sourceReviewIds(['boulder'])).not.toContain('farm');
  await expect(decideSource(cmd, staff, [])).rejects.toMatchObject({ status: 409 });
  await expect(decideSource({ ...cmd, confirmed: false }, staff)).rejects.toMatchObject({ status: 400 });
  const results = await Promise.allSettled([
    decideSource(cmd, staff, scope),
    decideSource(cmd, staff, scope),
  ]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(await sourceReviewIds()).not.toContain('farm');
  expect(await sourceHistory(['boulder'])).toEqual([]);
  expect(await sourceHistory(scope)).toMatchObject([{ actor: staff, outcome: 'checked' }]);
  expect(
    (await db.query('SELECT "lastCrawledAt","lastVerifiedAt" FROM "Camp" WHERE id=\'farm\'')).rows[0],
  ).toEqual({ lastCrawledAt: null, lastVerifiedAt: null });
  await db.query(
    `INSERT INTO "CrawlRun" (id,"campIds",status,"errorLog") VALUES ('another',ARRAY['farm'],'FAILED',$1)`,
    [JSON.stringify(failures)],
  );
  expect(await sourceReviewIds()).toContain('farm');
});

it('keeps a staff reminder beyond log expiry, unless superseded by success', async () => {
  const db = getTestPool();
  const cmd = { ...(await review()), outcome: 'later', note: 'Check the new program name.' };
  await expect(decideSource({ ...cmd, delay: 0 }, staff)).rejects.toMatchObject({ status: 400 });
  await decideSource({ ...cmd, delay: 14 }, staff);
  expect(await sourceReviewIds()).not.toContain('farm');
  await db.query(`UPDATE "CrawlRun" SET "startedAt"=now()-interval '60 days';
 UPDATE "CampSourceDecision" SET revisit=now()-interval '1 day', attempted=now()-interval '60 days'`);
  expect((await sourceReview('farm'))?.reminder).toEqual(cmd.note);
  await db.query(`UPDATE "Camp" SET "lastCrawledAt"=now() WHERE id='farm'`);
  expect(await sourceReviewIds()).not.toContain('farm');
});

it('rejects changed session data and pending proposals before writing', async () => {
  const db = getTestPool();
  const cmd = await review();
  await db.query(
    `INSERT INTO "CampSchedule" ("campId",label,"startDate","endDate") VALUES ('farm','New','2027-07-05','2027-07-09')`,
  );
  await expect(decideSource(cmd, staff)).rejects.toMatchObject({ status: 409 });
  const edited = await review();
  await db.query(`INSERT INTO "CampChangeProposal" ("campId","sourceUrl","proposedChanges","overallConfidence")
 VALUES ('farm','https://farm.example','{}',0.8)`);
  await expect(decideSource(edited, staff)).rejects.toMatchObject({ status: 409 });
  expect(await sourceHistory()).toEqual([]);
});

it('requires positive evidence before moving a listing to drafts', async () => {
  const cmd = { ...(await review()), outcome: 'hidden' };
  await expect(decideSource({ ...cmd, note: ' ' }, staff)).rejects.toMatchObject({ status: 400 });
  await expect(decideSource({ ...cmd, note: 'Missing', confirmed: false }, staff)).rejects.toMatchObject({
    status: 400,
  });
  await decideSource({ ...cmd, note: 'Program retired in provider announcement.' }, staff);
  expect(
    (await getTestPool().query(`SELECT "directoryStatus" FROM "Camp" WHERE id='farm'`)).rows[0]
      .directoryStatus,
  ).toBe('DRAFT');
  expect(await sourceHistory()).toMatchObject([{ outcome: 'hidden', actor: staff }]);
});

it('validates corrections and records them with the real moderator', async () => {
  const cmd = {
    ...(await review()),
    outcome: 'corrected',
    name: 'Garden Art',
    websiteUrl: 'https://farm.example/new',
  };
  await expect(decideSource({ ...cmd, websiteUrl: 'javascript:void(0)' }, staff)).rejects.toMatchObject({
    status: 400,
  });
  await decideSource(cmd, staff, scope);
  expect((await getTestPool().query(`SELECT name,"websiteUrl" FROM "Camp" WHERE id='farm'`)).rows[0]).toEqual(
    { name: cmd.name, websiteUrl: cmd.websiteUrl },
  );
  expect(await sourceReviewIds()).not.toContain('farm');
  expect(await sourceHistory()).toMatchObject([{ outcome: 'corrected', actor: staff }]);
});

it('saves the provider heading, keeps the listing name and makes the listing due again', async () => {
  const db = getTestPool();
  await db.query(`UPDATE "Camp" SET "lastCrawlAttemptAt"=now()-interval '1 hour' WHERE id='farm'`);
  const cmd = { ...(await review()), outcome: 'corrected', name: 'Garden Club', websiteUrl: 'https://farm.example/summer' };
  await expect(decideSource(cmd, staff, scope)).rejects.toMatchObject({ status: 400 });
  await expect(decideSource({ ...cmd, heading: 'x'.repeat(121) }, staff, scope)).rejects.toMatchObject({ status: 400 });
  await decideSource({ ...cmd, heading: ' Summer on the Farm ' }, staff, scope);
  expect((await db.query(`SELECT name,"programHeading" FROM "Camp" WHERE id='farm'`)).rows[0]).toEqual({
    name: 'Garden Club', programHeading: 'Summer on the Farm',
  });
  expect((await sourceHistory())[0]).toMatchObject({ outcome: 'corrected', note: 'Updated page heading.' });
  // The heading is the correction. The next scheduled run reads the page again.
  expect((await db.query(`SELECT (${DUE_SQL}) AS due FROM "Camp" c WHERE c.id='farm'`)).rows[0].due).toBe(true);
  expect(JSON.stringify(await getDirectoryCamps('denver'))).not.toContain('Summer on the Farm');
});

it('keeps technical failures, drafts and protected reviews out of the decision queue', async () => {
  const db = getTestPool();
  const cmd = await review();
  for (const error of ['timeout: too slow', 'review-preserved: retained', 'robots-denied: blocked']) {
    await db.query(`UPDATE "CrawlRun" SET "errorLog"=$1 WHERE id='source-review'`, [
      JSON.stringify([{ ...failures[0], error }]),
    ]);
    expect(await sourceReview('farm')).toBeNull();
  }
  await db.query(`UPDATE "CrawlRun" SET "errorLog"=$1 WHERE id='source-review'`, [
    JSON.stringify([{ ...failures[0], error: 'http-error: HTTP 404' }]),
  ]);
  expect((await sourceReview('farm'))?.canRetry).toBe(false);
  await expect(decideSource(cmd, staff)).rejects.toMatchObject({ status: 409 });
  await db.query(`UPDATE "Camp" SET "directoryStatus"='DRAFT' WHERE id='farm'`);
  expect(await sourceReview('farm')).toBeNull();
});

it('projects a safe compact queue with the same reason and scope as the individual review', async () => {
  expect(await sourceIssues(['boulder'])).toEqual([]);
  const [row] = await sourceIssues(scope);
  const summary = listingSummary(row);
  expect(summary.name).toBe('Garden Club');
  expect(summary.reason).toBe((await sourceReview('farm', scope))?.finding.label);
  expect(JSON.stringify(summary)).not.toMatch(/private-text|farm.example|note|revision/);
});


it('keeps both venue links on a blocked comparison and removes them if the provider changes', async () => {
  const db = getTestPool();
  const url = 'https://curiousjane.fun/colorado/';
  await db.query(`UPDATE "Camp" SET slug='curious-jane', name='Curious Jane', "websiteUrl"=$1 WHERE id='farm'`, [url]);
  await db.query(`INSERT INTO "CampSchedule" ("campId",label,"startDate","endDate")
    VALUES ('farm','Arise Church','2027-07-06','2027-07-09')`);
  const error = 'traverse-recrawl:program-mismatch: sessions 11/1/0/0';
  await db.query(`UPDATE "CrawlRun" SET "errorLog"=$1 WHERE id='source-review'`, [
    JSON.stringify([{ ...failures[0], url, error }]),
  ]);
  const camp = await sourceReview('farm', scope);
  expect(camp?.canCheckDates).toBe(false);
  expect(camp?.scheduleLinks.map((link) => link.label)).toEqual(
    summerYear(new Date()) === 2027 ? ['Montessori School of Denver', 'Arise Church'] : [],
  );
  await db.query(`UPDATE "Camp" SET "websiteUrl"='https://farm.example/new' WHERE id='farm'`);
  expect((await sourceReview('farm', scope))?.scheduleLinks).toEqual([]);
});
