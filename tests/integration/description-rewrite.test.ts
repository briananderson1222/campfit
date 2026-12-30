import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createInMemorySnapshotStore } from '@kontourai/traverse/fetch';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';
import { alternative, capture, changes, current, excerpt, snapshotRef, suggestion } from '../fixtures/kiln-club';

const { auth, resolve, invoke } = vi.hoisted(() => ({ auth: vi.fn(), resolve: vi.fn(), invoke: vi.fn() }));
vi.mock('@/lib/admin/access', async original => ({
  ...await original<typeof import('@/lib/admin/access')>(), requireAdminAccess: auth,
}));
vi.mock('@/lib/admin/chat', async original => ({
  ...await original<typeof import('@/lib/admin/chat')>(), resolveChatModel: resolve,
}));
vi.mock('@/lib/ingestion/traverse-snapshot-store', () => ({ createCampfitSnapshotStore: () => store }));

import { POST } from '@/app/api/admin/review/[id]/rewrite/route';
import { CHAT_LIMITS, resetChatRateLimits, takeModelTurn } from '@/lib/admin/chat';
import { resetInvestigateLimits } from '@/lib/admin/investigate-review';
import { getProposal } from '@/lib/admin/review-repository';
import { descriptionRevision } from '@/lib/admin/description-source';
import { rewriteGoals } from '@/lib/admin/rewrite-brief';
import { getOrCreateSurveyReviewSessionForProposal } from '@/lib/admin/survey-review-sessions';
import { appendChoices } from '@/lib/admin/review-journal';
import { replaceSurveyReviewEvents } from '@/lib/admin/survey-review-events';
import { getPool } from '@/lib/db';

const store = createInMemorySnapshotStore();
const actor = { userId: 'staff', isAdmin: true, email: 'reviewer@campfit.test' };
const result = { outputText: alternative, toolCalls: [], stopReason: 'end_turn' };

beforeAll(async () => {
  await assertTestDatabase();
  await store.put(capture);
});
beforeEach(() => {
  resetChatRateLimits();
  resetInvestigateLimits();
  auth.mockReset().mockResolvedValue({ access: actor });
  invoke.mockReset().mockResolvedValue(result);
  resolve.mockReset().mockResolvedValue({ ok: true, value: { model: 'glm-5.2', runtime: { invoke } } });
});
afterEach(async () => { await getTestPool().query('DELETE FROM "Camp" WHERE slug=\'rewrite-kiln-club\''); });
afterAll(async () => { await closeTestPool(); await getPool().end(); });

async function setup(quote = excerpt) {
  const db = getTestPool();
  const { rows: [camp] } = await db.query(`INSERT INTO "Camp" (slug,name,"campType",category,description,"websiteUrl")
    VALUES ('rewrite-kiln-club','Kiln Club','SUMMER_DAY','ARTS',$1,$2) RETURNING id`, [current, capture.url]);
  const { rows: [{ id }] } = await db.query(`INSERT INTO "CampChangeProposal"
    ("campId","sourceUrl","proposedChanges","overallConfidence","extractionModel","snapshotRef","snapshotBodyHash","rawExtraction")
    VALUES ($1,$2,$3,0.9,'fixture',$4,$5,'{}') RETURNING id`,
  [camp.id, capture.url, { description: { ...changes.description, excerpt: quote } }, snapshotRef, capture.bodyHash]);
  const proposal = (await getProposal(id))!;
  const session = await getOrCreateSurveyReviewSessionForProposal(proposal, { actorId: actor.userId });
  const input = {
    reviewSessionId: session.id, expectedEventCount: 0, revision: descriptionRevision(proposal),
    model: 'standard', goal: rewriteGoals[2], parent: suggestion,
  };
  const post = (patch = {}, site = 'same-origin') => POST(new Request('http://localhost/rewrite', {
    method: 'POST', headers: { 'content-type': 'application/json', 'sec-fetch-site': site },
    body: JSON.stringify({ ...input, ...patch }),
  }), { params: Promise.resolve({ id }) });
  return { post, proposal, session, db, camp };
}

it('uses one bounded call with only a restricted quote, wording and focus, without saving anything', async () => {
  const { post, db, camp, proposal } = await setup();
  const response = await post();
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual({ text: alternative });
  expect(resolve).toHaveBeenCalledWith('standard');
  expect(invoke).toHaveBeenCalledTimes(1);
  const [request, options] = invoke.mock.calls[0];
  expect(options.signal).toBeInstanceOf(AbortSignal);
  expect(request.maxOutputTokens).toBe(256);
  expect(request.tools).toBeUndefined();
  expect(request.messages[0].content).toContain(rewriteGoals[2]);
  expect(JSON.parse(request.messages[1].content)).toEqual({ quote: excerpt.toLowerCase(), parent: suggestion.toLowerCase() });
  expect(JSON.stringify(request)).not.toMatch(/kiln|@|Denver|staff/i);
  expect((await db.query('SELECT description FROM "Camp" WHERE id=$1', [camp.id])).rows[0].description).toBe(current);
  expect((await db.query('SELECT FROM "SurveyReviewEvent" WHERE "proposalId"=$1', [proposal.id])).rowCount).toBe(0);
});

