import fs from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { REGISTRATION_ENDED_SQL } from '@/lib/admin/crawl-queue';
import { updateAdminCampFields } from '@/lib/admin/camp-repository';
import { getCampBySlug } from '@/lib/camp-repository';
import { registrationEnded } from '@/lib/public-availability';
import { registrationSeason } from '@/lib/registration-season';
import { denverDate, type Camp } from '@/lib/types';

beforeAll(assertTestDatabase);
afterAll(closeTestPool);
afterEach(async () => {
  await getTestPool().query('TRUNCATE "Camp" CASCADE');
});
const db = () => getTestPool();
const kinds = { summer: 'SUMMER_DAY', breaks: 'SCHOOL_BREAK' } as const;
const kind = (type: string) => ({ campType: type, campTypes: [type] }) as unknown as Camp;
const today = denverDate();
const current = (type: string) => registrationSeason(today, kind(type));
async function add(id: string, type: string, extra = '', values = '') {
  await db().query(`INSERT INTO "Camp"(id,slug,name,"campType","campTypes",category,"websiteUrl","directoryStatus"${extra})
    VALUES ($1,$1,$1,$2::"CampType",ARRAY[$2],'ARTS','https://camp.example/','PUBLISHED'${values})`, [id, type]);
}
const season = async (id: string) =>
  (await db().query<{ season: number | null }>(`SELECT "registrationSeason" AS season FROM "Camp" WHERE id=$1`, [id])).rows[0].season;

it('computes the same season in the database as in the application', async () => {
  const days = ['2025-12-31', '2026-05-31', '2026-06-01', '2026-08-31', '2026-09-01', '2027-01-21', '2027-06-01', '2027-09-01'];
  const { rows } = await db().query<{ day: string; summer: number; breaks: number; primary: number; fallback: number }>(
    `SELECT d::text AS day, registration_season(d,ARRAY['SUMMER_DAY'],'SCHOOL_BREAK') AS summer,
       registration_season(d,ARRAY['SCHOOL_BREAK','SUMMER_DAY'],'SUMMER_DAY') AS breaks,
       registration_season(d,ARRAY['SLEEPAWAY','WINTER_BREAK'],'WINTER_BREAK') AS "primary",
       registration_season(d,'{}','WINTER_BREAK') AS fallback
     FROM unnest($1::date[]) d ORDER BY d`, [days]);
  for (const row of rows) {
    expect(row.summer, row.day).toBe(registrationSeason(row.day, { campType: 'SCHOOL_BREAK', campTypes: ['SUMMER_DAY'] } as unknown as Camp));
    expect(row.breaks, row.day).toBe(registrationSeason(row.day, { campType: 'SUMMER_DAY', campTypes: ['SCHOOL_BREAK', 'SUMMER_DAY'] } as unknown as Camp));
    expect(row.primary, row.day).toBe(registrationSeason(row.day, kind('SLEEPAWAY')));
    expect(row.fallback, row.day).toBe(registrationSeason(row.day, { campType: 'WINTER_BREAK', campTypes: [] } as unknown as Camp));
  }
  expect((await db().query(`SELECT registration_season(NULL,'{}','SUMMER_DAY') AS s`)).rows[0].s).toBeNull();
});

it('tags every write of the registration details and leaves other edits alone', async () => {
  await add('plain', kinds.summer);
  expect(await season('plain')).toBeNull();
  await add('seeded', kinds.breaks, ',"registrationStatus"', `,'OPEN'`);
  expect(await season('seeded')).toBe(current(kinds.breaks));
  await add('kept', kinds.summer, ',"registrationStatus","registrationSeason"', `,'OPEN',2024`);
  expect(await season('kept')).toBe(2024);

  // The editor, like every other writer, goes through the same column.
  await updateAdminCampFields('plain', [['registrationStatus', 'COMING_SOON']], 'staff@example.test');
  expect(await season('plain')).toBe(current(kinds.summer));
  // An opening in a later season names that season.
  const later = current(kinds.summer) + 1;
  await updateAdminCampFields('plain', [['registrationOpenDate', `${later}-01-15`]], 'staff@example.test');
  expect(await season('plain')).toBe(later);
  // Unrelated edits and bookkeeping never re-date the details.
  await db().query(`UPDATE "Camp" SET "registrationSeason"=2025 WHERE id='plain'`);
  await updateAdminCampFields('plain', [['description', 'New words']], 'staff@example.test');
  await db().query(`UPDATE "Camp" SET "lastCrawledAt"=now(), "fieldSources"='{"description":{"approvedAt":"2026-12-17T00:00:00.000Z"}}' WHERE id='plain'`);
  expect(await season('plain')).toBe(2025);
  // Approving the same status again is a fresh statement about this season.
  await db().query(`UPDATE "Camp" SET "registrationStatus"='COMING_SOON', "registrationOpenDate"=NULL,
    "fieldSources"="fieldSources" || '{"registrationStatus":{"approvedAt":"2026-12-17T01:00:00.000Z"}}' WHERE id='plain'`);
  expect(await season('plain')).toBe(current(kinds.summer));
  // Staff can name the season, alone or with the status.
  await updateAdminCampFields('plain', [['registrationSeason', later]], 'staff@example.test');
  expect(await season('plain')).toBe(later);
  await updateAdminCampFields('plain', [['registrationStatus', 'OPEN'], ['registrationSeason', later + 1]], 'staff@example.test');
  expect(await season('plain')).toBe(later + 1);
  // Nothing left to describe.
  await updateAdminCampFields('plain', [['registrationStatus', 'UNKNOWN']], 'staff@example.test');
  expect(await season('plain')).toBeNull();
  await expect(db().query(`UPDATE "Camp" SET "registrationSeason"=1999 WHERE id='plain'`)).rejects.toThrow();
});

