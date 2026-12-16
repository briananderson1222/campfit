import type { PoolClient } from 'pg';
import { createInMemorySnapshotStore, parseSnapshotSourceRef } from '@kontourai/traverse/fetch';
import { getPool } from '@/lib/db';
import { PUBLIC_CAMP_SQL } from '@/lib/public-camp';
import { captureProgramFacts } from '@/lib/ingestion/date-discovery';
import { getReviewSnapshot } from '@/lib/ingestion/review-snapshot';
import { createCampfitSnapshotStore } from '@/lib/ingestion/traverse-snapshot-store';
import { ageCheck, openingCheck, factLabel } from '@/lib/ingestion/program-headings';
import { programRules, programMatch, programDigest, type ProgramFacts } from '@/lib/ingestion/program-facts';
import { classifyError } from './crawl-error-kind';
import { OPEN_CRAWL_ISSUE_SQL, RECENT_CRAWL_ISSUES_SQL, SOURCE_CHANGED_SQL } from './crawl-queue';
import { UNSTARTED_REVIEW_SQL } from './review-resolution';
import { lockCampClaims } from './unreviewed-change';
import { exactDateSelection } from './refresh-slugs';
import type { CrawlCampLogEntry } from './types';

type Candidate = ProgramFacts & {
  id: string;
  version: string;
  issue: string;
  error: string;
  proposal: string | null;
  reviewVersion: string | null;
};

async function candidates(db: Pick<PoolClient, 'query'>, slugs: string[], ids?: string[]) {
  const { rows } = await db.query<Candidate>(
    `
    SELECT c.id,c.xmin::text AS version,c.name,c.slug,c.city,c."communitySlug" AS area,
      c."campType" AS type,c."websiteUrl" AS page,c."registrationStatus" AS status,
      c."registrationOpenTime" AS time,c."registrationOpenDate"::text AS opens,
      issue.run_id AS issue,issue.error,p.id AS proposal,p.xmin::text AS "reviewVersion",
      coalesce((SELECT json_agg(json_build_array(a.label,a."minAge",a."maxAge",a."minGrade",a."maxGrade") ORDER BY a.id)
        FROM "CampAgeGroup" a WHERE a."campId"=c.id),'[]') AS ages
    FROM "Camp" c JOIN (${RECENT_CRAWL_ISSUES_SQL}) issue ON ${OPEN_CRAWL_ISSUE_SQL}
    LEFT JOIN "CampChangeProposal" p ON p."campId"=c.id AND p.status='PENDING'
    WHERE c.slug=ANY($1) AND ($2::text[] IS NULL OR c.id=ANY($2)) AND ${PUBLIC_CAMP_SQL}
      AND issue.url=c."websiteUrl" AND NOT ${SOURCE_CHANGED_SQL}
      AND EXISTS (SELECT FROM "CrawlRun" r WHERE r.id=issue.run_id AND r."completedAt">=c."lastCrawlAttemptAt")
      AND NOT EXISTS (SELECT FROM "Provider" owner WHERE owner.id=c."providerId" AND owner."requiresRender")
      AND NOT EXISTS (SELECT FROM "CampSchedule" s WHERE s."campId"=c.id AND s."archivedAt" IS NULL
        AND s."startDate" BETWEEN '2027-01-01' AND '2027-12-31')
      AND (c."registrationOpenDate" IS NULL OR c."registrationOpenDate">current_date+8)
      AND NOT EXISTS (SELECT FROM "DateWatch" w WHERE w.camp=c.id AND w.kind='policy'
        AND w.revisit>now() AND w.id=(SELECT max(id) FROM "DateWatch" WHERE camp=c.id AND kind='policy'))
      AND (p.id IS NULL OR (
        p."crawlRunId" IS NOT NULL AND p."createdAt"<now()-interval '30 days' AND ${UNSTARTED_REVIEW_SQL}
        AND p."snapshotRef" IS NULL AND p."snapshotBodyHash" IS NULL AND p."sourceUrl"<>c."websiteUrl"
        AND c."registrationStatus"='UNKNOWN' AND c."registrationOpenDate" IS NULL AND c."registrationOpenTime" IS NULL
        AND p."proposedChanges"<>'{}'::jsonb AND jsonb_typeof(p."proposedChanges")='object'
        AND p."proposedChanges"-array['registrationOpenDate','registrationCloseDate','registrationStatus','registrationOpenTime']='{}'::jsonb
        AND NOT EXISTS (SELECT FROM jsonb_each(p."proposedChanges") f
          WHERE f.key IN ('registrationOpenDate','registrationCloseDate')
            AND f.value->>'new' IS NOT NULL AND (f.value->>'new' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
              OR f.value->>'new'>=to_char(now() AT TIME ZONE 'America/Denver','YYYY-MM-DD')))
        AND NOT EXISTS (SELECT FROM "CampChangeProposal" other WHERE other."campId"=c.id AND other.id<>p.id AND other.status='PENDING')
        AND EXISTS (SELECT FROM "CampChangeLog" edit WHERE edit."campId"=c.id AND edit."changedAt">p."createdAt"
          AND edit."fieldName"='websiteUrl' AND edit."proposalId" IS DISTINCT FROM p.id
          AND edit."oldValue"=to_jsonb(p."sourceUrl")::text AND edit."newValue"=to_jsonb(c."websiteUrl")::text)
      )) ORDER BY c.id`,
    [slugs, ids ?? null],
  );
  return rows.filter((row) =>
    ['AMBIGUOUS_MATCH', 'EXTRACTION_FAILED', 'NO_ITEMS'].includes(classifyError(row.error)),
  );
}

