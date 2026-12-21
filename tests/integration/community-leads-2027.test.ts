import type { PoolClient } from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { queueCommunityLeads } from '@/scripts/communities-2027';
import { REMAINING_COMMUNITY_LEADS, queueRemainingCommunityLeads, remainingLeadsMarker } from '@/scripts/community-leads-2027';

beforeAll(assertTestDatabase);
afterAll(closeTestPool);

const abq = REMAINING_COMMUNITY_LEADS['albuquerque-camp-programs'];
const atx = REMAINING_COMMUNITY_LEADS['austin-camp-programs'];
const all: string[] = [...abq, ...atx];
const reset = (db: PoolClient) => db.query(`TRUNCATE "Camp","Provider","ProviderCandidate" CASCADE;
  DELETE FROM "CatalogRelease" WHERE name LIKE 'communities-2027-%'`);
const count = async (db: PoolClient, sql: string, params: unknown[] = []) =>
  (await db.query(`SELECT count(*)::int n FROM ${sql}`, params)).rows[0].n as number;
const pending = (db: PoolClient) => db.query(`SELECT "websiteUrl", "communitySlug", "sourceKey" FROM "ProviderCandidate"
  WHERE status='PENDING' ORDER BY "websiteUrl"`).then(r => r.rows);
const camps = (db: PoolClient) => db.query(`SELECT * FROM "Camp" ORDER BY slug`).then(r => r.rows);
const untouched = async (db: PoolClient) => {
  for (const table of ['"Provider"', '"Camp"', '"ListingAccess"', '"ProviderPersonRole"'])
    expect(await count(db, table), table).toBe(0);
};

