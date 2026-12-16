import { createHash } from 'node:crypto';
import {
  buildSnapshotSourceRef,
  createInMemorySnapshotStore,
  type Snapshot,
} from '@kontourai/traverse/fetch';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { recoverProgramFacts } from '@/lib/admin/program-recovery';
import { coverageSummary, refreshPlan } from '@/lib/admin/refresh-plan';
import { captureProgramFacts } from '@/lib/ingestion/date-discovery';
import { programDigest, programMatch, programRules, type ProgramRule } from '@/lib/ingestion/program-facts';
import { parseRefreshSlugs } from '@/lib/admin/refresh-slugs';

vi.mock('@/lib/ingestion/date-discovery', () => ({ captureProgramFacts: vi.fn() }));
vi.mock('@/lib/ingestion/traverse-snapshot-store', () => ({
  createCampfitSnapshotStore: () => createInMemorySnapshotStore(),
}));
const html = '<h1>Summer 2027</h1>Ages 5–9. Register through the portal.';
const page = 'https://example.org/camp';
const selection = { slugs: ['test-program'] };
const rule: ProgramRule = {
  slug: selection.slugs[0],
  subject: JSON.stringify(['denver', selection.slugs[0], 'Test', 'Denver', 'SUMMER_DAY']),
  page,
  digest: programDigest(html),
  scope: 'ages',
  rows: [['Kids', 5, 9, '-', '-']],
  expires: Date.now() + 86400000,
  replacedRegistration: true,
};
beforeAll(async () => {
  await assertTestDatabase();
  (programRules as ProgramRule[]).push(rule);
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.org');
});
afterAll(async () => {
  (programRules as ProgramRule[]).pop();
  vi.unstubAllEnvs();
  await closeTestPool();
});
afterEach(async () => {
  await getTestPool().query('TRUNCATE "Camp","CrawlRun" CASCADE');
});
function fixture(body = html, race = '', persist = true) {
  vi.mocked(captureProgramFacts).mockImplementation(async (sourceId, url, store) => {
    if (race) await getTestPool().query(race);
    const snapshot: Snapshot = {
      sourceId,
      url,
      body,
      bodyHash: createHash('sha256').update(body).digest('hex'),
      fetchedAt: new Date().toISOString(),
      status: 200,
      contentType: 'html',
    };
    if (persist) await store.put(snapshot);
    return {
      ref: buildSnapshotSourceRef(snapshot),
      final: url,
      at: snapshot.fetchedAt,
      hash: snapshot.bodyHash,
    };
  });
}
const proposal = `INSERT INTO "CampChangeProposal" ("campId","sourceUrl","crawlRunId","createdAt","proposedChanges")
 VALUES ('listing','https://example.org/old','old',now()-interval '35 days','{"registrationStatus":{"new":"OPEN"}}')`;
beforeEach(async () => {
  fixture();
  await getTestPool().query(`
    INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category,"websiteUrl","lastCrawlAttemptAt","lastExtractedContentDigest")
      VALUES ('listing','test-program','Test','denver','SUMMER_DAY','NATURE','https://example.org/camp',now()-interval '1 hour','old');
    INSERT INTO "CampAgeGroup"("campId",label,"minAge","maxAge") VALUES('listing','Kids',5,9);
    INSERT INTO "CrawlRun"(id,"startedAt","completedAt",status,"errorLog") VALUES
      ('old',now()-interval '36 days',now()-interval '36 days','COMPLETED','[]'),
      ('recent',now()-interval '2 hours',now(),'FAILED','[{"campId":"listing","url":"https://example.org/camp","error":"traverse-recrawl:ambiguous-multi-item"}]');
    ${proposal};
    INSERT INTO "CampChangeLog"("campId","changedAt","changedBy","fieldName","oldValue","newValue")
      VALUES ('listing',now()-interval '5 days','staff','websiteUrl','"https://example.org/old"','"https://example.org/camp"');`);
});

