import { afterAll, beforeAll, expect, it } from 'vitest';
import type { PoolClient } from 'pg';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { applyVenueRelease, applyVenueRepairs, venueRelease, venueRepairs, type VenueRelease } from '@/scripts/venue-repairs-2027';
import { trackedVenueReleases } from '@/lib/admin/catalog-venues';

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
const [denver] = trackedVenueReleases;
const counts = async (db: PoolClient, release: VenueRelease = denver) => (await applyVenueRelease(db, release)).counts;

type Seed = { id: string; r: (typeof venueRepairs)[number]; community?: string; address?: string | null; state?: string | null; zip?: string | null; extra?: string };

async function seed(db: PoolClient, camps: Seed[], releases: string[] = [venueRelease]) {
  await db.query(`TRUNCATE "Camp","Provider" CASCADE`);
  await db.query(`DELETE FROM "CatalogRelease" WHERE name=ANY($1)`, [releases]);
  for (const c of camps) {
    await db.query(
      `INSERT INTO "Camp"(id,slug,name,"communitySlug","websiteUrl","directoryStatus","campType",category,city,address,state,zip)
      VALUES ($1,$2,$2,$8,$3,'PUBLISHED','SUMMER_DAY','ARTS',$4,$5,$6,$7)`,
      [c.id, c.r.slug, c.r.url, c.r.city, c.address === undefined ? c.r.expectedAddress : c.address, c.state ?? null, c.zip ?? null, c.community ?? 'denver'],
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
    expect(await counts(db)).toEqual({ updated: 3, unchanged: 1, 'skipped:missing': 21 });
    expect(await camp(db, 'dam')).toEqual({ address: dam.address, state: 'CO', zip: '80204' });
    expect(await camp(db, 'asbury')).toEqual({ address: '1320 E Asbury Ave', state: 'CO', zip: '80210' });
    expect(await camp(db, 'aerial')).toEqual({ address: aerial.address, state: 'CO', zip: '80216' });
    expect(await camp(db, 'bluff')).toEqual({ address: bluff.address, state: 'CO', zip: '80238' });
    const audit = ['asbury.address', 'bluff.address', 'bluff.state', 'bluff.zip', 'dam.address', 'dam.state', 'dam.zip'];
    expect(await logs(db)).toEqual(audit);

    // The marker stops a second deployment; without it the guards still hold.
    expect(await counts(db)).toEqual({ 'already-applied': 1 });
    await db.query(`DELETE FROM "CatalogRelease" WHERE name=$1`, [venueRelease]);
    expect(await counts(db)).toEqual({ 'skipped:changed': 3, unchanged: 1, 'skipped:missing': 21 });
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
    expect(await counts(db)).toEqual({
      'skipped:state-conflict': 1, 'skipped:zip-conflict': 1, 'skipped:pending-proposal': 1,
      'skipped:staff-edit': 1, 'skipped:changed': 7, 'skipped:missing': 14,
    });
    expect((await db.query(`SELECT * FROM "Camp" ORDER BY id`)).rows).toEqual(before);
    expect(await logs(db)).toEqual([]);
  } finally {
    db.release();
  }
}, 30_000);

// Two later batches in other communities, shaped like locations-2027.json.
const repair = (slug: string, patch: Partial<VenueRepair> = {}): VenueRepair => ({
  slug, url: `https://${slug}.example/camp`, city: 'Boulder', expectedAddress: '', address: '1 Pearl St',
  state: 'CO', zip: '80302', source: `https://${slug}.example/visit`, ...patch,
});
type VenueRepair = (typeof venueRepairs)[number];
const boulder: VenueRelease = {
  release: 'venue-repairs-2027-test-boulder', community: 'boulder', actor: denver.actor, checkedOn: '2026-12-22',
  attribution: 'Fixture', repairs: [
    repair('b-blank'),
    repair('b-name', { expectedAddress: 'Pearl Hall', address: 'Pearl Hall, 1 Pearl St' }),
    repair('b-fill', { expectedAddress: '9 Main St', address: '9 Main St' }),
    repair('b-street', { expectedAddress: '9 Main St', address: '9 Main St' }),
    repair('b-access'), repair('b-flag'), repair('b-staff'), repair('b-hidden'), repair('b-elsewhere'),
  ],
};
const austin: VenueRelease = {
  release: 'venue-repairs-2027-test-austin', community: 'austin', actor: denver.actor, checkedOn: '2026-12-22', attribution: 'Fixture',
  repairs: [repair('a-blank', { city: 'Austin', address: '1100 Congress Ave', state: 'TX', zip: '78701' })],
};
const batches = [denver, boulder, austin];
const names = batches.map((b) => b.release);
const all = async (db: PoolClient, opts?: { dryRun?: boolean }) =>
  Object.fromEntries((await applyVenueRepairs(db, batches, opts)).map((r) => [r.release, r.counts]));

