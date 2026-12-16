import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { refreshPlan } from '@/lib/admin/refresh-plan';
import { recordDateCheck } from '@/lib/admin/date-watch';
import { readSource } from '@/lib/ingestion/read-methods';
import { ageCheck } from '@/lib/ingestion/program-headings';
import { summerYear } from '@/lib/types';

const root = 'https://camp.example/summer';
const query = (sql: string, params: unknown[] = []) => getTestPool().query(sql, params);
const current = async () => (await refreshPlan(undefined, getTestPool(), 'test'))[0];
const page = (extra: Record<string, unknown> = {}) => ({
  url: root,
  ref: 'capture',
  hash: 'a'.repeat(64),
  at: new Date().toISOString(),
  ...extra,
});
async function watch(happened: string, proof: unknown[], binding?: string) {
  await query(`INSERT INTO "DateWatch"(camp,binding,actor,kind,happened,proof) VALUES ('test',$1,'campfit-date-watch','check',$2,$3)`, [
    binding ?? (await current()).watch.binding,
    happened,
    JSON.stringify(proof),
  ]);
}
const ago = (days: number) => new Date(Date.now() - days * 86400000).toISOString();

beforeAll(assertTestDatabase);
afterAll(closeTestPool);
beforeEach(async () => {
  await query(`INSERT INTO "Provider"(id,slug,name) VALUES ('watch','watch','River');
    INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category,"websiteUrl",address,"providerId")
    VALUES ('test','river','River','denver','SUMMER_DAY','NATURE','${root}','1 Main','watch')`);
});
afterEach(async () => {
  await query('TRUNCATE "Camp", "Provider", "CrawlRun", "SurfaceClaimDefinition" CASCADE');
});

const shell = { readSource: readSource(root, false), reads: [
  { method: 'static', outcome: 'partial' },
  { method: 'browser', outcome: 'complete' },
] };

it('prefers a browser for the saved page only after repeated bound evidence', async () => {
  expect((await current()).watch).toMatchObject({ readOrder: ['static', 'browser'], readPreference: 'insufficient' });
  await watch(ago(10), [page({ rendered: true, ...shell })]);
  expect((await current()).watch.readOrder).toEqual(['static', 'browser']);
  await watch(ago(3), [page({ rendered: true, ...shell })]);
  expect((await current()).watch).toMatchObject({ readOrder: ['browser', 'static'], readPreference: 'preferred' });
  // A staff browser requirement is never relaxed.
  await query(`UPDATE "Provider" SET "requiresRender"=true WHERE id='watch'`);
  expect((await current()).watch).toMatchObject({ readOrder: ['browser'], readPreference: 'required' });
  await query(`UPDATE "Provider" SET "requiresRender"=false WHERE id='watch'`);
  // A new saved page is a new binding with no evidence.
  await query(`UPDATE "Camp" SET "websiteUrl"='https://camp.example/new' WHERE id='test'`);
  expect((await current()).watch.readOrder).toEqual(['static', 'browser']);
});

// Point the listing at another saved page, record one check there (without
// method records), then point it back.
async function detour() {
  await query(`UPDATE "Camp" SET "websiteUrl"='https://camp.example/moved' WHERE id='test'`);
  await watch(ago(0.5), [page({ url: 'https://camp.example/moved' })]);
  await query(`UPDATE "Camp" SET "websiteUrl"=$1 WHERE id='test'`, [root]);
}

it('forgets read evidence from before the listing moved away and back', async () => {
  await watch(ago(10), [page({ rendered: true, ...shell })]);
  await watch(ago(3), [page({ rendered: true, ...shell })]);
  const before = await current();
  expect(before.watch.readOrder).toEqual(['browser', 'static']);
  await detour();
  const back = await current();
  expect(back.watch.binding).toBe(before.watch.binding);
  expect(back.watch).toMatchObject({ readOrder: ['static', 'browser'], readPreference: 'insufficient' });
  // New evidence on the returned binding accumulates from zero.
  await watch(ago(0.2), [page({ rendered: true, ...shell })]);
  expect((await current()).watch.readOrder).toEqual(['static', 'browser']);
  await watch(ago(0.1), [page({ rendered: true, ...shell })]);
  expect((await current()).watch).toMatchObject({ readOrder: ['browser', 'static'], readPreference: 'preferred' });
});

