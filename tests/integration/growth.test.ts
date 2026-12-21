import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import type { User } from '@supabase/supabase-js';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { getInviteCode, signupProof } from '@/lib/referrals';
import { updateParent } from '@/lib/save-repository';
import { growthTotals, growthTotalsBetween, pruneGrowth, recordGrowth } from '@/lib/growth-store';
import { previewMetrics } from '@/lib/admin/preview-metrics';
import { growthMetrics, referralOutcomes } from '@/lib/admin/growth-metrics';

beforeAll(assertTestDatabase);
afterAll(closeTestPool);
afterEach(async () => {
  vi.unstubAllEnvs();
  await getTestPool().query('TRUNCATE "User","Camp","GrowthActivity" CASCADE');
});

function account(id: string, proof?: string | null, confirmed = true): User {
  const now = new Date().toISOString();
  return {
    id, email: id + '@example.org', created_at: now, email_confirmed_at: confirmed ? now : undefined,
    app_metadata: {}, user_metadata: { campfit_invite: proof }, aud: 'authenticated',
  };
}

it('stores only daily totals per step and prunes them after 90 days', async () => {
  await recordGrowth('invite_copy');
  await recordGrowth('invite_copy');
  await recordGrowth('checkout_started');
  await getTestPool().query(`INSERT INTO "GrowthActivity"(day,event,total)
    VALUES ((now() AT TIME ZONE 'America/Denver')::date - 40, 'invite_copy', 5),
           ((now() AT TIME ZONE 'America/Denver')::date - 90, 'invite_copy', 7)`);
  expect(await growthTotals(30)).toEqual({ invite_copy: 2, checkout_started: 1 });
  expect((await growthTotals(90)).invite_copy).toBe(7);
  await pruneGrowth();
  expect((await getTestPool().query('SELECT count(*)::int n FROM "GrowthActivity"')).rows[0].n).toBe(3);
  const { rows: columns } = await getTestPool().query(
    `SELECT column_name FROM information_schema.columns WHERE table_name = 'GrowthActivity' ORDER BY column_name`);
  expect(columns.map(c => c.column_name)).toEqual(['day', 'event', 'total']);
});

it('reports verified referral outcomes as counts, by window, with repeat inviters and capped accounts', async () => {
  await getTestPool().query(`INSERT INTO "Camp" (id, slug, name, "campType", category, "websiteUrl")
    SELECT 'c'||n, 'c'||n, 'Art '||n, 'SUMMER_DAY', 'ARTS', 'https://example.org' FROM generate_series(1, 3) n`);
  await updateParent(account('parent'), 'c1');
  const code = await getInviteCode('parent');
  for (let n = 1; n <= 5; n++) await updateParent(account('friend' + n, await signupProof(code)), 'c2');
  await updateParent(account('waiting', await signupProof(code), false), 'c2');
  await updateParent(account('solo'));
  await getInviteCode('solo');
  // A referral from before migration 068 has no signup date: all-time only.
  await getTestPool().query(`UPDATE "ParentReferral" SET "createdAt" = NULL WHERE "recipientId" = 'friend5'`);
  await getTestPool().query(`UPDATE "ParentReferral" SET "qualifiedAt" = now() - interval '45 days' WHERE "recipientId" = 'friend1'`);

  const outcomes = await referralOutcomes();
  expect(outcomes).toEqual({
    links: 2, signups: 6, signups30d: 5, qualified: 5, qualified30d: 4, pending: 1,
    inviters: 1, inviters30d: 1, repeatInviters: 1, repeatInviters30d: 1,
    rewardedAccounts: 6, cappedAccounts: 1,
    // parent: 4 rewarded connections (capped), five friends: 1 each.
    bonusSaves: 5 * (4 + 5),
  });
  expect(JSON.stringify(outcomes)).not.toMatch(/parent|friend|example/);

  const all = await growthMetrics();
  expect(all.days).toBe(30);
  expect(all.referrals).toEqual(outcomes);
});

