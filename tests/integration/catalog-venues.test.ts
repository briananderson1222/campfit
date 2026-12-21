import { getDirectoryHistory } from '@/lib/admin/directory-repository';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { catalogFindings } from '@/lib/admin/catalog-checks';
import { venueRelease, venueRepairs } from '@/scripts/venue-repairs-2027';

beforeAll(assertTestDatabase);
afterAll(async () => {
  try {
    await assertTestDatabase();
    await getTestPool().query('TRUNCATE "Camp","Provider","ProviderCandidate","ReviewFlag" CASCADE');
  } finally {
    await closeTestPool();
  }
});

const by = (slug: string) => venueRepairs.find((r) => r.slug === slug)!;
const held = by('art-and-nature-ages-5-6');
const done = by('bluff-lake-camp');

it('finds held reviewed venues, address gaps, existing leads and open flags in scope without writing', async () => {
  const db = getTestPool();
  await db.query(`TRUNCATE "Camp","Provider","ProviderCandidate","ReviewFlag" CASCADE`);
  await db.query(`DELETE FROM "CatalogRelease" WHERE name=$1`, [venueRelease]);
  const insert = `INSERT INTO "Camp"(id,slug,name,"communitySlug","websiteUrl","directoryStatus","campType",category,city,address,state,zip,"organizationName")
    VALUES ($1,$2,$3,$4,$5,'PUBLISHED','SUMMER_DAY','ARTS',$6,$7,$8,$9,$10)`;
  await db.query(insert, ['held', held.slug, 'Museum Camp', 'denver', held.url, held.city, held.expectedAddress, null, null, null]);
  await db.query(insert, ['done', done.slug, 'Lake Camp', 'denver', done.url, done.city, done.address, done.state, done.zip, null]);
  await db.query(insert, ['pend', 'pend', 'Soccer Camp', 'austin', 'https://soccer.example', 'Austin', 'Location TBD', null, null, null]);
  await db.query(insert, ['lead', 'lead', 'Pottery', 'austin', 'https://www.river.example/pottery', 'Austin', '1 Congress Ave', null, null, 'River Arts']);
  await db.query(`
    INSERT INTO "Provider"(id,slug,name,"communitySlug") VALUES
      ('lake','lake','Lake Club','denver'),('soccer','soccer','Soccer Club','austin');
    UPDATE "Camp" SET "providerId"='lake' WHERE id='done';
    UPDATE "Camp" SET "providerId"='soccer' WHERE id='pend';
    INSERT INTO "CampChangeProposal"(id,"campId","sourceUrl","proposedChanges") VALUES
      ('loc','held','https://museum.example','{"address":{"new":"Elsewhere"}}'),
      ('other','held','https://museum.example','{"description":{"new":"Art"}}');
    INSERT INTO "CampChangeLog"("campId","fieldName","changedBy","newValue","changedAt") VALUES
      ('held','zip','staff-fixture','null','2026-12-01T18:00:00Z');
    INSERT INTO "ProviderCandidate"(id,name,"normalizedName","websiteUrl",domain,"communitySlug","sourceKey","sourceLabel","retrievedAt",status,"reviewedAt") VALUES
      ('lead-1','River Arts','river arts','https://river.example','river.example','austin','fixture','Fixture',now(),'REJECTED','2026-11-03T18:00:00Z'),
      ('lead-2','River Arts','river arts','https://river.example','river.example','denver','fixture','Fixture',now(),'PENDING',NULL);
    INSERT INTO "ReviewFlag"(id,"entityType","entityId",comment,"createdBy","createdAt") VALUES
      ('flag-1','CAMP','lead','Check provider','staff-fixture','2026-06-01T18:00:00Z')`);
  const before = (await db.query(`SELECT count(*)::int n FROM "CampChangeLog"`)).rows[0].n;

  const denver = await catalogFindings(['denver'], 2027);
  const correction = denver.findings.filter((f) => f.kind === 'correction');
  expect(correction).toHaveLength(1);
  expect(correction[0]).toMatchObject({
    id: 'held', url: held.source, edit: '#camp-address',
    detail: 'Reviewed venue held · Address, State, ZIP',
    compare: [{ field: 'Address', current: held.expectedAddress, proposed: held.address }, { field: 'State' }, { field: 'ZIP' }],
  });
  expect(correction[0].notes).toEqual(expect.arrayContaining([
    { icon: 'release', text: 'Release not run yet' },
    { icon: 'proposal', held: true, href: '/admin/changes/loc', text: 'Pending review changes address' },
    { icon: 'proposal', held: true, href: '/admin/changes/other', text: 'Pending review of other fields' },
    { icon: 'edit', held: true, href: '/admin/camps/held#camp-address', text: 'Location edited by staff · 2026-12-01' },
  ]));
  expect(denver.findings.some((f) => f.id === 'done')).toBe(false);
  expect(JSON.stringify(denver)).not.toContain('Pottery');

  const austin = await catalogFindings(['austin'], 2027);
  expect(austin.findings.some((f) => f.kind === 'correction')).toBe(false);
  expect(austin.findings.filter((f) => f.id === 'pend').map((f) => f.kind)).toEqual(['venue']);
  expect(austin.findings.find((f) => f.id === 'lead' && f.kind === 'address')?.detail).toBe('State missing · ZIP missing');
  const provider = austin.findings.find((f) => f.id === 'lead' && f.kind === 'provider')!;
  expect(provider.notes).toEqual([
    { icon: 'history', text: 'Lead “River Arts” rejected · 2026-11-03', href: '/admin/drafts?tab=history&community=austin&q=River%20Arts' },
    { icon: 'flag', text: 'Flag · 2026-06-01 · Check provider', href: '/admin/flags?flag=flag-1' },
  ]);
  const link = new URL(provider.notes![0].href!, 'https://camp.fit').searchParams;
  const decisions = await getDirectoryHistory([link.get('community')!], link.get('q')!, link.get('entity') ?? '', 1);
  expect(decisions).toMatchObject([{ id: 'lead-1', action: 'REJECTED' }]);
  // Another community's lead and listings never appear.
  expect(JSON.stringify(austin)).not.toContain('lead-2');
  expect(JSON.stringify(austin)).not.toContain('Museum Camp');

  // Resolving the flag and holding the corrected venue clear the context.
  await db.query(`UPDATE "ReviewFlag" SET status='RESOLVED' WHERE id='flag-1'`);
  await db.query(`UPDATE "Camp" SET address=$1, state=$2, zip=$3 WHERE id='held'`, [held.address, held.state, held.zip]);
  expect((await catalogFindings(['denver'], 2027)).findings.some((f) => f.kind === 'correction')).toBe(false);
  expect((await catalogFindings(['austin'], 2027)).findings.find((f) => f.kind === 'provider')?.notes).toHaveLength(1);
  expect((await db.query(`SELECT count(*)::int n FROM "CampChangeLog"`)).rows[0].n).toBe(before);
  expect((await db.query(`SELECT FROM "CatalogRelease" WHERE name=$1`, [venueRelease])).rowCount).toBe(0);
});