it('backfills from the last recorded write, approval or later opening', async () => {
  const sql = fs.readFileSync(path.join(__dirname, '../../prisma/migrations/043_registration_season.sql'), 'utf8');
  const backfill = /WITH written AS[\s\S]*?FROM written w WHERE w\.id = c\.id;/.exec(sql)![0];
  const insert = (id: string, type: string, created: string, status: string, opens: string | null, sources = '{}') => db().query(
    `INSERT INTO "Camp"(id,slug,name,"campType","campTypes",category,"websiteUrl","createdAt","registrationStatus","registrationOpenDate","fieldSources")
     VALUES ($1,$1,$1,$2::"CampType",ARRAY[$2],'ARTS','https://camp.example/',$3,$4::"RegistrationStatus",$5,$6)`,
    [id, type, created, status, opens, sources]);
  await insert('imported', 'SUMMER_DAY', '2026-03-08', 'OPEN', null);
  await insert('opening', 'SUMMER_DAY', '2026-03-08', 'COMING_SOON', '2027-01-21');
  await insert('logged', 'SUMMER_DAY', '2026-03-08', 'OPEN', '2026-01-15');
  await insert('approved', 'SCHOOL_BREAK', '2026-03-08', 'OPEN', null,
    '{"registrationStatus":{"approvedAt":"2026-06-02T15:00:00.000Z"},"name":{"approvedAt":"2027-07-01T00:00:00.000Z"},"registrationOpenDate":{"approvedAt":"soon"}}');
  await insert('empty', 'SUMMER_DAY', '2026-03-08', 'UNKNOWN', null);
  await db().query(`INSERT INTO "CampChangeLog"("campId","fieldName","changedBy","changeType","changedAt") VALUES
    ('logged','registrationStatus','staff','UPDATE','2026-10-02T18:00:00Z'),
    ('logged','description','staff','UPDATE','2028-01-01T00:00:00Z')`);
  await db().query(`UPDATE "Camp" SET "registrationSeason"=NULL`);
  await db().query(backfill);
  const { rows } = await db().query(`SELECT id,"registrationSeason" AS season FROM "Camp" ORDER BY id`);
  expect(Object.fromEntries(rows.map(r => [r.id, r.season]))).toEqual({
    approved: 2027, empty: null, imported: 2026, logged: 2027, opening: 2027,
  });
});

