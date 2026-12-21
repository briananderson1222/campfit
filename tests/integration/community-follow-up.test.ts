import type { PoolClient } from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import {
  COMMUNITY_FOLLOW_UP_SLUGS, applyCommunityFollowUp, applyCommunityRelease, followUpMarker, queueCommunityLeads,
} from '@/scripts/communities-2027';
import { sessionDraftSources } from '@/lib/admin/aftercare-drafts';

beforeAll(assertTestDatabase);
afterAll(closeTestPool);

const invention = ['albuquerque-camp-invention-joe-harris-elementary',
  'albuquerque-camp-invention-ernest-stapleton-elementary', 'albuquerque-camp-invention-saint-therese'];
const southAustin = 'austin-steve-and-kates-camp-austin-south';
const reset = (db: PoolClient) => db.query(`TRUNCATE "Camp","Provider","ProviderCandidate","SchoolCalendar" CASCADE;
  DELETE FROM "CatalogRelease" WHERE name LIKE 'communities-2027-%'`);
const count = async (db: PoolClient, sql: string, params: unknown[] = []) =>
  (await db.query(`SELECT count(*)::int n FROM ${sql}`, params)).rows[0].n as number;
const snapshot = (db: PoolClient) => db.query(`SELECT c.id, c.slug, c."directoryStatus", c."archivedAt", c."providerId", c."communitySlug",
    (SELECT count(*) FROM "CampSchedule" s WHERE s."campId"=c.id) sessions
  FROM "Camp" c ORDER BY c.slug`).then((r) => r.rows);

// Production today: Denver already lists both national providers, and the
// first release ran and skipped their Albuquerque and Austin programs.
async function seedDenver(db: PoolClient) {
  const providers = await db.query<{ id: string; name: string }>(`INSERT INTO "Provider"(name,slug,"websiteUrl",domain,city,"communitySlug","contactEmail")
    VALUES ('Camp Invention','camp-invention','https://www.invent.org/','invent.org','Denver','denver','denver@invent.example'),
      ('Steve & Kate''s Camp','steve-kate-s-camp','https://steveandkatescamp.com/','steveandkatescamp.com','Denver','denver','denver@sk.example')
    RETURNING id, name`);
  for (const p of providers.rows)
    await db.query(`INSERT INTO "Camp"(slug,name,"providerId","organizationName","communitySlug","websiteUrl","directoryStatus","campType",category)
      VALUES ($1,$2,$3,$4,'denver',$5,'PUBLISHED','SUMMER_DAY','STEM')`,
      [`denver-${p.id}`, `${p.name} Denver`, p.id, p.name,
        p.name === 'Camp Invention' ? 'https://www.invent.org/program-search/camp-invention/co/1' : 'https://steveandkatescamp.com/denver/']);
  return new Map(providers.rows.map((p) => [p.name, p.id]));
}

it('lists only real, valid drafts and records one marker per slug', () => {
  const slugs = new Set(sessionDraftSources.flatMap((s) => s.drafts.map((d) => d.slug)));
  expect(sessionDraftSources.flatMap((s) => s.errors)).toEqual([]);
  expect([...COMMUNITY_FOLLOW_UP_SLUGS].filter((s) => !slugs.has(s))).toEqual([]);
  for (const slug of [...invention, southAustin]) expect(COMMUNITY_FOLLOW_UP_SLUGS.has(slug)).toBe(true);
  expect(followUpMarker('a')).not.toBe('communities-2027-dec20');
});

