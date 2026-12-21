/**
 * Admin chat reports (lib/admin/chat-tools.ts) and the confirmed staff flag
 * route (POST /api/admin/chat/flag), against the real test database.
 *
 * Reports: community scope for moderators in every report, usage limited to
 * site admins even when called directly, at most five rows with internal
 * admin links only, no flag text, people, raw errors or external links, and
 * an escaped, parameterized listing search.
 *
 * Route: same-origin and site-admin only, explicit confirmation, input
 * limits, a live active-listing check, one ReviewFlag plus one AiActionLog
 * per flag with no comment text in the log, and double submits collapsed.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';

const { requireAdminAccessMock } = vi.hoisted(() => ({ requireAdminAccessMock: vi.fn() }));
vi.mock('@/lib/admin/access', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/admin/access')>();
  return { ...actual, requireAdminAccess: requireAdminAccessMock };
});

import { evaluateAdminAccess, type AdminAccess } from '@/lib/admin/access';
import { runChatTool } from '@/lib/admin/chat-tools';
import { TOOL_NAMES, type ChatReport } from '@/lib/admin/chat-types';
import { CHAT_FLAG_ACTION, COMMENT_MAX } from '@/lib/admin/chat-flag';
import { POST } from '@/app/api/admin/chat/flag/route';

const ADMIN: AdminAccess = {
  userId: 'admin',
  email: 'admin@campfit.test',
  isAdmin: true,
  isModerator: false,
  communities: [],
};
const MODERATOR: AdminAccess = {
  userId: 'mod',
  email: 'mod@campfit.test',
  isAdmin: false,
  isModerator: true,
  communities: ['denver'],
};
const UNASSIGNED: AdminAccess = { ...MODERATOR, communities: [] };

const FLAG_NOTE = 'PRIVATE FLAG NOTE about the director';
const PERSON_NOTE = 'PERSON FLAG NOTE phone 555-0100';
const RAW_ERROR = 'http-error: HTTP 404 Not Found at https://secret.example/private?token=abc';
const SECRET_HOST = 'secret.example';

let originalSchedule: boolean;

beforeAll(async () => {
  await assertTestDatabase();
  originalSchedule = (await getTestPool().query(`SELECT enabled FROM "CrawlSchedule" WHERE id='default'`)).rows[0].enabled;
});
afterAll(async () => {
  await getTestPool().query(`UPDATE "CrawlSchedule" SET enabled=$1 WHERE id='default'`, [originalSchedule]);
  await closeTestPool();
});
afterEach(async () => {
  requireAdminAccessMock.mockReset();
  await getTestPool().query(
    'TRUNCATE "Camp","Provider","CrawlRun","CrawlMetric","ReviewFlag","AiActionLog","Person" RESTART IDENTITY CASCADE',
  );
});

async function seed() {
  const db = getTestPool();
  await db.query(`INSERT INTO "Provider"(id,slug,name,"communitySlug") VALUES
    ('prov','river-arts','River Arts','denver'),
    ('gone','gone','Retired Provider','denver')`);
  await db.query(`UPDATE "Provider" SET "archivedAt"=now() WHERE id='gone'`);
  await db.query(`
    INSERT INTO "Camp"(id,slug,name,"communitySlug","campType",category,city,"websiteUrl","registrationStatus","providerId") VALUES
      ('den-fail','den-fail','Failing Pottery','denver','SUMMER_DAY','ARTS','Denver','https://${SECRET_HOST}/private','OPEN','prov'),
      ('den-1','den-1','Clay Kiln https://evil.example/x owner@evil.example','denver','SUMMER_DAY','ARTS','Denver','https://a.example/','OPEN',NULL),
      ('den-2','den-2','Save 50% Camp','denver','SUMMER_DAY','ARTS','Denver','https://b.example/','OPEN',NULL),
      ('den-3','den-3','Grade 500 Camp','denver','SUMMER_DAY','ARTS','Denver','https://c.example/','OPEN',NULL),
      ('den-4','den-4','Under_score Camp','denver','SUMMER_DAY','ARTS','Denver','https://d.example/','OPEN',NULL),
      ('den-5','den-5','Harbor Seas Camp','denver','SUMMER_DAY','ARTS','Denver','https://e.example/','OPEN',NULL),
      ('den-old','den-old','Archived Camp','denver','SUMMER_DAY','ARTS','Denver','https://f.example/','OPEN',NULL),
      ('den-orphan','den-orphan','Orphaned Camp','denver','SUMMER_DAY','ARTS','Denver','https://g.example/','OPEN','gone'),
      ('bou-1','bou-1','Boulder Secret Camp','boulder','SUMMER_DAY','ARTS','Boulder','https://h.example/','OPEN',NULL)`);
  await db.query(`UPDATE "Camp" SET "archivedAt"=now() WHERE id='den-old'`);
  // Six Denver reviews, one in Boulder, of different ages.
  for (const [camp, days] of [
    ['den-1', 40], ['den-1', 2], ['den-2', 10], ['den-3', 9], ['den-4', 1], ['den-5', 3], ['bou-1', 50],
  ] as const)
    await db.query(
      `INSERT INTO "CampChangeProposal"("campId","sourceUrl","proposedChanges","overallConfidence","extractionModel","createdAt")
       VALUES ($1,'https://${SECRET_HOST}/src','{"description":{"old":null,"new":"x"}}',0.9,'test',now()-make_interval(days=>$2))`,
      [camp, days],
    );
  await db.query(`INSERT INTO "Person"(id,"fullName",slug) VALUES ('pat','Pat Person','pat-person')`);
  await db.query(
    `INSERT INTO "ReviewFlag"("entityType","entityId",comment,"createdBy","createdAt") VALUES
       ('CAMP','bou-1',$1,'owner@campfit.test',now()-interval '60 days'),
       ('PERSON','pat',$2,'owner@campfit.test',now()-interval '70 days')`,
    [FLAG_NOTE, PERSON_NOTE],
  );
  // Two failed runs for one provider, with metered model calls.
  const entry = { campId: 'den-fail', status: 'error', error: RAW_ERROR, url: `https://${SECRET_HOST}/private`,
    budget: { calls: 2, reported: 2, tokens: 900 } };
  await db.query(
    `INSERT INTO "CrawlRun"(id,"startedAt","completedAt",status,trigger,"totalCamps","processedCamps","errorCount","campIds","campLog","errorLog") VALUES
      ('run-a',now()-interval '9 days',now()-interval '9 days','COMPLETED','SCHEDULED',1,1,1,ARRAY['den-fail'],$1,$2),
      ('run-b',now()-interval '1 day',now()-interval '1 day','COMPLETED','SCHEDULED',1,1,1,ARRAY['den-fail'],$1,$2)`,
    [JSON.stringify([entry]), JSON.stringify([{ campId: 'den-fail', error: RAW_ERROR, url: entry.url }])],
  );
}

function assertSafe(report: ChatReport) {
  const text = JSON.stringify(report);
  expect(report.card.rows?.length ?? 0).toBeLessThanOrEqual(5);
  for (const href of [...(report.card.rows ?? []).map((r) => r.href), report.card.link?.href].filter(Boolean))
    expect(href).toMatch(/^\/admin(?:[/?#]|$)/);
  for (const forbidden of [FLAG_NOTE, PERSON_NOTE, 'Pat Person', SECRET_HOST, 'evil.example', 'Not Found', 'token='])
    expect(text).not.toContain(forbidden);
  expect(text).not.toMatch(/https?:\/\//i);
  expect(text).not.toMatch(/\S+@\S+\.\S+/);
}

describe('runChatTool', () => {
  beforeEach(seed);

  it('keeps every report safe for admins and moderators', async () => {
    for (const access of [ADMIN, MODERATOR, UNASSIGNED])
      for (const tool of TOOL_NAMES) assertSafe(await runChatTool(access, tool, 'camp'));
  });

  it('scopes every report to a moderator community', async () => {
    for (const tool of TOOL_NAMES)
      expect(JSON.stringify(await runChatTool(MODERATOR, tool, 'Secret'))).not.toContain('Boulder Secret Camp');
    const metric = (r: ChatReport, label: string) => r.card.metrics?.find((m) => m.label === label)?.value;
    expect(metric(await runChatTool(ADMIN, 'reviews'), 'Camp reviews')).toBe('7');
    expect(metric(await runChatTool(MODERATOR, 'reviews'), 'Camp reviews')).toBe('6');
    expect(metric(await runChatTool(UNASSIGNED, 'reviews'), 'Camp reviews')).toBe('0');
    expect((await runChatTool(ADMIN, 'listing', 'Secret')).card.rows?.map((r) => r.campId)).toEqual(['bou-1']);
    expect((await runChatTool(MODERATOR, 'listing', 'Secret')).card.rows).toEqual([]);
    // The Boulder flag is open work for an admin only.
    expect(metric(await runChatTool(ADMIN, 'work'), 'Needs you')).not.toBe(metric(await runChatTool(MODERATOR, 'work'), 'Needs you'));
  });

  it('refuses usage to a moderator on a direct call and measures it for an admin', async () => {
    const denied = await runChatTool(MODERATOR, 'usage');
    expect(denied.summary).toMatch(/site admins only/);
    expect(denied.card.metrics).toBeUndefined();
    expect(denied.card.rows).toBeUndefined();

    const usage = await runChatTool(ADMIN, 'usage');
    expect(usage.card.metrics).toEqual(
      expect.arrayContaining([
        { label: 'Output tokens (30 days)', value: '1,800' },
        { label: 'Model calls', value: '4' },
        { label: 'Repeat providers', value: '1' },
      ]),
    );
    expect(usage.card.rows).toEqual([
      expect.objectContaining({ title: 'River Arts', href: '/admin/providers/prov' }),
    ]);
    expect(usage.card.rows![0].detail).toContain('Missing page');
  });

  it('diagnoses failures with fixed labels and an internal evidence link', async () => {
    const report = await runChatTool(MODERATOR, 'failures');
    const failing = report.card.rows?.find((r) => r.campId === 'den-fail');
    expect(failing).toMatchObject({ title: 'Failing Pottery' });
    expect(failing!.detail).toContain('Missing page');
    expect(failing!.href).toMatch(/^\/admin\/source-checks\?/);
    expect(report.summary).toContain('Missing page');
    expect(report.card.metrics).toEqual(expect.arrayContaining([{ label: 'Repeat providers', value: '1' }]));
  });

  it('puts the oldest reviews first, links each review and caps rows at five', async () => {
    const report = await runChatTool(MODERATOR, 'reviews');
    expect(report.card.rows).toHaveLength(5);
    expect(report.card.rows![0]).toMatchObject({ campId: 'den-1', title: 'Clay Kiln' });
    expect(report.card.rows![0].href).toMatch(/^\/admin\/changes\/[^/?]+\?campId=den-1$/);
    expect(report.card.metrics).toEqual(expect.arrayContaining([{ label: 'Over 30 days', value: '1' }]));
  });

  it('prioritizes Needs you and never shows a flag comment or a person', async () => {
    const report = await runChatTool(ADMIN, 'work');
    expect(report.card.title).toBe('Needs you');
    // The oldest item is the person flag. Its name is replaced.
    // Each row opens its own flag on the Staff flags page.
    expect(report.card.rows![0]).toMatchObject({ title: 'Person record', href: expect.stringMatching(/^\/admin\/flags\?flag=[^&]+$/) });
    expect(report.card.rows![0].detail).toContain('Open staff flag');
    expect(report.card.rows![1]).toMatchObject({ title: 'Boulder Secret Camp', href: expect.stringMatching(/^\/admin\/flags\?flag=[^&]+$/) });
    expect(report.card.rows![0].href).not.toBe(report.card.rows![1].href);
  });

  it('reports health, including a paused schedule, and date coverage', async () => {
    await getTestPool().query(`UPDATE "CrawlSchedule" SET enabled=false WHERE id='default'`);
    const health = await runChatTool(MODERATOR, 'health');
    expect(health.card.metrics).toEqual(expect.arrayContaining([{ label: 'Daily refresh', value: 'Paused' }]));
    expect(health.card.rows![0]).toMatchObject({ title: 'Daily refresh is paused', href: '/admin/crawls' });
    expect(health.card.rows?.some((r) => r.href?.startsWith('/admin/crawls?runId='))).toBe(true);

    expect(health.card.metrics?.some(m => m.label === 'Full reads in 30 days')).toBe(true);
    const adminHealth = await runChatTool(ADMIN, 'health');
    expect(adminHealth.card.rows![0].href).toBe('/admin/crawls#schedule');
    const coverage = await runChatTool(MODERATOR, 'coverage');
    expect(coverage.card.metrics).toEqual(expect.arrayContaining([{ label: 'Missing dates', value: '6' }]));
    expect(coverage.card.rows?.every((r) => r.campId?.startsWith('den-'))).toBe(true);
  });

  it('searches listing names with escaped wildcards and parameters', async () => {
    const ids = async (q: string, access = MODERATOR) =>
      (await runChatTool(access, 'listing', q)).card.rows?.map((r) => r.campId) ?? [];
    expect(await ids('50%')).toEqual(['den-2']);
    expect(await ids('r_s')).toEqual(['den-4']);
    expect(await ids("'; DROP TABLE \"Camp\"; --")).toEqual([]);
    expect(await ids('Archived')).toEqual([]);
    expect(await ids('Orphaned')).toEqual([]);
    const cleaned = await runChatTool(MODERATOR, 'listing', 'kiln');
    expect(cleaned.card.rows).toEqual([
      expect.objectContaining({ title: 'Clay Kiln', campId: 'den-1', href: '/admin/camps/den-1' }),
    ]);
    expect(cleaned.card.rows![0].detail).toContain('2 pending reviews');
    const tooShort = await runChatTool(MODERATOR, 'listing', '%');
    expect(tooShort.card.rows).toBeUndefined();
    expect((await runChatTool(MODERATOR, 'listing', 'x'.repeat(81))).card.rows).toBeUndefined();
    expect((await getTestPool().query('SELECT count(*)::int AS n FROM "Camp"')).rows[0].n).toBe(9);
  });
});

// ── POST /api/admin/chat/flag ─────────────────────────────────────────────

function asAdmin() {
  requireAdminAccessMock.mockResolvedValue({ access: ADMIN });
}
function asModerator() {
  requireAdminAccessMock.mockImplementation(async (opts?: { communitySlug?: string | null; allowModerator?: boolean }) =>
    evaluateAdminAccess({
      userId: 'mod',
      email: 'mod@campfit.test',
      isAdmin: false,
      assignments: [{ communitySlug: 'denver', role: 'MODERATOR' }],
      requestedCommunity: opts?.communitySlug,
      allowModerator: opts?.allowModerator,
    }),
  );
}

function flagRequest(body: unknown, headers: Record<string, string> = { 'sec-fetch-site': 'same-origin' }) {
  return new Request('http://localhost/api/admin/chat/flag', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function counts() {
  const db = getTestPool();
  const flags = (await db.query(`SELECT count(*)::int AS n FROM "ReviewFlag"`)).rows[0].n;
  const logs = (await db.query(`SELECT count(*)::int AS n FROM "AiActionLog"`)).rows[0].n;
  return { flags, logs };
}

describe('POST /api/admin/chat/flag', () => {
  beforeEach(seed);
  const valid = { campId: 'den-2', comment: '  Dates look wrong on the provider page  ', confirmed: true };

  it('creates one flag and one comment-free audit entry for a confirmed admin request', async () => {
    asAdmin();
    const before = await counts();
    const res = await POST(flagRequest(valid));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, href: '/admin/flags' });
    expect(requireAdminAccessMock).toHaveBeenCalledWith();

    const db = getTestPool();
    const flag = (await db.query(`SELECT * FROM "ReviewFlag" WHERE "entityId"='den-2'`)).rows;
    expect(flag).toEqual([
      expect.objectContaining({ entityType: 'CAMP', comment: 'Dates look wrong on the provider page', status: 'OPEN', createdBy: ADMIN.email }),
    ]);
    const logs = (await db.query(`SELECT * FROM "AiActionLog"`)).rows;
    expect(logs).toEqual([
      expect.objectContaining({
        action: CHAT_FLAG_ACTION, capability: 'WRITE', status: 'COMPLETED', entityType: 'CAMP', entityId: 'den-2',
        requestedBy: ADMIN.email, confirmedBy: ADMIN.email, requiresConfirmation: true, error: null,
      }),
    ]);
    expect(logs[0].output).toEqual({ flagId: flag[0].id });
    expect(logs[0].completedAt).toBeInstanceOf(Date);
    expect(JSON.stringify(logs)).not.toMatch(/Dates look wrong/i);
    expect(await counts()).toEqual({ flags: before.flags + 1, logs: before.logs + 1 });
  });

  it('collapses repeated and concurrent double submits into one flag', async () => {
    asAdmin();
    const before = await counts();
    const results = await Promise.all([POST(flagRequest(valid)), POST(flagRequest(valid)), POST(flagRequest(valid))]);
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    const again = await POST(flagRequest({ ...valid, comment: 'Dates look wrong on the provider page' }));
    expect(await again.json()).toEqual({ ok: true, href: '/admin/flags' });
    expect(await counts()).toEqual({ flags: before.flags + 1, logs: before.logs + 1 });
    // A different comment is a new flag.
    expect((await POST(flagRequest({ ...valid, comment: 'Ages are wrong too' }))).status).toBe(200);
    expect(await counts()).toEqual({ flags: before.flags + 2, logs: before.logs + 2 });
  });

  it('rejects moderators, signed-out users and cross-site requests without writing', async () => {
    const before = await counts();
    asModerator();
    let res = await POST(flagRequest(valid));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'Forbidden' });

    requireAdminAccessMock.mockReset();
    requireAdminAccessMock.mockResolvedValue({ error: 'Unauthorized', status: 401 });
    expect((await POST(flagRequest(valid))).status).toBe(401);

    requireAdminAccessMock.mockReset();
    asAdmin();
    for (const headers of <Record<string, string>[]>[{ 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, { origin: 'https://evil.example' }, {}]) {
      res = await POST(flagRequest(valid, headers));
      expect(res.status).toBe(403);
      expect(typeof (await res.json()).error).toBe('string');
    }
    expect(requireAdminAccessMock).not.toHaveBeenCalled();
    expect(await counts()).toEqual(before);
  });

  it('requires confirmation and valid input', async () => {
    asAdmin();
    const before = await counts();
    for (const body of [
      { ...valid, confirmed: false },
      { ...valid, confirmed: 'true' },
      { campId: valid.campId, comment: valid.comment },
      { ...valid, comment: ' a ' },
      { ...valid, comment: 'x'.repeat(COMMENT_MAX + 1) },
      { ...valid, comment: 'bad\u0000text' },
      { ...valid, comment: 42 },
      { ...valid, campId: '' },
      { ...valid, campId: ['den-2'] },
      { ...valid, campId: '../den-2' },
      { ...valid, campId: 'x'.repeat(129) },
      [valid],
      'not json',
    ]) {
      const res = await POST(flagRequest(body));
      expect(res.status).toBe(400);
      expect(typeof (await res.json()).error).toBe('string');
    }
    expect((await POST(flagRequest('x'.repeat(9000)))).status).toBe(413);
    expect(await counts()).toEqual(before);
  });

  it('flags only a listing that is live and active', async () => {
    asAdmin();
    const before = await counts();
    for (const campId of ['missing', 'den-old', 'den-orphan']) {
      const res = await POST(flagRequest({ ...valid, campId }));
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: 'Listing not found' });
    }
    expect(await counts()).toEqual(before);
  });
});
