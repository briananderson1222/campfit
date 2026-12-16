import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { resolveRedundantReviews } from '@/lib/admin/review-resolution';
import { getProposal } from '@/lib/admin/review-repository';
import { getOrCreateSurveyReviewSessionForProposal } from '@/lib/admin/survey-review-sessions';

const URL = 'https://example.org/camp';
const STAFF = 'reviewer@campfit.test';

beforeAll(assertTestDatabase);
afterAll(closeTestPool);
afterEach(async () => {
  await getTestPool().query('TRUNCATE "Camp","CrawlRun" RESTART IDENTITY CASCADE');
});

type Seed = {
  changes?: Record<string, { old?: unknown; new: unknown }>;
  /** Interval before now, e.g. '2 days'. */
  created?: string;
  crawled?: boolean;
};

/** A published listing with one crawl proposal. City is Florissant and the
 * registration status is OPEN until a test changes them. */
async function seed(slug: string, opts: Seed = {}) {
  const pool = getTestPool();
  const camp = await pool.query<{ id: string }>(
    `INSERT INTO "Camp" (slug,name,"campType",category,city,"websiteUrl","communitySlug","registrationStatus")
     VALUES ($1,'Pine Ridge','SUMMER_DAY','NATURE','Florissant',$2,'denver','OPEN') RETURNING id`,
    [slug, URL],
  );
  const campId = camp.rows[0]!.id;
  const run = opts.crawled === false ? null : (await pool.query<{ id: string }>(
    `INSERT INTO "CrawlRun" ("triggeredBy",trigger,"totalCamps",status,"completedAt")
     VALUES ('test','MANUAL',1,'COMPLETED',now()) RETURNING id`,
  )).rows[0]!.id;
  const changes = opts.changes ?? {
    city: { old: 'Florissant', new: 'Boulder' },
    registrationStatus: { old: 'CLOSED', new: 'OPEN' },
  };
  const proposal = await pool.query<{ id: string }>(
    `INSERT INTO "CampChangeProposal" ("campId","crawlRunId","sourceUrl","proposedChanges","createdAt")
     VALUES ($1,$2,$3,$4::jsonb,now()-$5::interval) RETURNING id`,
    [campId, run, URL, JSON.stringify(changes), opts.created ?? '2 days'],
  );
  return { campId, id: proposal.rows[0]!.id };
}

/** A logged edit, as an admin edit records it, `ago` before now. */
async function edit(campId: string, field: string, value: unknown, ago = '1 day', by = STAFF, apply = true) {
  const pool = getTestPool();
  if (apply) await pool.query(`UPDATE "Camp" SET "${field}"=$2 WHERE id=$1`, [campId, value]);
  await pool.query(
    `INSERT INTO "CampChangeLog" ("campId","changedAt","changedBy","fieldName","oldValue","newValue")
     VALUES ($1,now()-$2::interval,$3,$4,'"before"',$5)`,
    [campId, ago, by, field, value === null ? null : JSON.stringify(value)],
  );
}

const status = async (id: string) =>
  (await getTestPool().query('SELECT status,"reviewedBy","appliedFields","reviewerNotes" FROM "CampChangeProposal" WHERE id=$1', [id])).rows[0];
const logCount = async () => Number((await getTestPool().query('SELECT count(*) FROM "CampChangeLog"')).rows[0].count);

it('retires a proposal whose differing field was decided later by staff, in dry runs only counting it', async () => {
  const { campId, id } = await seed('eligible');
  await edit(campId, 'city', 'Golden');
  const exact = await seed('exact', { changes: { registrationStatus: { new: 'OPEN' } } });
  const logs = await logCount();

  expect(await resolveRedundantReviews(20, true)).toEqual({ dry: true, eligible: 1, skipped: 0, retirable: 1, retired: 0 });
  expect((await status(id)).status).toBe('PENDING');
  expect((await status(exact.id)).status).toBe('PENDING');

  expect(await resolveRedundantReviews(20, false)).toEqual({ dry: false, eligible: 1, skipped: 1, retirable: 1, retired: 1 });
  const retired = await status(id);
  expect(retired).toMatchObject({ status: 'SKIPPED', reviewedBy: null, appliedFields: [] });
  expect(retired.reviewerNotes).toBe(
    '[Automatic check] Closed as out of date. Every proposed field was already on the listing or was decided ' +
      'later by staff. Already on the listing: registrationStatus. Decided later by staff: city. No fields applied.',
  );
  // The exact-match path is unchanged.
  expect((await status(exact.id)).reviewerNotes).toBe(
    '[Automatic check] All proposed values already matched the listing. No fields applied.',
  );
  // Nothing applied or logged; the staff value stays.
  expect(await logCount()).toBe(logs);
  expect((await getTestPool().query('SELECT city FROM "Camp" WHERE id=$1', [campId])).rows[0].city).toBe('Golden');
  expect(await resolveRedundantReviews(20, false)).toMatchObject({ eligible: 0, retirable: 0, retired: 0 });
});

