import { getReviewSnapshot } from '@/lib/ingestion/review-snapshot';
import { parseSnapshotSourceRef } from '@kontourai/traverse/fetch';
import { getPool } from '@/lib/db';
import { resolveCitationText, storedPreparedArtifact } from '@/lib/admin/citation-text';
import { isSnapshotIntact } from '@/lib/ingestion/snapshot-integrity';
import { createCampfitSnapshotStore } from '@/lib/ingestion/traverse-snapshot-store';
import { ACTIVE_CAMP_SQL } from '@/lib/public-camp';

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
      EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p."proposedChanges"#>'{schedules,new}') = 'array'
        THEN p."proposedChanges"#>'{schedules,new}' ELSE '[]'::jsonb END) session
        WHERE substring(COALESCE(session->>'endDate', session->>'startDate'), 1, 10) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        AND substring(COALESCE(session->>'endDate', session->>'startDate'), 1, 10) >= to_char(current_date, 'YYYY-MM-DD')
      ) AS upcoming
    FROM "CampChangeProposal" p JOIN "Camp" c ON c.id = p."campId"
    WHERE p.status = 'PENDING' AND ${ACTIVE_CAMP_SQL} ORDER BY p."createdAt" DESC LIMIT 1000`);
  const summary = () => ({ checked: 0, missingRef: 0, unavailable: 0, mismatch: 0, unreadable: 0, intact: 0, upcoming: 0 });
  const recent = summary();
  const older = summary();
  async function worker() {
    while (rows.length) {
      const row = rows.pop();
      const counts = row.recent ? recent : older;
      counts.checked++;
      if (!row.snapshotRef || !row.snapshotBodyHash) { counts.missingRef++; continue; }
      const ref = parseSnapshotSourceRef(row.snapshotRef);
      if (!ref || ref.bodyHash !== row.snapshotBodyHash) { counts.mismatch++; continue; }
      const snapshot = await getReviewSnapshot(store, ref).catch(() => undefined);
      if (!snapshot) { counts.unavailable++; continue; }
      if (snapshot.url !== ref.url || snapshot.bodyHash !== ref.bodyHash || snapshot.fetchedAt !== ref.fetchedAt ||
          !isSnapshotIntact(snapshot)) { counts.mismatch++; continue; }
      const preparedArtifact = storedPreparedArtifact({ preparedArtifact: row.artifact });
      if (!resolveCitationText({ snapshotRef: row.snapshotRef, snapshot, preparedArtifact }).ok) {
        counts.unreadable++;
        continue;
      }
      counts.intact++;
      if (row.upcoming) counts.upcoming++;
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  log('Evidence audit', JSON.stringify({ recent, older }));
}
if (process.env.GITHUB_ACTIONS === 'true') console.log = console.warn = console.error = () => {};
audit().catch(() => {
  log('Evidence audit unavailable');
  process.exitCode = 1;
}).finally(() => getPool().end());
