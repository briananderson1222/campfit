import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { getPool } from '@/lib/db';
import { suggestFixes } from '@/lib/admin/catalog-fix-rules';
import { applyCatalogFix, fixVersion, loadFixFacts } from '@/lib/admin/catalog-fixes';
import { loadVenueFills, loadVenueHints } from '@/lib/admin/venue-hints';

const TABLES = '"Camp","Provider","ReviewFlag","SurfaceClaimDefinition","SurfaceVerificationEvent"';
beforeAll(assertTestDatabase);
afterAll(async () => {
  try {
    await assertTestDatabase();
    await getTestPool().query(`TRUNCATE ${TABLES} CASCADE`);
  } finally {
    await closeTestPool();
  }
});

const admin = { email: 'admin@campfit.test', isAdmin: true, communities: [] as string[] };
const YEAR = 2027;
const recent = new Date(Date.now() - 7 * 864e5).toISOString();
const page = (text: string) => JSON.stringify({ address: { excerpt: text, sourceUrl: 'https://riverarts.org/camp', approvedAt: recent } });

beforeEach(async () => {
  const db = getTestPool();
  await db.query(`TRUNCATE ${TABLES} CASCADE`);
  await db.query(`INSERT INTO "Provider"(id,name,slug,"communitySlug","websiteUrl") VALUES
      ('p','River Arts','p','denver','https://riverarts.org'), ('q','Clay Co','q','denver','https://clay.example.org')`);
  await db.query(
    `INSERT INTO "Camp"(id,slug,name,"communitySlug","websiteUrl","providerId",city,address,state,zip,"fieldSources","campType",category) VALUES
      ('donor','donor','Pottery Camp','denver','https://clay.example.org/camp','q','Denver','1200 Federal Boulevard','CO','80204',NULL,'SUMMER_DAY','ARTS'),
      ('unverified','unverified','Kiln Camp','denver','https://clay.example.org/kiln','q','Denver','1300 Federal Blvd','CO','80204',NULL,'SUMMER_DAY','ARTS'),
      ('street','street','Clay Camp','denver','https://riverarts.org/clay','p','Denver','1200 Federal Blvd',NULL,NULL,NULL,'SUMMER_DAY','ARTS'),
      ('near','near','Wheel Camp','denver','https://riverarts.org/wheel','p','Denver','1300 Federal Blvd',NULL,NULL,NULL,'SUMMER_DAY','ARTS'),
      ('austin','austin','Paint Camp','austin','https://riverarts.org/paint','p','Austin','1200 Federal Blvd',NULL,NULL,NULL,'SUMMER_DAY','ARTS'),
      ('page','page','Glaze Camp','denver','https://riverarts.org/camp','p','Denver','',NULL,NULL,$1,'SUMMER_DAY','ARTS'),
      ('tentative','tentative','Draw Camp','denver','https://riverarts.org/camp','p','Denver','',NULL,NULL,$2,'SUMMER_DAY','ARTS'),
      ('office','office','Sketch Camp','denver','https://riverarts.org/camp','p','Denver','',NULL,NULL,$3,'SUMMER_DAY','ARTS'),
      ('proposal','proposal','Paint Night','denver','https://riverarts.org/camp','p','Denver','',NULL,NULL,NULL,'SUMMER_DAY','ARTS')`,
    [
      page('Camp meets at 2020 Clay St, Denver, CO 80211 on weekdays.'),
      page('Tentative venue: 2020 Clay St, Denver, CO 80211.'),
      page('Mail registration forms to our office at 2020 Clay St, Denver, CO 80211.'),
    ],
  );
  // An approved proposal's stored location excerpt is a capture too.
  await db.query(`INSERT INTO "CampChangeProposal"("campId","sourceUrl",status,"appliedFields","proposedChanges") VALUES
    ('proposal','https://riverarts.org/camp','APPROVED',ARRAY['address'],
     '{"address":{"old":null,"new":"2020 Clay St","excerpt":"Find us at 2020 Clay St, Denver, CO 80211."}}')`);
  await db.query(`INSERT INTO "SurfaceClaimDefinition"(id,"subjectType","subjectId","claimType","fieldOrBehavior")
    VALUES ('camp.donor.field.address','camp','donor','scalar-field','address'),
           ('camp.donor.field.zip','camp','donor','scalar-field','zip'),
           ('camp.donor.field.state','camp','donor','scalar-field','state'),
           ('camp.unverified.field.address','camp','unverified','scalar-field','address')`);
  await db.query(`INSERT INTO "SurfaceVerificationEvent"("claimId",status,type,actor,method,"createdAt") VALUES
    ('camp.donor.field.address','verified','verification','staff@campfit.test','provider-review',now() - interval '1 day'),
    ('camp.donor.field.zip','verified','verification','staff@campfit.test','provider-review',now() - interval '1 day'),
    ('camp.donor.field.state','verified','verification','staff@campfit.test','provider-review',now() - interval '1 day'),
    ('camp.unverified.field.address','assumed','verification','staff@campfit.test','provider-review',now() - interval '1 day')`);
});

const ALL = ['donor', 'unverified', 'street', 'near', 'austin', 'page', 'tentative', 'office', 'proposal'];

