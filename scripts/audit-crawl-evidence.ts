import { getReviewSnapshot } from '@/lib/ingestion/review-snapshot';
import { parseSnapshotSourceRef } from '@kontourai/traverse/fetch';
import { getPool } from '@/lib/db';
import { resolveCitationText, storedPreparedArtifact } from '@/lib/admin/citation-text';
import { isSnapshotIntact } from '@/lib/ingestion/snapshot-integrity';
import { createCampfitSnapshotStore } from '@/lib/ingestion/traverse-snapshot-store';
import { createHash } from 'node:crypto';
import { classifyError } from '@/lib/admin/crawl-error-kind';
import { NEWER_FIELDS_SQL, PAST_REGISTRATION_SQL } from '@/lib/admin/review-conflicts';
import { NO_REVIEW_WORK_SQL, OPEN_CRAWL_ISSUE_SQL, RECENT_CRAWL_ISSUES_SQL, UPCOMING_CHANGE_SQL } from '@/lib/admin/crawl-queue';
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
    SELECT p."snapshotRef", p."snapshotBodyHash", p."rawExtraction"->'preparedArtifact' AS artifact,
      p."createdAt" >= now() - interval '24 hours' AS recent,
      (${UPCOMING_CHANGE_SQL}) AS upcoming,
      c.slug, (${PUBLIC_CAMP_SQL}) AS visible, issue.error AS failure,
      p."createdAt" < now() - interval '30 days' AS aged,
      p."sourceUrl" IS DISTINCT FROM c."websiteUrl" AS moved,
      (${PAST_REGISTRATION_SQL}) AS past,
      cardinality(${NEWER_FIELDS_SQL}) AS conflicts,
      (SELECT count(*)::int FROM jsonb_object_keys(p."proposedChanges") AS keys(field)
        WHERE NOT field = ANY(COALESCE(p."appliedFields",'{}'))) AS outstanding,
      EXISTS (SELECT FROM "SurveyReviewSession" s WHERE s."proposalId"=p.id) AS opened,
      EXISTS (SELECT FROM "CampChangeProposal" proposal WHERE proposal.id=p.id AND ${NO_REVIEW_WORK_SQL}) AS untouched
    FROM "CampChangeProposal" p JOIN "Camp" c ON c.id = p."campId"
    LEFT JOIN (${RECENT_CRAWL_ISSUES_SQL}) issue ON ${OPEN_CRAWL_ISSUE_SQL}
    WHERE p.status = 'PENDING' AND ${ACTIVE_CAMP_SQL} ORDER BY p."createdAt" DESC LIMIT 1000`);
  const summary = () => ({ checked: 0, missingRef: 0, unavailable: 0, mismatch: 0, unreadable: 0, intact: 0, upcoming: 0 });
  const recent = summary();
  const older = summary();
  const groups = new Map<string, string[]>();
  // Cross-check age and availability separately. Limit diagnostics to fixed
  // categories and the same public slug fingerprints as the queue report.
  function group(row: (typeof rows)[number], reason: string) {
    const key = [
      reason, row.aged ? 'older' : 'current', row.visible ? 'public' : 'other',
      !row.untouched ? 'reviewer-work' : row.opened ? 'opened' : 'untouched',
      row.moved ? 'changed-source' : 'same-source',
      !row.outstanding ? 'empty' : row.conflicts === row.outstanding ? 'all-conflict' :
        row.conflicts ? 'conflict' : row.past ? 'past-registration' : 'outstanding',
      row.failure ? classifyError(row.failure) : 'no-failure',
    ].join('/');
    const keys = groups.get(key) ?? [];
    keys.push(row.visible ? createHash('sha256').update(row.slug).digest('hex').slice(0, 10) : '');
    groups.set(key, keys);
  }
  async function worker() {
    while (rows.length) {
      const row = rows.pop();
      const counts = row.recent ? recent : older;
      counts.checked++;
      if (!row.snapshotRef || !row.snapshotBodyHash) { group(row, 'missing'); counts.missingRef++; continue; }
      const ref = parseSnapshotSourceRef(row.snapshotRef);
      if (!ref || ref.bodyHash !== row.snapshotBodyHash) { group(row, 'mismatch'); counts.mismatch++; continue; }
      const snapshot = await getReviewSnapshot(store, ref).catch(() => undefined);
      if (!snapshot) { group(row, 'unavailable'); counts.unavailable++; continue; }
      if (snapshot.url !== ref.url || snapshot.bodyHash !== ref.bodyHash || snapshot.fetchedAt !== ref.fetchedAt ||
          !isSnapshotIntact(snapshot)) { group(row, 'mismatch'); counts.mismatch++; continue; }
      const preparedArtifact = storedPreparedArtifact({ preparedArtifact: row.artifact });
      if (!resolveCitationText({ snapshotRef: row.snapshotRef, snapshot, preparedArtifact }).ok) {
        group(row, 'unreadable'); counts.unreadable++;
        continue;
      }
      if (row.aged) group(row, 'intact');
      counts.intact++;
      if (row.upcoming) counts.upcoming++;
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  for (const [key, keys] of [...groups].sort()) log('Evidence review', key, keys.length, keys.filter(Boolean).sort().join(','));
  log('Evidence audit', JSON.stringify({ recent, older }));
}
if (process.env.GITHUB_ACTIONS === 'true') console.log = console.warn = console.error = () => {};
audit().catch(() => {
  log('Evidence audit unavailable');
  process.exitCode = 1;
}).finally(() => getPool().end());