// Record every statement, to prove the deploy step needs no DDL or grants
// and writes nothing but the queue and its markers.
function recording(db: PoolClient) {
  const sql: string[] = [];
  const client = new Proxy(db, {
    get(target, prop) {
      if (prop === 'query') return (q: string | { text: string }, ...rest: unknown[]) => {
        sql.push(typeof q === 'string' ? q : q.text);
        return (target.query as (...a: unknown[]) => unknown)(q, ...rest);
      };
      const value = Reflect.get(target, prop);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return { client, sql };
}

async function camp(db: PoolClient, slug: string, area: string, fields: { org?: string; url?: string; source?: string; status?: string; archived?: boolean }) {
  await db.query(`INSERT INTO "Camp"(slug,name,"organizationName","communitySlug","websiteUrl","sourceUrl","directoryStatus","archivedAt","campType",category)
    VALUES ($1,$1,$2,$3,$4,$5,$6,$7,'SUMMER_DAY','STEM')`,
    [slug, fields.org ?? null, area, fields.url ?? 'https://register.example/camp', fields.source ?? null, fields.status ?? 'PUBLISHED', fields.archived ? new Date() : null]);
}

async function candidate(db: PoolClient, name: string, url: string, area: string, status: string) {
  await db.query(`INSERT INTO "ProviderCandidate"(name,"normalizedName","websiteUrl",domain,"communitySlug","sourceKey","sourceLabel","retrievedAt",status)
    VALUES ($1,lower($1),$2,regexp_replace(split_part(split_part($2,'://',2),'/',1),'^www\\.',''),$3,'staff','Staff',now(),$4)`,
    [name, url, area, status]);
}

it('queues all 48 leads once on an empty database, with provenance and no DDL, grants or listings', async () => {
  const db = await getTestPool().connect();
  try {
    await reset(db);
    const { client, sql } = recording(db);
    const outcomes = await queueRemainingCommunityLeads(client);
    expect(outcomes.map(o => [o.sourceKey, o.outcome, o.queued.length, o.skipped.length, o.covered.length])).toEqual([
      ['albuquerque-camp-programs', 'queued', 33, 0, 0], ['austin-camp-programs', 'queued', 15, 0, 0]]);
    expect(sql.filter(s => /\b(CREATE|ALTER|DROP|GRANT|REVOKE|TRUNCATE)\b/i.test(s))).toEqual([]);
    expect(sql.filter(s => /^\s*(UPDATE|DELETE)\b/i.test(s))).toEqual([]);
    expect(sql.filter(s => /INSERT INTO/i.test(s) && !/INSERT INTO "(ProviderCandidate|CatalogRelease)"/.test(s))).toEqual([]);

    const rows = (await db.query(`SELECT "websiteUrl", "communitySlug", "sourceKey", "sourceLabel", status, "provenanceExcerpt",
        "discoveryQuery", "retrievedAt", "approvedProviderId" FROM "ProviderCandidate"`)).rows;
    expect(rows.map(r => r.websiteUrl).sort()).toEqual([...all].sort());
    for (const r of rows) {
      const area = (abq as readonly string[]).includes(r.websiteUrl) ? 'albuquerque' : 'austin';
      expect(r, r.websiteUrl).toMatchObject({ communitySlug: area, sourceKey: `${area}-camp-programs`, status: 'PENDING', approvedProviderId: null });
      expect(r.provenanceExcerpt).toBeTruthy();
      expect(r.discoveryQuery).toMatch(/December 20–21, 2026/);
      expect(r.retrievedAt.toISOString()).toBe('2026-12-21T00:00:00.000Z');
    }
    await untouched(db);
    expect(await count(db, `"CatalogRelease" WHERE name = ANY($1)`, [Object.keys(REMAINING_COMMUNITY_LEADS).map(remainingLeadsMarker)])).toBe(2);

    // Reruns do nothing, even after staff remove, reject or approve leads.
    await db.query(`DELETE FROM "ProviderCandidate" WHERE "websiteUrl" = ANY($1)`, [[abq[0], atx[0]]]);
    await db.query(`UPDATE "ProviderCandidate" SET status='REJECTED' WHERE "websiteUrl"=$1`, [abq[1]]);
    const before = (await db.query(`SELECT * FROM "ProviderCandidate" ORDER BY id`)).rows;
    expect((await queueRemainingCommunityLeads(db)).map(o => o.outcome)).toEqual(['done', 'done']);
    expect((await db.query(`SELECT * FROM "ProviderCandidate" ORDER BY id`)).rows).toEqual(before);
    await db.query(`DELETE FROM "ProviderCandidate"`);
    await queueRemainingCommunityLeads(db);
    expect(await count(db, '"ProviderCandidate"')).toBe(0);
    await untouched(db);
  } finally {
    await reset(db);
    db.release();
  }
}, 60_000);

it('runs beside the first lead batch without duplicates in either order', async () => {
  const db = await getTestPool().connect();
  try {
    for (const order of [[queueCommunityLeads, queueRemainingCommunityLeads], [queueRemainingCommunityLeads, queueCommunityLeads]]) {
      await reset(db);
      for (const step of order) await step(db);
      const rows = await pending(db);
      expect(rows).toHaveLength(51);
      expect(new Set(rows.map(r => r.websiteUrl)).size).toBe(51);
      await untouched(db);
    }
  } finally {
    await reset(db);
    db.release();
  }
}, 60_000);

it('skips leads an earlier release step listed, a provider covers or staff already decided, and never republishes', async () => {
  const db = await getTestPool().connect();
  try {
    await reset(db);
    // Programs an earlier release step added from these leads: by provider
    // name on a registration host, by schedule link, archived and unpublished.
    await camp(db, 'abq-ymca', 'albuquerque', { org: 'YMCA of Central New Mexico', url: 'https://register.example/ymca' });
    await camp(db, 'abq-keshet', 'albuquerque', { url: 'https://keshetarts.org/other-page/', status: 'DRAFT', archived: true });
    await camp(db, 'atx-thinkery', 'austin', { source: 'https://thinkeryaustin.org/calendar/', status: 'DRAFT' });
    // Another area's listing with the same organization name is not a local match.
    await camp(db, 'denver-zoo-camp', 'denver', { org: 'Austin Zoo', url: 'https://denverzoo.example/' });
    // A local provider, another area's provider with no local branch and an archived local provider.
    await db.query(`INSERT INTO "Provider"(name,slug,"websiteUrl",domain,"communitySlug","archivedAt") VALUES
      ('Avila Soccer','avila-soccer','https://avilasoccer.com/','avilasoccer.com','austin',NULL),
      ('Bouldering Project','bouldering-project','https://boulderingproject.com/','boulderingproject.com','denver',NULL),
      ('Camp 512','camp-512','https://www.camp512.com/','camp512.com','austin',now())`);
    // Staff decisions and open leads: rejected, approved, pending here and pending elsewhere.
    await candidate(db, 'Boys & Girls Clubs of Central New Mexico', 'https://bgccnm.org/summer-programs', 'albuquerque', 'REJECTED');
    await candidate(db, 'Harwood Art Center', 'https://www.harwoodartcenter.org/', 'albuquerque', 'APPROVED');
    await candidate(db, 'Salam Academy', 'https://www.salamacademy.org/', 'albuquerque', 'PENDING');
    await candidate(db, 'The Little Gym', 'https://www.thelittlegym.com/texas-austin/', 'austin', 'PENDING');
    const campsBefore = await camps(db);
    const providersBefore = (await db.query(`SELECT * FROM "Provider" ORDER BY id`)).rows;

    const outcomes = Object.fromEntries((await queueRemainingCommunityLeads(db)).map(o => [o.communitySlug, o]));
    expect(outcomes.albuquerque.covered.sort()).toEqual([abq[0], 'https://keshetarts.org/education/youth-dance-camps/'].sort());
    expect(outcomes.austin.covered).toEqual(['https://thinkeryaustin.org/camp/']);
    const skipped = ['https://bgccnm.org/summer-programs', 'https://www.harwoodartcenter.org/summer-art-camp/',
      'https://www.salamacademy.org/academics/summer-school/', 'https://www.thelittlegym.com/new-mexico-albuquerque/camps/',
      'https://avilasoccer.com/camps/', 'https://boulderingproject.com/market/austin-texas/', 'https://www.camp512.com/summer-camp'];
    expect([...outcomes.albuquerque.skipped, ...outcomes.austin.skipped].sort()).toEqual(skipped.sort());
    expect(outcomes.austin.queued).toContain('https://austinzoo.org/summer-camp/');
    expect(outcomes.albuquerque.queued.length + outcomes.austin.queued.length).toBe(48 - 3 - skipped.length);

    // Listings and providers are exactly as staff left them; decisions stand.
    expect(await camps(db)).toEqual(campsBefore);
    expect((await db.query(`SELECT * FROM "Provider" ORDER BY id`)).rows).toEqual(providersBefore);
    expect(await count(db, `"ProviderCandidate" WHERE status='REJECTED'`)).toBe(1);
    expect(await count(db, `"ProviderCandidate" WHERE status='APPROVED'`)).toBe(1);
    expect(await count(db, `"ProviderCandidate" WHERE domain='salamacademy.org'`)).toBe(1);
    expect(await count(db, `"ProviderCandidate" WHERE domain='thelittlegym.com'`)).toBe(1);
    expect(await count(db, `"ProviderCandidate" WHERE "sourceKey"='albuquerque-camp-programs' AND "communitySlug"<>'albuquerque'
      OR "sourceKey"='austin-camp-programs' AND "communitySlug"<>'austin'`)).toBe(0);
  } finally {
    await reset(db);
    db.release();
  }
}, 60_000);

it('leaves no marker when a run fails, so a retry can queue the leads', async () => {
  const db = await getTestPool().connect();
  try {
    await reset(db);
    const failing = new Proxy(db, {
      get(target, prop) {
        if (prop === 'query') return (q: string, ...rest: unknown[]) => /INSERT INTO "ProviderCandidate"/.test(q)
          ? Promise.reject(new Error('lost connection')) : (target.query as (...a: unknown[]) => unknown)(q, ...rest);
        const value = Reflect.get(target, prop);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    await expect(queueRemainingCommunityLeads(failing)).rejects.toThrow(/lost connection/);
    expect(await count(db, `"CatalogRelease" WHERE name LIKE 'communities-2027-dec21-leads-rest-%'`)).toBe(0);
    expect(await count(db, '"ProviderCandidate"')).toBe(0);
    await queueRemainingCommunityLeads(db);
    expect(await count(db, '"ProviderCandidate"')).toBe(48);
  } finally {
    await reset(db);
    db.release();
  }
}, 60_000);
