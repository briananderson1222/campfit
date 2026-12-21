import { afterAll, beforeAll, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { getAdminCampDetail, getAdminCampsWithQuality } from '@/lib/admin/camp-repository';
import { getProviders, getProviderCamps } from '@/lib/admin/provider-repository';
import { listingGeography } from '@/lib/admin/metrics-repository';
import { applyCommunityRelease, applyCommunityFollowUp } from '@/scripts/communities-2027';

beforeAll(assertTestDatabase);
afterAll(closeTestPool);

it('publishes only new programs, respecting staff decisions, partial calendars and reruns', async () => {
  const db = await getTestPool().connect();
  const reset = async () => {
    await db.query('TRUNCATE "Camp","Provider","ProviderCandidate","SchoolCalendar" CASCADE');
    await db.query(`DELETE FROM "CatalogRelease" WHERE name LIKE 'communities-2027-%'`);
  };
  try {
    await reset();
    await db.query(`INSERT INTO "ProviderCandidate"(name,"normalizedName","sourceKey","sourceLabel","retrievedAt",status)
      VALUES ('Girlstart','girlstart','austin-camp-programs','Austin',now(),'REJECTED')`);
    await applyCommunityRelease(db);
    await applyCommunityFollowUp(db);
    expect((await db.query('SELECT count(*)::int n FROM "SchoolCalendar" WHERE partial AND status=\'PUBLISHED\'')).rows[0].n).toBe(4);
    const areas = await db.query(`SELECT DISTINCT "communitySlug" FROM "Camp" WHERE "directoryStatus"='PUBLISHED'
      AND "dataConfidence"='PLACEHOLDER' AND "registrationStatus"='UNKNOWN' ORDER BY 1`);
    expect(areas.rows.map(r => r.communitySlug)).toEqual(['albuquerque','austin']);
    expect((await db.query(`SELECT FROM "Camp" WHERE "organizationName"='Girlstart'`)).rowCount).toBe(0);
    expect((await db.query(`SELECT FROM "Camp" WHERE slug='austin-carver-museum-summer-camp' AND "directoryStatus"='DRAFT'`)).rowCount).toBe(1);
    const listings = await getAdminCampsWithQuality('active', ['austin','albuquerque']);
    const publicCount = listings.filter(c => c.directoryStatus === 'PUBLISHED').length;
    expect((await listingGeography()).reduce((sum, row) => sum + row.camps, 0)).toBe(publicCount);
    const ids = new Set<string>();
    for (const provider of await getProviders(['austin','albuquerque'])) {
      for (const listing of await getProviderCamps(provider.id)) {
        const detail = await getAdminCampDetail(listing.id);
        expect(detail?.provider?.id).toBe(provider.id);
        expect(detail?.communitySlug).toBe(provider.communitySlug);
        ids.add(listing.id);
      }
    }
    expect(ids).toEqual(new Set(listings.map(c => c.id)));
    const before = await db.query(`UPDATE "Camp" SET "directoryStatus"='DRAFT' RETURNING id`);
    await applyCommunityRelease(db);
    await applyCommunityFollowUp(db);
    expect((await db.query(`SELECT FROM "Camp" WHERE "directoryStatus"='DRAFT'`)).rowCount).toBe(before.rowCount);
    expect((await db.query('SELECT FROM "Camp"')).rowCount).toBe(before.rowCount);
  } finally {
    await reset();
    db.release();
  }
}, 30_000);