// Commit the limited run and its evidence together. No change to listing
// content, verification, dates or the previous failure's historical record.
async function record(row: Candidate, digest: string, ref: string, started: number, scheduled: boolean) {
  const db = await getPool().connect();
  try {
    await db.query('BEGIN');
    await lockCampClaims(db, row.id);
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['camp-proposal:' + row.id]);
    await db.query('SELECT id FROM "Camp" WHERE id=$1 FOR UPDATE', [row.id]);
    await db.query('SELECT id FROM "CampAgeGroup" WHERE "campId"=$1 FOR UPDATE', [row.id]);
    if (row.proposal)
      await db.query('SELECT id FROM "CampChangeProposal" WHERE id=$1 FOR UPDATE', [row.proposal]);
    const [current] = await candidates(db, [row.slug], [row.id]);
    const now = Date.now();
    const rule = current && programMatch(current, digest, now);
    if (
      !rule ||
      now - started > 120000 ||
      JSON.stringify(current) !== JSON.stringify(row) ||
      (row.proposal && !rule.replacedRegistration)
    ) {
      await db.query('ROLLBACK');
      return false;
    }
    const model = rule.scope === 'ages' ? ageCheck : openingCheck;
    const entry: CrawlCampLogEntry = {
      campId: row.id,
      campName: row.name,
      url: row.page,
      model,
      status: 'no_changes',
      fieldsChanged: [],
      proposals: 0,
      durationMs: now - started,
      processedAt: new Date(now).toISOString(),
      factRef: ref,
      warnings: [factLabel(model) + '. Keep watching for individual 2027 sessions.'],
    };
    const {
      rows: [run],
    } = await db.query(
      `INSERT INTO "CrawlRun" ("triggeredBy",trigger,"campIds","totalCamps",
      "processedCamps",status,"campLog","completedAt") VALUES ('program-facts',$1,ARRAY[$2::text],1,1,
      'COMPLETED',$3::jsonb,clock_timestamp()) RETURNING id`,
      [scheduled ? 'SCHEDULED' : 'MANUAL', row.id, JSON.stringify([entry])],
    );
    if (row.proposal) {
      await db.query(
        `UPDATE "CampChangeProposal" SET status='SKIPPED',"reviewedAt"=clock_timestamp(),
        "reviewerNotes"=$2 WHERE id=$1`,
        [
          row.proposal,
          '[Automatic check] Registration suggestion from a replaced URL with no saved capture. Current program page matched the listed ages. No fields applied. Crawl ' +
            run.id,
        ],
      );
    }
    await db.query(
      `UPDATE "Camp" SET "lastCrawlAttemptAt"=now(),"lastCrawledAt"=now(),
      "lastExtractedContentDigest"=NULL WHERE id=$1`,
      [row.id],
    );
    await db.query('COMMIT');
    return true;
  } catch (e) {
    await db.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    db.release();
  }
}

export async function recoverProgramFacts(
  selection: { slugs: string[] } | { dailyIds: string[] },
  dry: boolean,
) {
  const scheduled = 'dailyIds' in selection;
  const allowed = programRules.map((rule) => rule.slug);
  const slugs = scheduled ? allowed : selection.slugs;
  if (!scheduled && (!slugs.length || slugs.length > 10 || slugs.some((s) => !allowed.includes(s))))
    throw new Error('Invalid program selection');
  if (!dry && (!process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.NEXT_PUBLIC_SUPABASE_URL))
    throw new Error('Storage unavailable');
  const rows = await candidates(getPool(), slugs, scheduled ? selection.dailyIds : undefined);
  const stats = {
    dry,
    eligible: rows.length,
    unreadable: 0,
    changed: 0,
    ages: 0,
    opening: 0,
    obsolete: 0,
    recorded: 0,
    skipped: 0,
  };
  if (!scheduled && !exactDateSelection(slugs, rows, new Map(rows.map((r) => [r.id, r.slug])))) {
    if (dry) return stats;
    throw new Error('Program selection changed');
  }
  const store = dry ? createInMemorySnapshotStore() : createCampfitSnapshotStore();
  for (const row of rows.slice(0, 10)) {
    const started = Date.now();
    const rule = programRules.find((r) => r.slug === row.slug && r.page === row.page);
    if (
      !rule ||
      programMatch(row, rule.digest, started) !== rule ||
      (row.proposal && !rule.replacedRegistration)
    ) {
      stats.changed++;
      continue;
    }
    const id = 'facts-' + row.id;
    const page = await captureProgramFacts(id, row.page, store);
    const ref = page.ref && parseSnapshotSourceRef(page.ref);
    const snapshot = ref && (await getReviewSnapshot(store, ref));
    if (
      !page.ref ||
      !snapshot ||
      page.error ||
      page.final !== row.page ||
      snapshot.sourceId !== id ||
      snapshot.url !== row.page ||
      snapshot.contentType !== 'html' ||
      snapshot.rendered ||
      snapshot.notModified ||
      snapshot.bodyHash !== page.hash ||
      snapshot.fetchedAt !== page.at ||
      !(Date.parse(snapshot.fetchedAt) >= started && Date.parse(snapshot.fetchedAt) <= Date.now())
    ) {
      stats.unreadable++;
      continue;
    }
    const digest = programDigest(snapshot.body);
    if (
      programMatch(row, digest, Date.now()) !== rule ||
      (!dry && !(await record(row, digest, page.ref, started, scheduled)))
    ) {
      stats.changed++;
      continue;
    }
    stats[rule.scope]++;
    if (row.proposal) stats.obsolete++;
    if (!dry) {
      stats.recorded++;
      if (row.proposal) stats.skipped++;
    }
  }
  return stats;
}
