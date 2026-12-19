/**
 * A new registration status read from a camp's website, waiting in review,
 * gets one more read a day later (DUE_SQL), and is applied when that read
 * agrees (lib/admin/registration-confirm.ts). Disagreement, a fresh review,
 * reviewer work or an unquoted suggestion all leave it for a person.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getPool as getProductionPool } from '@/lib/db';
import { DUE_SQL } from '@/lib/admin/crawl-queue';
import { confirmSeenRegistration, SITE_READER } from '@/lib/admin/registration-confirm';
import type { FieldDiff } from '@/lib/admin/types';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';

const url = 'https://camp.example/summer-2027';
let campId: string;

const diff = (next: string, overrides: Partial<FieldDiff> = {}): FieldDiff => ({
  old: 'OPEN', new: next, confidence: 0.9, excerpt: 'All sessions are full. Join the waitlist.', sourceUrl: url, mode: 'update', ...overrides,
});
const run = async (startedAgo = '0 hours') => (await getTestPool().query<{ id: string }>(
  `INSERT INTO "CrawlRun" (status, "startedAt") VALUES ('COMPLETED', now() - $1::interval) RETURNING id`, [startedAgo])).rows[0]!.id;
const review = async (runId: string, opts: { ago?: string; change?: FieldDiff; extra?: Record<string, FieldDiff>; notes?: string } = {}) =>
  (await getTestPool().query<{ id: string }>(
    `INSERT INTO "CampChangeProposal" ("campId", "crawlRunId", "sourceUrl", "proposedChanges", "overallConfidence", "extractionModel", "createdAt", "reviewerNotes")
     VALUES ($1, $2, $3, $4::jsonb, 0.9, 'test-model', now() - $5::interval, $6) RETURNING id`,
    [campId, runId, url, JSON.stringify({ registrationStatus: opts.change ?? diff('FULL'), ...opts.extra }), opts.ago ?? '2 days', opts.notes ?? null])).rows[0]!.id;
const camp = async () => (await getTestPool().query(`SELECT "registrationStatus" FROM "Camp" WHERE id=$1`, [campId])).rows[0];
const proposal = async (id: string) => (await getTestPool().query(`SELECT status, "appliedFields" FROM "CampChangeProposal" WHERE id=$1`, [id])).rows[0];
const due = async () => (await getTestPool().query(`SELECT ${DUE_SQL} AS due FROM "Camp" c WHERE c.id=$1`, [campId])).rows[0].due;

beforeAll(async () => {
  await assertTestDatabase();
});
beforeEach(async () => {
  const pool = getTestPool();
  await pool.query(`TRUNCATE "Camp" RESTART IDENTITY CASCADE`);
  await pool.query(`TRUNCATE "SurfaceClaimDefinition", "SurfaceVerificationPolicy", "SurfaceClaimGroup" RESTART IDENTITY CASCADE`);
  campId = (await pool.query<{ id: string }>(
    `INSERT INTO "Camp" (slug, name, "campType", category, "communitySlug", "websiteUrl", "registrationStatus", description, city, "directoryStatus")
     VALUES ($1, 'Lakeside Junior Chefs', 'SUMMER_DAY', 'COOKING', 'denver', $2, 'OPEN', 'Cooking camp', 'Denver', 'PUBLISHED') RETURNING id`,
    [`registration-confirm-${randomUUID().slice(0, 8)}`, url])).rows[0]!.id;
});
// Leave nothing behind: later files plan over every camp in the database.
afterEach(async () => {
  await getTestPool().query(`TRUNCATE "Camp", "CrawlRun", "ReviewBatchAcceptAudit" RESTART IDENTITY CASCADE`);
});
afterAll(async () => {
  await closeTestPool();
  await getProductionPool().end();
});

describe('confirmSeenRegistration', () => {
  it('applies a status a second read agrees with, credited to the camp website', async () => {
    const id = await review(await run('2 days'));
    expect(await confirmSeenRegistration(getTestPool(), { campId, runId: await run(), seen: 'FULL' })).toBe('FULL');
    expect(await camp()).toMatchObject({ registrationStatus: 'FULL' });
    expect(await proposal(id)).toMatchObject({ status: 'APPROVED' });
    const log = await getTestPool().query(`SELECT "changedBy", "newValue" FROM "CampChangeLog" WHERE "campId"=$1 AND "fieldName"='registrationStatus'`, [campId]);
    expect(log.rows).toEqual([{ changedBy: SITE_READER, newValue: '"FULL"' }]);
    const audit = await getTestPool().query(`SELECT "performedBy", criteria, "appliedCount" FROM "ReviewBatchAcceptAudit"`);
    expect(audit.rows).toEqual([{ performedBy: SITE_READER, criteria: 'registration-seen-twice-v1', appliedCount: 1 }]);
  });

  it('applies only that field and keeps the rest of the review open', async () => {
    const id = await review(await run('2 days'), { extra: { description: { ...diff('Cooking camp for ages 8 to 12'), old: 'Cooking camp' } } });
    expect(await confirmSeenRegistration(getTestPool(), { campId, runId: await run(), seen: 'FULL' })).toBe('FULL');
    expect(await proposal(id)).toMatchObject({ status: 'PENDING', appliedFields: ['registrationStatus'] });
  });

  it('accepts an unchanged page when the last full read saw the same status', async () => {
    await review(await run('2 days'));
    await getTestPool().query(`UPDATE "Camp" SET "registrationSeen"='FULL', "registrationSeenAt"=now()-interval '2 days' WHERE id=$1`, [campId]);
    expect(await confirmSeenRegistration(getTestPool(), { campId, runId: await run(), pageUnchanged: true })).toBe('FULL');
  });

  it('accepts a review this run made when the read before it saw the same status', async () => {
    const runId = await run();
    await review(runId, { ago: '0 hours' });
    await getTestPool().query(`UPDATE "Camp" SET "registrationSeen"='FULL', "registrationSeenAt"=now()-interval '3 days' WHERE id=$1`, [campId]);
    expect(await confirmSeenRegistration(getTestPool(), { campId, runId, seen: 'FULL' })).toBe('FULL');
  });

  it.each([
    ['the second read disagrees', { seen: 'OPEN' as const }, {}],
    ['the review is under twelve hours old', { seen: 'FULL' as const }, { ago: '2 hours' }],
    ['a reviewer has started on it', { seen: 'FULL' as const }, { notes: 'Calling the camp.' }],
    ['the suggestion quotes nothing', { seen: 'FULL' as const }, { change: diff('FULL', { excerpt: undefined }) }],
  ])('leaves it for a person when %s', async (_why, read, opts) => {
    const id = await review(await run('2 days'), opts);
    expect(await confirmSeenRegistration(getTestPool(), { campId, runId: await run(), ...read })).toBeNull();
    expect(await camp()).toMatchObject({ registrationStatus: 'OPEN' });
    expect(await proposal(id)).toMatchObject({ status: 'PENDING' });
  });

  it('does not treat this run’s own review as a second read', async () => {
    const runId = await run();
    await review(runId, { ago: '0 hours' });
    expect(await confirmSeenRegistration(getTestPool(), { campId, runId, seen: 'FULL' })).toBeNull();
  });
});

describe('the confirming read', () => {
  it('is due a day after the review, once', async () => {
    await review(await run('2 days'));
    await getTestPool().query(`UPDATE "Camp" SET "lastCrawlAttemptAt"=now()-interval '2 days' + interval '1 minute' WHERE id=$1`, [campId]);
    expect(await due()).toBe(true);
    // The confirming read happened and did not agree: the review waits for a person.
    await getTestPool().query(`UPDATE "Camp" SET "lastCrawlAttemptAt"=now()-interval '25 hours' WHERE id=$1`, [campId]);
    expect(await due()).toBe(false);
  });

  it('is not due for a review that suggests no new registration status', async () => {
    await review(await run('2 days'), { change: diff('OPEN') });
    await getTestPool().query(`UPDATE "Camp" SET "lastCrawlAttemptAt"=now()-interval '2 days' WHERE id=$1`, [campId]);
    expect(await due()).toBe(false);
  });
});