const storedReads = async () =>
  (await query(`SELECT proof->0->'reads' AS reads FROM "DateWatch" WHERE camp='test' ORDER BY id`)).rows.map((r) => r.reads);

it('stores method records for the page that was checked', async () => {
  await recordDateCheck(await current(), [page(shell)]);
  expect(await storedReads()).toEqual([shell.reads]);
});

it('drops method records that describe another browser setting or malformed outcomes', async () => {
  await recordDateCheck(await current(), [page({ readSource: readSource(root, true), reads: shell.reads })]);
  expect(await storedReads()).toEqual([null]);
  await query(`DELETE FROM "DateWatch"`);
  await recordDateCheck(await current(), [page({ ...shell, reads: [{ method: 'guess', outcome: 'complete' }] })]);
  expect(await storedReads()).toEqual([null]);
});

it('predicts a release window only from two bounded seasons and never sets a fact', async () => {
  const season = summerYear(new Date());
  const miss = (year: number) => [page({ hints: [] })].map((p) => ({ ...p, hash: 'm' + year }));
  const hit = (year: number) => [page({ hash: String(year).repeat(16), dates: [year + '-06-01/' + year + '-06-05'] })];
  await watch(`${season - 1}-01-20T18:00:00Z`, miss(season - 1));
  await watch(`${season - 1}-01-28T18:00:00Z`, hit(season - 1));
  expect((await current()).watch.release).toMatchObject({ status: 'insufficient', within: false });
  // A monitored destination is never release evidence.
  await watch(`${season - 2}-01-25T18:00:00Z`, miss(season - 2));
  await watch(`${season - 2}-02-02T18:00:00Z`, [page(), { ...hit(season - 2)[0], url: root + '/x', monitor: true }]);
  expect((await current()).watch.release.status).toBe('insufficient');
  await watch(`${season - 2}-02-09T18:00:00Z`, hit(season - 2));
  const row = await current();
  expect(row.watch.release.status).toBe('predicted');
  expect(row).toMatchObject({ dates: false, openingDate: null });
  expect((await query(`SELECT count(*)::int AS n FROM "CampSchedule"`)).rows[0].n).toBe(0);
});

it('drops release evidence from before the listing moved away and back', async () => {
  const season = summerYear(new Date());
  const miss = (year: number) => [page({ hints: [], hash: 'm' + year })];
  const hit = (year: number) => [page({ hash: String(year).repeat(16), dates: [year + '-06-01/' + year + '-06-05'] })];
  const seasons = async () => {
    await watch(`${season - 2}-01-25T18:00:00Z`, miss(season - 2));
    await watch(`${season - 2}-02-02T18:00:00Z`, hit(season - 2));
    await watch(`${season - 1}-01-20T18:00:00Z`, miss(season - 1));
    await watch(`${season - 1}-01-28T18:00:00Z`, hit(season - 1));
  };
  await seasons();
  expect((await current()).watch.release.status).toBe('predicted');
  await detour();
  // No earlier release window survives the switch.
  expect((await current()).watch.release).toMatchObject({ status: 'insufficient', phase: null, within: false });
  // Checks captured after the return count again.
  await seasons();
  expect((await current()).watch.release.status).toBe('predicted');
});

it('rechecks facts a limited read left expired, once, without passing failures', async () => {
  const run = async (days: number, entry: Record<string, unknown>) =>
    query(
      `INSERT INTO "CrawlRun"(id,status,"startedAt","completedAt","campLog") VALUES ($1,'COMPLETED',$2,$2,$3)`,
      ['learn-' + days, ago(days), JSON.stringify([{ campId: 'test', campName: 'River', url: root, proposals: 0, fieldsChanged: [], ...entry }])],
    );
  await run(20, { status: 'no_changes', model: 'gpt' });
  await run(1.5, { status: 'no_changes', model: ageCheck });
  await query(`UPDATE "Camp" SET "lastCrawledAt"=$1,"lastCrawlAttemptAt"=$1 WHERE id='test'`, [ago(1.5)]);
  const row = await current();
  expect(row).toMatchObject({ due: true, reason: 'Recheck expired facts', facts: { early: true } });
  expect(row.facts?.due).not.toContain('ageGroups');
  await run(1.2, { status: 'error', model: 'gpt', error: 'extraction-failed: x' });
  await query(`UPDATE "Camp" SET "lastCrawlAttemptAt"=$1 WHERE id='test'`, [ago(1.2)]);
  expect((await current()).facts).toBeNull();
});