it('adds area providers beside Denver ones, keeps staff decisions and is safe to rerun', async () => {
  const db = await getTestPool().connect();
  try {
    await reset(db);
    await expect(applyCommunityFollowUp(db)).rejects.toThrow(/before the follow-up/);
    const denver = await seedDenver(db);
    await applyCommunityRelease(db);
    expect(await count(db, `"Camp" WHERE slug = ANY($1)`, [[...COMMUNITY_FOLLOW_UP_SLUGS]])).toBe(0);
    // Staff decisions on first-release programs: one archived, one unpublished.
    await db.query(`UPDATE "Camp" SET "archivedAt"=now() WHERE id=(SELECT id FROM "Camp" WHERE "communitySlug"='austin' ORDER BY slug LIMIT 1)`);
    await db.query(`UPDATE "Camp" SET "directoryStatus"='DRAFT' WHERE id=(SELECT id FROM "Camp" WHERE "communitySlug"='albuquerque' ORDER BY slug LIMIT 1)`);
    const before = await snapshot(db);
    const denverBefore = (await db.query(`SELECT * FROM "Provider" WHERE "communitySlug"='denver' ORDER BY id`)).rows;

    const outcomes = await applyCommunityFollowUp(db);
    expect(outcomes.filter((o) => [...invention, southAustin].includes(o.slug)).map((o) => o.outcome))
      .toEqual(Array(4).fill('published'));
    // Earlier listings, Denver providers and their listings are untouched.
    const after = await snapshot(db);
    expect(after.filter((c) => !COMMUNITY_FOLLOW_UP_SLUGS.has(c.slug))).toEqual(before);
    expect((await db.query(`SELECT * FROM "Provider" WHERE "communitySlug"='denver' ORDER BY id`)).rows).toEqual(denverBefore);

    // One local provider per area, same domain as Denver's, no Denver contacts.
    const local = await db.query(`SELECT p.id, p.name, p.domain, p."communitySlug", p."contactEmail",
        array_agg(c.slug ORDER BY c.slug) camps, bool_and(c."communitySlug"=p."communitySlug") same_area
      FROM "Provider" p JOIN "Camp" c ON c."providerId"=p.id
      WHERE p.domain IN ('invent.org','steveandkatescamp.com') AND p."communitySlug"<>'denver'
      GROUP BY p.id ORDER BY p.name`);
    expect(local.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'Camp Invention', domain: 'invent.org', communitySlug: 'albuquerque', contactEmail: null, camps: [...invention].sort(), same_area: true }),
      expect.objectContaining({ name: "Steve & Kate's Camp", domain: 'steveandkatescamp.com', communitySlug: 'austin', contactEmail: null, camps: [southAustin], same_area: true }),
    ]));
    expect(local.rows.map((p) => p.id)).not.toContain(denver.get('Camp Invention'));
    expect(await count(db, `"Camp" WHERE slug = ANY($1) AND "directoryStatus"='PUBLISHED' AND "dataConfidence"='PLACEHOLDER'
      AND EXISTS (SELECT FROM "CampSchedule" s WHERE s."campId"="Camp".id)`, [invention])).toBe(3);
    expect(await count(db, `"CampSchedule" s JOIN "Camp" c ON c.id=s."campId" WHERE c.slug=$1`, [southAustin])).toBe(0);

    // Reruns change nothing, even after staff delete or unpublish a follow-up program.
    await db.query(`DELETE FROM "Camp" WHERE slug=$1`, [invention[0]]);
    await db.query(`UPDATE "Camp" SET "directoryStatus"='DRAFT' WHERE slug=$1`, [southAustin]);
    const edited = await snapshot(db);
    const providers = await count(db, `"Provider"`);
    const rerun = await applyCommunityFollowUp(db);
    expect(rerun.every((o) => o.outcome === 'done')).toBe(true);
    await applyCommunityRelease(db);
    expect(await snapshot(db)).toEqual(edited);
    expect(await count(db, `"Provider"`)).toBe(providers);
  } finally {
    await reset(db);
    db.release();
  }
}, 60_000);

it('skips a program whose area has an unsettled lead, a merged or unclear provider, or a local listing', async () => {
  const db = await getTestPool().connect();
  try {
    await reset(db);
    await seedDenver(db);
    await applyCommunityRelease(db);
    await db.query(`INSERT INTO "ProviderCandidate"(name,"normalizedName",domain,"communitySlug","sourceKey","sourceLabel","retrievedAt",status)
      VALUES ('Steve & Kate''s Camp','steve & kate''s camp','steveandkatescamp.com','austin','austin-camp-programs','Austin',now(),'PENDING')`);
    // An archived Albuquerque listing of the same organization that staff left without a provider.
    await db.query(`INSERT INTO "Camp"(slug,name,"organizationName","communitySlug","directoryStatus","archivedAt","campType",category)
      VALUES ('abq-old-invention','Old Camp Invention','Camp Invention','albuquerque','DRAFT',now(),'SUMMER_DAY','STEM')`);
    const before = await snapshot(db);
    const outcomes = await applyCommunityFollowUp(db, new Set([...invention, southAustin]));
    expect(Object.fromEntries(outcomes.map((o) => [o.slug, o.outcome]))).toMatchObject({
      [southAustin]: 'skipped', [invention[0]]: 'skipped', [invention[1]]: 'skipped', [invention[2]]: 'skipped',
    });
    expect(await snapshot(db)).toEqual(before);
    expect(await count(db, `"Provider" WHERE "communitySlug" IN ('albuquerque','austin') AND domain IN ('invent.org','steveandkatescamp.com')`)).toBe(0);
    // Same name in the area but another domain: not a safe match either.
    await reset(db);
    await seedDenver(db);
    await applyCommunityRelease(db);
    await db.query(`INSERT INTO "Provider"(name,slug,"websiteUrl",domain,"communitySlug")
      VALUES ('Camp Invention','camp-invention-abq','https://other.example/','other.example','albuquerque')`);
    const unclear = await applyCommunityFollowUp(db, new Set([invention[2]]));
    expect(unclear).toMatchObject([{ slug: invention[2], outcome: 'skipped', reason: expect.stringMatching(/unclear/) }]);
    // An archived Austin branch on the same domain stays archived and gets nothing.
    await db.query(`INSERT INTO "Provider"(name,slug,"websiteUrl",domain,"communitySlug","archivedAt")
      VALUES ('Steve & Kate''s Camp','sk-austin','https://steveandkatescamp.com/','steveandkatescamp.com','austin',now())`);
    const archived = await applyCommunityFollowUp(db, new Set([southAustin]));
    expect(archived).toMatchObject([{ slug: southAustin, outcome: 'skipped' }]);
    expect(await count(db, `"Camp" WHERE slug=$1`, [southAustin])).toBe(0);
  } finally {
    await reset(db);
    db.release();
  }
}, 60_000);