it('retires when every field was decided later, including a staff decision that kept the old value', async () => {
  const { campId, id } = await seed('all-decided');
  await edit(campId, 'city', 'Golden', '30 hours');
  await edit(campId, 'city', 'Florissant', '20 hours');
  await edit(campId, 'registrationStatus', 'CLOSED', '10 hours');
  expect(await resolveRedundantReviews(5, false)).toMatchObject({ retirable: 1, retired: 1 });
  expect((await status(id)).reviewerNotes).toContain('Already on the listing: none. Decided later by staff: city, registrationStatus.');
});

it('shares the batch limit with exact matches, which go first', async () => {
  const exact = await seed('exact', { changes: { registrationStatus: { new: 'OPEN' } } });
  const later = await seed('later');
  await edit(later.campId, 'city', 'Golden');
  expect(await resolveRedundantReviews(1, false)).toEqual({ dry: false, eligible: 1, skipped: 1, retirable: 0, retired: 0 });
  expect((await status(exact.id)).status).toBe('SKIPPED');
  expect((await status(later.id)).status).toBe('PENDING');
  expect(await resolveRedundantReviews(1, false)).toMatchObject({ eligible: 0, retirable: 1, retired: 1 });
});

it('keeps every proposal that is not demonstrably obsolete', async () => {
  const pool = getTestPool();
  const kept: Record<string, string> = {};
  const add = async (name: string, opts?: Seed) => {
    const row = await seed(name, opts);
    kept[name] = row.id;
    return row;
  };

  // A field nobody decided.
  await add('open');
  // Decided by automation, an unattributed actor or a bare role name.
  for (const by of ['admin-assistant', 'crawler-domain-match', 'admin', 'staff']) {
    const { campId } = await add(`actor-${by}`);
    await edit(campId, 'city', 'Golden', '1 day', by);
  }
  // A staff decision, plus a later edit to a field the proposal does not contain.
  let row = await add('unrelated');
  await edit(row.campId, 'city', 'Golden');
  await edit(row.campId, 'description', 'Edited', '12 hours');
  // Identity edits never supersede and always block.
  row = await add('identity', { changes: { name: { new: 'Pine Ridge Day' }, registrationStatus: { new: 'OPEN' } } });
  await edit(row.campId, 'name', 'Pine Ridge Camps');
  row = await add('identity-other');
  await edit(row.campId, 'city', 'Golden');
  await edit(row.campId, 'organizationName', 'Pine Ridge Inc', '12 hours');
  // The decision no longer holds: the value changed again without a log.
  row = await add('reverted');
  await edit(row.campId, 'city', 'Golden');
  await pool.query(`UPDATE "Camp" SET city='Aurora' WHERE id=$1`, [row.campId]);
  // Logged, but not applied to the listing.
  row = await add('unapplied');
  await edit(row.campId, 'city', 'Golden', '1 day', STAFF, false);
  // Decided before the proposal, not after it.
  row = await add('earlier');
  await edit(row.campId, 'city', 'Golden', '3 days');
  // Decided later, but within the millisecond the proposal was created.
  row = await add('tie');
  await pool.query(`UPDATE "Camp" SET city='Golden' WHERE id=$1`, [row.campId]);
  await pool.query(
    `UPDATE "CampChangeProposal" SET "createdAt"=date_trunc('milliseconds',"createdAt")+interval '100 microseconds' WHERE id=$1`,
    [row.id],
  );
  await pool.query(
    `INSERT INTO "CampChangeLog" ("campId","changedAt","changedBy","fieldName","newValue")
     SELECT "campId","createdAt"+interval '500 microseconds',$2,'city','"Golden"' FROM "CampChangeProposal" WHERE id=$1`,
    [row.id, STAFF],
  );
  // A conflicting second edit at the field's latest time.
  row = await add('ambiguous');
  await edit(row.campId, 'city', 'Golden');
  await pool.query(
    `INSERT INTO "CampChangeLog" ("campId","changedAt","changedBy","fieldName","newValue")
     SELECT "campId","changedAt",$2,'city','"Aurora"' FROM "CampChangeLog" WHERE "campId"=$1`,
    [row.campId, STAFF],
  );
  // A future-dated edit.
  row = await add('future');
  await pool.query(`UPDATE "Camp" SET city='Golden' WHERE id=$1`, [row.campId]);
  await pool.query(
    `INSERT INTO "CampChangeLog" ("campId","changedAt","changedBy","fieldName","newValue")
     VALUES ($1,now()+interval '1 day',$2,'city','"Golden"')`,
    [row.campId, STAFF],
  );
  // Too recent: age matters only as an extra hold, never as a reason.
  row = await add('recent', { created: '30 minutes' });
  await edit(row.campId, 'city', 'Golden', '10 minutes');
  // Unsupported field types, even when staff edited them.
  row = await add('relation', { changes: { city: { new: 'Boulder' }, schedules: { old: [], new: [] } } });
  await edit(row.campId, 'city', 'Golden');
  await pool.query(
    `INSERT INTO "CampChangeLog" ("campId","changedAt","changedBy","fieldName","newValue") VALUES ($1,now()-interval '1 day',$2,'schedules','[]')`,
    [row.campId, STAFF],
  );
  row = await add('null-value', { changes: { city: { new: 'Boulder' }, zip: { new: null } } });
  await edit(row.campId, 'city', 'Golden');
  await edit(row.campId, 'zip', null);
  row = await add('unknown-field', { changes: { city: { new: 'Boulder' }, notes: { new: 'x' } } });
  await edit(row.campId, 'city', 'Golden');
  // Drafts, a changed source, a manual suggestion and a second pending proposal.
  row = await add('draft');
  await edit(row.campId, 'city', 'Golden');
  await pool.query(`UPDATE "Camp" SET "directoryStatus"='DRAFT' WHERE id=$1`, [row.campId]);
  row = await add('source');
  await edit(row.campId, 'city', 'Golden');
  await pool.query(`UPDATE "CampChangeProposal" SET "sourceUrl"='https://example.org/old' WHERE id=$1`, [row.id]);
  row = await add('manual', { crawled: false });
  await edit(row.campId, 'city', 'Golden');
  row = await add('two-pending');
  await edit(row.campId, 'city', 'Golden');
  await pool.query(
    `INSERT INTO "CampChangeProposal" ("campId","sourceUrl","proposedChanges") VALUES ($1,$2,'{"zip":{"new":"80202"}}')`,
    [row.campId, URL],
  );
  // Review work: saved notes, feedback, a partial apply, an opened review.
  for (const [name, update] of [
    ['saved', `"reviewerNotes"='Checking with the provider'`],
    ['feedback', `"feedbackTags"=ARRAY['review']`],
    ['partial', `"appliedFields"=ARRAY['registrationStatus']`],
  ]) {
    row = await add(name);
    await edit(row.campId, 'city', 'Golden');
    await pool.query(`UPDATE "CampChangeProposal" SET ${update} WHERE id=$1`, [row.id]);
  }
  row = await add('opened');
  await edit(row.campId, 'city', 'Golden');
  await getOrCreateSurveyReviewSessionForProposal((await getProposal(row.id))!, { actorId: STAFF });

  const before = (await pool.query('SELECT id,status,"reviewerNotes","reviewedAt" FROM "CampChangeProposal" ORDER BY id')).rows;
  expect(await resolveRedundantReviews(30, true)).toMatchObject({ eligible: 0, retirable: 0 });
  expect(await resolveRedundantReviews(30, false)).toMatchObject({ eligible: 0, skipped: 0, retirable: 0, retired: 0 });
  expect((await pool.query('SELECT id,status,"reviewerNotes","reviewedAt" FROM "CampChangeProposal" ORDER BY id')).rows).toEqual(before);
  for (const id of Object.values(kept)) expect((await getProposal(id))!.status).toBe('PENDING');
});

