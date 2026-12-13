import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { User } from '@supabase/supabase-js';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { getInviteCode, signupProof } from '@/lib/referrals';
import { deleteSavedCamp, getSavedCampIds, updateParent } from '@/lib/save-repository';
import { savePlan } from '@/lib/tier';

beforeAll(assertTestDatabase);
afterAll(closeTestPool);
afterEach(async () => {
  await getTestPool().query('TRUNCATE "User","Camp" CASCADE');
});

function account(id: string, proof?: string | null): User {
  const now = new Date().toISOString();
  return {
    id, email: id + '@example.org', created_at: now, email_confirmed_at: now,
    app_metadata: {}, user_metadata: { campfit_invite: proof }, aud: 'authenticated',
  };
}

async function setup() {
  await getTestPool().query(`
    INSERT INTO "Camp" (id, slug, name, "campType", category, "websiteUrl")
    SELECT 'c'||n, 'c'||n, 'Art '||n, 'SUMMER_DAY', 'ARTS', 'https://example.org'
    FROM generate_series(1, 12) n;
    UPDATE "Camp" SET "directoryStatus" = 'DRAFT' WHERE id = 'c12';
  `);
  const parent = account('parent');
  await updateParent(parent, 'c1');
  const code = await getInviteCode(parent.id);
  expect(await getInviteCode(parent.id)).toBe(code);
  const proof = await signupProof(code);
  expect(proof).toBeTruthy();
  return { parent, code, proof: proof! };
}

it('requires a real public save and verified email, then rewards both accounts once', async () => {
  const { parent, code, proof } = await setup();
  const friend = account('friend', proof);
  expect((await updateParent(friend, 'c12')).status).toBe(404);
  expect((await savePlan(parent.id)).freeSaveLimit).toBe(5);
  await updateParent({ ...friend, email_confirmed_at: undefined }, 'c2');
  expect((await savePlan(friend.id)).freeSaveLimit).toBe(5);
  expect((await savePlan(parent.id)).freeSaveLimit).toBe(5);
  expect((await updateParent(friend, 'c2')).body.rewarded).toBe(true);
  expect((await updateParent(friend, 'c2')).body.rewarded).toBe(false);
  await deleteSavedCamp(friend.id, 'c2');
  await updateParent(account('replay', proof), 'c2');
  expect((await savePlan('replay')).freeSaveLimit).toBe(5);
  const nextProof = await signupProof(code);
  await updateParent(account('another', nextProof), 'c2');
  for (const id of ['parent', 'friend', 'another']) {
    expect(await savePlan(id)).toEqual({ isPremium: false, freeSaveLimit: 10 });
  }
  const other = account('other');
  await updateParent(other);
  const otherProof = await signupProof(await getInviteCode(other.id));
  await updateParent({ ...friend, created_at: new Date().toISOString() }, 'c2', otherProof);
  expect((await savePlan(other.id)).freeSaveLimit).toBe(5);
});

it('rejects existing accounts, self-referrals and false or expired signup claims', async () => {
  const { parent, code, proof } = await setup();
  expect(await signupProof('bad')).toBeNull();
  await updateParent(account(parent.id, proof), 'c2');
  await updateParent({ ...account('old', proof), created_at: '2020-01-01' }, 'c1');
  await updateParent({ ...account('expired', proof), created_at: '2099-01-01' }, 'c1');
  await updateParent(account('tampered', proof.slice(0, -2) + (proof.endsWith('aa') ? 'bb' : 'aa')), 'c1');
  await updateParent(account('raw', code), 'c1');
  expect((await getTestPool().query('SELECT * FROM "ParentReferral"')).rowCount).toBe(0);
  expect((await savePlan(parent.id)).freeSaveLimit).toBe(5);
});

it('serializes the fifth and tenth save, supports retries at capacity and keeps Premium unlimited', async () => {
  const { parent, proof } = await setup();
  async function fill(id: number, count: number) {
    const results = await Promise.all(Array.from({ length: count }, (_, offset) => updateParent(parent, 'c' + (offset + id))));
    expect(results.filter(result => result.status === 403)).toHaveLength(1);
    expect((await updateParent(parent, 'c1')).status).toBe(200);
  }
  await fill(2, 5);
  expect(await getSavedCampIds(parent.id)).toHaveLength(5);
  await updateParent(account('friend', proof), 'c1');
  const existing = await getSavedCampIds(parent.id);
  const rest = Array.from({ length: 11 }, (_, i) => 'c' + (i + 1)).filter(id => !existing.includes(id));
  const results = await Promise.all(rest.map(id => updateParent(parent, id)));
  expect(results.filter(r => r.status === 403).map(r => r.body.limit)).toEqual([10]);
  expect(await getSavedCampIds(parent.id)).toHaveLength(10);
  await getTestPool().query(`UPDATE "User" SET tier='PREMIUM' WHERE id='parent'`);
  for (const id of rest) expect((await updateParent(parent, id)).status).toBe(200);
  expect(await getSavedCampIds(parent.id)).toHaveLength(11);
});
