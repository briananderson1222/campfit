import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { catalogFindings, type Finding } from '@/lib/admin/catalog-checks';
import { applyCatalogFix } from '@/lib/admin/catalog-fixes';

beforeAll(assertTestDatabase);
afterAll(async () => {
  try {
    await assertTestDatabase();
    await getTestPool().query('TRUNCATE "Camp","Provider","CatalogPageCheck" CASCADE');
  } finally {
    await closeTestPool();
  }
});

const admin = { email: 'admin@campfit.test', isAdmin: true, communities: [] as string[] };
const moderator = { email: 'moderator@campfit.test', isAdmin: false, communities: ['denver'] };
let season = 0;
let year = 0;

beforeEach(async () => {
  const db = getTestPool();
  // A complete past calendar year, independent of the September directory rollover.
  season = (await db.query<{ y: number }>(`SELECT extract(year FROM current_date)::int - 1 y`)).rows[0].y;
  year = season + 2;
  await db.query(`TRUNCATE "Camp","Provider","CatalogPageCheck","CampChangeLog" CASCADE;
    INSERT INTO "Provider"(id,name,slug,"communitySlug","websiteUrl","archivedAt") VALUES
      ('river','River Arts Studio LLC','river','denver','https://www.riverarts.org',NULL),
      ('river-old','River Arts Studio','river-old','denver','https://riverarts.org/old',now()),
      ('river-austin','River Arts Studio','river-austin','austin','https://riverarts.org',NULL),
      ('docs','Docs','docs','denver',NULL,NULL),
      ('jumbula','Jumbula Club','jumbula','denver','https://jumbula.com/club',NULL),
      ('twin-a','Twin Camps','twin-a','denver','https://twin.example.org',NULL),
      ('twin-b','Twin Camps Two','twin-b','denver','https://twin.example.org/two',NULL);
    INSERT INTO "Camp"(id,slug,name,"communitySlug","websiteUrl","applicationUrl","organizationName","providerId","campType",category) VALUES
      ('unlinked','unlinked','Pottery','denver','https://riverarts.org/pottery',NULL,'River Arts Studio',NULL,'SUMMER_DAY','ARTS'),
      ('generic','generic','Clay','denver','https://riverarts.org/clay',NULL,'River Arts Studio, Inc.','docs','SUMMER_DAY','ARTS'),
      ('no-org','no-org','Glaze','denver','https://riverarts.org/glaze',NULL,NULL,NULL,'SUMMER_DAY','ARTS'),
      ('other-org','other-org','Kiln','denver','https://riverarts.org/kiln',NULL,'River Arts Center',NULL,'SUMMER_DAY','ARTS'),
      ('shared','shared','Club','denver','https://jumbula.com/club/camp',NULL,'Jumbula Club',NULL,'SUMMER_DAY','ARTS'),
      ('twin','twin','Twins','denver','https://twin.example.org/camp',NULL,'Twin Camps',NULL,'SUMMER_DAY','ARTS'),
      ('pending','pending','Wheel','denver','https://riverarts.org/wheel',NULL,'River Arts Studio',NULL,'SUMMER_DAY','ARTS'),
      ('austin','austin','Paint','austin','https://riverarts.org/paint',NULL,'River Arts Studio',NULL,'SUMMER_DAY','ARTS'),
      ('booking','booking','Dance','denver','https://reg.example.org/camp','https://reg.example.org/book?season=${season}',NULL,'river','SUMMER_DAY','ARTS'),
      ('booking-live','booking-live','Ballet','denver','https://reg.example.org/ballet','https://reg.example.org/book?season=${season}&c=2',NULL,'river','SUMMER_DAY','ARTS'),
      ('booking-only','booking-only','Tap','denver','https://reg.example.org/book?season=${season}&c=3','https://reg.example.org/book?season=${season}&c=3',NULL,'river','SUMMER_DAY','ARTS');
    INSERT INTO "CampSchedule"("campId",label,"startDate","endDate") VALUES
      ('booking-live','Winter',make_date(${season},12,28),current_date + 7);
    INSERT INTO "CampChangeProposal"("campId","sourceUrl","proposedChanges") VALUES
      ('pending','https://riverarts.org/wheel','{"providerId":{"old":null,"new":"river","mode":"update"}}')`);
});

const fixes = async (scope?: string[]) =>
  new Map((await catalogFindings(scope, year)).findings.filter((f) => f.fix).map((f) => [f.id + ':' + f.kind, f]));
const apply = (f: Finding, actor = admin) =>
  applyCatalogFix(actor, { campId: f.id, action: f.fix!.action, version: f.fix!.version }, year);

