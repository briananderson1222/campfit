import { getPool } from './db';
import { PUBLIC_CAMP_SQL } from './public-camp';
import { upsertSaveUser } from './save-repository';
import type { AdminAccess } from './admin/access';

const sameListing = `a.website=c."websiteUrl" AND a.area=c."communitySlug"
  AND a.provider IS NOT DISTINCT FROM c."providerId" AND ${PUBLIC_CAMP_SQL}`;
const active = `a.closed IS NULL AND (a.approved > now()-interval '1 year'
  OR (a.approved IS NULL AND a.requested > now()-interval '30 days'))`;

export async function listingFor(camp: string, member: string, email: string) {
  const result = await getPool().query<{ name: string; approved: Date | null; requested: Date | null }>(
    `
    SELECT c.name,a.approved,a.requested FROM "Camp" c
    LEFT JOIN "ListingAccess" a ON a.camp=c.id AND a.member=$2 AND a.email=$3 AND ${active} AND ${sameListing}
    WHERE c.id=$1 AND c."websiteUrl" ~* '^https?://' AND ${PUBLIC_CAMP_SQL}`,
    [camp, member, email],
  );
  return result.rows[0];
}

export async function requestListing(camp: string, account: { id: string; email: string; name: string }) {
  const db = await getPool().connect();
  try {
    await db.query('BEGIN');
    await upsertSaveUser(account, db);
    const params = [camp, account.id, account.email];
    await db.query(
      `UPDATE "ListingAccess" a SET closed=now(),email=NULL,"closedBy"='expired'
      FROM "Camp" c WHERE c.id=$1 AND a.camp=c.id AND a.member=$2 AND a.closed IS NULL
      AND (${active} AND ${sameListing} AND a.email=$3) IS NOT TRUE`,
      params,
    );
    const result = await db.query(
      `INSERT INTO "ListingAccess"(camp,member,email,website,provider,area)
      SELECT c.id,$2,$3,c."websiteUrl",c."providerId",c."communitySlug" FROM "Camp" c
      WHERE c.id=$1 AND ${PUBLIC_CAMP_SQL} AND c."websiteUrl" ~* '^https?://'
        AND (SELECT count(*) FROM "ListingAccess" WHERE member=$2 AND requested>now()-interval '1 day')<5
        AND NOT EXISTS(SELECT FROM "ListingAccess" WHERE member=$2 AND camp=$1 AND closed>now()-interval '24 hours' AND "closedBy"<>'expired')
      ON CONFLICT DO NOTHING`,
      params,
    );
    await db.query('COMMIT');
    return result.rowCount === 1;
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  } finally {
    db.release();
  }
}

export async function listingRequests(admin: AdminAccess) {
  if (!admin.isAdmin) return [];
  return (
    await getPool().query<{
      id: string;
      email: string;
      name: string;
      website: string;
      approved: Date | null;
      area: string;
    }>(`
    SELECT a.id,a.email,c.name,a.website,a.approved,a.area FROM "ListingAccess" a JOIN "Camp" c ON c.id=a.camp
    WHERE ${active} ORDER BY a.approved NULLS FIRST,a.requested`)
  ).rows;
}

export function sourcePage(input: string, website: string) {
  try {
    const source = new URL(input),
      site = new URL(website);
    if (
      source.protocol !== 'https:' ||
      source.host !== site.host ||
      source.username ||
      source.password ||
      source.search ||
      source.hash ||
      source.href.length > 1000
    )
      return null;
    return source.href;
  } catch {
    return null;
  }
}

export async function decideListing(admin: AdminAccess, id: string, decision: string, source: string) {
  if (!admin.isAdmin) return false;
  const db = getPool();
  if (decision === 'close')
    return (
      (
        await db.query(
          `UPDATE "ListingAccess" SET closed=now(),email=NULL,"closedBy"=$2
    WHERE id::text=$1 AND closed IS NULL`,
          [id, admin.userId],
        )
      ).rowCount === 1
    );
  if (decision !== 'approve') return false;
  const {
    rows: [record],
  } = await db.query('SELECT website FROM "ListingAccess" WHERE id::text=$1', [id]);
  const evidence = record && sourcePage(source, record.website);
  if (!evidence) return false;
  return (
    (
      await db.query(
        `UPDATE "ListingAccess" a SET approved=now(),reviewer=$2,evidence=$3
    FROM "Camp" c WHERE a.id::text=$1 AND a.member<>$2 AND lower(a.email)<>lower($4) AND a.camp=c.id
    AND a.approved IS NULL AND ${active} AND ${sameListing}`,
        [id, admin.userId, evidence, admin.email],
      )
    ).rowCount === 1
  );
}

export async function suggestChange(camp: string, member: string, email: string, detail: string, source: string) {
  const db = await getPool().connect();
  try {
    await db.query('BEGIN');
    const {
      rows: [record],
    } = await db.query(
      `SELECT a.id,a.website FROM "ListingAccess" a JOIN "Camp" c ON c.id=a.camp
      WHERE a.camp=$1 AND a.member=$2 AND a.email=$3 AND ${sameListing} AND ${active}
      AND a.approved IS NOT NULL FOR UPDATE OF a,c`,
      [camp, member, email],
    );
    const evidence = record && sourcePage(source, record.website);
    if (!evidence || detail.trim().length < 10 || detail.length > 900) {
      await db.query('ROLLBACK');
      return false;
    }
    const result = await db.query(
      `INSERT INTO "CampReport" ("campId",type,description,"listingAccess")
      SELECT $1,'WRONG_INFO',$2,$3 WHERE NOT EXISTS(SELECT FROM "CampReport"
        WHERE "listingAccess"=$3 AND (status='PENDING' OR "createdAt">now()-interval '10 minutes'))`,
      [camp, detail.trim() + '\nSource ' + evidence, record.id],
    );
    await db.query('COMMIT');
    return result.rowCount === 1;
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  } finally {
    db.release();
  }
}