it('reuses a verified address on the same street and parses the listing’s own stored page, never across communities', async () => {
  const hints = await loadVenueHints(getPool(), ALL);
  expect([...hints.keys()].sort()).toEqual(['page', 'proposal', 'street', 'tentative']);
  expect(hints.get('street')).toEqual({
    address: '1200 Federal Boulevard', state: 'CO', zip: '80204', source: '/admin/camps/donor', label: 'Verified on “Pottery Camp”', kind: 'shared',
  });
  expect(hints.get('page')).toMatchObject({ address: '2020 Clay St', state: 'CO', zip: '80211', source: 'https://riverarts.org/camp', kind: 'capture' });
  expect(hints.get('proposal')).toMatchObject({ address: '2020 Clay St', kind: 'capture' });
  expect(hints.get('tentative')!.label).toContain('tentative');
  // Scoped: a caller that asks only for Austin learns nothing about Denver.
  expect((await loadVenueHints(getPool(), ['austin'])).size).toBe(0);
  // No stored text leaves the hint.
  expect(JSON.stringify([...hints.values()])).not.toMatch(/weekdays|Find us|Tentative venue/);
});

it('drops a hint for a flag, a pending venue review, a staff edit or a withdrawn verification', async () => {
  const db = getTestPool();
  await db.query(`INSERT INTO "ReviewFlag"("entityType","entityId",comment,"createdBy") VALUES ('CAMP','page','Check venue','staff')`);
  await db.query(`INSERT INTO "CampChangeProposal"("campId","sourceUrl","proposedChanges")
    VALUES ('proposal','https://riverarts.org/camp','{"zip":{"old":null,"new":"80211"}}')`);
  await db.query(`INSERT INTO "CampChangeLog"("campId","fieldName","changedBy","newValue") VALUES ('tentative','address','editor','""')`);
  await db.query(`INSERT INTO "SurfaceVerificationEvent"("claimId",status,type,actor,method)
    VALUES ('camp.donor.field.address','stale','invalidation','staff@campfit.test','manual-edit')`);
  expect((await loadVenueHints(getPool(), ALL)).size).toBe(0);
});

it('applies a one-click fill from a hint through the audited writer and refuses it once the hint changes', async () => {
  const db = getTestPool();
  const facts = await loadFixFacts(getPool(), ['street', 'page', 'tentative'], false, await loadVenueFills(getPool(), ALL));
  const offered = (id: string) => suggestFixes(facts.get(id)!, YEAR).find((f) => f.action === 'fill-venue');
  // A tentative page is a manual suggestion only.
  expect(offered('tentative')).toBeUndefined();
  const street = offered('street')!;
  expect(street).toMatchObject({ fields: [['state', 'CO'], ['zip', '80204']], label: 'Fill from the verified listing' });
  const pageFix = offered('page')!;
  expect(pageFix.fields).toEqual([['address', '2020 Clay St'], ['state', 'CO'], ['zip', '80211']]);

  // The donor's verification is withdrawn after the page was shown: the locked recheck finds no hint.
  await db.query(`INSERT INTO "SurfaceVerificationEvent"("claimId",status,type,actor,method)
    VALUES ('camp.donor.field.address','stale','invalidation','staff@campfit.test','manual-edit')`);
  const version = fixVersion(facts.get('street')!, street);
  expect(await applyCatalogFix(admin, { campId: 'street', action: 'fill-venue', version }, YEAR)).toEqual({ status: 'stale' });
  expect((await db.query(`SELECT zip FROM "Camp" WHERE id='street'`)).rows[0].zip).toBeNull();

  const applied = await applyCatalogFix(admin, { campId: 'page', action: 'fill-venue', version: fixVersion(facts.get('page')!, pageFix) }, YEAR);
  expect(applied).toEqual({ status: 'applied' });
  const camp = await db.query(`SELECT address,state,zip FROM "Camp" WHERE id='page'`);
  expect(camp.rows[0]).toEqual({ address: '2020 Clay St', state: 'CO', zip: '80211' });
  const log = await db.query(`SELECT "fieldName","changedBy" FROM "CampChangeLog" WHERE "campId"='page' ORDER BY "fieldName"`);
  expect(log.rows).toEqual(['address', 'state', 'zip'].map((fieldName) => ({ fieldName, changedBy: admin.email })));
  // Nothing is left to fill, and a second click is stale.
  expect((await loadVenueHints(getPool(), ['page'])).size).toBe(0);
  expect(await applyCatalogFix(admin, { campId: 'page', action: 'fill-venue', version: fixVersion(facts.get('page')!, pageFix) }, YEAR))
    .toEqual({ status: 'stale' });
});

it('never uses skipped, rejected or unapplied location fields for a suggestion', async () => {
  const db = getTestPool();
  for (const status of ['SKIPPED', 'REJECTED', 'APPROVED']) {
    await db.query(`UPDATE "CampChangeProposal" SET status=$1, "appliedFields"=$2 WHERE "campId"='proposal'`,
      [status, status === 'APPROVED' ? ['description'] : ['address']]);
    expect((await loadVenueHints(getPool(), ['proposal'])).size).toBe(0);
  }
});

it('honors the verification lifetime, corrected evidence and concurrent donor edits', async () => {
  const db = getTestPool();
  const original = (await loadFixFacts(getPool(), ['street'])).get('street')!;
  const fix = suggestFixes(original, YEAR).find(f => f.action === 'fill-venue')!;
  const holder = await db.connect();
  try {
    await holder.query('BEGIN');
    await holder.query(`SELECT FROM "Camp" WHERE id='donor' FOR UPDATE`);
    expect(await applyCatalogFix(admin, { campId: 'street', action: 'fill-venue', version: fixVersion(original, fix) }, YEAR))
      .toEqual({ status: 'stale' });
  } finally {
    await holder.query('ROLLBACK');
    holder.release();
  }
  await db.query(`UPDATE "SurfaceVerificationEvent" SET "verifiedAt"=now()-interval '181 days' WHERE "claimId"='camp.donor.field.zip'`);
  await db.query(`UPDATE "Camp" SET "fieldSources"='{"address":{"excerpt":null,"correctedBy":"staff"}}' WHERE id='proposal'`);
  expect((await loadVenueHints(getPool(), ['street','proposal'])).size).toBe(0);
});
