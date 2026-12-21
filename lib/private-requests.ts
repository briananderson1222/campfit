import { pruneHouseholds } from './household-repository';
import { pruneInsights } from './insight-store';
import { pruneGrowth } from './growth-store';
import { getPool } from './db';

export async function storeRequest(sender: string, bucket: number, email: string, topic: string, message: string) {
  // An identical retry reuses the original receipt. A different submission
  // cannot overwrite the stored message or bypass the ten-minute limit.
  const { rowCount } = await getPool().query(`
    INSERT INTO "PrivateRequest" AS r (sender,bucket,email,topic,message) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (sender,bucket) DO UPDATE SET sender=EXCLUDED.sender
    WHERE (r.email,r.topic,r.message)=(EXCLUDED.email,EXCLUDED.topic,EXCLUDED.message)
  `, [sender,bucket,email,topic,message]);
  return rowCount === 1;
}

export async function prunePrivateData() {
  const db = getPool();
  await db.query(`DELETE FROM "PrivateRequest" WHERE "createdAt" < now() - interval '30 days'`);
  await db.query(`DELETE FROM "PublicActivity" WHERE day < (now() AT TIME ZONE 'America/Denver')::date - 89`);
  // Provider insight counts (migration 066, optional): 90-day retention.
  await pruneInsights(db);
  // Growth step totals (migration 068, optional): 90-day retention.
  await pruneGrowth(db);
  await db.query(`UPDATE "ListingAccess" SET closed=now(), email=NULL, "closedBy"='expired'
    WHERE closed IS NULL AND (approved <= now()-interval '1 year'
      OR (approved IS NULL AND requested <= now()-interval '30 days'))`);
  await db.query(`DELETE FROM "FamilyPlan"
    WHERE ((partner IS NULL OR "guestCode" IS NOT NULL) AND "createdAt" < now() - interval '7 days')
       OR season < EXTRACT(YEAR FROM (now() AT TIME ZONE 'America/Denver') + interval '4 months')`);
  // Household plans (migration 064, optional): deleted after September 30 of their summer, switch on or off. Last, so it cannot hold up the rest.
  await pruneHouseholds(db);
}

export async function deleteRequest(id: string) {
  await getPool().query('DELETE FROM "PrivateRequest" WHERE id::text=$1', [id]);
}

export async function openRequests(providerOnly=false) {
  const { rows } = await getPool().query<{
    id: string; email: string; topic: string; message: string; createdAt: Date;
  }>(`SELECT id,email,topic,message,"createdAt" FROM "PrivateRequest"
      WHERE "createdAt" >= now() - interval '30 days' AND (NOT $1::boolean OR topic IN ('Provider','Camp')) ORDER BY "createdAt" LIMIT 50`,[providerOnly]);
  return rows;
}