// Only reachable past the data check, which refuses such a batch first.
const streetBatch: VenueRelease = { ...boulder, release: 'venue-repairs-2027-test-street', repairs: [repair('b-street', { expectedAddress: '12 Oak Ave', address: '14 Oak Ave' })] };

async function seedBatches(db: PoolClient) {
  await db.query(`TRUNCATE "Camp" CASCADE; DELETE FROM "User" WHERE id='owner'; DELETE FROM "ReviewFlag" WHERE id='f1'`);
  const b = (slug: string) => boulder.repairs.find((r) => r.slug === slug)!;
  await seed(db, [
    { id: 'dam', r: dam, state: null, zip: null },
    { id: 'b-blank', r: b('b-blank'), community: 'boulder' },
    { id: 'b-name', r: b('b-name'), community: 'boulder', state: 'CO' },
    { id: 'b-fill', r: b('b-fill'), community: 'boulder', state: '', zip: null },
    // Another real street than the one checked: never replaced.
    { id: 'b-street', r: b('b-street'), community: 'boulder', address: '12 Oak Ave' },
    { id: 'b-access', r: b('b-access'), community: 'boulder', extra: `INSERT INTO "User"(id,email) VALUES ('owner','owner@campfit.test');
      INSERT INTO "ListingAccess"(camp,member,email,website,area) VALUES ('$id','owner','owner@campfit.test','https://b-access.example','boulder')` },
    { id: 'b-flag', r: b('b-flag'), community: 'boulder', extra: `INSERT INTO "ReviewFlag"(id,"entityType","entityId",comment,"createdBy") VALUES ('f1','CAMP','$id','Venue?','staff@camp.fit')` },
    { id: 'b-staff', r: b('b-staff'), community: 'boulder', extra: `INSERT INTO "CampChangeLog"("campId","fieldName","oldValue","newValue","changedBy","changeType")
      VALUES ('$id','address','"x"','""','staff@camp.fit','UPDATE')` },
    { id: 'b-hidden', r: b('b-hidden'), community: 'boulder', extra: `UPDATE "Camp" SET "directoryStatus"='DRAFT' WHERE id='$id'` },
    // The checked link and city, listed in another community.
    { id: 'b-elsewhere', r: b('b-elsewhere'), community: 'denver' },
    { id: 'a-blank', r: austin.repairs[0], community: 'austin', zip: '78701' },
  ], [...names, streetBatch.release]);
}

