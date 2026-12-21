import type { PoolClient } from 'pg';
import { updateLockedCampFields } from '../lib/admin/camp-repository';
import { lockCampForClaimWrites } from '../lib/admin/unreviewed-change';
import { ACTIVE_CAMP_SQL } from '../lib/public-camp';
import data from '../data/venue-repairs/denver-2027.json';

// 25 Denver-area venues checked against official pages or linked maps.
// The data file cites each source. No network at release. A camp is
// changed only while it still holds exactly the value that was checked.

const actor = 'campfit-venue-repairs-2027';
export type VenueRepair = (typeof data.repairs)[number];
export const venueRepairs: readonly VenueRepair[] = data.repairs;
export const venueRelease = data.release;
const located = ['address', 'city', 'state', 'zip'];

export type VenueOutcome = 'updated' | 'unchanged' | `skipped:${string}`;
const blank = (v: unknown) => v == null || (typeof v === 'string' && !v.trim());

async function repair(db: PoolClient, r: VenueRepair): Promise<VenueOutcome> {
  const { rows: [target] } = await db.query('SELECT id FROM "Camp" WHERE slug=$1', [r.slug]);
  if (!target) return 'skipped:missing';
  await lockCampForClaimWrites(db, target.id);
  const { rows: [camp] } = await db.query(
    `SELECT c.id, c.address, c.state, c.zip FROM "Camp" c
    WHERE c.id=$1 AND c.slug=$2 AND c."websiteUrl"=$3 AND c."communitySlug"='denver' AND c."directoryStatus"='PUBLISHED'
      AND c."mergedIntoId" IS NULL AND ${ACTIVE_CAMP_SQL} AND c.city=$4
      AND COALESCE(c.address,'')=$5
    FOR UPDATE OF c`,
    [target.id, r.slug, r.url, r.city, r.expectedAddress],
  );
  if (!camp) return 'skipped:changed';
  if (!blank(camp.state) && camp.state.trim() !== r.state) return 'skipped:state-conflict';
  if (!blank(camp.zip) && camp.zip.trim() !== r.zip) return 'skipped:zip-conflict';
  const pending = await db.query(`SELECT FROM "CampChangeProposal" WHERE "campId"=$1 AND status='PENDING'`, [camp.id]);
  if (pending.rowCount) return 'skipped:pending-proposal';
  // A direct edit to the location, by staff or any tool, outranks this release.
  const edited = await db.query(
    `SELECT FROM "CampChangeLog" WHERE "campId"=$1 AND "proposalId" IS NULL AND "fieldName"=ANY($2) AND "changedBy"<>$3`,
    [camp.id, located, actor],
  );
  if (edited.rowCount) return 'skipped:staff-edit';

  const edits: Array<[string, unknown]> = [];
  if (camp.address !== r.address) edits.push(['address', r.address]);
  if (blank(camp.state)) edits.push(['state', r.state]);
  if (blank(camp.zip)) edits.push(['zip', r.zip]);
  if (!edits.length) return 'unchanged';
  // The admin writer logs each change, clears approved fingerprints,
  // withdraws verification of the edited fields and refreshes the trust cache.
  await updateLockedCampFields(db, camp.id, edits, actor);
  return 'updated';
}

/** Applies the venue corrections once, in one transaction. Returns counts only. */
export async function applyVenueRepairs(db: PoolClient, repairs: readonly VenueRepair[] = venueRepairs): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  await db.query('BEGIN');
  try {
    const marker = await db.query(`INSERT INTO "CatalogRelease"(name) VALUES ($1) ON CONFLICT DO NOTHING`, [venueRelease]);
    if (!marker.rowCount) {
      await db.query('COMMIT');
      return { 'already-applied': 1 };
    }
    for (const r of repairs) {
      const outcome = await repair(db, r);
      counts[outcome] = (counts[outcome] ?? 0) + 1;
    }
    await db.query('COMMIT');
    return counts;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}
