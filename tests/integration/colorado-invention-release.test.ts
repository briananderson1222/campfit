import type { PoolClient } from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import {
  applyColoradoInventionRelease, inventionListings, inventionMarker,
} from '@/scripts/colorado-invention-2027';
import { listProviderBranches } from '@/lib/admin/provider-repository';

beforeAll(assertTestDatabase);
afterAll(closeTestPool);

const slugs = inventionListings.map((l) => l.slug);
const bySlug = new Map(inventionListings.map((l) => [l.slug, l]));
const areas = [...new Set(inventionListings.map((l) => l.communitySlug))].sort();
const denverSlugs = slugs.filter((s) => s.startsWith('denver-'));
const reset = (db: PoolClient) => db.query(`TRUNCATE "Camp","Provider","ProviderCandidate" CASCADE;
  DELETE FROM "CatalogRelease" WHERE name LIKE 'colorado-invention-2027:%'`);
const count = async (db: PoolClient, sql: string, params: unknown[] = []) =>
  (await db.query(`SELECT count(*)::int n FROM ${sql}`, params)).rows[0].n as number;
const snapshot = (db: PoolClient) => db.query(`SELECT c.id, c.slug, c.name, c."directoryStatus", c."archivedAt", c."providerId",
    c."communitySlug", c.notes, (SELECT array_agg(s.id ORDER BY s.id) FROM "CampSchedule" s WHERE s."campId"=c.id) sessions
  FROM "Camp" c ORDER BY c.slug`).then((r) => r.rows);
const outcomeOf = (o: { slug: string; outcome: string }[]) => Object.fromEntries(o.map((x) => [x.slug, x.outcome]));

// Production today: Denver's provider on invent.org is named "Invent" and has
// one multi-site listing with seven sessions at other schools.
const denverSessions = [
  ['Dennison Elementary, Lakewood · Gear-Up', '2027-06-07', '2027-06-11'],
  ['Greenwood Elementary, Greenwood Village · Gear-Up', '2027-06-07', '2027-06-11'],
  ['Two Roads Charter School, Arvada · Gear-Up', '2027-06-07', '2027-06-11'],
  ['Aspen Academy, Greenwood Village · Gear-Up', '2027-06-21', '2027-06-25'],
  ['Dennison Elementary, Lakewood · Discover', '2027-06-21', '2027-06-25'],
  ['Lincoln Academy Charter School, Arvada · Gear-Up', '2027-06-21', '2027-06-25'],
  ['Denver Public Schools, site to be determined · Gear-Up', '2027-07-06', '2027-07-09'],
];
async function seedDenver(db: PoolClient, name = 'Invent', extra: string[][] = []) {
  const { rows: [provider] } = await db.query<{ id: string }>(`INSERT INTO "Provider"(name,slug,"websiteUrl",domain,city,"communitySlug","contactEmail")
    VALUES ($1,'invent','https://www.invent.org/','invent.org','Denver','denver','denver@invent.example') RETURNING id`, [name]);
  const { rows: [camp] } = await db.query<{ id: string }>(`INSERT INTO "Camp"(slug,name,"providerId","organizationName","communitySlug",city,
      "websiteUrl","directoryStatus","campType",category)
    VALUES ('camp-invention','Camp Invention',$1,'National Inventors Hall of Fame','denver','Denver',
      'https://www.invent.org/programs/camp-invention','PUBLISHED','SUMMER_DAY','STEM') RETURNING id`, [provider.id]);
  for (const [label, start, end] of [...denverSessions, ...extra])
    await db.query(`INSERT INTO "CampSchedule"(id,"campId",label,"startDate","endDate","startTime","endTime")
      VALUES (gen_random_uuid()::text,$1,$2,$3,$4,'9:00 AM','3:30 PM')`, [camp.id, label, start, end]);
  return { providerId: provider.id, campId: camp.id };
}

