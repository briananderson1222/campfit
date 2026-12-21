import { afterAll, beforeAll, expect, it } from 'vitest';
import type { PoolClient } from 'pg';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { applyVenueRepairs, venueRelease, venueRepairs } from '@/scripts/venue-repairs-2027';

beforeAll(assertTestDatabase);
afterAll(async () => {
  try {
    await assertTestDatabase();
    await getTestPool().query('TRUNCATE "Camp","Provider" CASCADE');
  } finally {
    await closeTestPool();
  }
});

const by = (slug: string) => venueRepairs.find((r) => r.slug === slug)!;
const dam = by('art-and-nature-ages-5-6');
const asbury = by('asbury-discovery-link-fee-based');
const aerial = by('holiday-aerial-dance-camp');
const bluff = by('bluff-lake-camp');

type Seed = { id: string; r: (typeof venueRepairs)[number]; address?: string | null; state?: string | null; zip?: string | null; extra?: string };

async function seed(db: PoolClient, camps: Seed[]) {
  await db.query(`TRUNCATE "Camp","Provider" CASCADE`);
  await db.query(`DELETE FROM "CatalogRelease" WHERE name=$1`, [venueRelease]);
  for (const c of camps) {
    await db.query(
      `INSERT INTO "Camp"(id,slug,name,"communitySlug","websiteUrl","directoryStatus","campType",category,city,address,state,zip)
      VALUES ($1,$2,$2,'denver',$3,'PUBLISHED','SUMMER_DAY','ARTS',$4,$5,$6,$7)`,
      [c.id, c.r.slug, c.r.url, c.r.city, c.address === undefined ? c.r.expectedAddress : c.address, c.state ?? null, c.zip ?? null],
    );
    if (c.extra) await db.query(c.extra.replaceAll('$id', c.id));
  }
}

const camp = async (db: PoolClient, id: string) =>
  (await db.query(`SELECT address,state,zip FROM "Camp" WHERE id=$1`, [id])).rows[0];
const logs = async (db: PoolClient) =>
  (await db.query(`SELECT "campId","fieldName" FROM "CampChangeLog" WHERE "changedBy"='campfit-venue-repairs-2027' ORDER BY 1,2`))
    .rows.map((r) => `${r.campId}.${r.fieldName}`);

it('holds 25 distinct, complete Denver-area corrections with attribution', async () => {
  const { default: data } = await import('@/data/venue-repairs/denver-2027.json');
  expect(data.checkedOn).toBe('2026-12-21');
  expect(data.attribution).toBeTruthy();
  expect(new Set(venueRepairs.map((r) => r.slug)).size).toBe(25);
  for (const r of venueRepairs) {
    expect(r.state).toBe('CO');
    expect(r.zip).toMatch(/^\d{5}$/);
    expect(r.address.trim()).toBeTruthy();
    expect(r.url).toMatch(/^https:\/\//);
    expect(r.source).toMatch(/^https:\/\//);
  }
});

it('fills only changed fields once, with an audit trail, and replays safely', async () => {
  const db = await getTestPool().connect();
  try {
    await seed(db, [
      { id: 'dam', r: dam, state: null, zip: '' },
      { id: 'asbury', r: asbury, address: '', state: 'CO', zip: '80210' },
      { id: 'aerial', r: aerial, state: 'CO', zip: '80216' },
      { id: 'bluff', r: bluff, state: ' ', zip: null },
    ]);
    expect(await applyVenueRepairs(db)).toEqual({ updated: 3, unchanged: 1, 'skipped:missing': 21 });
    expect(await camp(db, 'dam')).toEqual({ address: dam.address, state: 'CO', zip: '80204' });
    expect(await camp(db, 'asbury')).toEqual({ address: '1320 E Asbury Ave', state: 'CO', zip: '80210' });
    expect(await camp(db, 'aerial')).toEqual({ address: aerial.address, state: 'CO', zip: '80216' });
    expect(await camp(db, 'bluff')).toEqual({ address: bluff.address, state: 'CO', zip: '80238' });
    const audit = ['asbury.address', 'bluff.address', 'bluff.state', 'bluff.zip', 'dam.address', 'dam.state', 'dam.zip'];
    expect(await logs(db)).toEqual(audit);

    // The marker stops a second deployment; without it the guards still hold.
    expect(await applyVenueRepairs(db)).toEqual({ 'already-applied': 1 });
    await db.query(`DELETE FROM "CatalogRelease" WHERE name=$1`, [venueRelease]);
    expect(await applyVenueRepairs(db)).toEqual({ 'skipped:changed': 3, unchanged: 1, 'skipped:missing': 21 });
    expect(await logs(db)).toEqual(audit);
  } finally {
    db.release();
  }
}, 30_000);

it('leaves conflicts, pending reviews, staff edits and non-public camps untouched', async () => {
  const db = await getTestPool().connect();
  try {
    const rest = venueRepairs.filter((r) => r !== dam);
    await seed(db, [
      { id: 'state', r: rest[0], state: 'NM' },
      { id: 'zip', r: rest[1], zip: '80000' },
      { id: 'pending', r: rest[2], extra: `INSERT INTO "CampChangeProposal"("campId","sourceUrl") VALUES ('$id','https://x.test/')` },
      { id: 'staff', r: rest[3], extra: `INSERT INTO "CampChangeLog"("campId","fieldName","oldValue","newValue","changedBy","changeType")
        VALUES ('$id','zip','null','"80000"','staff@camp.fit','UPDATE')` },
      { id: 'url', r: rest[4], extra: `UPDATE "Camp" SET "websiteUrl"='https://other.test/' WHERE id='$id'` },
      { id: 'draft', r: rest[5], extra: `UPDATE "Camp" SET "directoryStatus"='DRAFT' WHERE id='$id'` },
      { id: 'austin', r: rest[6], extra: `UPDATE "Camp" SET "communitySlug"='austin' WHERE id='$id'` },
      { id: 'archived', r: rest[7], extra: `UPDATE "Camp" SET "archivedAt"=now() WHERE id='$id'` },
      { id: 'merged', r: rest[8], extra: `UPDATE "Camp" SET "mergedIntoId"='state' WHERE id='$id'` },
      { id: 'city', r: rest[9], extra: `UPDATE "Camp" SET city='Aurora' WHERE id='$id'` },
      { id: 'moved', r: rest[10], address: 'Somewhere else' },
    ]);
    const before = (await db.query(`SELECT * FROM "Camp" ORDER BY id`)).rows;
    expect(await applyVenueRepairs(db)).toEqual({
      'skipped:state-conflict': 1, 'skipped:zip-conflict': 1, 'skipped:pending-proposal': 1,
      'skipped:staff-edit': 1, 'skipped:changed': 7, 'skipped:missing': 14,
    });
    expect((await db.query(`SELECT * FROM "Camp" ORDER BY id`)).rows).toEqual(before);
    expect(await logs(db)).toEqual([]);
  } finally {
    db.release();
  }
}, 30_000);
