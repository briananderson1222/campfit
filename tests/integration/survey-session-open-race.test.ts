/**
 * Opening a survey review session races the status writers that close a
 * proposal (automatic exact-match skip, automatic retirement, apply, newer
 * crawls). `getOrCreateSurveyReviewSessionForProposal` must decide on the
 * committed proposal under its row lock: never insert a PENDING session for a
 * proposal that closed while the opener waited, and never let a caller's
 * stale copy delete the current session and its journal.
 *
 * Each race uses separate connections and waits on `pg_stat_activity` until
 * the intended backend is actually blocked, so the lock order is real, not
 * timing luck.
 */
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { PoolClient } from 'pg';
import {
  buildReviewSessionEvents,
  defaultReviewSessionName,
  type ReviewQueueSessionState,
} from '@kontourai/survey/review-workbench';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { resolveRedundantReviews } from '@/lib/admin/review-resolution';
import { getProposal } from '@/lib/admin/review-repository';
import { getSurveyReviewEvents, replaceSurveyReviewEvents } from '@/lib/admin/survey-review-events';
import {
  getOrCreateSurveyReviewSessionForProposal,
  SurveyReviewProposalStatusChangedError,
  SurveyReviewSessionStaleError,
} from '@/lib/admin/survey-review-sessions';
import type { CampChangeProposal } from '@/lib/admin/types';

const URL = 'https://example.org/camp';
const STAFF = 'reviewer@campfit.test';

beforeAll(assertTestDatabase);
afterAll(closeTestPool);
afterEach(async () => {
  await getTestPool().query('TRUNCATE "Camp","CrawlRun" RESTART IDENTITY CASCADE');
});

/** A published listing with one crawl proposal created two days ago. The
 * default change is retirable once `decideCityLater` runs; pass an
 * exact-match change for the automatic skip path. */
async function seed(slug: string, changes?: Record<string, { old?: unknown; new: unknown }>) {
  const pool = getTestPool();
  const camp = await pool.query<{ id: string }>(
    `INSERT INTO "Camp" (slug,name,"campType",category,city,"websiteUrl","communitySlug","registrationStatus")
     VALUES ($1,'Pine Ridge','SUMMER_DAY','NATURE','Florissant',$2,'denver','OPEN') RETURNING id`,
    [slug, URL],
  );
  const campId = camp.rows[0]!.id;
  const run = await pool.query<{ id: string }>(
    `INSERT INTO "CrawlRun" ("triggeredBy",trigger,"totalCamps",status,"completedAt")
     VALUES ('test','MANUAL',1,'COMPLETED',now()) RETURNING id`,
  );
  const proposal = await pool.query<{ id: string }>(
    `INSERT INTO "CampChangeProposal" ("campId","crawlRunId","sourceUrl","proposedChanges","createdAt")
     VALUES ($1,$2,$3,$4::jsonb,now()-interval '2 days') RETURNING id`,
    [campId, run.rows[0]!.id, URL, JSON.stringify(changes ?? {
      city: { old: 'Florissant', new: 'Boulder' },
      registrationStatus: { old: 'CLOSED', new: 'OPEN' },
    })],
  );
  return { campId, id: proposal.rows[0]!.id };
}

/** Staff set the city after the proposal, so retirement may close it. */
async function decideCityLater(campId: string) {
  const pool = getTestPool();
  await pool.query(`UPDATE "Camp" SET city='Golden' WHERE id=$1`, [campId]);
  await pool.query(
    `INSERT INTO "CampChangeLog" ("campId","changedAt","changedBy","fieldName","oldValue","newValue")
     VALUES ($1,now()-interval '1 day',$2,'city','"Florissant"','"Golden"')`,
    [campId, STAFF],
  );
}

const sessions = async (proposalId: string) =>
  (await getTestPool().query<{ id: string; proposalStatus: string; binding: unknown }>(
    'SELECT id,"proposalStatus",binding FROM "SurveyReviewSession" WHERE "proposalId"=$1',
    [proposalId],
  )).rows;