it('applies each batch once in order, behind its own marker, keeping earlier markers and history', async () => {
  const db = await getTestPool().connect();
  try {
    await seedBatches(db);
    // The Denver release already ran: its marker holds and its history stays.
    await db.query(`INSERT INTO "CatalogRelease"(name) VALUES ($1)`, [venueRelease]);
    const before = (await db.query(`SELECT * FROM "Camp" ORDER BY id`)).rows;

    const dry = await all(db, { dryRun: true });
    expect((await db.query(`SELECT * FROM "Camp" ORDER BY id`)).rows).toEqual(before);
    expect((await db.query(`SELECT name FROM "CatalogRelease" WHERE name=ANY($1)`, [names])).rows).toEqual([{ name: venueRelease }]);
    expect(await logs(db)).toEqual([]);

    const first = await all(db);
    expect(first).toEqual(dry);
    expect(first).toEqual({
      [venueRelease]: { 'already-applied': 1 },
      [boulder.release]: {
        updated: 3, 'skipped:listing-access': 1, 'skipped:flagged': 1, 'skipped:staff-edit': 1, 'skipped:changed': 3,
      },
      [austin.release]: { updated: 1 },
    });
    expect(await camp(db, 'dam')).toEqual({ address: dam.expectedAddress, state: null, zip: null });
    expect(await camp(db, 'b-blank')).toEqual({ address: '1 Pearl St', state: 'CO', zip: '80302' });
    expect(await camp(db, 'b-name')).toEqual({ address: 'Pearl Hall, 1 Pearl St', state: 'CO', zip: '80302' });
    expect(await camp(db, 'b-fill')).toEqual({ address: '9 Main St', state: 'CO', zip: '80302' });
    expect(await camp(db, 'b-street')).toEqual({ address: '12 Oak Ave', state: null, zip: null });
    expect(await camp(db, 'a-blank')).toEqual({ address: '1100 Congress Ave', state: 'TX', zip: '78701' });
    const audit = [
      'a-blank.address', 'a-blank.state', 'b-blank.address', 'b-blank.state', 'b-blank.zip',
      'b-fill.state', 'b-fill.zip', 'b-name.address', 'b-name.zip',
    ];
    expect(await logs(db)).toEqual(audit);
    const untouched = ['b-access', 'b-elsewhere', 'b-flag', 'b-hidden', 'b-staff', 'b-street', 'dam'];
    const after = (await db.query(`SELECT * FROM "Camp" WHERE id=ANY($1) ORDER BY id`, [untouched])).rows;
    expect(after).toEqual(before.filter((c) => untouched.includes(c.id)));

    // A second deployment writes nothing; the three markers stand.
    expect(await all(db)).toEqual(Object.fromEntries(names.map((n) => [n, { 'already-applied': 1 }])));
    expect(await logs(db)).toEqual(audit);
    expect((await db.query(`SELECT count(*)::int n FROM "CatalogRelease" WHERE name=ANY($1)`, [names])).rows[0].n).toBe(3);

    expect((await applyVenueRelease(db, streetBatch)).outcomes).toEqual({ 'b-street': 'skipped:street-conflict' });
    expect(await camp(db, 'b-street')).toEqual({ address: '12 Oak Ave', state: null, zip: null });
  } finally {
    await db.query(`TRUNCATE "Camp" CASCADE; DELETE FROM "User" WHERE id='owner'; DELETE FROM "ReviewFlag" WHERE id='f1'`);
    db.release();
  }
}, 30_000);

it('writes nothing, not even a marker, while any batch has a data problem', async () => {
  const db = await getTestPool().connect();
  try {
    await seedBatches(db);
    const broken = { ...austin, repairs: [{ ...austin.repairs[0], state: 'CO' }] };
    await expect(applyVenueRepairs(db, [denver, boulder, broken])).rejects.toThrow('a-blank state must be TX');
    const replaces = { ...boulder, repairs: [repair('b-x', { expectedAddress: '9 Main St', address: '11 Main St' })] };
    await expect(applyVenueRepairs(db, [replaces])).rejects.toThrow('would replace the street 9 Main St');
    expect((await db.query(`SELECT name FROM "CatalogRelease" WHERE name=ANY($1)`, [names])).rows).toEqual([]);
    expect(await logs(db)).toEqual([]);
  } finally {
    await db.query(`TRUNCATE "Camp" CASCADE; DELETE FROM "User" WHERE id='owner'; DELETE FROM "ReviewFlag" WHERE id='f1'`);
    db.release();
  }
}, 30_000);

it('rehearses every shipped location against its expected listing without persisting data or markers', async () => {
  const db = await getTestPool().connect();
  const releases = trackedVenueReleases.slice(1);
  const ids = releases.map(r => r.release);
  try {
    await seed(db, releases.flatMap(batch => batch.repairs.map(r => ({ id: r.slug, r, community: batch.community }))), ids);
    const results = await applyVenueRepairs(db, releases, { dryRun: true });
    expect(results.map(r => r.counts)).toEqual(releases.map(r => ({ updated: r.repairs.length })));
    expect(await logs(db)).toEqual([]);
    expect((await db.query(`SELECT name FROM "CatalogRelease" WHERE name=ANY($1)`, [ids])).rows).toEqual([]);
  } finally {
    db.release();
  }
}, 60_000);