async function expectListings(db: PoolClient, only: string[] = slugs) {
  for (const slug of only) {
    const l = bySlug.get(slug)!;
    const { rows: [row] } = await db.query(`SELECT c.name, c.city, c.state, c.address, c.zip, c."communitySlug", c."directoryStatus",
        c."dataConfidence", c."websiteUrl", c."sourceUrl", c."morePages", c."organizationName", c.notes, p."communitySlug" "providerArea", p.domain,
        (SELECT json_agg(json_build_object('label', s.label, 'start', s."startDate"::text, 'end', s."endDate"::text,
            'from', s."startTime", 'to', s."endTime", 'price', (SELECT p.amount::int FROM "CampPricing" p WHERE p."scheduleId"=s.id))
          ORDER BY s."startDate") FROM "CampSchedule" s WHERE s."campId"=c.id) sessions,
        (SELECT json_build_object('min', a."minGrade", 'max', a."maxGrade") FROM "CampAgeGroup" a WHERE a."campId"=c.id) grades
      FROM "Camp" c JOIN "Provider" p ON p.id=c."providerId" WHERE c.slug=$1`, [slug]);
    expect(row, slug).toMatchObject({
      name: l.name, city: l.city, state: 'CO', address: l.address, zip: 'zip' in l ? l.zip : null,
      communitySlug: l.communitySlug, providerArea: l.communitySlug, domain: 'invent.org',
      directoryStatus: 'PUBLISHED', dataConfidence: 'PLACEHOLDER', websiteUrl: l.pages[0], sourceUrl: l.pages[0], morePages: l.pages.slice(1),
      organizationName: 'Camp Invention', grades: { min: l.minGrade, max: l.maxGrade },
      sessions: l.sessions.map((s) => ({ label: s.label, start: s.startDate, end: s.endDate, from: s.startTime, to: s.endTime, price: s.price.amount })),
    });
    // Staff see every week's official page in the listing notes.
    for (const page of l.pages) expect(row.notes, slug).toContain(page);
  }
}

it('publishes every school on a fresh install, one local provider per area, and is safe to rerun', async () => {
  const db = await getTestPool().connect();
  try {
    await reset(db);
    const outcomes = await applyColoradoInventionRelease(db);
    expect(outcomes.filter((o) => o.outcome !== 'published')).toEqual([]);
    expect(outcomes).toHaveLength(28);
    await expectListings(db);
    // Staff links: each area's branch on invent.org, a source note, no shared contacts.
    const branches = await listProviderBranches('invent.org', db);
    expect(branches.map((b) => b.communitySlug).sort()).toEqual(areas);
    expect(new Set(branches.map((b) => b.name))).toEqual(new Set(['Camp Invention']));
    expect(await count(db, `"ProviderChangeLog" WHERE "fieldName"='Source' AND "changedBy"='campfit-ai-review-2027'`)).toBe(areas.length);
    expect(await count(db, `"Provider" WHERE "contactEmail" IS NOT NULL`)).toBe(0);
    expect(await count(db, `"Camp" c JOIN "Provider" p ON p.id=c."providerId" WHERE p."communitySlug"<>c."communitySlug"`)).toBe(0);

    const fresh = await snapshot(db);
    expect((await applyColoradoInventionRelease(db)).every((o) => o.outcome === 'done')).toBe(true);
    expect(await snapshot(db)).toEqual(fresh);
    expect(await count(db, `"CatalogRelease" WHERE name LIKE 'colorado-invention-2027:%'`)).toBe(28);
  } finally {
    await reset(db);
    db.release();
  }
}, 60_000);

it('adds Denver schools to the existing Denver provider without touching its listing, and keeps staff decisions', async () => {
  const db = await getTestPool().connect();
  try {
    await reset(db);
    const denver = await seedDenver(db);
    const before = await snapshot(db);
    const providerBefore = (await db.query(`SELECT * FROM "Provider" WHERE id=$1`, [denver.providerId])).rows;

    const outcomes = await applyColoradoInventionRelease(db);
    expect(outcomes.filter((o) => o.outcome !== 'published')).toEqual([]);
    await expectListings(db);
    // Same provider, its name, contacts and existing listing with seven sessions unchanged.
    expect((await db.query(`SELECT DISTINCT "providerId" FROM "Camp" WHERE slug = ANY($1)`, [denverSlugs])).rows)
      .toEqual([{ providerId: denver.providerId }]);
    expect(await count(db, `"Provider" WHERE "communitySlug"='denver'`)).toBe(1);
    expect((await db.query(`SELECT * FROM "Provider" WHERE id=$1`, [denver.providerId])).rows).toEqual(providerBefore);
    expect((await snapshot(db)).filter((c) => c.slug === 'camp-invention')).toEqual(before);
    expect(await count(db, `"CampSchedule" WHERE "campId"=$1`, [denver.campId])).toBe(7);

    // Staff delete, archive and unpublish; reruns never redo or undo any of it.
    await db.query(`DELETE FROM "Camp" WHERE slug=$1`, [denverSlugs[0]]);
    await db.query(`UPDATE "Camp" SET "archivedAt"=now() WHERE slug=$1`, ['pueblo-camp-invention-villa-bella-expeditionary']);
    await db.query(`UPDATE "Camp" SET "directoryStatus"='DRAFT' WHERE slug=$1`, ['boulder-camp-invention-st-vrain-valley-schools']);
    const edited = await snapshot(db);
    const providers = await count(db, `"Provider"`);
    expect((await applyColoradoInventionRelease(db)).every((o) => o.outcome === 'done')).toBe(true);
    expect(await snapshot(db)).toEqual(edited);
    expect(await count(db, `"Provider"`)).toBe(providers);
  } finally {
    await reset(db);
    db.release();
  }
}, 60_000);

