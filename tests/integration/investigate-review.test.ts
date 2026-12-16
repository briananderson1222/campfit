/**
 * POST /api/admin/chat/investigate against the throwaway Postgres.
 *
 * Authorization decisions are the real `evaluateAdminAccess`; only the
 * Supabase user lookup is mocked. The investigation itself
 * (`lib/admin/investigate.ts`) is mocked: these tests cover what the route
 * does with its result. Staged facts are then reviewed through the real
 * Survey session and Review Apply path.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildReviewSessionEvents, type ReviewQueueSessionState } from '@kontourai/survey/review-workbench';

import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';

const { requireAdminAccessMock, investigateCampMock } = vi.hoisted(() => ({
  requireAdminAccessMock: vi.fn(),
  investigateCampMock: vi.fn(),
}));

vi.mock('@/lib/admin/access', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/admin/access')>();
  return { ...actual, requireAdminAccess: requireAdminAccessMock };
});
vi.mock('@/lib/admin/investigate', () => ({ investigateCamp: investigateCampMock }));

import { evaluateAdminAccess } from '@/lib/admin/access';
import { getPool as getProductionPool } from '@/lib/db';
import { POST } from '@/app/api/admin/chat/investigate/route';
import { resetInvestigateLimits, STAGE_ACTION, INVESTIGATE_LIMITS } from '@/lib/admin/investigate-review';
import type { Investigation } from '@/lib/admin/investigate-types';
import { applyProposalReview } from '@/lib/admin/review-apply';
import { getProposal } from '@/lib/admin/review-repository';
import { getOrCreateSurveyReviewSessionForProposal } from '@/lib/admin/survey-review-sessions';
import { replaceSurveyReviewEvents } from '@/lib/admin/survey-review-events';

const ADMIN = { userId: 'admin-1', email: 'admin@campfit.test' };
const OTHER_ADMIN = { userId: 'admin-2', email: 'other-admin@campfit.test' };
const WEBSITE = 'https://pinecrest.example.test/camp';
const SCREENSHOT = [
  'Pinecrest Outdoor Club',
  'Run by Pinecrest Nature Collective',
  '1200 Elm Street, Golden, CO 80401',
  'Registration opens March 3, 2027.',
  'Questions? Call 303-555-0100 or email hello@pinecrest.example.test',
  'Private note: SECRET-PASTED-MARKER',
].join('\n');

function asAdmin(who = ADMIN) {
  requireAdminAccessMock.mockResolvedValue({
    access: { ...who, isAdmin: true, isModerator: false, communities: [] },
  });
}

function asModerator(communitySlug: string) {
  requireAdminAccessMock.mockImplementation(async (opts?: { communitySlug?: string | null; allowModerator?: boolean }) =>
    evaluateAdminAccess({
      userId: `mod-${communitySlug}`,
      email: `moderator@${communitySlug}.test`,
      isAdmin: false,
      assignments: [{ communitySlug, role: 'MODERATOR' }],
      requestedCommunity: opts?.communitySlug,
      allowModerator: opts?.allowModerator,
    }),
  );
}

function post(body: unknown, headers: Record<string, string> = {}) {
  return POST(
    new Request('http://localhost/api/admin/chat/investigate', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );
}

async function call(body: unknown, headers?: Record<string, string>) {
  const res = await post(body, headers);
  return { status: res.status, body: (await res.json()) as Record<string, unknown>, headers: res.headers };
}

function investigation(facts: Investigation['facts'], source: Investigation['source'] = 'screenshot'): Investigation {
  return { reply: 'Found a few missing details.', facts, source, model: 'test-model', details: ['Read 6 lines.'] };
}

const SCREENSHOT_FACTS: Investigation['facts'] = [
  { field: 'organizationName', value: 'Pinecrest Nature Collective', quote: 'Run by Pinecrest Nature Collective' },
  { field: 'address', value: '1200 Elm Street', quote: '1200 Elm Street, Golden, CO 80401' },
  { field: 'zip', value: '80401', quote: '1200 Elm Street, Golden, CO 80401' },
  { field: 'registrationOpenDate', value: '2027-03-03', quote: 'Registration opens March 3, 2027.' },
];

async function seedCamp(opts: { communitySlug?: string; city?: string; websiteUrl?: string } = {}) {
  const { rows } = await getTestPool().query<{ id: string }>(
    `INSERT INTO "Camp" (slug, name, "campType", category, "communitySlug", city, "websiteUrl", description)
     VALUES ($1, 'Pinecrest Outdoor Club', 'SUMMER_DAY', 'NATURE', $2, $3, $4, '') RETURNING id`,
    [`pinecrest-${randomUUID()}`, opts.communitySlug ?? 'denver', opts.city ?? 'Golden', opts.websiteUrl ?? WEBSITE],
  );
  return rows[0]!.id;
}

async function seedProposal(campId: string, changes: Record<string, unknown>, status = 'PENDING') {
  const { rows } = await getTestPool().query<{ id: string }>(
    `INSERT INTO "CampChangeProposal" ("campId", "sourceUrl", "proposedChanges", "overallConfidence", "extractionModel", status)
     VALUES ($1, $2, $3::jsonb, 0.8, 'crawler-model', $4) RETURNING id`,
    [campId, WEBSITE, JSON.stringify(changes), status],
  );
  return rows[0]!.id;
}

async function proposalRow(id: string) {
  const { rows } = await getTestPool().query(
    `SELECT status, "proposedChanges", "appliedFields", "reviewedAt", "reviewerNotes", "rawExtraction", "snapshotRef", "crawlRunId"
     FROM "CampChangeProposal" WHERE id = $1`,
    [id],
  );
  return rows[0];
}

async function campRow(id: string) {
  const { rows } = await getTestPool().query(
    `SELECT "organizationName", address, zip, description, city, "dataConfidence", "fieldSources",
       to_char("registrationOpenDate", 'YYYY-MM-DD') AS "registrationOpenDate"
     FROM "Camp" WHERE id = $1`,
    [id],
  );
  return rows[0];
}

async function logs() {
  const { rows } = await getTestPool().query(`SELECT * FROM "AiActionLog" ORDER BY "createdAt"`);
  return rows;
}

async function pendingFor(campId: string) {
  const { rows } = await getTestPool().query<{ id: string }>(
    `SELECT id FROM "CampChangeProposal" WHERE "campId" = $1 AND status = 'PENDING' ORDER BY "createdAt"`,
    [campId],
  );
  return rows.map((r) => r.id);
}

/** Investigate as a site admin and return the ticket and stageable facts. */
async function extract(campId: string, facts = SCREENSHOT_FACTS, extra: Record<string, unknown> = {}) {
  investigateCampMock.mockResolvedValueOnce(investigation(facts));
  const res = await call({ action: 'extract', campId, text: SCREENSHOT, ...extra });
  expect(res.status).toBe(200);
  return res.body as { ticket?: string; facts: Investigation['facts']; reply: string };
}

