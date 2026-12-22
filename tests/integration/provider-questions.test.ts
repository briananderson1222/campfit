import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { catalogFindings } from '@/lib/admin/catalog-checks';
import { withholdVenue } from '@/lib/admin/withhold-venue';
import { getCampBySlug } from '@/lib/camp-repository';
import { WITHHELD_VENUE } from '@/lib/venue';

const admin = { email: 'admin@camp.fit', isAdmin: true, communities: [] };
const moderator = { email: 'mod@camp.fit', isAdmin: false, communities: ['austin'] };
const db = getTestPool();
const clean = () => db.query('TRUNCATE "Camp","Provider","ReviewFlag" CASCADE');

beforeAll(assertTestDatabase);
beforeEach(async () => {
  await clean();
  await db.query(`
    INSERT INTO "Provider"(id,slug,name,"communitySlug","contactEmail") VALUES
      ('river','river','River Arts','denver','hi@river.example'),('far','far','Far Club','austin','far@far.example');
    INSERT INTO "Camp"(id,slug,name,"communitySlug","websiteUrl","directoryStatus","campType",category,city,address,"providerId","contactEmail",latitude,longitude) VALUES
      ('blank','blank','Clay','denver','https://river.example/clay','PUBLISHED','SUMMER_DAY','ARTS','Denver','','river',NULL,39.7,-104.9),
      ('street','street','Paint','denver','https://river.example/paint','PUBLISHED','SUMMER_DAY','ARTS','Denver','1 Main St','river',NULL,NULL,NULL),
      ('cross','cross','Swim','denver','https://swim.example','PUBLISHED','SUMMER_DAY','SPORTS','Denver','','far','swim@swim.example',NULL,NULL),
      ('draft','draft','Draft','denver','https://draft.example','DRAFT','SUMMER_DAY','ARTS','Denver','','river',NULL,NULL,NULL);
    INSERT INTO "ReviewFlag"(id,"entityType","entityId",comment,"createdBy",status) VALUES
      ('open','CAMP','street','Confirm the fee','staff','OPEN'),('shut','CAMP','street','Old note','staff','RESOLVED')`);
});
afterAll(async () => { try { await assertTestDatabase(); await clean(); } finally { await closeTestPool(); } });

const shown = async (id: string) => (await catalogFindings(['denver'], 2027)).findings.find((f) => f.id === id && f.kind === 'address')?.withhold;

it('gathers address questions and open flags for public camps, in scope', async () => {
  const { questions } = await catalogFindings(['denver'], 2027);
  expect(questions.map((q) => [q.id, q.asks.length, q.notes.map((n) => n.text), q.email, q.group?.name])).toEqual([
    ['blank', 1, [], 'hi@river.example', 'River Arts'],
    ['street', 0, ['Confirm the fee'], 'hi@river.example', 'River Arts'],
    // Another community's provider never lends its contact.
    ['cross', 1, [], 'swim@swim.example', undefined],
  ]);
  expect((await catalogFindings(['austin'], 2027)).questions).toEqual([]);
});

it('marks a private location once, in scope, and closes the gap for staff and families', async () => {
  expect(await shown('street')).toBeUndefined();
  const version = (await shown('blank'))!;
  expect(await withholdVenue(moderator, 'blank', version)).toEqual({ status: 'forbidden' });
  expect(await withholdVenue(admin, 'draft', version)).toEqual({ status: 'missing' });
  expect(await withholdVenue(admin, 'blank', 'earlier')).toEqual({ status: 'stale' });
  await db.query(`INSERT INTO "CampChangeProposal"(id,"campId","sourceUrl","proposedChanges") VALUES ('p','blank','https://river.example','{"address":{"new":"2 Oak"}}')`);
  expect(await withholdVenue(admin, 'blank', version)).toEqual({ status: 'held' });
  await db.query(`DELETE FROM "CampChangeProposal"`);
  expect(await withholdVenue(admin, 'blank', version)).toEqual({ status: 'applied' });
  expect(await withholdVenue(admin, 'blank', version)).toEqual({ status: 'stale' });

  expect((await db.query(`SELECT "fieldName","changedBy" FROM "CampChangeLog" WHERE "campId"='blank'`)).rows)
    .toEqual([{ fieldName: 'address', changedBy: admin.email }]);
  const report = await catalogFindings(['denver'], 2027);
  expect(report.findings.some((f) => f.id === 'blank' && (f.kind === 'address' || f.kind === 'venue'))).toBe(false);
  expect(report.questions.some((q) => q.id === 'blank')).toBe(false);
  expect(await getCampBySlug('blank')).toMatchObject({ address: WITHHELD_VENUE, latitude: null, longitude: null });
});

it('never replaces a street address', async () => {
  const { rows: [{ v }] } = await db.query(`SELECT "updatedAt"::text v FROM "Camp" WHERE id='street'`);
  expect(await withholdVenue(admin, 'street', v)).toEqual({ status: 'stale' });
});