it('agrees with the application on which details have ended, and shows families none of them', async () => {
  const past = `${Number(today.slice(0, 4)) - 2}-07-01`, ahead = `${Number(today.slice(0, 4)) + 2}-01-21`;
  const cases: Array<[string, string, string]> = [
    ['old-open', `'OPEN',NULL,NULL,${current('SUMMER_DAY') - 1}`, 'SUMMER_DAY'],
    ['old-closed', `'CLOSED',NULL,'${past}',${current('SUMMER_DAY') - 1}`, 'SUMMER_DAY'],
    ['old-but-ahead', `'COMING_SOON','${ahead}',NULL,${current('SUMMER_DAY') - 1}`, 'SUMMER_DAY'],
    ['closing-ahead', `'OPEN',NULL,'${ahead}',${current('SUMMER_DAY') - 1}`, 'SUMMER_DAY'],
    ['now-open', `'OPEN',NULL,NULL,${current('SUMMER_DAY')}`, 'SUMMER_DAY'],
    ['breaks-now', `'OPEN',NULL,NULL,${current('SCHOOL_BREAK')}`, 'SCHOOL_BREAK'],
    ['breaks-old', `'OPEN',NULL,NULL,${current('SCHOOL_BREAK') - 1}`, 'SCHOOL_BREAK'],
    ['untagged', `'OPEN',NULL,NULL,NULL`, 'SUMMER_DAY'],
  ];
  for (const [id, values, type] of cases)
    await add(id, type, ',"registrationStatus","registrationOpenDate","registrationCloseDate","registrationSeason"', ',' + values);
  await db().query(`INSERT INTO "CampSchedule"(id,"campId",label,"startDate","endDate")
    SELECT 's-'||id,id,'Week',current_date+40,current_date+44 FROM "Camp"`);
  const { rows } = await db().query<{ id: string; ended: boolean; season: number | null; opens: string | null; closes: string | null; type: string }>(
    `SELECT c.id, ${REGISTRATION_ENDED_SQL} AS ended, c."registrationSeason" AS season, c."campType"::text AS type,
       c."registrationOpenDate"::text AS opens, c."registrationCloseDate"::text AS closes FROM "Camp" c`);
  for (const row of rows) {
    expect(!!row.ended, row.id).toBe(registrationEnded({ ...kind(row.type), registrationSeason: row.season,
      registrationOpenDate: row.opens, registrationCloseDate: row.closes }));
  }
  expect(rows.filter(r => r.ended).map(r => r.id).sort()).toEqual(['breaks-old', 'old-closed', 'old-open']);
  for (const id of ['old-open', 'old-closed', 'breaks-old'])
    expect(await getCampBySlug(id), id).toMatchObject({ registrationStatus: 'UNKNOWN', registrationCloseDate: null });
  expect(await getCampBySlug('now-open')).toMatchObject({ registrationStatus: 'OPEN', registrationSeason: current('SUMMER_DAY') });
  expect(await getCampBySlug('untagged')).toMatchObject({ registrationStatus: 'OPEN' });
  expect(await getCampBySlug('old-but-ahead')).toMatchObject({ registrationStatus: 'COMING_SOON', registrationOpenDate: ahead });
});

it('takes a recorded confirmation of the status as a statement about that day’s season', async () => {
  const last = current('SUMMER_DAY') - 1;
  for (const id of ['reviewed', 'withdrawn', 'other-field', 'cleared', 'older'])
    await add(id, 'SUMMER_DAY', ',"registrationStatus","registrationSeason"', `,'${id === 'cleared' ? 'UNKNOWN' : 'OPEN'}',${id === 'cleared' ? 'NULL' : last}`);
  const claim = (camp: string, field = 'registrationStatus') => `camp.${camp}.field.${field}`;
  await db().query(`INSERT INTO "SurfaceClaimDefinition"(id,"subjectType","subjectId","claimType","fieldOrBehavior")
    SELECT x, 'camp', split_part(x,'.',2), 'scalar-field', split_part(x,'.',4) FROM unnest($1::text[]) x`,
    [[claim('reviewed'), claim('withdrawn'), claim('other-field', 'description'), claim('cleared'), claim('older')]]);
  const event = (camp: string, status: string, at = 'now()', field?: string) => db().query(
    `INSERT INTO "SurfaceVerificationEvent"("claimId",status,type,actor,method,"createdAt")
     VALUES ($1,$2::"SurfaceTrustStatus",'verification','staff@example.test','provider-review',${at})`, [claim(camp, field), status]);
  await event('reviewed', 'assumed');
  await event('withdrawn', 'proposed');
  await event('other-field', 'verified', 'now()', 'description');
  await event('cleared', 'verified');
  await event('older', 'verified', `'2020-07-01T12:00:00Z'`);
  expect(await season('reviewed')).toBe(current('SUMMER_DAY'));
  expect(await season('withdrawn')).toBe(last);
  expect(await season('other-field')).toBe(last);
  expect(await season('cleared')).toBeNull();
  // An old confirmation never moves a listing back.
  expect(await season('older')).toBe(last);

  // The same rule for confirmations recorded before the trigger existed.
  const sql = fs.readFileSync(path.join(__dirname, '../../prisma/migrations/044_confirmed_registration_season.sql'), 'utf8');
  const backfill = /WITH confirmed AS[\s\S]*$/.exec(sql)![0];
  await db().query(`UPDATE "Camp" SET "registrationSeason"=${last} WHERE "registrationSeason" IS NOT NULL`);
  await db().query(backfill);
  expect(await season('reviewed')).toBe(current('SUMMER_DAY'));
  expect([await season('withdrawn'), await season('other-field'), await season('older'), await season('cleared')]).toEqual([last, last, last, null]);
  expect(await getCampBySlug('reviewed')).toMatchObject({ registrationSeason: current('SUMMER_DAY') });
});