it('reuses exact local providers and imports every vetted branch on a fresh install', async () => {
  const db = await getTestPool().connect();
  try {
    // A fresh install must produce the same local branches as an upgrade.
    await reset(db);
    await applyCommunityRelease(db);
    const outcomes = await applyCommunityFollowUp(db);
    expect(outcomes.filter(o => o.outcome !== 'published')).toEqual([]);
    const fresh = await snapshot(db);
    expect(fresh.filter((c) => COMMUNITY_FOLLOW_UP_SLUGS.has(c.slug))).toHaveLength(COMMUNITY_FOLLOW_UP_SLUGS.size);
    const groups = await db.query(`SELECT domain, "communitySlug" FROM "Provider" WHERE domain IS NOT NULL
      GROUP BY domain, "communitySlug" HAVING count(*) > 1`);
    expect(groups.rows).toEqual([]);
    for (const draft of sessionDraftSources.flatMap(s => s.drafts).filter(d => COMMUNITY_FOLLOW_UP_SLUGS.has(d.slug))) {
      const [row] = (await db.query(`SELECT p."communitySlug", c."directoryStatus", c.state, c.city, p.name,
          (SELECT count(*)::int FROM "CampSchedule" s WHERE s."campId"=c.id) sessions
        FROM "Camp" c JOIN "Provider" p ON p.id=c."providerId" AND p."communitySlug"=c."communitySlug"
        WHERE c.slug=$1`, [draft.slug])).rows;
      expect(row, draft.slug).toEqual({ communitySlug: draft.communitySlug, directoryStatus: 'PUBLISHED',
        state: draft.state, city: draft.city, name: draft.provider, sessions: draft.sessions.length });
    }
    expect((await applyCommunityFollowUp(db)).every(o => o.outcome === 'done')).toBe(true);
    expect(await snapshot(db)).toEqual(fresh);

    // An approved local provider with the same name and domain gets the programs.
    await reset(db);
    await seedDenver(db);
    await applyCommunityRelease(db);
    const { rows: [abq] } = await db.query<{ id: string }>(`INSERT INTO "Provider"(name,slug,"websiteUrl",domain,"communitySlug")
      VALUES ('Camp Invention','camp-invention-abq','https://www.invent.org/','invent.org','albuquerque') RETURNING id`);
    await db.query(`INSERT INTO "ProviderCandidate"(name,"normalizedName",domain,"communitySlug","sourceKey","sourceLabel","retrievedAt",status,"approvedProviderId")
      VALUES ('Camp Invention','camp invention','invent.org','albuquerque','albuquerque-camp-programs','Albuquerque',now(),'APPROVED',$1)`, [abq.id]);
    await applyCommunityFollowUp(db, new Set(invention));
    expect((await db.query(`SELECT DISTINCT "providerId" FROM "Camp" WHERE slug = ANY($1)`, [invention])).rows).toEqual([{ providerId: abq.id }]);
    expect(await count(db, `"Provider" WHERE "communitySlug"='albuquerque' AND domain='invent.org'`)).toBe(1);
  } finally {
    await reset(db);
    db.release();
  }
}, 60_000);

it('queues the three research leads once, honoring a previous rejection', async () => {
  const db = await getTestPool().connect();
  try {
    await reset(db);
    await db.query(`INSERT INTO "ProviderCandidate"(name,"normalizedName",domain,"communitySlug","sourceKey","sourceLabel","retrievedAt",status)
      VALUES ('SOL Forest School','sol forest school','solforestschool.com','albuquerque','albuquerque-camp-programs','Albuquerque',now(),'REJECTED')`);
    await queueCommunityLeads(db);
    const pending = await db.query(`SELECT domain FROM "ProviderCandidate" WHERE status='PENDING'
      AND "communitySlug"='albuquerque' AND "provenanceExcerpt" IS NOT NULL ORDER BY domain`);
    expect(pending.rows.map(r => r.domain)).toEqual(['golobos.com', 'tai-albuquerque.org']);
    await db.query(`DELETE FROM "ProviderCandidate" WHERE status='PENDING'`);
    await queueCommunityLeads(db);
    expect(await count(db, '"ProviderCandidate"')).toBe(1);
    expect(await count(db, '"Provider"')).toBe(0);
    expect(await count(db, '"Camp"')).toBe(0);
  } finally {
    await reset(db);
    db.release();
  }
});