/** Save a decision on every item through the real Survey session. */
async function saveDecisions(proposalId: string, decision: 'accept-proposed' | 'keep-current') {
  const proposal = (await getProposal(proposalId))!;
  const session = await getOrCreateSurveyReviewSessionForProposal(proposal, { actorId: 'reviewer@campfit.test' });
  const decisionsByItemName = Object.fromEntries(session.snapshot.items.map((item) => [item.metadata.name, decision]));
  const events = buildReviewSessionEvents({ ...(session.snapshot as ReviewQueueSessionState), decisionsByItemName });
  await replaceSurveyReviewEvents({ proposalId, reviewSessionId: session.id, proposal, events, actorEmail: 'reviewer@campfit.test' });
  return session;
}

/** Decide every item through the real Survey session, then apply it. */
async function survey(proposalId: string, decision: 'accept-proposed' | 'keep-current') {
  const session = await saveDecisions(proposalId, decision);
  return applyProposalReview({ proposalId, reviewSessionId: session.id, reviewer: 'reviewer@campfit.test', keepPending: false });
}

beforeAll(async () => {
  await assertTestDatabase();
});
beforeEach(() => {
  resetInvestigateLimits();
  investigateCampMock.mockReset();
  requireAdminAccessMock.mockReset();
});
afterEach(async () => {
  const pool = getTestPool();
  await pool.query(`TRUNCATE "Camp" RESTART IDENTITY CASCADE;`);
  await pool.query(`TRUNCATE "AiActionLog";`);
  await pool.query(`TRUNCATE "SurfaceClaimDefinition", "SurfaceVerificationPolicy", "SurfaceClaimGroup" RESTART IDENTITY CASCADE;`);
});
afterAll(async () => {
  await closeTestPool();
  await getProductionPool().end();
});

