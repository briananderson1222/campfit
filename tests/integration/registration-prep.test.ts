/**
 * Registration prep against a real throwaway Postgres: the switch, the
 * listing/season/source scope, revisions, staff writes and the staff route.
 * Synthetic camps and steps only. requireAdminAccess is mocked at the import
 * boundary, as in admin-crawl-preview-route.test.ts.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';

const { requireAdminAccessMock } = vi.hoisted(() => ({ requireAdminAccessMock: vi.fn() }));
vi.mock('@/lib/admin/access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/admin/access')>()),
  requireAdminAccess: requireAdminAccessMock,
}));

import { POST } from '@/app/api/admin/camps/[campId]/registration-prep/route';
import {
  getStaffPrep,
  PrepConflict,
  PrepInvalid,
  recheckPrep,
  registrationPrepFor,
  registrationPrepRollout,
  savePrep,
  withdrawPrep,
} from '@/lib/registration-prep-repository';
import { addDays, type PrepInput } from '@/lib/registration-prep';
import { denverDate } from '@/lib/types';

const query = (sql: string, params: unknown[] = []) => getTestPool().query(sql, params);
const today = denverDate();
// The season a summer listing registers for today.
const season = Number(today.slice(0, 4)) + (Number(today.slice(5, 7)) >= 9 ? 1 : 0);
const ON = registrationPrepRollout({ CAMPFIT_REGISTRATION_PREP: 'on' });
const OFF = registrationPrepRollout({});
const STAFF_MODE = registrationPrepRollout({ CAMPFIT_REGISTRATION_PREP: 'staff', CAMPFIT_REGISTRATION_PREP_ACCOUNTS: 'parent-a' });
const family = { staff: false, userId: null };

const input = (patch: Partial<PrepInput> = {}): PrepInput => ({
  season,
  steps: [
    { text: 'Create a family account', url: 'https://register.example/account', due: null },
    { text: 'Find the medical form', url: null, due: addDays(today, 10) },
  ],
  sourceUrl: 'https://camp.example/register',
  reviewedOn: today,
  expiresOn: addDays(today, 30),
  ...patch,
});
const publish = (patch: Partial<PrepInput> = {}) => savePrep('a', input(patch), { publish: true, checked: true, by: 'staff@campfit.test' });

beforeAll(assertTestDatabase);
afterAll(closeTestPool);
beforeEach(async () => {
  await query(`INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category,"websiteUrl",city,"directoryStatus") VALUES
    ('a','synthetic-a','Synthetic A','denver','SUMMER_DAY','ARTS','https://camp.example/','Denver','PUBLISHED'),
    ('b','synthetic-b','Synthetic B','boulder','SUMMER_DAY','ARTS','https://other.example/','Boulder','PUBLISHED')`);
  requireAdminAccessMock.mockReset();
});
afterEach(async () => {
  await query('TRUNCATE "Camp" CASCADE');
  delete process.env.CAMPFIT_REGISTRATION_PREP;
});

describe('what families see', () => {
  it('shows nothing while the switch is off, even without the table', async () => {
    await publish();
    expect(await registrationPrepFor(['a'], family, { rollout: OFF })).toEqual({});
    await query('ALTER TABLE "RegistrationPrep" RENAME TO "RegistrationPrepAway"');
    try {
      expect(await registrationPrepFor(['a'], family, { rollout: OFF })).toEqual({});
      // Switched on before the migration: the page loses the checklist, not the page.
      expect(await registrationPrepFor(['a'], family, { rollout: ON })).toEqual({});
    } finally {
      await query('ALTER TABLE "RegistrationPrepAway" RENAME TO "RegistrationPrep"');
    }
  });

  it('shows a published checklist and never a draft', async () => {
    const draft = await savePrep('a', input(), { publish: false, by: 'staff@campfit.test' });
    expect(await registrationPrepFor(['a', 'b'], family, { rollout: ON })).toEqual({});
    await savePrep('a', input(), { publish: true, checked: true, id: draft.id, version: draft.version, by: 'staff@campfit.test' });
    const shown = await registrationPrepFor(['a', 'b'], family, { rollout: ON });
    expect(Object.keys(shown)).toEqual(['a']);
    expect(shown.a).toMatchObject({ revision: 1, preview: false, seasonLabel: `Summer ${season}` });
    expect(shown.a.steps.map((s) => s.text)).toEqual(['Create a family account', 'Find the medical form']);
    expect(JSON.stringify(shown)).not.toContain('staff@campfit.test');
  });

  it('asks who is looking only when the answer matters', async () => {
    await publish();
    let asked = 0;
    const viewer = async () => { asked += 1; return { staff: false, userId: 'parent-a' }; };
    await registrationPrepFor(['a'], viewer, { rollout: ON });
    expect(asked).toBe(0);
    expect((await registrationPrepFor(['a'], viewer, { rollout: STAFF_MODE })).a.preview).toBe(false);
    expect(asked).toBe(1);
    expect(await registrationPrepFor(['a'], { staff: false, userId: 'parent-b' }, { rollout: STAFF_MODE })).toEqual({});
    expect(await registrationPrepFor(['a'], family, { rollout: STAFF_MODE })).toEqual({});
    expect((await registrationPrepFor(['a'], { staff: true, userId: 'staff' }, { rollout: STAFF_MODE })).a.preview).toBe(true);
    // A listing outside the family scope is a staff preview only.
    const boulderOnly = registrationPrepRollout({ CAMPFIT_REGISTRATION_PREP: 'on', CAMPFIT_REGISTRATION_PREP_COMMUNITIES: 'boulder' });
    expect(await registrationPrepFor(['a'], family, { rollout: boulderOnly })).toEqual({});
    expect((await registrationPrepFor(['a'], { staff: true, userId: 'staff' }, { rollout: boulderOnly })).a.preview).toBe(true);
  });

  it('hides it when the listing, its website, its season or the review moves on', async () => {
    await publish();
    const shown = async (day = today) => Object.keys(await registrationPrepFor(['a'], family, { rollout: ON, today: day }));
    expect(await shown()).toEqual(['a']);
    expect(await shown(addDays(today, 31))).toEqual([]);
    await query(`UPDATE "Camp" SET "websiteUrl"='https://camp.example/moved' WHERE id='a'`);
    expect(await shown()).toEqual([]);
    expect((await getStaffPrep('a'))[0].state).toBe('source');
    await query(`UPDATE "Camp" SET "websiteUrl"='https://camp.example/', "registrationSeason"=$1 WHERE id='a'`, [season + 1]);
    expect(await shown()).toEqual([]);
    expect((await getStaffPrep('a'))[0].state).toBe('ended');
    await query(`UPDATE "Camp" SET "registrationSeason"=NULL, "directoryStatus"='DRAFT' WHERE id='a'`);
    expect(await shown()).toEqual([]);
    await query(`UPDATE "Camp" SET "directoryStatus"='PUBLISHED', "archivedAt"=now() WHERE id='a'`);
    expect(await shown()).toEqual([]);
  });

  it('changes nothing on the listing itself', async () => {
    const before = (await query(`SELECT "updatedAt","registrationStatus","registrationOpenDate","dataConfidence","lastVerifiedAt" FROM "Camp" WHERE id='a'`)).rows;
    const saved = await publish();
    await recheckPrep('a', { reviewedOn: today, expiresOn: addDays(today, 40) }, { id: saved.id, version: saved.version, checked: true, by: 's' });
    expect((await query(`SELECT "updatedAt","registrationStatus","registrationOpenDate","dataConfidence","lastVerifiedAt" FROM "Camp" WHERE id='a'`)).rows).toEqual(before);
    expect((await query(`SELECT count(*)::int AS n FROM "CampChangeLog" WHERE "campId"='a'`)).rows[0].n).toBe(0);
  });
});

describe('staff writes', () => {
  it('starts a new revision only when published steps change', async () => {
    const first = await publish();
    const later = await savePrep('a', input({ expiresOn: addDays(today, 60) }),
      { publish: true, checked: true, id: first.id, version: first.version, by: 's' });
    expect(later.revision).toBe(1);
    const reworded = await savePrep('a', input({ steps: [{ text: 'Create a family account first', url: null, due: null }] }),
      { publish: true, checked: true, id: later.id, version: later.version, by: 's' });
    expect(reworded.revision).toBe(2);
    expect(reworded.revisedAt > first.revisedAt).toBe(true);
    const rechecked = await recheckPrep('a', { reviewedOn: today, expiresOn: addDays(today, 20) },
      { id: reworded.id, version: reworded.version, checked: true, by: 's' });
    expect(rechecked.revision).toBe(2);
    const withdrawn = await withdrawPrep('a', { id: rechecked.id, version: rechecked.version, by: 's' });
    expect(await registrationPrepFor(['a'], family, { rollout: ON })).toEqual({});
    const staff = await getStaffPrep('a');
    expect(staff[0]).toMatchObject({ state: 'withdrawn', version: withdrawn.version });
    expect(staff[0].log.map((entry) => entry.action)).toEqual(['WITHDRAW', 'RECHECK', 'PUBLISH', 'PUBLISH', 'PUBLISH']);
  });

  it('rebinds to a changed website only when staff check again', async () => {
    const saved = await publish();
    await query(`UPDATE "Camp" SET "websiteUrl"='https://camp.example/moved' WHERE id='a'`);
    expect(await registrationPrepFor(['a'], family, { rollout: ON })).toEqual({});
    await recheckPrep('a', { reviewedOn: today, expiresOn: addDays(today, 20) }, { id: saved.id, version: saved.version, checked: true, by: 's' });
    expect(Object.keys(await registrationPrepFor(['a'], family, { rollout: ON }))).toEqual(['a']);
  });

  it('refuses stale, duplicate, unconfirmed and backwards writes', async () => {
    await expect(savePrep('a', input(), { publish: true, by: 's' })).rejects.toBeInstanceOf(PrepInvalid);
    const saved = await publish();
    await expect(publish()).rejects.toBeInstanceOf(PrepConflict);
    await expect(savePrep('a', input(), { publish: true, checked: true, id: saved.id, version: saved.version + 1, by: 's' }))
      .rejects.toBeInstanceOf(PrepConflict);
    await expect(savePrep('a', input(), { publish: false, id: saved.id, version: saved.version, by: 's' }))
      .rejects.toThrow('Publish the change, or withdraw');
    await expect(savePrep('b', input(), { publish: true, checked: true, id: saved.id, version: saved.version, by: 's' }))
      .rejects.toBeInstanceOf(PrepConflict);
    await query(`UPDATE "Camp" SET "archivedAt"=now() WHERE id='b'`);
    await expect(savePrep('b', input(), { publish: true, checked: true, by: 's' })).rejects.toThrow('Restore the camp');
  });
});

describe('staff route', () => {
  const ADMIN = { access: { userId: 'u', email: 'staff@campfit.test', isAdmin: true, isModerator: false, communities: [] } };
  const call = (body: unknown, contentType = 'application/json') => POST(
    new Request('http://localhost/api/admin/camps/a/registration-prep', {
      method: 'POST', headers: { 'content-type': contentType }, body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ campId: 'a' }) },
  );
  const body = { action: 'publish', ...input(), checked: true };

  it('is closed while the switch is off', async () => {
    requireAdminAccessMock.mockResolvedValue(ADMIN);
    expect((await call(body)).status).toBe(404);
    expect(requireAdminAccessMock).not.toHaveBeenCalled();
  });

  it('checks access, input and confirmation before saving', async () => {
    process.env.CAMPFIT_REGISTRATION_PREP = 'staff';
    requireAdminAccessMock.mockResolvedValue({ error: 'Forbidden', status: 403 });
    expect((await call(body)).status).toBe(403);
    expect(requireAdminAccessMock).toHaveBeenCalledWith({ communitySlug: 'denver', allowModerator: true });

    requireAdminAccessMock.mockResolvedValue(ADMIN);
    expect((await call(body, 'text/plain')).status).toBe(415);
    expect((await call({ ...body, sourceUrl: 'javascript:alert(1)' })).status).toBe(400);
    expect((await call({ ...body, season: season + 5 })).status).toBe(400);
    expect((await call({ ...body, checked: false })).status).toBe(400);
    expect((await call({ action: 'delete' })).status).toBe(400);
    expect(await getStaffPrep('a')).toEqual([]);

    const ok = await call(body);
    expect(ok.status).toBe(200);
    const [saved] = await getStaffPrep('a');
    expect(saved).toMatchObject({ status: 'PUBLISHED', reviewedBy: 'staff@campfit.test', listingWebsite: 'https://camp.example/' });
    expect((await call({ action: 'withdraw', id: saved.id, version: saved.version - 1 })).status).toBe(409);
    expect((await call({ action: 'withdraw', id: saved.id, version: saved.version })).status).toBe(200);
  });
});
