import { afterAll, beforeAll, expect, it } from 'vitest';
import type { PoolClient } from 'pg';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { applyProviderRepairs } from '@/scripts/provider-repairs-2027';

beforeAll(assertTestDatabase);
afterAll(async () => {
  try {
    await assertTestDatabase();
    await getTestPool().query('TRUNCATE "Camp","Provider","ProviderCandidate","ReviewFlag" CASCADE');
  } finally {
    await closeTestPool();
  }
});

const dps = 'https://dps.arux.app/child-care/3/discovery-link-fee-based-school-year-summer';

async function seed(db: PoolClient, docsDomain: string) {
  await db.query(
    `TRUNCATE "Camp","Provider","ProviderCandidate","ReviewFlag" CASCADE;
    DELETE FROM "CatalogRelease" WHERE name='provider-repairs-2027-dec21';
    INSERT INTO "Provider"(id,name,slug,domain,"websiteUrl","communitySlug") VALUES
      ('docs','Docs','docs','${docsDomain}','https://${docsDomain}/','denver'),
      ('dps','Denver Public Schools','denver-public-schools','dps.arux.app','https://dps.arux.app/','denver');
    INSERT INTO "Camp"(id,slug,name,"organizationName","communitySlug","websiteUrl","directoryStatus","campType",category,"providerId",city,address,state,zip,"contactPhone") VALUES
      ('link','discovery-link','Discovery Link','Denver Public Schools','denver','${dps}','PUBLISHED','SUMMER_DAY','ACADEMIC','docs','Denver','','CO',NULL,NULL),
      ('upark','discovery-link-fee-based-school-year-summer-upark','Discovery Link UPark','Denver Public Schools','denver','${dps}/site/456/upark','PUBLISHED','SUMMER_DAY','ACADEMIC','dps','Denver','','CO',NULL,NULL),
      ('dance','cherry-creek-dance','Cherry Creek Dance',NULL,'denver','https://cherrycreekdance.com/','PUBLISHED','SUMMER_DAY','THEATER','docs','Denver','2625 E 3rd Avenue',NULL,'',NULL),
      ('other','docs-other','Other Docs camp',NULL,'denver','https://docs.google.com/forms/x','PUBLISHED','SUMMER_DAY','ARTS','docs','Denver','',NULL,NULL,NULL),
      ('aa','untitled-item-0','Athletic Adventures','Athletic Adventures','denver','https://athletic-adventures.com/summer-camp','PUBLISHED','SUMMER_DAY','SPORTS',NULL,'Frederick','3773 Monarch St','CO','80516','720-000-0000')`,
  );
}

const providers = async (db: PoolClient) =>
  Object.fromEntries((await db.query(`SELECT id,"providerId" FROM "Camp" ORDER BY id`)).rows.map((r) => [r.id, r.providerId]));

it('moves the three camps to their own providers once and leaves Docs alone', async () => {
  const db = await getTestPool().connect();
  try {
    await seed(db, 'docs.google.com');
    expect(await applyProviderRepairs(db)).toEqual({ linked: 1, created: 2 });
    const camps = await providers(db);
    expect(camps).toMatchObject({ link: 'dps', upark: 'dps', other: 'docs' });
    const created = await db.query(
      `SELECT p.name,p.domain,p.address,p.city,p."contactPhone",p."communitySlug" FROM "Provider" p
      WHERE p.id = ANY($1) ORDER BY p.name`,
      [[camps.dance, camps.aa]],
    );
    expect(created.rows).toEqual([
      { name: 'Athletic Adventures', domain: 'athletic-adventures.com', address: '3773 Monarch St', city: 'Frederick', contactPhone: null, communitySlug: 'denver' },
      { name: 'Cherry Creek Dance', domain: 'cherrycreekdance.com', address: '2625 E 3rd Avenue', city: 'Denver', contactPhone: '303-399-8087', communitySlug: 'denver' },
    ]);
    expect((await db.query(`SELECT name,domain FROM "Provider" WHERE id='docs'`)).rows[0]).toEqual({ name: 'Docs', domain: 'docs.google.com' });
    const dance = (await db.query(`SELECT state,zip,"contactPhone",slug FROM "Camp" WHERE id='dance'`)).rows[0];
    expect(dance).toEqual({ state: 'CO', zip: '80206', contactPhone: '303-399-8087', slug: 'cherry-creek-dance' });
    const aa = (await db.query(`SELECT slug,"contactPhone","directoryStatus" FROM "Camp" WHERE id='aa'`)).rows[0];
    expect(aa).toEqual({ slug: 'untitled-item-0', contactPhone: '720-000-0000', directoryStatus: 'PUBLISHED' });
    const logs = await db.query(
      `SELECT "campId","fieldName" FROM "CampChangeLog" WHERE "changedBy"='campfit-provider-repairs-2027' ORDER BY 1,2`,
    );
    expect(logs.rows.map((r) => `${r.campId}.${r.fieldName}`)).toEqual([
      'aa.providerId', 'dance.contactPhone', 'dance.providerId', 'dance.state', 'dance.zip', 'link.providerId',
    ]);
    expect((await db.query(`SELECT FROM "ProviderChangeLog" WHERE "changedBy"='campfit-provider-repairs-2027'`)).rowCount).toBe(2);
    expect((await db.query(`SELECT FROM "CampSchedule"`)).rowCount).toBe(0);

    // The marker stops a second deployment; without it the guards still hold.
    expect(await applyProviderRepairs(db)).toEqual({ 'already-applied': 1 });
    await db.query(`DELETE FROM "CatalogRelease" WHERE name='provider-repairs-2027-dec21'`);
    expect(await applyProviderRepairs(db)).toEqual({ 'skipped:provider-changed': 3 });
    expect((await db.query(`SELECT FROM "Provider"`)).rowCount).toBe(4);
  } finally {
    db.release();
  }
}, 30_000);

