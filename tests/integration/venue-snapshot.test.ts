import { createHash } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { buildSnapshotSourceRef, createInMemorySnapshotStore, type Snapshot } from '@kontourai/traverse/fetch';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { getPool } from '@/lib/db';
import { loadVenueSnapshot } from '@/lib/admin/venue-snapshot';

const TABLES = '"Camp","Provider","CampChangeProposal","CampChangeLog"';
beforeAll(assertTestDatabase);
afterAll(async () => {
  try {
    await assertTestDatabase();
    await getTestPool().query(`TRUNCATE ${TABLES} CASCADE`);
  } finally {
    await closeTestPool();
  }
});

const url = 'https://dreambigdaycamp.com/programs/baseball-camp/';
const fetchedAt = new Date(Date.now() - 3 * 864e5).toISOString();
const body = '<main><iframe src="https://maps.google.com/maps?q=Cook%20Park%2C%20Denver%2C%20CO%2C%20USA&amp;output=embed"></iframe></main>';
const snapshot: Snapshot = {
  sourceId: 'baseball', url, body, contentType: 'html', status: 200, fetchedAt,
  bodyHash: createHash('sha256').update(body).digest('hex'),
};
const ref = buildSnapshotSourceRef(snapshot);
const store = createInMemorySnapshotStore();

beforeEach(async () => {
  const db = getTestPool();
  await db.query(`TRUNCATE ${TABLES} CASCADE`);
  await store.put(snapshot);
  await db.query(`INSERT INTO "Provider"(id,name,slug,"communitySlug","websiteUrl") VALUES ('p','Dream Big','p','denver','https://dreambigdaycamp.com')`);
  await db.query(
    `INSERT INTO "Camp"(id,slug,name,"communitySlug","websiteUrl","providerId",city,address,"campType",category) VALUES
      ('baseball','baseball','Baseball Camp','denver',$1,'p','Denver','','SUMMER_DAY','SPORTS')`,
    [url],
  );
});

const propose = (status: string, at = 'now()', sourceUrl = url) =>
  getTestPool().query(
    `INSERT INTO "CampChangeProposal"("campId","sourceUrl",status,"proposedChanges","snapshotRef","snapshotBodyHash","createdAt")
     VALUES ('baseball',$1,$2,'{}',$3,$4,${at})`,
    [sourceUrl, status, ref, snapshot.bodyHash],
  );

it('reads the venue from the saved page of the exact current program URL, in the authorized community only', async () => {
  await propose('APPROVED');
  expect(await loadVenueSnapshot('baseball', 'denver', { db: getPool(), store })).toEqual({
    status: 'found', venue: 'Cook Park, Denver, CO', source: url, checked: fetchedAt.slice(0, 10),
  });
  expect(await loadVenueSnapshot('baseball', 'austin', { db: getPool(), store })).toEqual({ status: 'unavailable' });
});

it('ignores rejected reviews, other URLs, stale captures and pages saved before the website changed', async () => {
  await propose('REJECTED');
  await propose('APPROVED', `now() - interval '600 days'`);
  await propose('APPROVED', 'now()', url + 'old/');
  expect(await loadVenueSnapshot('baseball', 'denver', { db: getPool(), store })).toEqual({ status: 'unavailable' });

  await propose('PENDING');
  await getTestPool().query(
    `INSERT INTO "CampChangeLog"("campId","fieldName","changedBy","oldValue","newValue","changedAt") VALUES ('baseball','websiteUrl','editor','"x"','"y"',now())`,
  );
  expect(await loadVenueSnapshot('baseball', 'denver', { db: getPool(), store })).toEqual({ status: 'unavailable' });
});

it('is unavailable for an unpublished listing', async () => {
  await propose('APPROVED');
  await getTestPool().query(`UPDATE "Camp" SET "directoryStatus"='DRAFT' WHERE id='baseball'`);
  expect(await loadVenueSnapshot('baseball', 'denver', { db: getPool(), store })).toEqual({ status: 'unavailable' });
});