it('skips areas with unsettled leads or unclear providers and schools already listed, publishing the rest', async () => {
  const db = await getTestPool().connect();
  try {
    await reset(db);
    // Denver's invent.org provider under an unknown name, and a school staff
    // already added to the Denver listing as a session.
    await seedDenver(db, 'Inventive Kids LLC', [['Flagstone Elementary, Castle Rock · Gear-Up', '2027-06-07', '2027-06-11']]);
    await db.query(`INSERT INTO "ProviderCandidate"(name,"normalizedName",domain,"communitySlug","sourceKey","sourceLabel","retrievedAt",status)
      VALUES ('Camp Invention','camp invention','invent.org','boulder','boulder-camp-programs','Boulder',now(),'REJECTED')`);
    await db.query(`INSERT INTO "Provider"(name,slug,"websiteUrl",domain,"communitySlug","archivedAt")
      VALUES ('Camp Invention','camp-invention-pueblo','https://www.invent.org/','invent.org','pueblo',now())`);
    await db.query(`INSERT INTO "Provider"(name,slug,"websiteUrl",domain,"communitySlug")
      VALUES ('Camp Invention','camp-invention-durango','https://camp-invention.example/','camp-invention.example','durango')`);
    // A Summit County listing of Frisco's week 2 page made by staff, no provider.
    await db.query(`INSERT INTO "Camp"(slug,name,"communitySlug","websiteUrl","directoryStatus","campType",category)
      VALUES ('frisco-inventors','Frisco inventors week','summit-county','https://www.invent.org/program-search/camp-invention/co51/13622','DRAFT','SUMMER_DAY','STEM')`);
    const before = await snapshot(db);

    const outcomes = await applyColoradoInventionRelease(db);
    const got = outcomeOf(outcomes);
    const reasons = Object.fromEntries(outcomes.map((o) => [o.slug, o.reason]));
    for (const slug of slugs) {
      const area = bySlug.get(slug)!.communitySlug;
      if (['denver', 'boulder', 'pueblo', 'durango'].includes(area) || slug === 'summit-county-camp-invention-frisco-elementary')
        expect(got[slug], slug).toBe('skipped');
      else expect(got[slug], slug).toBe('published');
    }
    expect(reasons['denver-camp-invention-flagstone-elementary']).toMatch(/unclear/);
    expect(reasons['boulder-camp-invention-blue-mountain-elementary']).toMatch(/rejected lead/);
    expect(reasons['pueblo-camp-invention-fountain-international-magnet']).toMatch(/archived/);
    expect(reasons['durango-camp-invention-ignacio-middle']).toMatch(/unclear/);
    expect(reasons['summit-county-camp-invention-frisco-elementary']).toMatch(/already listed/);
    // Nothing that existed changed, and no provider was added in a skipped area.
    const after = await snapshot(db);
    expect(after.filter((c) => !slugs.includes(c.slug))).toEqual(before);
    expect(await count(db, `"Provider" WHERE "communitySlug" IN ('boulder','pueblo','durango','summit-county')
      AND "archivedAt" IS NULL AND domain='invent.org'`)).toBe(0);
    expect(await count(db, `"Provider" WHERE "communitySlug"='denver'`)).toBe(1);
    await expectListings(db, slugs.filter((s) => got[s] === 'published'));

    // A school staff listed in Denver's own multi-site listing stays a session there.
    await reset(db);
    await seedDenver(db, 'Invent', [['Flagstone Elementary, Castle Rock · Gear-Up', '2027-06-07', '2027-06-11']]);
    const denver = outcomeOf(await applyColoradoInventionRelease(db, inventionListings.filter((l) => l.communitySlug === 'denver')));
    expect(denver['denver-camp-invention-flagstone-elementary']).toBe('skipped');
    expect(Object.values(denver).filter((o) => o === 'published')).toHaveLength(denverSlugs.length - 1);
    // Both Castle Rock schools are separate listings, so only Clear Sky is added there.
    expect(await count(db, `"Camp" WHERE "communitySlug"='denver' AND city='Castle Rock'`)).toBe(1);
  } finally {
    await reset(db);
    db.release();
  }
}, 60_000);
