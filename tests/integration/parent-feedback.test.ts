import { getParentActivity } from '@/lib/admin/metrics-repository';
/**
 * Parent feedback (migration 073) against the throwaway Postgres: own-answer
 * edits and deletes, the 5-account threshold, newest-year-per-account
 * counting, tag suppression, listing visibility, request checks and a
 * missing table. Synthetic "pf-" camps and accounts, removed after each test.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@supabase/supabase-js';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';

const { signedIn } = vi.hoisted(() => ({ signedIn: { value: null as null | Partial<User> } }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: signedIn.value } }) } }),
}));

import { DELETE, GET, PUT } from '@/app/api/camps/[slug]/feedback/route';
import { feedbackInvites } from '@/lib/parent-feedback-repository';
import type { FeedbackState } from '@/lib/parent-feedback';

const db = () => getTestPool();

async function cleanup() {
  await db().query(`DELETE FROM "ParentFeedback" WHERE "userId" LIKE 'pf-%' OR "campId" LIKE 'pf-%'`).catch(() => {});
  await db().query(`DELETE FROM "User" WHERE id LIKE 'pf-%'`);
  await db().query(`UPDATE "Camp" SET "mergedIntoId" = NULL WHERE id LIKE 'pf-%'`);
  await db().query(`DELETE FROM "Camp" WHERE id LIKE 'pf-%'`);
}

beforeAll(async () => {
  await assertTestDatabase();
  await cleanup();
});
afterAll(async () => {
  await cleanup();
  await closeTestPool();
});
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-03-01T18:00:00Z'));
  await db().query(`INSERT INTO "Camp" (id, slug, name, "campType", category, "websiteUrl", "directoryStatus", "archivedAt")
    VALUES ('pf-open', 'pf-open', 'Open Art', 'SUMMER_DAY', 'ARTS', 'https://example.org', 'PUBLISHED', NULL),
           ('pf-draft', 'pf-draft', 'Draft Art', 'SUMMER_DAY', 'ARTS', 'https://example.org', 'DRAFT', NULL),
           ('pf-old', 'pf-old', 'Old Art', 'SUMMER_DAY', 'ARTS', 'https://example.org', 'PUBLISHED', NULL),
           ('pf-gone', 'pf-gone', 'Gone Art', 'SUMMER_DAY', 'ARTS', 'https://example.org', 'PUBLISHED', now())`);
  await db().query(`UPDATE "Camp" SET "mergedIntoId" = 'pf-open' WHERE id = 'pf-old'`);
});
afterEach(async () => {
  vi.useRealTimers();
  signedIn.value = null;
  await cleanup();
});

function account(id: string, confirmed = true): Partial<User> {
  return { id, email: id + '@example.org', email_confirmed_at: confirmed ? '2027-01-01T00:00:00Z' : undefined };
}

const props = (slug = 'pf-open') => ({ params: Promise.resolve({ slug }) });

function request(method: string, body?: unknown, headers: Record<string, string> = { 'sec-fetch-site': 'same-origin' }) {
  return new Request('http://campfit.test/api/camps/pf-open/feedback', {
    method, headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function put(user: string, body: Record<string, unknown>, slug = 'pf-open') {
  signedIn.value = account(user);
  return PUT(request('PUT', { tags: [], attended: true, ...body }), props(slug));
}
const state = async (res: Response) => (await res.json()) as FeedbackState;

describe('parent feedback', () => {
  it('serves public state, never cached, and only the caller\'s own answers', async () => {
    const res = await GET(request('GET'), props());
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(await state(res)).toEqual({ signedIn: false, years: [2027, 2026], mine: [], summary: null });

    expect((await put('pf-a', { year: 2026, answer: 'maybe', tags: ['communication', 'pickup'] })).status).toBe(200);
    const saved = await state(await put('pf-a', { year: 2027, answer: 'yes' }));
    expect(saved).toEqual({
      signedIn: true, years: [2027, 2026], summary: null,
      mine: [{ year: 2027, answer: 'yes', tags: [] }, { year: 2026, answer: 'maybe', tags: ['pickup', 'communication'] }],
    });

    expect(await getParentActivity()).toMatchObject({ feedbackParents: 1, feedbackCamps: 1 });
    signedIn.value = account('pf-b');
    expect(await state(await GET(request('GET'), props()))).toEqual({ signedIn: true, years: [2027, 2026], mine: [], summary: null });
  });

  it('lets an account edit and delete only its own answer', async () => {
    await put('pf-a', { year: 2027, answer: 'no' });
    await put('pf-b', { year: 2027, answer: 'yes' });
    expect((await state(await put('pf-a', { year: 2027, answer: 'yes', tags: ['organization'] }))).mine)
      .toEqual([{ year: 2027, answer: 'yes', tags: ['organization'] }]);

    signedIn.value = account('pf-a');
    const removed = await DELETE(request('DELETE', { year: 2027 }), props());
    expect(removed.status).toBe(200);
    expect((await state(removed)).mine).toEqual([]);
    // Deleting again is harmless, and pf-b's answer is untouched.
    expect((await DELETE(request('DELETE', { year: 2027 }), props())).status).toBe(200);
    const { rows } = await db().query(`SELECT "userId", answer FROM "ParentFeedback" WHERE "campId" = 'pf-open'`);
    expect(rows).toEqual([{ userId: 'pf-b', answer: 'yes' }]);
  });

  it('summarizes from 5 accounts, newest year per account, and hides rare tags', async () => {
    // pf-0 answered "no" for last year and "yes" this year: counted once, as yes.
    await put('pf-0', { year: 2026, answer: 'no', tags: ['pickup'] });
    await put('pf-0', { year: 2027, answer: 'yes', tags: ['pickup', 'organization'] });
    await put('pf-1', { year: 2027, answer: 'yes', tags: ['pickup', 'organization'] });
    await put('pf-2', { year: 2026, answer: 'yes', tags: ['pickup', 'organization'] });
    const four = await state(await put('pf-3', { year: 2027, answer: 'maybe', tags: ['pickup', 'organization', 'communication'] }));
    expect(four.summary).toBeNull();

    const five = await state(await put('pf-4', { year: 2026, answer: 'no', tags: ['pickup', 'communication'] }));
    expect(five.summary).toEqual({ count: 5, yesPercent: 60, tags: ['pickup'] });
    // Answers outside this year and last, and for other camps, never count.
    await db().query(`INSERT INTO "ParentFeedback" ("userId","campId",year,answer,tags)
      VALUES ('pf-0','pf-open',2025,'no','{organization}')`);
    signedIn.value = null;
    const pub = await GET(request('GET'), props());
    const body = await pub.text();
    expect(JSON.parse(body).summary).toEqual({ count: 5, yesPercent: 60, tags: ['pickup'] });
    expect(body).not.toMatch(/pf-|example\.org|2025/);

    await put('pf-5', { year: 2027, answer: 'yes', tags: ['organization'] });
    expect((await state(await GET(request('GET'), props()))).summary).toEqual({ count: 6, yesPercent: 67, tags: ['pickup', 'organization'] });
  });

  it('only accepts public, active, unmerged listings by their own slug', async () => {
    for (const slug of ['pf-draft', 'pf-old', 'pf-gone', 'pf-missing']) {
      expect((await GET(request('GET'), props(slug))).status).toBe(404);
      expect((await put('pf-a', { year: 2027, answer: 'yes' }, slug)).status).toBe(404);
    }
    expect((await db().query(`SELECT 1 FROM "ParentFeedback" WHERE "userId" = 'pf-a'`)).rowCount).toBe(0);
  });

  it('checks origin, sign-in, email and the exact body', async () => {
    signedIn.value = account('pf-a');
    const good = { year: 2027, answer: 'yes', tags: [], attended: true };
    expect((await PUT(request('PUT', good, { 'sec-fetch-site': 'cross-site' }), props())).status).toBe(403);
    expect((await DELETE(request('DELETE', { year: 2027 }, {}), props())).status).toBe(403);
    signedIn.value = null;
    expect((await PUT(request('PUT', good), props())).status).toBe(401);
    signedIn.value = account('pf-a', false);
    expect((await PUT(request('PUT', good), props())).status).toBe(403);
    signedIn.value = account('pf-a');
    for (const body of [
      { ...good, attended: false }, { ...good, child: 'Sam' }, { ...good, year: 2025 }, { ...good, tags: ['staff'] },
      'not json', 'x'.repeat(2000),
    ]) {
      const res = await PUT(request('PUT', body), props());
      expect(res.status).toBe(400);
      expect(res.headers.get('cache-control')).toBe('private, no-store');
    }
    expect((await DELETE(request('DELETE', { year: 2027, answer: 'yes' }), props())).status).toBe(400);
    expect((await db().query(`SELECT 1 FROM "ParentFeedback" WHERE "userId" = 'pf-a'`)).rowCount).toBe(0);
  });

  it('keeps older answers private and removable after the calendar turns', async () => {
    await put('pf-a', { year: 2026, answer: 'no' });
    vi.setSystemTime(new Date('2028-01-01T18:00:00Z'));
    expect((await state(await GET(request('GET'), props()))).mine).toEqual([{ year: 2026, answer: 'no', tags: [] }]);
    expect((await put('pf-a', { year: 2026, answer: 'yes' })).status).toBe(400);
    expect((await state(await DELETE(request('DELETE', { year: 2026 }), props()))).mine).toEqual([]);
  });

  it('only invites the parent after their selected session ends locally, once per year', async () => {
    await db().query(`
      INSERT INTO "User"(id,email,name) VALUES ('pf-p','pf-p@example.org','Test');
      INSERT INTO "SavedCamp"(id,"userId","campId") VALUES ('pf-save','pf-p','pf-open');
      INSERT INTO "CampSchedule"(id,"campId",label,"startDate","endDate") VALUES
        ('pf-ended','pf-open','Art','2026-12-26','2026-12-31');
      UPDATE "Camp" SET "communitySlug"='denver' WHERE id='pf-open'`);
    expect(await feedbackInvites('pf-p')).toEqual([]);
    await db().query(`INSERT INTO "SavedSession"(save,session) VALUES ('pf-save','pf-ended')`);
    const midnight = new Date('2027-01-01T06:30:00Z');
    expect(await feedbackInvites('pf-p', midnight)).toEqual([]);
    await db().query(`UPDATE "Camp" SET "communitySlug"='austin' WHERE id='pf-open'`);
    expect(await feedbackInvites('pf-p', midnight)).toEqual(['pf-open']);
    expect(await feedbackInvites('pf-p', new Date('2028-01-02'))).toEqual([]);
    expect(await feedbackInvites('pf-other')).toEqual([]);
    await put('pf-p', { year: 2026, answer: 'yes' });
    expect(await feedbackInvites('pf-p')).toEqual([]);
  });

  it('limits changes per account', async () => {
    let last = 0;
    for (let n = 0; n < 21; n++) last = (await put('pf-busy', { year: 2027, answer: n % 2 ? 'yes' : 'no' })).status;
    expect(last).toBe(429);
    expect((await put('pf-calm', { year: 2027, answer: 'yes' })).status).toBe(200);
  });

  it('degrades gracefully before the migration runs', async () => {
    await db().query(`ALTER TABLE "ParentFeedback" RENAME TO "ParentFeedback_hidden"`);
    try {
      signedIn.value = account('pf-a');
      expect(await state(await GET(request('GET'), props()))).toEqual({ signedIn: true, years: [2027, 2026], mine: [], summary: null });
      expect((await PUT(request('PUT', { year: 2027, answer: 'yes', tags: [], attended: true }), props())).status).toBe(503);
      expect((await DELETE(request('DELETE', { year: 2027 }), props())).status).toBe(503);
    } finally {
      await db().query(`ALTER TABLE "ParentFeedback_hidden" RENAME TO "ParentFeedback"`);
    }
  });

  it('keeps the table private', async () => {
    const { rows: [t] } = await db().query(`SELECT relrowsecurity FROM pg_class WHERE relname = 'ParentFeedback'`);
    expect(t.relrowsecurity).toBe(true);
    const { rows } = await db().query(`SELECT grantee FROM information_schema.role_table_grants
      WHERE table_name = 'ParentFeedback' AND grantee IN ('PUBLIC','anon','authenticated')`);
    expect(rows).toEqual([]);
    const { rows: columns } = await db().query(`SELECT column_name FROM information_schema.columns
      WHERE table_name = 'ParentFeedback' ORDER BY column_name`);
    expect(columns.map((c) => c.column_name)).toEqual(['answer', 'attestedAt', 'campId', 'createdAt', 'tags', 'updatedAt', 'userId', 'year']);
  });
});