it('previews without writing and retires only a replaced, unstarted registration suggestion', async () => {
  expect(await recoverProgramFacts(selection, true)).toMatchObject({
    ages: 1,
    obsolete: 1,
    recorded: 0,
    skipped: 0,
  });
  expect(coverageSummary(await refreshPlan())).toMatchObject({ pending: 1, failed: 1 });
  expect(await recoverProgramFacts(selection, false)).toMatchObject({ recorded: 1, skipped: 1 });
  expect(coverageSummary(await refreshPlan())).toMatchObject({ pending: 0, limited: 1, failed: 0 });
  const {
    rows: [row],
  } = await getTestPool().query(`SELECT p.status,p."reviewedBy",c."lastVerifiedAt",c."registrationStatus",
 c."lastExtractedContentDigest",r."campLog"->0->>'factRef' AS proof FROM "Camp" c JOIN "CampChangeProposal" p ON p."campId"=c.id
 CROSS JOIN "CrawlRun" r WHERE r."triggeredBy"='program-facts'`);
  expect(row).toMatchObject({
    status: 'SKIPPED',
    reviewedBy: null,
    lastVerifiedAt: null,
    registrationStatus: 'UNKNOWN',
    lastExtractedContentDigest: null,
    proof: expect.stringContaining('facts-listing'),
  });
  await expect(recoverProgramFacts(selection, false)).rejects.toThrow('selection changed');
});

it.each([
  'UPDATE "CampChangeProposal" SET "reviewerNotes"=\'in progress\'',
  'UPDATE "CampAgeGroup" SET "minAge"=6',
  'UPDATE "Camp" SET name=\'different\'',
  'DELETE FROM "CampChangeLog"',
  proposal,
  'UPDATE "CampChangeProposal" SET "proposedChanges"=\'{"registrationOpenDate":{"new":"2099-02-05"}}\'',
  'UPDATE "CampChangeProposal" SET "proposedChanges"=\'{"pricing":{"new":[]}}\'',
])('preserves the previous failure and all reviews after a concurrent edit %s', async (sql) => {
  fixture(html, sql);
  expect(await recoverProgramFacts(selection, false)).toMatchObject({ changed: 1, recorded: 0, skipped: 0 });
  expect(coverageSummary(await refreshPlan())).toMatchObject({ failed: 1, pending: 1 });
});

it('limits scheduled recovery to failed targets with unchanged, reopenable captures', async () => {
  await getTestPool().query('DELETE FROM "CampChangeProposal"');
  expect(await recoverProgramFacts({ dailyIds: ['unrelated'] }, false)).toMatchObject({ eligible: 0 });
  fixture(html, '', false);
  expect(await recoverProgramFacts(selection, false)).toMatchObject({ unreadable: 1, recorded: 0 });
  fixture(html + ' Canceled');
  expect(await recoverProgramFacts(selection, false)).toMatchObject({ changed: 1, recorded: 0 });
  fixture();
  expect(await recoverProgramFacts({ dailyIds: ['listing'] }, false)).toMatchObject({
    recorded: 1,
    skipped: 0,
  });
});
it('requires the public opening and exact program, time and season', () => {
  const now = Date.parse('2026-12-16');
  const opening = programRules.find((r) => r.slug === 'friend-assembly-studio')!;
  const row = {
    name: 'Friend Assembly Studio',
    slug: opening.slug,
    area: 'denver',
    city: 'Denver',
    type: 'SUMMER_DAY',
    page: opening.page,
    ages: [],
    opens: '2027-01-08',
    time: '9:00 AM',
    status: 'COMING_SOON',
  };
  expect(programMatch(row, opening.digest, now)).toBe(opening);
  expect(programMatch({ ...row, time: null }, opening.digest, now)).toBeUndefined();
  expect(programMatch({ ...row, city: 'Boulder' }, opening.digest, now)).toBeUndefined();
  expect(programMatch(row, opening.digest, opening.expires)).toBeUndefined();
  expect(() => parseRefreshSlugs('', 'check-facts', 5)).toThrow();
});