it('suggests only unambiguous provider links and expired booking removals, with evidence', async () => {
  const found = await fixes();
  expect([...found.keys()].sort()).toEqual([
    'austin:provider',
    'booking:booking',
    'generic:provider',
    'pending:provider',
    'unlinked:provider',
  ]);
  expect(found.get('unlinked:provider')!.fix).toMatchObject({
    action: 'link-provider',
    label: 'Link to River Arts Studio LLC',
    evidence: [{ icon: 'domain' }, { icon: 'organization' }, { icon: 'community' }],
  });
  expect(found.get('pending:provider')!.fix!.held).toBe('A pending change review covers this field');
  expect(found.get('booking:booking')!.fix).toMatchObject({ action: 'clear-booking', label: `Remove the ${season} registration link` });
  // Each listing without a provider is still reported, fix or not.
  const unlinked = (await catalogFindings(['denver'], year)).findings.filter((f) => f.detail === 'No provider linked');
  expect(unlinked.map((f) => f.id).sort()).toEqual(['no-org', 'other-org', 'pending', 'shared', 'twin', 'unlinked']);
  // A moderator's report holds no other community's listings or providers.
  expect(JSON.stringify(await catalogFindings(['austin'], year))).not.toContain('River Arts Studio LLC');
});

it('applies a fix once through the audited writer and refuses scope, stale, held and merged requests', async () => {
  const db = getTestPool();
  const found = await fixes();
  const link = found.get('unlinked:provider')!;
  expect(await applyCatalogFix(admin, { campId: link.id, action: 'link-provider', version: 'x' }, year)).toEqual({ status: 'invalid' });
  expect(await applyCatalogFix(admin, { campId: link.id, action: 'delete-camp', version: link.fix!.version }, year)).toEqual({ status: 'invalid' });
  expect(await apply(found.get('austin:provider')!, moderator)).toEqual({ status: 'forbidden' });
  expect(await apply(found.get('pending:provider')!)).toEqual({ status: 'held' });
  // The version pins the action: another fix's version does not apply.
  expect(
    await applyCatalogFix(admin, { campId: link.id, action: 'clear-booking', version: link.fix!.version }, year),
  ).toEqual({ status: 'stale' });

  expect(await apply(link, moderator)).toEqual({ status: 'applied' });
  const camp = await db.query(`SELECT "providerId" FROM "Camp" WHERE id='unlinked'`);
  expect(camp.rows[0].providerId).toBe('river');
  const log = await db.query(`SELECT "fieldName","oldValue","newValue","changedBy" FROM "CampChangeLog" WHERE "campId"='unlinked'`);
  expect(log.rows).toEqual([{ fieldName: 'providerId', oldValue: null, newValue: '"river"', changedBy: moderator.email }]);
  // A second click finds nothing left to fix.
  expect(await apply(link)).toEqual({ status: 'stale' });

  // Any edit to the listing after it was shown makes the suggestion stale.
  const generic = found.get('generic:provider')!;
  await db.query(`UPDATE "Camp" SET description='Edited', "updatedAt"=now() + interval '1 second' WHERE id='generic'`);
  expect(await apply(generic)).toEqual({ status: 'stale' });
  // So does a change to the chosen provider, or its archiving.
  const austin = found.get('austin:provider')!;
  await db.query(`UPDATE "Provider" SET "archivedAt"=now() WHERE id='river-austin'`);
  expect(await apply(austin)).toEqual({ status: 'stale' });

  // A review opened after the page was shown holds the fix.
  const booking = found.get('booking:booking')!;
  await db.query(`INSERT INTO "CampChangeProposal"("campId","sourceUrl","proposedChanges")
    VALUES ('booking','https://reg.example.org/camp','{"applicationUrl":{"old":null,"new":null,"mode":"update"}}')`);
  expect(await apply(booking)).toEqual({ status: 'held' });
  await db.query(`UPDATE "CampChangeProposal" SET status='REJECTED' WHERE "campId"='booking'`);
  expect(await apply(booking)).toEqual({ status: 'applied' });
  const cleared = await db.query(`SELECT "applicationUrl","websiteUrl" FROM "Camp" WHERE id='booking'`);
  expect(cleared.rows[0]).toEqual({ applicationUrl: null, websiteUrl: 'https://reg.example.org/camp' });
  const removed = await db.query(`SELECT "oldValue","newValue" FROM "CampChangeLog" WHERE "campId"='booking'`);
  expect(removed.rows).toEqual([{ oldValue: JSON.stringify(`https://reg.example.org/book?season=${season}`), newValue: null }]);

  // An archived, merged or unpublished listing has nothing to apply.
  await db.query(`UPDATE "Camp" SET "providerId"=NULL, "organizationName"='River Arts Studio' WHERE id='no-org'`);
  const late = (await fixes()).get('no-org:provider')!;
  await db.query(`UPDATE "Camp" SET "mergedIntoId"='unlinked' WHERE id='no-org'`);
  expect(await apply(late)).toEqual({ status: 'missing' });
  await db.query(`UPDATE "Camp" SET "mergedIntoId"=NULL, "directoryStatus"='DRAFT' WHERE id='no-org'`);
  expect(await apply(late)).toEqual({ status: 'missing' });
  expect((await db.query(`SELECT "providerId" FROM "Camp" WHERE id='no-org'`)).rows[0].providerId).toBeNull();
});

