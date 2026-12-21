import { pathToFileURL } from 'node:url';
import type { PoolClient } from 'pg';
import { updateLockedCampFields } from '../lib/admin/camp-repository';
import { LOCATION_FIELDS, trackedVenueReleases, venueReleaseProblems, VENUE_RELEASE_ACTOR, type TrackedRelease, type TrackedRepair } from '../lib/admin/catalog-venues';
import { lockCampForClaimWrites } from '../lib/admin/unreviewed-change';
import { PUBLIC_CAMP_SQL } from '../lib/public-camp';
import { streetAddress } from '../lib/venue';

// Reviewed venue corrections, one release marker per batch: the 25 Denver-area
// venues first, then the batches in data/venue-repairs/locations-2027.json.
// Each data file cites its sources. No network at release. A camp is changed
// only while it is still public in the batch's community and holds exactly the
// link, city and address that were checked, with no staff hold on it.

const actor = VENUE_RELEASE_ACTOR;
export type VenueRepair = TrackedRepair;
/** A batch is strict unless marked otherwise: it never replaces a street. */
export type VenueRelease = TrackedRelease & { strict?: boolean };
const [denver] = trackedVenueReleases;
export const venueRepairs: readonly VenueRepair[] = denver.repairs;
export const venueRelease = denver.release;

export type VenueOutcome = 'updated' | 'unchanged' | `skipped:${string}`;
const blank = (v: unknown) => v == null || (typeof v === 'string' && !v.trim());

async function repair(db: PoolClient, release: VenueRelease, r: VenueRepair): Promise<VenueOutcome> {
  const { rows: [target] } = await db.query('SELECT id FROM "Camp" WHERE slug=$1', [r.slug]);
  if (!target) return 'skipped:missing';
  await lockCampForClaimWrites(db, target.id);
  const { rows: [camp] } = await db.query(
    `SELECT c.id, c.address, c.state, c.zip FROM "Camp" c
    WHERE c.id=$1 AND c.slug=$2 AND c."websiteUrl"=$3 AND c."communitySlug"=$4
      AND c."mergedIntoId" IS NULL AND ${PUBLIC_CAMP_SQL} AND c.city=$5
      AND COALESCE(c.address,'')=$6
    FOR UPDATE OF c`,
    [target.id, r.slug, r.url, release.community, r.city, r.expectedAddress],
  );
  if (!camp) return 'skipped:changed';
  if (!blank(camp.state) && camp.state.trim() !== r.state) return 'skipped:state-conflict';
  if (!blank(camp.zip) && camp.zip.trim() !== r.zip) return 'skipped:zip-conflict';
  // A later batch only fills a missing venue, state or ZIP, never a street.
  if (release.strict !== false && streetAddress(camp.address) && camp.address.trim() !== r.address) return 'skipped:street-conflict';
  const pending = await db.query(`SELECT FROM "CampChangeProposal" WHERE "campId"=$1 AND status='PENDING'`, [camp.id]);
  if (pending.rowCount) return 'skipped:pending-proposal';
  // The provider can propose its own venue; staff review that, not this release.
  const access = await db.query(`SELECT FROM "ListingAccess" WHERE camp=$1 AND closed IS NULL`, [camp.id]);
  if (access.rowCount) return 'skipped:listing-access';
  const flagged = await db.query(`SELECT FROM "ReviewFlag" WHERE "entityType"='CAMP' AND "entityId"=$1 AND status='OPEN'`, [camp.id]);
  if (flagged.rowCount) return 'skipped:flagged';
  // A direct edit to the location, by staff or any tool, outranks this release.
  const edited = await db.query(
    `SELECT FROM "CampChangeLog" WHERE "campId"=$1 AND "proposalId" IS NULL AND "fieldName"=ANY($2) AND "changedBy"<>$3`,
    [camp.id, LOCATION_FIELDS, actor],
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

export type ReleaseResult = { release: string; counts: Record<string, number>; outcomes: Record<string, VenueOutcome | 'already-applied'> };

/**
 * Applies one batch once, in one transaction with its marker. With `dryRun`
 * every check and write runs and is then rolled back, marker included.
 */
export async function applyVenueRelease(db: PoolClient, release: VenueRelease, opts: { dryRun?: boolean } = {}): Promise<ReleaseResult> {
  const counts: Record<string, number> = {};
  const outcomes: ReleaseResult['outcomes'] = {};
  await db.query('BEGIN');
  try {
    const marker = await db.query(`INSERT INTO "CatalogRelease"(name) VALUES ($1) ON CONFLICT DO NOTHING`, [release.release]);
    if (!marker.rowCount) {
      await db.query(opts.dryRun ? 'ROLLBACK' : 'COMMIT');
      return { release: release.release, counts: { 'already-applied': 1 }, outcomes: {} };
    }
    for (const r of release.repairs) {
      const outcome = await repair(db, release, r);
      outcomes[r.slug] = outcome;
      counts[outcome] = (counts[outcome] ?? 0) + 1;
    }
    await db.query(opts.dryRun ? 'ROLLBACK' : 'COMMIT');
    return { release: release.release, counts, outcomes };
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

/**
 * Applies every tracked batch in order, each in its own transaction. A batch
 * already marked is skipped, so a repeated deployment writes nothing. Nothing
 * is written while any batch has a data problem.
 */
export async function applyVenueRepairs(
  db: PoolClient,
  releases: readonly VenueRelease[] = trackedVenueReleases,
  opts: { dryRun?: boolean } = {},
): Promise<ReleaseResult[]> {
  const problems = venueReleaseProblems(releases);
  if (problems.length) throw new Error('Venue repairs not applied:\n' + problems.join('\n'));
  const results: ReleaseResult[] = [];
  for (const release of releases) results.push(await applyVenueRelease(db, release, opts));
  return results;
}

// `tsx scripts/venue-repairs-2027.ts` reports what each batch would change and
// rolls every write back. Only the deployment applies them.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { createPool } = await import('../lib/db');
  const pool = createPool();
  const client = await pool.connect();
  try {
    for (const result of await applyVenueRepairs(client, trackedVenueReleases, { dryRun: true }))
      console.log(JSON.stringify(result, null, 2));
  } finally {
    client.release();
    await pool.end();
  }
}