it('reuses a local provider and skips domain conflicts, pending proposals and inactive providers', async () => {
  const db = await getTestPool().connect();
  try {
    await seed(db, 'cherrycreekdance.com');
    await db.query(`INSERT INTO "Provider"(id,name,slug,domain,"websiteUrl","communitySlug") VALUES
        ('aa-local','Athletic Adventures','athletic-adventures','athletic-adventures.com','https://athletic-adventures.com/','denver'),
        ('aa-elsewhere','Athletic Adventures','athletic-adventures-austin','athletic-adventures.com','https://athletic-adventures.com/','austin');
      INSERT INTO "CampChangeProposal"("campId","sourceUrl") VALUES ('link','${dps}')`);
    expect(await applyProviderRepairs(db)).toEqual({
      'skipped:pending-proposal': 1,
      'skipped:domain-held-by-docs': 1,
      linked: 1,
    });
    expect(await providers(db)).toMatchObject({ link: 'docs', dance: 'docs', aa: 'aa-local' });
    expect((await db.query(`SELECT name,domain FROM "Provider" WHERE id='docs'`)).rows[0]).toEqual({ name: 'Docs', domain: 'cherrycreekdance.com' });
    expect((await db.query(`SELECT state,zip FROM "Camp" WHERE id='dance'`)).rows[0]).toEqual({ state: null, zip: '' });
    expect((await db.query(`SELECT FROM "Provider"`)).rowCount).toBe(4);

    await seed(db, 'docs.google.com');
    await db.query(`INSERT INTO "Provider"(id,name,slug,domain,"communitySlug","archivedAt") VALUES
        ('aa-archived','Athletic Adventures','athletic-adventures','athletic-adventures.com','denver',now());
      UPDATE "Provider" SET "archivedAt"=now() WHERE id='dps';
      UPDATE "Camp" SET city='Littleton' WHERE id='dance'`);
    expect(await applyProviderRepairs(db)).toEqual({
      'skipped:no-sibling-provider': 1,
      'skipped:changed': 1,
      'skipped:inactive-provider': 1,
    });
    expect(await providers(db)).toMatchObject({ link: 'docs', dance: 'docs', aa: null });
    expect((await db.query(`SELECT FROM "CampChangeLog"`)).rowCount).toBe(0);
  } finally {
    db.release();
  }
}, 30_000);

it('respects drafts, prior decisions, and mismatched provider websites', async () => {
  const db = await getTestPool().connect();
  try {
    await seed(db, 'docs.google.com');
    await db.query(`UPDATE "Camp" SET "directoryStatus"='DRAFT' WHERE id='link';
      INSERT INTO "ProviderCandidate"(name,"normalizedName",domain,"communitySlug","sourceKey","sourceLabel","retrievedAt",status)
        VALUES ('Athletic Adventures','athletic adventures','athletic-adventures.com','denver','staff','Staff',now(),'REJECTED');
      INSERT INTO "Provider"(name,slug,"websiteUrl","communitySlug")
        VALUES ('Cherry Creek Dance','dance','https://unrelated.example.org/','denver')`);
    expect(await applyProviderRepairs(db)).toEqual({
      'skipped:changed': 1, 'skipped:prior-lead': 1, 'skipped:domain-conflict': 1,
    });
    expect(await providers(db)).toMatchObject({ link: 'docs', dance: 'docs', aa: null });
  } finally {
    db.release();
  }
});