it('fills only reviewed blanks after an unrelated edit and rejects later conflicts and out-of-scope approvals', async () => {
  const db = getTestPool();
  const { repairs } = await import('../../data/venue-repairs/denver-2027.json');
  const r = repairs.find(r => r.slug.startsWith('asbury-'))!;
  await db.query(`UPDATE "Camp" SET slug=$1, "websiteUrl"=$2, city=$3, address='', state=NULL, zip=NULL WHERE id='no-org'`,
    [r.slug, r.url, r.city]);
  await db.query(`INSERT INTO "CampChangeLog" ("campId","fieldName","changedBy","newValue") VALUES
    ('no-org','city','editor','"Denver"')`);
  const key = 'no-org:correction';
  const suggestion = (await fixes()).get(key)!;
  expect(suggestion.fix?.action).toBe('fill-venue');
  expect(await apply(suggestion, { ...moderator, communities: ['austin'] })).toEqual({ status: 'forbidden' });
  await db.query(`INSERT INTO "CampChangeProposal" (id,"campId","sourceUrl","proposedChanges")
    VALUES ('addr','no-org','https://example.org','{"zip":{"old":null,"new":"80205"}}')`);
  expect(await apply(suggestion)).toEqual({ status: 'held' });
  await db.query(`UPDATE "CampChangeProposal" SET "proposedChanges"='{"description":{"new":"Art"}}' WHERE id='addr'`);
  await db.query(`UPDATE "Camp" SET zip='80205' WHERE id='no-org'`);
  expect(await apply(suggestion)).toEqual({ status: 'stale' });
  await db.query(`UPDATE "Camp" SET zip=NULL WHERE id='no-org'`);
  await db.query(`INSERT INTO "CampChangeLog" ("campId","fieldName","changedBy","newValue") VALUES
    ('no-org','address','editor','null')`);
  expect((await fixes()).has(key)).toBe(false);
  await db.query(`DELETE FROM "CampChangeLog" WHERE "campId"='no-org' AND "fieldName"='address'`);
  await db.query(`INSERT INTO "ReviewFlag" (id,"entityType","entityId",comment,"createdBy") VALUES ('fee','CAMP','no-org','Confirm the fee','editor')`);
  const beside = (await fixes()).get(key)!;
  expect(beside.fix?.held).toBeUndefined();
  expect(beside.notes?.some(n => n.icon === 'flag' && n.text.endsWith('Confirm the fee'))).toBe(true);
  // A flag that questions the venue, added after the page was shown, stops the approval.
  await db.query(`UPDATE "ReviewFlag" SET comment='The camp moved' WHERE id='fee'`);
  expect(await apply(beside)).toEqual({ status: 'stale' });
  await db.query(`UPDATE "ReviewFlag" SET comment='Confirm the fee' WHERE id='fee'`);
  const fresh = (await fixes()).get(key)!;
  expect(await apply(fresh, moderator)).toEqual({ status: 'applied' });
  expect((await db.query(`SELECT address,city,state,zip FROM "Camp" WHERE id='no-org'`)).rows[0])
    .toEqual({ address: r.address, city: r.city, state: r.state, zip: r.zip });
  expect((await db.query(`SELECT "fieldName" FROM "CampChangeLog" WHERE "campId"='no-org' AND "changedBy"=$1 ORDER BY 1`,
    [moderator.email])).rows.map(r => r.fieldName)).toEqual(['address', 'state', 'zip']);
  expect((await catalogFindings()).findings.some(f => f.id === 'no-org' && f.kind === 'correction')).toBe(false);
  expect(await apply(fresh)).toEqual({ status: 'stale' });
});
