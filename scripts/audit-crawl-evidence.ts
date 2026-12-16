import { createInMemorySnapshotStore } from '@kontourai/traverse/fetch';
import { comparisonTarget, reviewComparison } from '@/lib/admin/review-comparison';
import { captureComparison } from '@/lib/ingestion/date-discovery';
import { checkReviewEvidence } from '@/lib/admin/review-evidence';
import { getPool } from '@/lib/db';
import { createCampfitSnapshotStore } from '@/lib/ingestion/traverse-snapshot-store';
import { createHash } from 'node:crypto';
import { classifyError, failureReason } from '@/lib/admin/crawl-error-kind';
import { NEWER_FIELDS_SQL, PAST_REGISTRATION_SQL } from '@/lib/admin/review-conflicts';
import {
  NO_REVIEW_WORK_SQL,
  OPEN_CRAWL_ISSUE_SQL,
  RECENT_CRAWL_ISSUES_SQL,
  UPCOMING_CHANGE_SQL,
} from '@/lib/admin/crawl-queue';
import { ACTIVE_CAMP_SQL, PUBLIC_CAMP_SQL } from '@/lib/public-camp';

// Verify the same source identity, bytes and prepared text used during review.
// Never send page contents, proposal values or backend errors to public CI.
const log = console.log.bind(console);
async function audit() {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.NEXT_PUBLIC_SUPABASE_URL) {
    throw new Error('No storage');
  }
  const store = createCampfitSnapshotStore();
  const { rows } = await getPool().query(`
    SELECT p.id, p."campId", p."createdAt", p."appliedFields", p."sourceUrl", p."proposedChanges",
      c."websiteUrl", c."providerId", p."snapshotRef", p."snapshotBodyHash", jsonb_build_object('preparedArtifact',p."rawExtraction"->'preparedArtifact') AS "rawExtraction",
      p."createdAt" >= now() - interval '24 hours' AS recent,
      (${UPCOMING_CHANGE_SQL}) AS upcoming,
      c.slug, (${PUBLIC_CAMP_SQL}) AS visible, issue.error AS failure,
      p."createdAt" < now() - interval '30 days' AS aged,
      p."sourceUrl" IS DISTINCT FROM c."websiteUrl" AS moved,
      (${PAST_REGISTRATION_SQL}) AS past,
      NOT EXISTS (SELECT FROM jsonb_object_keys(p."proposedChanges") AS f(key)
        WHERE NOT f.key = ANY(COALESCE(p."appliedFields",'{}'))
          AND NOT EXISTS (SELECT FROM "CampChangeLog" edit WHERE edit."campId"=p."campId"
            AND edit."proposalId" IS DISTINCT FROM p.id AND edit."fieldName"=f.key
            AND edit."changedAt">p."createdAt")) AS replaced,
      cardinality(${NEWER_FIELDS_SQL}) AS conflicts,
      (SELECT count(*)::int FROM jsonb_object_keys(p."proposedChanges") AS keys(field)
        WHERE NOT field = ANY(COALESCE(p."appliedFields",'{}'))) AS outstanding,
      EXISTS (SELECT FROM "SurveyReviewSession" s WHERE s."proposalId"=p.id) AS opened,
      EXISTS (SELECT FROM "CampChangeProposal" proposal WHERE proposal.id=p.id AND ${NO_REVIEW_WORK_SQL}) AS untouched
    FROM "CampChangeProposal" p JOIN "Camp" c ON c.id = p."campId"
    LEFT JOIN (${RECENT_CRAWL_ISSUES_SQL}) issue ON ${OPEN_CRAWL_ISSUE_SQL}
    WHERE p.status = 'PENDING' AND ${ACTIVE_CAMP_SQL} ORDER BY p."createdAt" DESC LIMIT 1000`);
  const summary = () => ({
    checked: 0,
    missingRef: 0,
    unavailable: 0,
    mismatch: 0,
    unreadable: 0,
    intact: 0,
    upcoming: 0,
  });
  const recent = summary();
  const older = summary();
  const groups = new Map<string, string[]>();
  // Cross-check age and availability separately. Limit diagnostics to fixed
  // categories and the same public slug fingerprints as the queue report.
  function group(row: (typeof rows)[number], reason: string) {
    const key = [
      reason,
      row.aged ? 'older' : 'current',
      row.visible ? 'public' : 'other',
      !row.untouched ? 'reviewer-work' : row.opened ? 'opened' : 'untouched',
      row.moved ? 'changed-source' : 'same-source',
      !row.outstanding
        ? 'empty'
        : row.replaced
          ? 'all-edited'
          : row.conflicts === row.outstanding
            ? 'all-conflict'
            : row.conflicts
              ? 'conflict'
              : row.past
                ? 'past-registration'
                : 'outstanding',
      row.failure
        ? (failureReason(row.failure)?.replaceAll(' ', '-') ?? classifyError(row.failure))
        : 'no-failure',
    ].join('/');
    const keys = groups.get(key) ?? [];
    keys.push(row.visible ? createHash('sha256').update(row.slug).digest('hex').slice(0, 10) : '');
    groups.set(key, keys);
  }
  const compare: typeof rows = [];
  await checkReviewEvidence(rows, store, (row, state) => {
    const counts = row.recent ? recent : older;
    if (row.aged && state !== 'intact') compare.push(row);
    counts.checked++;
    counts[state]++;
    if (state !== 'intact' || row.aged) group(row, state);
    if (state === 'intact' && row.upcoming) counts.upcoming++;
  });
  for (const [key, keys] of [...groups].sort())
    log('Evidence review', key, keys.length, keys.filter(Boolean).sort().join(','));
  log('Evidence audit', JSON.stringify({ recent, older }));
  if (process.env.OPERATION === 'compare-reviews') {
    const dry = process.env.DRY_RUN !== 'false';
    const limit = Number(process.env.REFRESH_LIMIT);
    if (!Number.isInteger(limit) || limit < 1 || limit > 30) throw new Error('Invalid comparison limit');
    const results: Record<string, number> = {};
    const count = (key: string) => {
      results[key] = (results[key] ?? 0) + 1;
    };
    let attempted = 0;
    // Oldest first. Re-use recent captures even in preview mode.
    for (const row of compare.sort((a, b) => +a.createdAt - +b.createdAt)) {
      const target = comparisonTarget(row, row.websiteUrl);
      if (!target) {
        count('checkUrl');
        continue;
      }
      try {
        let page = await reviewComparison(row, row.websiteUrl, store);
        if (page) count('recent');
        else {
          if (attempted >= limit) {
            count('deferred');
            continue;
          }
          attempted++;
          const destination = dry ? createInMemorySnapshotStore() : store;
          const read = await captureComparison(target.id, target.url, destination);
          if (read.error) {
            count(
              [
                'restricted',
                'missing',
                'redirect',
                'timeout',
                'browser',
                'robots-denied',
                'rate-limit',
                'policy',
                'size',
                'dns',
              ].includes(read.error)
                ? read.error
                : 'unreadable',
            );
            continue;
          }
          page = await reviewComparison(row, row.websiteUrl, destination);
        }
        if (!page) {
          count('unusable');
          continue;
        }
        count('readable');
        if (row.moved || row.conflicts) count('contextChanged');
        else if (row.past) count('pastRegistration');
        else if (!page.found.length && !page.missing.length) count('noScalarQuotes');
        else if (page.missing.length || page.unquoted.length) count('needsComparison');
        else count('allScalarQuotesFound');
      } catch {
        count('failed');
      }
    }
    log('Current review pages', JSON.stringify({ dry, candidates: compare.length, attempted, results }));
    if (results.failed || results.unusable) process.exitCode = 1;
  }
}
if (process.env.GITHUB_ACTIONS === 'true') console.log = console.warn = console.error = () => {};
audit()
  .catch(() => {
    log('Evidence audit unavailable');
    process.exitCode = 1;
  })
  .finally(() => getPool().end());