const proposalStatus = async (id: string) =>
  (await getTestPool().query<{ status: string }>('SELECT status FROM "CampChangeProposal" WHERE id=$1', [id])).rows[0]!.status;

async function pidOf(client: PoolClient) {
  return (await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!.pid;
}

/** Wait until at least `count` backends in this database are waiting on a
 * heavyweight lock (optionally: blocked by `blocker`). Throws on timeout so
 * a lock that was never taken fails loudly instead of passing by timing. */
async function waitForLockWaiters(count: number, blocker?: number) {
  for (let i = 0; i < 400; i++) {
    const { rows } = await getTestPool().query<{ n: number }>(
      `SELECT count(*)::int AS n FROM pg_stat_activity
       WHERE datname=current_database() AND wait_event_type='Lock'
         AND ($1::int IS NULL OR $1::int = ANY(pg_blocking_pids(pid)))`,
      [blocker ?? null],
    );
    if (rows[0]!.n >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out waiting for ${count} blocked lock request(s)`);
}

async function withHolder<T>(fn: (holder: PoolClient, pid: number) => Promise<T>): Promise<T> {
  const holder = await getTestPool().connect();
  try {
    return await fn(holder, await pidOf(holder));
  } finally {
    await holder.query('ROLLBACK').catch(() => {});
    holder.release();
  }
}

async function journal(proposal: CampChangeProposal) {
  const session = await getOrCreateSurveyReviewSessionForProposal(proposal, { actorId: STAFF });
  const events = buildReviewSessionEvents({
    ...(session.snapshot as ReviewQueueSessionState),
    decisionsByItemName: { [session.snapshot.items[0]!.metadata.name]: 'accept-proposed' },
  });
  await replaceSurveyReviewEvents({ proposalId: proposal.id, reviewSessionId: session.id, events, actorEmail: STAFF });
  return { session, events };
}

it.each([
  ['an automatic exact-match skip', { registrationStatus: { new: 'OPEN' } }, false],
  ['an automatic retirement', undefined, true],
] as const)('refuses a stale opener after %s, writing nothing', async (_name, changes, decide) => {
  const { campId, id } = await seed('closed', changes);
  if (decide) await decideCityLater(campId);
  const stale = (await getProposal(id))!;
  expect(stale.status).toBe('PENDING');

  const result = await resolveRedundantReviews(5, false);
  expect(result.skipped + result.retired).toBe(1);
  expect(await proposalStatus(id)).toBe('SKIPPED');

  const opening = getOrCreateSurveyReviewSessionForProposal(stale, { actorId: STAFF });
  await expect(opening).rejects.toBeInstanceOf(SurveyReviewProposalStatusChangedError);
  await expect(opening).rejects.toMatchObject({ expectedStatus: 'PENDING', currentStatus: 'SKIPPED' });
  // Routes that already handle stale sessions keep handling this one.
  await expect(opening).rejects.toBeInstanceOf(SurveyReviewSessionStaleError);
  expect(await sessions(id)).toEqual([]);
  expect(await proposalStatus(id)).toBe('SKIPPED');
});

it('order A — the automatic check locks the proposal first: the opener waits, then refuses without a PENDING session', async () => {
  const { campId, id } = await seed('retire-first');
  await decideCityLater(campId);
  const stale = (await getProposal(id))!;

  await withHolder(async (holder, pid) => {
    // The retirement worker's lock order (review-resolution.ts).
    await holder.query('BEGIN');
    await holder.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`camp-claims:${campId}`]);
    await holder.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`camp-proposal:${campId}`]);
    await holder.query('SELECT id FROM "Camp" WHERE id=$1 FOR UPDATE', [campId]);
    await holder.query('SELECT id FROM "CampChangeProposal" WHERE id=$1 FOR UPDATE', [id]);

    const opening = getOrCreateSurveyReviewSessionForProposal(stale, { actorId: STAFF });
    const settled = opening.then(() => null, (error: unknown) => error);
    await waitForLockWaiters(1, pid);

    await holder.query(
      `UPDATE "CampChangeProposal" SET status='SKIPPED', "reviewedAt"=clock_timestamp(),
         "reviewerNotes"='[Automatic check] Closed as out of date.' WHERE id=$1`,
      [id],
    );
    await holder.query('COMMIT');

    const error = await settled;
    expect(error).toBeInstanceOf(SurveyReviewProposalStatusChangedError);
    expect(error).toMatchObject({ currentStatus: 'SKIPPED' });
  });

  expect(await sessions(id)).toEqual([]);
  expect(await proposalStatus(id)).toBe('SKIPPED');
});

it('order B — the opener holds the proposal lock first: the real retirement worker waits, then keeps the opened review', async () => {
  const { campId, id } = await seed('open-first');
  await decideCityLater(campId);
  const proposal = (await getProposal(id))!;

  await withHolder(async (holder, pid) => {
    // Pause the opener AFTER it has locked the proposal: an uncommitted row
    // with the same (proposalId, sessionName) makes its INSERT wait on the
    // unique index. The holder takes no proposal lock stronger than the FK's
    // key-share, which does not conflict with the opener's FOR SHARE.
    await holder.query('BEGIN');
    await holder.query(
      `INSERT INTO "SurveyReviewSession" ("proposalId","sessionName",snapshot,"snapshotHash","proposalStatus")
       VALUES ($1,$2,'{}'::jsonb,'placeholder','PENDING')`,
      [id, defaultReviewSessionName],
    );
    const opening = getOrCreateSurveyReviewSessionForProposal(proposal, { actorId: STAFF });
    await waitForLockWaiters(1, pid);

    // The worker still sees an unstarted candidate (the holder's row is
    // uncommitted), takes the camp locks and queues on the proposal row.
    const worker = resolveRedundantReviews(5, false);
    await waitForLockWaiters(2);

    await holder.query('ROLLBACK');
    const opened = await opening;
    expect(opened.proposalStatus).toBe('PENDING');
    // Rechecked under lock: the review is now open, so nothing is retired.
    expect(await worker).toMatchObject({ retirable: 1, retired: 0 });

    const rows = await sessions(id);
    expect(rows.map((row) => row.id)).toEqual([opened.id]);
    expect(rows[0]!.binding).not.toBeNull();
  });

  expect(await proposalStatus(id)).toBe('PENDING');
});

it('builds from the committed proposal when the opener waited behind an in-flight update', async () => {
  const { id } = await seed('updated', { city: { old: 'Florissant', new: 'Boulder' } });
  const stale = (await getProposal(id))!;

  const opened = await withHolder(async (holder, pid) => {
    await holder.query('BEGIN');
    await holder.query('SELECT id FROM "CampChangeProposal" WHERE id=$1 FOR UPDATE', [id]);
    const opening = getOrCreateSurveyReviewSessionForProposal(stale, { actorId: STAFF });
    await waitForLockWaiters(1, pid);
    await holder.query(
      `UPDATE "CampChangeProposal" SET "proposedChanges"="proposedChanges" || '{"description":{"old":"","new":"Fresh description."}}'::jsonb WHERE id=$1`,
      [id],
    );
    await holder.query('COMMIT');
    return opening;
  });

  expect(opened.snapshot.items.map((item) => item.spec.target).sort()).toEqual(['city', 'description']);
  // Fresh against the committed proposal: reopening reuses the same row.
  const reopened = await getOrCreateSurveyReviewSessionForProposal((await getProposal(id))!, { actorId: STAFF });
  expect(reopened.id).toBe(opened.id);
});

it('keeps decisions made before the rest of a crawl finishes, but still checks the evidence', async () => {
  const { id } = await seed('early-review', { city: { old: 'Florissant', new: 'Boulder' } });
  const db = getTestPool();
  const run = (await getProposal(id))!.crawlRunId;
  await db.query('UPDATE "CrawlRun" SET "completedAt"=NULL WHERE id=$1', [run]);
  const { session, events } = await journal((await getProposal(id))!);
  await db.query('UPDATE "CrawlRun" SET "completedAt"=now() WHERE id=$1', [run]);
  const finished = (await getProposal(id))!;
  expect(finished.crawlCompletedAt).toBeTruthy();
  const reopened = await getOrCreateSurveyReviewSessionForProposal(finished, { actorId: STAFF });
  expect(reopened.id).toBe(session.id);
  expect(await getSurveyReviewEvents({ proposalId: id, reviewSessionId: session.id })).toEqual(events);

  await db.query('UPDATE "CampChangeProposal" SET "sourceUrl"=$2 WHERE id=$1', [id, URL + '/different']);
  const changed = await getOrCreateSurveyReviewSessionForProposal((await getProposal(id))!, { actorId: STAFF });
  expect(changed.id).not.toBe(session.id);

  // This new round already had a completion time. Changing it is stale.
  await db.query(`UPDATE "CrawlRun" SET "completedAt"="completedAt" + interval '1 hour' WHERE id=$1`, [run]);
  const retimed = await getOrCreateSurveyReviewSessionForProposal((await getProposal(id))!, { actorId: STAFF });
  expect(retimed.id).not.toBe(changed.id);
});

it('a stale copy cannot replace the current session or delete its journal', async () => {
  const { id } = await seed('journal', { city: { old: 'Florissant', new: 'Boulder' } });
  const stale = (await getProposal(id))!;
  await getTestPool().query(
    `UPDATE "CampChangeProposal" SET "proposedChanges"="proposedChanges" || '{"description":{"old":"","new":"Fresh description."}}'::jsonb WHERE id=$1`,
    [id],
  );
  const { session, events } = await journal((await getProposal(id))!);

  const reopened = await getOrCreateSurveyReviewSessionForProposal(stale, { actorId: STAFF });
  expect(reopened.id).toBe(session.id);
  expect(await sessions(id)).toHaveLength(1);
  expect(await getSurveyReviewEvents({ proposalId: id, reviewSessionId: session.id })).toHaveLength(events.length);
});

it('concurrent openers with stale and current copies converge on one session', async () => {
  const { id } = await seed('pair', { city: { old: 'Florissant', new: 'Boulder' } });
  const stale = (await getProposal(id))!;
  await getTestPool().query(
    `UPDATE "CampChangeProposal" SET "proposedChanges"="proposedChanges" || '{"description":{"old":"","new":"Fresh description."}}'::jsonb WHERE id=$1`,
    [id],
  );
  const current = (await getProposal(id))!;

  const [a, b] = await Promise.all([
    getOrCreateSurveyReviewSessionForProposal(stale, { actorId: STAFF }),
    getOrCreateSurveyReviewSessionForProposal(current, { actorId: STAFF }),
  ]);
  expect(a.id).toBe(b.id);
  expect(a.snapshot.items.map((item) => item.spec.target).sort()).toEqual(['city', 'description']);
  expect(await sessions(id)).toHaveLength(1);
});

it('keeps the existing closed-proposal session binding: a matching non-pending status still opens read-only history', async () => {
  const { id } = await seed('approved', { city: { old: 'Florissant', new: 'Boulder' } });
  await getTestPool().query(`UPDATE "CampChangeProposal" SET status='APPROVED' WHERE id=$1`, [id]);
  const session = await getOrCreateSurveyReviewSessionForProposal((await getProposal(id))!, { actorId: STAFF });
  expect(session.proposalStatus).toBe('APPROVED');
  expect(await sessions(id)).toHaveLength(1);
});