describe('who may investigate', () => {
  it('refuses cross-site requests and signed-out people before reading the body', async () => {
    asAdmin();
    const campId = await seedCamp();
    expect((await call({ action: 'diagnose', campId }, { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    requireAdminAccessMock.mockResolvedValue({ error: 'Unauthorized', status: 401 });
    expect((await call({ action: 'diagnose', campId })).status).toBe(401);
    expect(investigateCampMock).not.toHaveBeenCalled();
  });

  it('lets a moderator diagnose and ask in their community, without a ticket or log', async () => {
    asModerator('denver');
    const campId = await seedCamp({ communitySlug: 'denver' });
    investigateCampMock.mockResolvedValueOnce(investigation(SCREENSHOT_FACTS.slice(0, 1), 'history'));
    const diagnosed = await call({ action: 'diagnose', campId });
    expect(diagnosed.status).toBe(200);
    expect(diagnosed.headers.get('cache-control')).toBe('no-store');
    expect(diagnosed.body.facts).toHaveLength(1);
    expect(diagnosed.body.ticket).toBeUndefined();

    investigateCampMock.mockResolvedValueOnce(investigation([], 'history'));
    expect((await call({ action: 'ask', campId, message: 'Why did the last crawl fail?' })).status).toBe(200);
    expect(investigateCampMock.mock.calls[1]![0]).toMatchObject({ campId, action: 'ask', message: 'Why did the last crawl fail?' });
    expect(await logs()).toEqual([]);
  });

  it('hides a listing outside the moderator’s communities', async () => {
    asModerator('boulder');
    const campId = await seedCamp({ communitySlug: 'denver' });
    const res = await call({ action: 'diagnose', campId });
    expect(res.status).toBe(404);
    expect(investigateCampMock).not.toHaveBeenCalled();
  });

  it('keeps reading pages, extracting and staging for site admins', async () => {
    asModerator('denver');
    const campId = await seedCamp({ communitySlug: 'denver' });
    expect((await call({ action: 'read', campId })).status).toBe(403);
    expect((await call({ action: 'extract', campId, text: SCREENSHOT })).status).toBe(403);
    expect((await call({ action: 'stage', campId, ticket: randomUUID(), fields: ['zip'], confirmed: true })).status).toBe(403);
    expect(investigateCampMock).not.toHaveBeenCalled();
  });
});

describe('request bounds', () => {
  it('rejects oversized, malformed and unexpected input', async () => {
    asAdmin();
    const campId = await seedCamp();
    expect((await call({ action: 'extract', campId, text: 'x'.repeat(INVESTIGATE_LIMITS.textChars + 1) })).status).toBe(413);
    expect((await call({ action: 'ask', campId, message: 'x'.repeat(INVESTIGATE_LIMITS.messageChars + 1) })).status).toBe(413);
    expect((await call({ action: 'extract', campId })).status).toBe(400);
    expect((await call({ action: 'ask', campId })).status).toBe(400);
    expect((await call({ action: 'diagnose', campId, text: 'only for extract' })).status).toBe(400);
    expect((await call({ action: 'diagnose', campId, url: 'https://evil.test' })).status).toBe(400);
    expect((await call({ action: 'diagnose', campId, model: 'opus' })).status).toBe(400);
    expect((await call({ action: 'explode', campId })).status).toBe(400);
    expect((await call({ action: 'diagnose', campId: '../etc' })).status).toBe(400);
    expect((await call('{not json')).status).toBe(400);
    const wrongType = await POST(new Request('http://localhost/api/admin/chat/investigate', {
      method: 'POST', headers: { 'sec-fetch-site': 'same-origin', 'content-type': 'text/plain' }, body: '{}',
    }));
    expect(wrongType.status).toBe(415);
    expect(investigateCampMock).not.toHaveBeenCalled();
  });

  it('shares the client limits and accepts a bounded previous reply for ask only', async () => {
    asAdmin();
    const campId = await seedCamp();
    expect(INVESTIGATE_LIMITS.textChars).toBe(12000);
    expect(INVESTIGATE_LIMITS.messageChars).toBe(500);
    const context = { reply: 'Read the saved website just now: The robots rules do not allow it.', details: ['Next: Use a screenshot.'] };
    const ask = (extra: Record<string, unknown>) => call({ action: 'ask', campId, message: 'Why could it not read that?', ...extra });
    expect((await call({ action: 'diagnose', campId, context })).status).toBe(400);
    expect((await ask({ context: { ...context, facts: SCREENSHOT_FACTS } })).status).toBe(400);
    expect((await ask({ context: 'pasted text' })).status).toBe(400);
    expect((await ask({ context: { reply: 'ok', details: [1] } })).status).toBe(400);
    expect((await ask({ context: { reply: 'x'.repeat(4001) } })).status).toBe(413);
    expect((await ask({ context: { reply: 'ok', details: Array(9).fill('line') } })).status).toBe(413);
    expect((await ask({ context: { reply: 'ok', details: ['x'.repeat(301)] } })).status).toBe(413);
    expect(investigateCampMock).not.toHaveBeenCalled();

    // An answer is conversation only: no facts, no ticket, no log, whatever the result says.
    investigateCampMock.mockResolvedValueOnce(investigation(SCREENSHOT_FACTS, 'history'));
    const res = await ask({ context });
    expect(res.status).toBe(200);
    expect(investigateCampMock.mock.calls[0]![0]).toMatchObject({ action: 'ask', context });
    expect(res.body.facts).toEqual([]);
    expect(res.body.ticket).toBeUndefined();
    expect(await logs()).toEqual([]);
  });

  it('checks the review belongs to the listing and is still pending', async () => {
    asAdmin();
    const campId = await seedCamp();
    const otherCamp = await seedCamp();
    const foreign = await seedProposal(otherCamp, { name: { old: 'A', new: 'B' } });
    const decided = await seedProposal(campId, { name: { old: 'A', new: 'B' } }, 'APPROVED');
    expect((await call({ action: 'diagnose', campId, proposalId: foreign })).status).toBe(409);
    expect((await call({ action: 'diagnose', campId, proposalId: decided })).status).toBe(409);
    expect((await call({ action: 'diagnose', campId: 'no-such-camp' })).status).toBe(404);
    expect(investigateCampMock).not.toHaveBeenCalled();
  });

  it('limits model and network investigations per person', async () => {
    asAdmin();
    const campId = await seedCamp();
    investigateCampMock.mockResolvedValue(investigation([], 'history'));
    for (let i = 0; i < INVESTIGATE_LIMITS.perMinute; i++) expect((await call({ action: 'diagnose', campId })).status).toBe(200);
    const limited = await call({ action: 'diagnose', campId });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(investigateCampMock).toHaveBeenCalledTimes(INVESTIGATE_LIMITS.perMinute);
  });

  it('runs one investigation at a time per person', async () => {
    asAdmin();
    const campId = await seedCamp();
    let finish!: (value: Investigation) => void;
    investigateCampMock.mockReturnValueOnce(new Promise<Investigation>((resolve) => { finish = resolve; }));
    const first = post({ action: 'read', campId });
    await vi.waitFor(() => expect(investigateCampMock).toHaveBeenCalledTimes(1));
    expect((await call({ action: 'read', campId })).status).toBe(429);
    finish(investigation([], 'website'));
    expect((await first).status).toBe(200);
  });
});

describe('investigation facts', () => {
  it('returns only facts that could be staged and logs the preview without the request', async () => {
    asAdmin();
    const campId = await seedCamp({ city: 'Golden' });
    await seedProposal(campId, { description: { old: '', new: 'Crawler description', excerpt: 'x' } });
    const res = await extract(campId, [
      ...SCREENSHOT_FACTS,
      // Already pending in a crawl review.
      { field: 'description', value: 'An outdoor club.', quote: 'Pinecrest Outdoor Club' },
      // City already has a value.
      { field: 'city', value: 'Golden', quote: '1200 Elm Street, Golden, CO 80401' },
      // Contacts and fields outside the allowlist never pass.
      { field: 'contactPhone', value: '303-555-0100', quote: 'Questions? Call 303-555-0100 or email hello@pinecrest.example.test' },
      { field: 'interestingDetails', value: 'Email hello@pinecrest.example.test', quote: 'Questions? Call 303-555-0100 or email hello@pinecrest.example.test' },
      // A quote that is not in the pasted text.
      { field: 'neighborhood', value: 'Applewood', quote: 'Located in Applewood' },
      // A date its quote does not state.
      { field: 'registrationCloseDate', value: '2027-05-01', quote: 'Registration opens March 3, 2027.' },
    ]);
    expect(res.facts.map((f) => f.field).sort()).toEqual(['address', 'organizationName', 'registrationOpenDate', 'zip']);
    expect(res.ticket).toMatch(/^[0-9a-f-]{36}$/);
    // The reply's count matches what can actually be staged.
    expect(res.reply).toContain('4 of 10 suggestions can be staged now');

    const [log] = await logs();
    expect(log).toMatchObject({ id: res.ticket, action: STAGE_ACTION, status: 'REQUESTED', requestedBy: ADMIN.email, entityId: campId });
    const stored = JSON.stringify([log.input, log.output]);
    expect(stored).not.toContain('SECRET-PASTED-MARKER');
    expect(stored).not.toContain(WEBSITE);
    expect(stored).not.toContain('Found a few missing details');
    expect(stored).not.toContain('hello@pinecrest');
    expect(Object.keys(log.input).sort()).toEqual(['campId', 'campVersion', 'model', 'proposalId', 'proposalVersion', 'source', 'userId', 'v']);
  });

  it('leaves no log when nothing could be staged', async () => {
    asAdmin();
    const campId = await seedCamp();
    const res = await extract(campId, [{ field: 'websiteUrl', value: 'https://x.test', quote: 'Pinecrest Outdoor Club' }]);
    expect(res.facts).toEqual([]);
    expect(res.ticket).toBeUndefined();
    expect(await logs()).toEqual([]);
  });

  it('drops a suggestion already waiting in another review from the count', async () => {
    asAdmin();
    const campId = await seedCamp();
    await seedProposal(campId, { zip: { old: null, new: '80401', excerpt: '80401' } });
    const res = await extract(campId, [SCREENSHOT_FACTS[2]!]);
    expect(res.facts).toEqual([]);
    expect(res.ticket).toBeUndefined();
    expect(res.reply).toContain('None of it can be staged now');
  });

  it('returns nothing when the listing changed or left scope during the investigation', async () => {
    asAdmin();
    const campId = await seedCamp();
    investigateCampMock.mockImplementationOnce(async () => {
      await getTestPool().query(`UPDATE "Camp" SET name = 'Another Club' WHERE id = $1`, [campId]);
      return investigation(SCREENSHOT_FACTS);
    });
    const renamed = await call({ action: 'extract', campId, text: SCREENSHOT });
    expect(renamed.status).toBe(409);
    expect(renamed.body.facts).toBeUndefined();
    expect(await logs()).toEqual([]);

    asModerator('denver');
    investigateCampMock.mockImplementationOnce(async () => {
      await getTestPool().query(`UPDATE "Camp" SET "communitySlug" = 'boulder' WHERE id = $1`, [campId]);
      return investigation([], 'history');
    });
    expect((await call({ action: 'diagnose', campId })).status).toBe(404);
  });

  it('reports a failed or slow investigation without details', async () => {
    asAdmin();
    const campId = await seedCamp();
    investigateCampMock.mockRejectedValueOnce(new Error('provider said: secret upstream detail'));
    const res = await call({ action: 'read', campId });
    expect(res.status).toBe(502);
    expect(JSON.stringify(res.body)).not.toContain('secret upstream detail');
  });
});

describe('staging facts', () => {
  it('creates a separate pending review for the selected facts and leaves saved work alone', async () => {
    asAdmin();
    const campId = await seedCamp();
    const source = await seedProposal(campId, {
      name: { old: 'Pinecrest Outdoor Club', new: 'Pinecrest Club', excerpt: 'Pinecrest Club', sourceUrl: WEBSITE },
    });
    // A reviewer already saved decisions on the crawl review.
    const session = await saveDecisions(source, 'keep-current');
    const before = await proposalRow(source);
    const savedEvents = (await getTestPool().query(`SELECT count(*)::int AS n FROM "SurveyReviewEvent" WHERE "proposalId" = $1`, [source])).rows[0].n;
    expect(savedEvents).toBeGreaterThan(0);
    const campBefore = await campRow(campId);

    const { ticket } = await extract(campId, SCREENSHOT_FACTS, { proposalId: source });
    const staged = await call({ action: 'stage', campId, proposalId: source, ticket, fields: ['organizationName', 'registrationOpenDate'], confirmed: true });
    expect(staged.status).toBe(200);
    expect(staged.body).toEqual({ ok: true, proposalId: expect.any(String) });
    const stagedId = staged.body.proposalId as string;

    // The existing review, its journal and the camp are untouched.
    expect(await proposalRow(source)).toEqual(before);
    expect((await getTestPool().query(`SELECT count(*)::int AS n FROM "SurveyReviewEvent" WHERE "proposalId" = $1`, [source])).rows[0].n).toBe(savedEvents);
    expect((await getTestPool().query(`SELECT count(*)::int AS n FROM "SurveyReviewSession" WHERE id = $1`, [session.id])).rows[0].n).toBe(1);
    expect(await campRow(campId)).toEqual(campBefore);
    expect(await pendingFor(campId)).toEqual([source, stagedId]);

    const row = await proposalRow(stagedId);
    expect(Object.keys(row.proposedChanges).sort()).toEqual(['organizationName', 'registrationOpenDate']);
    expect(row.proposedChanges.organizationName).toEqual({
      old: null, new: 'Pinecrest Nature Collective', excerpt: 'Run by Pinecrest Nature Collective',
      sourceUrl: 'staff-investigation:screenshot', mode: 'populate',
    });
    expect(row.snapshotRef).toBeNull();
    expect(row.crawlRunId).toBeNull();
    expect(row.rawExtraction).toMatchObject({ via: 'staff-investigation', source: 'screenshot', unverified: true, fromProposalId: source });
    expect(row.rawExtraction).not.toHaveProperty('contentFingerprint');
    expect(row.reviewerNotes).toMatch(/not checked against a stored page/);

    const [log] = await logs();
    expect(log).toMatchObject({ status: 'COMPLETED', confirmedBy: ADMIN.email });
    expect(log.output).toMatchObject({ proposalId: stagedId, staged: ['organizationName', 'registrationOpenDate'] });
  });

  it('cites the listing website for a website suggestion, still unverified', async () => {
    asAdmin();
    const campId = await seedCamp();
    investigateCampMock.mockResolvedValueOnce(investigation([SCREENSHOT_FACTS[2]!], 'website'));
    const { body } = await call({ action: 'read', campId });
    const staged = await call({ action: 'stage', campId, ticket: body.ticket, fields: ['zip'], confirmed: true });
    const row = await proposalRow(staged.body.proposalId as string);
    expect(row.proposedChanges.zip.sourceUrl).toBe(WEBSITE);
    expect(row.snapshotRef).toBeNull();
    expect(row.rawExtraction).toMatchObject({ source: 'website', unverified: true });
  });

  it('refuses a replayed, forged, foreign or expired ticket', async () => {
    asAdmin();
    const campId = await seedCamp();
    const otherCamp = await seedCamp();
    const { ticket } = await extract(campId);
    const stage = (extra: Record<string, unknown> = {}) =>
      call({ action: 'stage', campId, ticket, fields: ['zip'], confirmed: true, ...extra });

    // Forged or for another listing.
    expect((await stage({ ticket: randomUUID() })).status).toBe(404);
    expect((await stage({ campId: otherCamp })).status).toBe(404);
    // Not confirmed, tampered values or facts it never found.
    expect((await stage({ confirmed: false })).status).toBe(400);
    expect((await stage({ facts: [{ field: 'zip', value: '99999', quote: 'x' }] })).status).toBe(400);
    expect((await stage({ fields: ['description'] })).status).toBe(400);
    expect((await stage({ fields: ['contactEmail'] })).status).toBe(400);
    expect((await stage({ fields: ['zip', 'zip'] })).status).toBe(400);
    // A different review than it was found for.
    expect((await stage({ proposalId: await seedProposal(campId, { name: { old: 'A', new: 'B' } }) })).status).toBe(400);

    // Another admin cannot use it.
    asAdmin(OTHER_ADMIN);
    expect((await stage()).status).toBe(404);

    asAdmin();
    const first = await stage();
    expect(first.status).toBe(200);
    // Replay of the same confirmation.
    expect((await stage()).status).toBe(409);
    expect((await getTestPool().query(`SELECT count(*)::int AS n FROM "CampChangeProposal" WHERE "rawExtraction"->>'via' = 'staff-investigation'`)).rows[0].n).toBe(1);

    const { ticket: later } = await extract(campId, [SCREENSHOT_FACTS[0]!]);
    await getTestPool().query(`UPDATE "AiActionLog" SET "createdAt" = now() - interval '31 minutes' WHERE id = $1`, [later]);
    expect((await call({ action: 'stage', campId, ticket: later, fields: ['organizationName'], confirmed: true })).status).toBe(410);
  });

  it('refuses facts that drifted, are already pending, or whose source changed', async () => {
    asAdmin();
    const campId = await seedCamp();
    const first = await extract(campId);
    const second = await extract(campId);

    // A duplicate: the first ticket staged zip, so the second cannot stage it again.
    expect((await call({ action: 'stage', campId, ticket: first.ticket, fields: ['zip'], confirmed: true })).status).toBe(200);
    const duplicate = await call({ action: 'stage', campId, ticket: second.ticket, fields: ['zip', 'address'], confirmed: true });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.fields).toEqual(['zip']);

    // Staff filled the address in the meantime.
    await getTestPool().query(`UPDATE "Camp" SET address = '1 Other Road' WHERE id = $1`, [campId]);
    const drifted = await call({ action: 'stage', campId, ticket: second.ticket, fields: ['address'], confirmed: true });
    expect(drifted.status).toBe(409);
    expect(drifted.body.fields).toEqual(['address']);

    // The ticket stays usable for facts that are still empty.
    expect((await call({ action: 'stage', campId, ticket: second.ticket, fields: ['organizationName'], confirmed: true })).status).toBe(200);

    // The listing's website changed after the investigation.
    const third = await extract(campId, [SCREENSHOT_FACTS[3]!]);
    await getTestPool().query(`UPDATE "Camp" SET "websiteUrl" = 'https://moved.example.test/' WHERE id = $1`, [campId]);
    expect((await call({ action: 'stage', campId, ticket: third.ticket, fields: ['registrationOpenDate'], confirmed: true })).status).toBe(409);
  });

  it('refuses a ticket after the listing was renamed or moved, but not after its address was filled in', async () => {
    asAdmin();
    const campId = await seedCamp({ city: 'Golden' });
    const { ticket } = await extract(campId);
    const stage = (fields: string[]) => call({ action: 'stage', campId, ticket, fields, confirmed: true });
    const pool = getTestPool();

    await pool.query(`UPDATE "Camp" SET name = 'Another Club' WHERE id = $1`, [campId]);
    expect((await stage(['zip'])).status).toBe(409);
    await pool.query(`UPDATE "Camp" SET name = 'Pinecrest Outdoor Club', city = 'Boulder' WHERE id = $1`, [campId]);
    expect((await stage(['zip'])).status).toBe(409);
    await pool.query(`UPDATE "Camp" SET city = '' WHERE id = $1`, [campId]);
    expect((await stage(['zip'])).status).toBe(409);

    await pool.query(`UPDATE "Camp" SET city = 'Golden', address = '1200 Elm Street' WHERE id = $1`, [campId]);
    expect((await stage(['zip'])).status).toBe(200);
  });

  it('never consumes a log row that is not a confirmable proposal', async () => {
    asAdmin();
    const campId = await seedCamp();
    const { ticket } = await extract(campId);
    const stage = () => call({ action: 'stage', campId, ticket, fields: ['zip'], confirmed: true });
    await getTestPool().query(`UPDATE "AiActionLog" SET capability = 'WRITE' WHERE id = $1`, [ticket]);
    expect((await stage()).status).toBe(404);
    await getTestPool().query(`UPDATE "AiActionLog" SET capability = 'PROPOSE', "requiresConfirmation" = false WHERE id = $1`, [ticket]);
    expect((await stage()).status).toBe(404);
    expect(await pendingFor(campId)).toEqual([]);
    await getTestPool().query(`UPDATE "AiActionLog" SET "requiresConfirmation" = true WHERE id = $1`, [ticket]);
    expect((await stage()).status).toBe(200);
  });

  it('keeps registration days in order with the listing', async () => {
    asAdmin();
    const campId = await seedCamp();
    const pool = getTestPool();
    await pool.query(`UPDATE "Camp" SET "registrationCloseDate" = '2027-02-01' WHERE id = $1`, [campId]);
    const shown = await extract(campId);
    expect(shown.facts.map((f) => f.field)).not.toContain('registrationOpenDate');
    expect(shown.reply).toContain('3 of 4 suggestions can be staged now');

    await pool.query(`UPDATE "Camp" SET "registrationCloseDate" = NULL WHERE id = $1`, [campId]);
    const { ticket } = await extract(campId);
    await pool.query(`UPDATE "Camp" SET "registrationCloseDate" = '2027-02-01' WHERE id = $1`, [campId]);
    const staged = await call({ action: 'stage', campId, ticket, fields: ['registrationOpenDate', 'zip'], confirmed: true });
    expect(staged.status).toBe(409);
    expect(staged.body.fields).toEqual(['registrationOpenDate']);
    expect((await call({ action: 'stage', campId, ticket, fields: ['zip'], confirmed: true })).status).toBe(200);
  });

  it('refuses when the review it was found for changed', async () => {
    asAdmin();
    const campId = await seedCamp();
    const source = await seedProposal(campId, { name: { old: 'A', new: 'B' } });
    const { ticket } = await extract(campId, SCREENSHOT_FACTS, { proposalId: source });
    await getTestPool().query(`UPDATE "CampChangeProposal" SET "appliedFields" = '{name}' WHERE id = $1`, [source]);
    expect((await call({ action: 'stage', campId, proposalId: source, ticket, fields: ['zip'], confirmed: true })).status).toBe(409);
    await getTestPool().query(`UPDATE "CampChangeProposal" SET status = 'REJECTED' WHERE id = $1`, [source]);
    expect((await call({ action: 'stage', campId, proposalId: source, ticket, fields: ['zip'], confirmed: true })).status).toBe(409);
    expect(await pendingFor(campId)).toEqual([]);
  });
});

describe('Survey review of staged facts', () => {
  it('applies only through the normal review and never counts as a verified capture', async () => {
    asAdmin();
    const campId = await seedCamp();
    const { ticket } = await extract(campId);
    const staged = await call({ action: 'stage', campId, ticket, fields: ['organizationName', 'zip', 'registrationOpenDate'], confirmed: true });
    const stagedId = staged.body.proposalId as string;
    expect(await campRow(campId)).toMatchObject({ organizationName: null, zip: null, registrationOpenDate: null });

    const applied = await survey(stagedId, 'accept-proposed');
    expect([...applied.appliedFields].sort()).toEqual(['organizationName', 'registrationOpenDate', 'zip']);
    expect((await proposalRow(stagedId)).status).toBe('APPROVED');

    const camp = await campRow(campId);
    expect(camp).toMatchObject({ organizationName: 'Pinecrest Nature Collective', zip: '80401', registrationOpenDate: '2027-03-03' });
    expect(camp.dataConfidence).not.toBe('VERIFIED');
    expect(applied.verification?.dataConfidence).not.toBe('VERIFIED');
    // Provenance is the staff-supplied text and its quote, never a fingerprinted page capture.
    expect(camp.fieldSources.zip).toMatchObject({ excerpt: '1200 Elm Street, Golden, CO 80401', sourceUrl: 'staff-investigation:screenshot' });
    expect(camp.fieldSources.zip).not.toHaveProperty('contentFingerprint');

    // No applied claim is verified by this approval.
    const { rows } = await getTestPool().query<{ status: string }>(
      `SELECT DISTINCT ON (e."claimId") e.status::text AS status
       FROM "SurfaceVerificationEvent" e
       WHERE e."claimId" = ANY($1::text[])
       ORDER BY e."claimId", e."createdAt" DESC`,
      [['organizationName', 'zip', 'registrationOpenDate'].map((f) => `camp.${campId}.field.${f}`)],
    );
    expect(rows.every((r) => r.status !== 'verified')).toBe(true);
  });
});