it('counts registration preview adoption only inside the preview window, apart from paid members', async () => {
  vi.stubEnv('CAMPFIT_REGISTRATION_PREVIEW', '1');
  const db = getTestPool();
  await db.query(`INSERT INTO "Camp" (id, slug, name, "campType", category, "websiteUrl")
    SELECT 'c'||n, 'c'||n, 'Art '||n, 'SUMMER_DAY', 'ARTS', 'https://example.org' FROM generate_series(1, 8) n`);
  for (const id of ['free', 'small', 'paid', 'idle']) await updateParent(account(id));
  await db.query(`UPDATE "User" SET tier = 'PREMIUM' WHERE id = 'paid'`);
  const save = (user: string, camp: number, at: string) =>
    db.query(`INSERT INTO "SavedCamp"("userId","campId","savedAt") VALUES ($1, $2, ($3::timestamptz AT TIME ZONE 'UTC'))`, [user, 'c' + camp, at]);
  // free: 3 saves before the preview, 3 during it (the 6th is past the free limit of 5), 1 after "now".
  for (const n of [1, 2, 3]) await save('free', n, '2026-12-1' + n + 'T12:00:00Z');
  for (const n of [4, 5, 6]) await save('free', n, '2027-01-0' + (n - 2) + 'T12:00:00Z');
  await save('free', 7, '2027-01-09T12:00:00Z');
  // small: under the limit. paid: past it, but paid Premium is not the preview.
  for (const n of [1, 2]) await save('small', n, '2027-01-03T12:00:00Z');
  for (let n = 1; n <= 7; n++) await save('paid', n, '2027-01-04T12:00:00Z');
  // Midnight Jan 1 in Denver is 07:00 UTC: a save at 06:59 UTC is still Dec 31.
  await save('idle', 1, '2027-01-01T06:59:00Z');
  await db.query(`INSERT INTO "GrowthActivity"(day,event,total) VALUES
    ('2026-12-31','preview_seen',9), ('2027-01-01','preview_seen',3), ('2027-01-05','preview_open',2),
    ('2027-01-08','planner_suggestion_used',4), ('2027-01-10','bulk_watch_success',6)`);

  const now = new Date('2027-01-08T12:00:00Z');
  const metrics = await previewMetrics(now);
  expect(metrics).toMatchObject({
    phase: 'active', through: now.toISOString(), trimmed: false,
    saves: { savers: 2, aboveLimit: 1, savesAboveLimit: 1 },
    signals: { preview_seen: 3, preview_open: 2, planner_suggestion_used: 4 },
  });
  expect(metrics.signals).not.toHaveProperty('bulk_watch_success');
  expect(JSON.stringify(metrics)).not.toMatch(/free|small|paid|idle|example/);

  // After it ends, the window stops at Feb 28 (Denver) and later activity is ignored.
  await db.query(`INSERT INTO "GrowthActivity"(day,event,total) VALUES ('2027-02-28','preview_open',1), ('2027-03-01','preview_open',50)`);
  await save('small', 3, '2027-03-02T12:00:00Z');
  const after = await previewMetrics(new Date('2027-03-10T12:00:00Z'));
  expect(after).toMatchObject({ phase: 'off', through: '2027-03-01T07:00:00.000Z', saves: { savers: 2, aboveLimit: 1, savesAboveLimit: 2 } });
  expect(after.signals).toMatchObject({ preview_open: 3, bulk_watch_success: 6 });
  expect(await growthTotalsBetween('2027-01-01T07:00:00.000Z', '2027-01-02T07:00:00.000Z')).toEqual({ preview_seen: 3 });

  // Before it starts there is nothing to count.
  expect(await previewMetrics(new Date('2026-12-21T12:00:00Z'))).toMatchObject({ phase: 'upcoming', through: null, saves: null, signals: {} });
});

it('keeps the first campaign source once and expires it without deleting the account', async () => {
  const { recordCampaignSignup } = await import('@/lib/registration-signups');
  const user = { id: 'registered', email: 'registered@example.org' };
  await recordCampaignSignup(user, 'social');
  await recordCampaignSignup(user, 'onsite');
  const db = getTestPool();
  expect((await db.query('SELECT source FROM "RegistrationSignup"')).rows).toEqual([{ source: 'social' }]);
  await db.query(`UPDATE "RegistrationSignup" SET "createdAt" = now() - interval '91 days'`);
  await pruneGrowth();
  expect((await db.query('SELECT source FROM "RegistrationSignup"')).rows).toEqual([]);
  expect((await db.query('SELECT id FROM "User" WHERE id=$1', [user.id])).rowCount).toBe(1);
});