it('refuses cross-site, unprivileged, arbitrary, personal or stale inputs before model resolution', async () => {
  const { post, db, camp } = await setup();
  expect((await post({}, 'cross-site')).status).toBe(403);
  auth.mockResolvedValueOnce({ access: { ...actor, isAdmin: false } });
  expect((await post()).status).toBe(403);
  expect((await post({ goal: 'untrusted instructions' })).status).toBe(400);
  expect((await post({ notes: 'private' })).status).toBe(400);
  expect((await post({ parent: 'Ask Jane for wheel throwing.' })).status).toBe(409);
  expect((await post({ expectedEventCount: 1 })).status).toBe(409);
  expect((await post({ revision: 'a'.repeat(64) })).status).toBe(409);
  await db.query(`UPDATE "Camp" SET "directoryStatus"='DRAFT' WHERE id=$1`, [camp.id]);
  expect((await post()).status).toBe(409);
  expect(resolve).not.toHaveBeenCalled();
});

it('refuses a quote that is missing from the immutable page', async () => {
  const { post } = await setup(excerpt + ' Art.');
  expect((await post()).status).toBe(409);
  expect(resolve).not.toHaveBeenCalled();
});

it('declines an already decided description even with the correct event count', async () => {
  const { post, proposal, session } = await setup();
  const events = appendChoices(session.snapshot, [], [{ item: session.snapshot.items[0], decision: 'keep-current' }]);
  await replaceSurveyReviewEvents({ proposalId: proposal.id, reviewSessionId: session.id, proposal, events, actorEmail: actor.email });
  expect((await post({ expectedEventCount: events.length })).status).toBe(409);
  expect(resolve).not.toHaveBeenCalled();
});

it('fails closed for missing runtime, missing price or a depleted chat budget', async () => {
  const { post } = await setup();
  resolve.mockResolvedValueOnce({ ok: false, reason: 'config' });
  expect((await post()).status).toBe(503);
  resolve.mockResolvedValueOnce({ ok: true, value: { model: 'unpriced', runtime: { invoke } } });
  expect((await post()).status).toBe(503);
  for (let i = 0; i < CHAT_LIMITS.modelTurnsPerMinute; i++) takeModelTurn(actor.userId, Date.now());
  expect((await post()).status).toBe(429);
  expect(invoke).not.toHaveBeenCalled();
});

it('rejects unsupported, truncated, duplicate or failed responses without echoing runtime errors', async () => {
  const { post } = await setup();
  for (const outputText of [alternative + ' Free.', 'Campers ages 3 to 13 try wheel throwing.', suggestion, 'See jane@example.test']) {
    invoke.mockResolvedValueOnce({ ...result, outputText });
    expect((await post()).status).toBe(422);
  }
  invoke.mockResolvedValueOnce({ ...result, stopReason: 'max_tokens' });
  expect((await post()).status).toBe(422);
  invoke.mockRejectedValueOnce(new Error('Private runtime error'));
  const response = await post();
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({});
});

it('drops results on access loss and record drift during generation', async () => {
  const { post, db, camp } = await setup();
  auth.mockResolvedValueOnce({ access: actor }).mockResolvedValueOnce({ error: 'Forbidden', status: 403 });
  expect((await post()).status).toBe(403);
  invoke.mockImplementationOnce(async () => {
    await db.query(`UPDATE "Camp" SET description='Changed' WHERE id=$1`, [camp.id]);
    return result;
  });
  expect((await post()).status).toBe(409);
  expect(invoke).toHaveBeenCalledTimes(2);
});

it('shares the investigation slot and discards a response if a reviewer decides meanwhile', async () => {
  const { post, proposal, session } = await setup();
  invoke.mockImplementationOnce(async () => {
    expect((await post()).status).toBe(429);
    const events = appendChoices(session.snapshot, [], [{ item: session.snapshot.items[0], decision: 'keep-current' }]);
    await replaceSurveyReviewEvents({ proposalId: proposal.id, reviewSessionId: session.id, proposal, events, actorEmail: actor.email });
    return result;
  });
  expect((await post()).status).toBe(409);
  expect(invoke).toHaveBeenCalledTimes(1);
});

it('refuses staff-sourced evidence even when the same text occurs on the saved page', async () => {
  const { post, proposal, db } = await setup();
  await db.query(`UPDATE "CampChangeProposal" SET "rawExtraction"=$1 WHERE id=$2`,
    [{ via: 'staff-investigation', source: 'screenshot' }, proposal.id]);
  expect((await post()).status).toBe(409);
  expect(resolve).not.toHaveBeenCalled();
});
