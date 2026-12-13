import { getAllCamps } from '@/lib/camp-repository';
import { publicDateChecks } from '@/lib/session-date-checks';
import { denverDate } from '@/lib/types';
import { seedSessionSource } from './session-source-fixture';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { pendingSessionSourceChecks } from '@/lib/admin/session-source-checks';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';

beforeAll(assertTestDatabase);
afterEach(async () => {
  await getTestPool().query('TRUNCATE "Camp", "SurfaceClaimDefinition" CASCADE');
});
afterAll(closeTestPool);

it('returns source observations scoped by community and season, separate from human decisions', async () => {
  await seedSessionSource();
  const publicChecks = await publicDateChecks(await getAllCamps('denver'));
  expect([...publicChecks]).toEqual([['source-session', denverDate()]]);
  const checks = await pendingSessionSourceChecks(['denver'], 2098);
  expect(checks.get('source-camp')).toMatchObject([{ label:'Trip', source:'https://example.test/one', summary:'Waitlist' }]);
  expect((await pendingSessionSourceChecks(['boulder'], 2098)).size).toBe(0);
  expect((await pendingSessionSourceChecks([], 2098)).size).toBe(0);
  expect((await pendingSessionSourceChecks(undefined, 2097)).size).toBe(0);
});

it.each([
  `UPDATE "SurfaceEvidence" SET "observedAt"=now()+interval '1 day'`,
  `UPDATE "SurfaceEvidence" SET metadata=metadata || '{"season":2099}'`,
  `UPDATE "CampSchedule" SET label='New trip'`,
  `UPDATE "CampSchedule" SET "startTime"='10:00 AM'`,
  `UPDATE "CampSchedule" SET "archivedAt"=now()`,
  `UPDATE "Camp" SET "dataConfidence"='VERIFIED'`,
  `UPDATE "Camp" SET "directoryStatus"='DRAFT'`,
  `INSERT INTO "SurfaceVerificationEvent" ("claimId",status,type,actor,method)
    VALUES ('session.source-session.dates','disputed','verification','staff','review')`,
])('drops obsolete receipts after %s', async (sql) => {
  await seedSessionSource();
  await getTestPool().query(sql);
  expect((await publicDateChecks(await getAllCamps('denver'))).size).toBe(0);
  expect((await pendingSessionSourceChecks(undefined, 2098)).size).toBe(0);
});
