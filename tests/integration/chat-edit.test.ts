/**
 * One confirmed field edit from the admin chat (POST /api/admin/chat/edit,
 * lib/admin/chat-edit-repository.ts), against the real test database.
 *
 * Guards: same-origin site admins only, bounded strict bodies, the allowlist,
 * no clearing, active listings only. A preview writes nothing on the camp and
 * records one ticket. A save needs that same person's fresh ticket for exactly
 * the previewed value, applies once through updateLockedCampFields (change
 * log, claim withdrawal, cache refresh), never verifies anything, and refuses
 * replays, double submits and previews made stale by any later edit or a
 * name, website or provider change.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';

const { requireAdminAccessMock } = vi.hoisted(() => ({ requireAdminAccessMock: vi.fn() }));
vi.mock('@/lib/admin/access', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/admin/access')>();
  return { ...actual, requireAdminAccess: requireAdminAccessMock };
});

import { evaluateAdminAccess, type AdminAccess } from '@/lib/admin/access';
import { getPool as getProductionPool } from '@/lib/db';
import { bulkAttestCamp } from '@/lib/admin/bulk-attestation';
import { updateAdminCampFields } from '@/lib/admin/camp-repository';
import { recordStewardEntry } from '@/lib/admin/steward-entry';
import { CHAT_EDIT_ACTION, CHAT_EDIT_BODY_MAX, CHAT_EDIT_TICKET_MINUTES, type ChatEditPreview } from '@/lib/admin/chat-edit';
import { CHAT_EDIT_PREVIEWS_PER_MINUTE, previewChatEdit } from '@/lib/admin/chat-edit-repository';
import { POST } from '@/app/api/admin/chat/edit/route';

const ADMIN: AdminAccess = { userId: 'admin', email: 'admin@campfit.test', isAdmin: true, isModerator: false, communities: [] };
const OTHER: AdminAccess = { ...ADMIN, userId: 'admin-2', email: 'other@campfit.test' };
const SAME_ORIGIN = { 'sec-fetch-site': 'same-origin' };

beforeAll(async () => {
  await assertTestDatabase();
});
beforeEach(() => {
  requireAdminAccessMock.mockReset();
  requireAdminAccessMock.mockResolvedValue({ access: ADMIN });
});
afterEach(async () => {
  const db = getTestPool();
  await db.query('TRUNCATE "Camp","Provider","AiActionLog" RESTART IDENTITY CASCADE');
  await db.query('TRUNCATE "SurfaceClaimDefinition","SurfaceVerificationPolicy","SurfaceClaimGroup" RESTART IDENTITY CASCADE');
});
afterAll(async () => {
  await closeTestPool();
  await getProductionPool().end();
});

async function seed() {
  const db = getTestPool();
  await db.query(`INSERT INTO "Provider"(id,slug,name,"communitySlug") VALUES
    ('prov','river-arts','River Arts','denver'), ('prov-2','other-arts','Other Arts','denver'), ('gone','gone','Retired','denver')`);
  await db.query(`UPDATE "Provider" SET "archivedAt"=now() WHERE id='gone'`);
  await db.query(`
    INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category,city,address,"websiteUrl","registrationStatus","providerId") VALUES
      ('c1','c1','River Clay Studio','denver','SUMMER_DAY','ARTS','Denver','1 Elm St','https://a.example/','OPEN','prov'),
      ('c2','c2','Harbor Seas Camp','denver','SUMMER_DAY','ARTS','Denver','','https://b.example/','OPEN','prov'),
      ('old','old','Archived Camp','denver','SUMMER_DAY','ARTS','Denver','','https://c.example/','OPEN','prov'),
      ('orphan','orphan','Orphaned Camp','denver','SUMMER_DAY','ARTS','Denver','','https://d.example/','OPEN','gone')`);
  await db.query(`UPDATE "Camp" SET "archivedAt"=now() WHERE id='old'`);
}

/** A camp Mark Verified really verifies (same shape as approval-verification.test.ts). */
async function seedVerifiedCamp(): Promise<string> {
  const db = getTestPool();
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO "Camp" (slug, name, "campType", category, description, city, "websiteUrl")
     VALUES ($1, 'Aspen Grove', 'SLEEPAWAY', 'SPORTS', '', '', '') RETURNING id`,
    [`aspen-grove-${randomUUID()}`],
  );
  const campId = rows[0]!.id;
  await db.query(`INSERT INTO "CampAgeGroup" (id, "campId", label, "minAge", "maxAge") VALUES (gen_random_uuid()::text, $1, 'Ages 6 - 10', 6, 10)`, [campId]);
  await db.query(`INSERT INTO "CampPricing" (id, "campId", label, amount, unit) VALUES (gen_random_uuid()::text, $1, 'Tuition', 450, 'PER_WEEK')`, [campId]);
  await recordStewardEntry(campId, { kind: 'intentionally-empty', field: 'schedules', reason: 'fixture' }, 'steward@campfit.test');
  return campId;
}

function call(body: unknown, headers: Record<string, string> = SAME_ORIGIN) {
  return POST(
    new Request('http://localhost/api/admin/chat/edit', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );
}

async function preview(campId: string, field: string, value: string): Promise<ChatEditPreview> {
  const res = await call({ action: 'preview', campId, field, value });
  expect(res.status).toBe(200);
  return (await res.json()).preview;
}

function commitBody(p: ChatEditPreview, overrides: Record<string, unknown> = {}) {
  return {
    action: 'commit', campId: p.campId, field: p.field, value: p.proposed,
    currentHash: p.currentHash, ticket: p.ticket, confirmed: true, ...overrides,
  };
}

async function camp(id: string) {
  return (await getTestPool().query(`SELECT * FROM "Camp" WHERE id=$1`, [id])).rows[0];
}
async function changeLogs(id: string) {
  return (await getTestPool().query(`SELECT * FROM "CampChangeLog" WHERE "campId"=$1 ORDER BY "changedAt"`, [id])).rows;
}
async function tickets() {
  return (await getTestPool().query(`SELECT * FROM "AiActionLog" WHERE action=$1 ORDER BY "createdAt", id`, [CHAT_EDIT_ACTION])).rows;
}

describe('preview', () => {
  beforeEach(seed);

  it('requires JSON and counts bytes even when no content length is declared', async () => {
    expect((await call({}, { ...SAME_ORIGIN, 'content-type': 'text/plain' })).status).toBe(415);
    expect((await call('é'.repeat(CHAT_EDIT_BODY_MAX / 2 + 1))).status).toBe(413);
    expect(await tickets()).toEqual([]);
  });

  it('shows the stored and new value and writes nothing on the camp', async () => {
    await getTestPool().query(
      `INSERT INTO "CampChangeProposal"("campId","sourceUrl","proposedChanges","overallConfidence","extractionModel")
       VALUES ('c1','https://a.example/','{"city":{"old":"Denver","new":"Golden"}}',0.9,'test')`,
    );
    const before = await camp('c1');
    const res = await call({ action: 'preview', campId: 'c1', field: 'city', value: '  Boulder ' });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const { preview: p } = await res.json();
    expect(p).toEqual(expect.objectContaining({
      campId: 'c1', campName: 'River Clay Studio', field: 'city', label: 'City',
      current: 'Denver', proposed: 'Boulder', pendingReviews: 1, listingVerified: false,
      expiresInMinutes: CHAT_EDIT_TICKET_MINUTES,
    }));
    expect(p.currentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(await camp('c1')).toEqual(before);
    expect(await changeLogs('c1')).toEqual([]);
    expect(await tickets()).toEqual([
      expect.objectContaining({
        id: p.ticket, capability: 'WRITE', status: 'REQUESTED', entityType: 'CAMP', entityId: 'c1',
        requestedBy: ADMIN.email, confirmedBy: null, requiresConfirmation: true,
      }),
    ]);
  });

  it('retires the same person\'s earlier preview for the listing', async () => {
    const first = await preview('c1', 'city', 'Boulder');
    const second = await preview('c1', 'city', 'Golden');
    expect((await tickets()).map((t) => [t.id, t.status])).toEqual([[first.ticket, 'REJECTED'], [second.ticket, 'REQUESTED']]);
    const res = await call(commitBody(first));
    expect(res.status).toBe(409);
    expect((await camp('c1')).city).toBe('Denver');
  });

  it('refuses an unchanged value and listings that are missing, archived or orphaned', async () => {
    let res = await call({ action: 'preview', campId: 'c1', field: 'city', value: 'Denver' });
    expect(res.status).toBe(409);
    for (const campId of ['missing', 'old', 'orphan']) {
      res = await call({ action: 'preview', campId, field: 'city', value: 'Boulder' });
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: 'Listing not found' });
    }
    expect(await tickets()).toEqual([]);
  });

  it('limits previews per person', async () => {
    for (let i = 0; i < CHAT_EDIT_PREVIEWS_PER_MINUTE; i++)
      expect((await previewChatEdit(ADMIN, { kind: 'preview', campId: 'c2', field: 'city', value: `Town ${String.fromCharCode(65 + i)}` })).status).toBe('ready');
    expect((await call({ action: 'preview', campId: 'c1', field: 'city', value: 'Boulder' })).status).toBe(429);
  });
});

describe('commit', () => {
  beforeEach(seed);

  it('applies the previewed value once through the audited edit path', async () => {
    const p = await preview('c1', 'city', 'Boulder');
    const res = await call(commitBody(p));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ ok: true, campId: 'c1', field: 'city', value: 'Boulder' });
    const after = await camp('c1');
    expect(after.city).toBe('Boulder');
    expect(after.name).toBe('River Clay Studio');
    expect(after.address).toBe('1 Elm St');
    expect(await changeLogs('c1')).toEqual([
      expect.objectContaining({ fieldName: 'city', oldValue: JSON.stringify('Denver'), newValue: JSON.stringify('Boulder'), changedBy: ADMIN.email, changeType: 'UPDATE', proposalId: null }),
    ]);
    expect(await tickets()).toEqual([
      expect.objectContaining({ id: p.ticket, status: 'COMPLETED', confirmedBy: ADMIN.email, output: { field: 'city' } }),
    ]);

    // A replay of the same confirmed request changes nothing.
    const replay = await call(commitBody(p));
    expect(replay.status).toBe(409);
    expect(await changeLogs('c1')).toHaveLength(1);
  });

  it('collapses concurrent double submits into one write', async () => {
    const p = await preview('c1', 'address', '21 Oak St');
    const results = await Promise.all([call(commitBody(p)), call(commitBody(p)), call(commitBody(p))]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect((await camp('c1')).address).toBe('21 Oak St');
    expect(await changeLogs('c1')).toHaveLength(1);
  });

  it('saves a registration status and a website', async () => {
    let p = await preview('c1', 'registrationStatus', 'waitlist');
    expect(p.proposed).toBe('WAITLIST');
    expect((await call(commitBody(p))).status).toBe(200);
    p = await preview('c1', 'websiteUrl', 'https://example.org/program');
    expect((await call(commitBody(p))).status).toBe(200);
    const after = await camp('c1');
    expect(after.registrationStatus).toBe('WAITLIST');
    expect(after.websiteUrl).toBe('https://example.org/program');
  });

  it('refuses a preview made stale by any later edit or a name, website or provider change', async () => {
    const changes: Array<() => Promise<unknown>> = [
      () => updateAdminCampFields('c1', [['description', 'Changed by someone else in the meantime']], OTHER.email),
      () => getTestPool().query(`UPDATE "Camp" SET name='Renamed Camp' WHERE id='c1'`),
      () => getTestPool().query(`UPDATE "Camp" SET "websiteUrl"='https://moved.example/' WHERE id='c1'`),
      () => getTestPool().query(`UPDATE "Camp" SET "providerId"='prov-2' WHERE id='c1'`),
      // Even a write that skipped the audit trail: the edited field's value moved.
      () => getTestPool().query(`UPDATE "Camp" SET neighborhood='Sloan Lake' WHERE id='c1'`),
      () => getTestPool().query(`INSERT INTO "CampChangeLog"("campId","changedBy","fieldName","newValue") VALUES ('c1','x','zip','80302')`),
    ];
    for (const [i, change] of changes.entries()) {
      const p = await preview('c1', 'neighborhood', `Highland ${i}`);
      const logs = (await changeLogs('c1')).length;
      await change();
      const changed = await camp('c1');
      const res = await call(commitBody(p));
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: 'This preview is no longer current. Preview the edit again.' });
      expect(await camp('c1')).toEqual(changed);
      expect((await changeLogs('c1')).filter((l) => l.fieldName === 'neighborhood')).toEqual([]);
      expect((await changeLogs('c1')).length).toBeLessThanOrEqual(logs + 1);
    }
  });

  it('binds the save to exactly the previewed field, value, current value and person', async () => {
    const p = await preview('c1', 'city', 'Boulder');
    for (const overrides of [
      { value: 'Golden' },
      { field: 'address', value: '9 Pine St' },
      { currentHash: 'f'.repeat(64) },
      { campId: 'c2' },
      { ticket: randomUUID() },
    ]) {
      const res = await call(commitBody(p, overrides));
      expect(res.status, JSON.stringify(overrides)).toBe(409);
    }
    requireAdminAccessMock.mockResolvedValue({ access: OTHER });
    expect((await call(commitBody(p))).status).toBe(409);
    requireAdminAccessMock.mockResolvedValue({ access: ADMIN });
    expect((await camp('c1')).city).toBe('Denver');
    expect(await changeLogs('c1')).toEqual([]);
    // The genuine request still works afterwards.
    expect((await call(commitBody(p))).status).toBe(200);
  });

  it('refuses an expired preview and a listing archived since', async () => {
    let p = await preview('c1', 'city', 'Boulder');
    await getTestPool().query(`UPDATE "AiActionLog" SET "createdAt" = now() - make_interval(mins => $2) WHERE id=$1`, [p.ticket, CHAT_EDIT_TICKET_MINUTES + 1]);
    let res = await call(commitBody(p));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/expired/);

    p = await preview('c2', 'city', 'Boulder');
    await getTestPool().query(`UPDATE "Camp" SET "archivedAt"=now() WHERE id='c2'`);
    res = await call(commitBody(p));
    expect(res.status).toBe(404);
    expect((await camp('c1')).city).toBe('Denver');
    expect((await camp('c2')).city).toBe('Denver');
  });
});

describe('verification', () => {
  it('withdraws the edited field\'s verification and never verifies the new value', async () => {
    const campId = await seedVerifiedCamp();
    expect((await bulkAttestCamp(campId, 'reviewer@campfit.test')).dataConfidence).toBe('VERIFIED');
    const p = await preview(campId, 'city', 'Boulder');
    expect(p.listingVerified).toBe(true);
    expect((await camp(campId)).dataConfidence).toBe('VERIFIED');

    expect((await call(commitBody(p))).status).toBe(200);
    const after = await camp(campId);
    expect(after.city).toBe('Boulder');
    expect(after.dataConfidence).not.toBe('VERIFIED');
    const latest = (await getTestPool().query(
      `SELECT status, method FROM "SurfaceVerificationEvent" WHERE "claimId" = $1 ORDER BY "createdAt" DESC, id DESC LIMIT 1`,
      [`camp.${campId}.field.city`],
    )).rows[0];
    expect(latest).toEqual({ status: 'proposed', method: 'manual-edit' });
  });
});

describe('guards', () => {
  beforeEach(seed);

  it('rejects moderators, signed-out people and cross-site requests without writing', async () => {
    const before = await camp('c1');
    requireAdminAccessMock.mockImplementation(async (opts?: { communitySlug?: string | null; allowModerator?: boolean }) =>
      evaluateAdminAccess({
        userId: 'mod', email: 'mod@campfit.test', isAdmin: false,
        assignments: [{ communitySlug: 'denver', role: 'MODERATOR' }],
        requestedCommunity: opts?.communitySlug, allowModerator: opts?.allowModerator,
      }),
    );
    expect((await call({ action: 'preview', campId: 'c1', field: 'city', value: 'Boulder' })).status).toBe(403);
    requireAdminAccessMock.mockReset();
    requireAdminAccessMock.mockResolvedValue({ error: 'Unauthorized', status: 401 });
    expect((await call({ action: 'preview', campId: 'c1', field: 'city', value: 'Boulder' })).status).toBe(401);

    requireAdminAccessMock.mockReset();
    requireAdminAccessMock.mockResolvedValue({ access: ADMIN });
    for (const headers of <Record<string, string>[]>[{ 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, { origin: 'https://evil.example' }, {}]) {
      const res = await call({ action: 'preview', campId: 'c1', field: 'city', value: 'Boulder' }, headers);
      expect(res.status).toBe(403);
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
    expect(requireAdminAccessMock).not.toHaveBeenCalled();
    expect(await camp('c1')).toEqual(before);
    expect(await tickets()).toEqual([]);
  });

  it('rejects other fields, clearing, extra keys, unconfirmed saves and oversized bodies', async () => {
    const p = await preview('c1', 'city', 'Boulder');
    const before = await camp('c1');
    for (const body of [
      { action: 'preview', campId: 'c1', field: 'notes', value: 'call back' },
      { action: 'preview', campId: 'c1', field: 'contactEmail', value: 'x@y.example' },
      { action: 'preview', campId: 'c1', field: 'dataConfidence', value: 'VERIFIED' },
      { action: 'preview', campId: 'c1', field: 'registrationStatus', value: 'UNKNOWN' },
      { action: 'preview', campId: 'c1', field: 'city', value: '' },
      { action: 'preview', campId: 'c1', field: 'city', value: 'none' },
      { action: 'preview', campId: 'c1', field: 'websiteUrl', value: 'javascript:alert(1)' },
      { action: 'preview', campId: 'c1', field: 'city', value: 'Boulder', extra: true },
      { action: 'preview', campId: 'c1', fields: { city: 'Boulder', zip: '80302' } },
      commitBody(p, { confirmed: false }),
      commitBody(p, { model: 'gpt' }),
      { action: 'apply', campId: 'c1', field: 'city', value: 'Boulder' },
      [commitBody(p)],
      'not json',
    ]) {
      const res = await call(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      const data = await res.json();
      expect(typeof data.error).toBe('string');
      expect(data.error).not.toMatch(/SQL|syntax|relation|column|stack/i);
    }
    expect((await call('x'.repeat(CHAT_EDIT_BODY_MAX + 1))).status).toBe(413);
    expect(await camp('c1')).toEqual(before);
    expect(await changeLogs('c1')).toEqual([]);
    expect((await tickets()).map((t) => t.status)).toEqual(['REQUESTED']);
  });
});