/** Hold the camp's claims lock, let the worker queue behind it, change
 * something, then release. The worker must decide on what committed. */
async function raceWorker(campId: string, change: string, params: unknown[]) {
  const pool = getTestPool();
  const holder = await pool.connect();
  try {
    await holder.query('BEGIN');
    await holder.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`camp-claims:${campId}`]);
    const worker = resolveRedundantReviews(5, false);
    for (let i = 0; i < 200; i++) {
      const waiting = await pool.query(`SELECT FROM pg_locks WHERE locktype='advisory' AND NOT granted`);
      if (waiting.rowCount) break;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    await holder.query(change, params);
    await holder.query('COMMIT');
    return await worker;
  } catch (err) {
    await holder.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    holder.release();
  }
}

it.each([
  ['review notes saved', `UPDATE "CampChangeProposal" SET "reviewerNotes"='Saved' WHERE "campId"=$1`],
  ['a second pending proposal', `INSERT INTO "CampChangeProposal" ("campId","sourceUrl","proposedChanges") VALUES ($1,'${URL}','{"zip":{"new":"80202"}}')`],
  ['an automated edit', `INSERT INTO "CampChangeLog" ("campId","changedBy","fieldName","newValue") VALUES ($1,'admin-assistant','description','"x"')`],
  ['the decided value replaced', `UPDATE "Camp" SET city='Aurora' WHERE id=$1`],
  ['the source moved', `UPDATE "Camp" SET "websiteUrl"='https://example.org/new' WHERE id=$1`],
])('rechecks under lock and keeps the proposal after %s', async (_name, change) => {
  const { campId, id } = await seed('raced');
  await edit(campId, 'city', 'Golden');
  expect(await raceWorker(campId, change, [campId])).toMatchObject({ retirable: 1, retired: 0 });
  expect((await status(id)).status).toBe('PENDING');
});

it('retires once when two workers race for the same proposal', async () => {
  const { campId, id } = await seed('twice');
  await edit(campId, 'city', 'Golden');
  const results = await Promise.all([resolveRedundantReviews(5, false), resolveRedundantReviews(5, false)]);
  expect(results.reduce((sum, r) => sum + r.retired, 0)).toBe(1);
  expect((await status(id)).status).toBe('SKIPPED');
});
