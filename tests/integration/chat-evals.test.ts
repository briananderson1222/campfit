import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { ModelInvocationRequest, ModelInvocationResult, ModelRuntime } from '@kontourai/relay';
import { addChatCase, addStarterCases, chatEvalOverview, chatRunDetail, setChatCaseRetired } from '@/lib/admin/chat-evals';
import { STARTER_CASES } from '@/lib/admin/chat-eval-cases';
import { createRun, EvalRequestError, evalOverview, runEvaluation, unfinishedRun } from '@/lib/admin/evals';
import { assertTestDatabase, closeTestPool, getTestPool } from './test-db';

beforeAll(assertTestDatabase);
afterAll(closeTestPool);
afterEach(async () => { await getTestPool().query(`TRUNCATE "ChatEvalCase", "EvalRun" CASCADE`); });

const ADMIN = 'admin@campfit.test';
const answer = (partial: Partial<ModelInvocationResult>): ModelInvocationResult =>
  ({ provider: 'stub', model: 'stand-in', outputText: '', toolCalls: [], usage: { inputTokens: 300, outputTokens: 20 }, latencyMs: 1, ...partial });

/** A stand-in model: `choose` picks the report from the latest message, `say` writes the answer from the report it is given. */
function standIn(choose: (message: string) => unknown, say: (report: string) => string | Error) {
  const requests: ModelInvocationRequest[] = [];
  const runtime: ModelRuntime = {
    id: 'stand-in',
    capabilities: () => ({ structuredTools: true, streaming: false, abort: true, usage: true }),
    async invoke(request) {
      requests.push(request);
      const last = String(request.messages[request.messages.length - 1]!.content);
      if (request.metadata?.purpose === 'admin-chat-select') return answer({ toolCalls: [{ id: 't', name: 'choose_report', input: choose(last) }] });
      const reply = say(last);
      if (reply instanceof Error) throw reply;
      return answer({ outputText: reply });
    },
  };
  return { requests, model: { runtime, model: 'stand-in' } };
}

const startRun = async (limit = 50) => (await getTestPool().query<{ id: string }>(
  `INSERT INTO "EvalRun"(kind, model, "answerLimit", "caseLimit", "startedBy") VALUES ('chat', 'stand-in@test', 1024, $1, $2) RETURNING id`, [limit, ADMIN])).rows[0]!.id;
const totals = async (id: string) => (await chatEvalOverview()).runs.find((run) => run.id === id)!;

it('adds the starter questions once, takes a staff question, and refuses one the model never sees', async () => {
  expect(await addStarterCases(ADMIN)).toEqual({ added: STARTER_CASES.length });
  expect(await addStarterCases(ADMIN)).toEqual({ added: 0 });
  await addChatCase({ message: 'Which camps lost their dates this week?', reports: ['coverage'], page: 'listing-checks' }, ADMIN);
  await expect(addChatCase({ message: 'Which camps lost their dates this week?', reports: ['coverage'] }, ADMIN)).rejects.toThrow('already a case');
  await expect(addChatCase({ message: 'What can you do?', reports: ['work'] }, ADMIN)).rejects.toBeInstanceOf(EvalRequestError);
  await expect(addChatCase({ message: 'How is Cedar Hollow?', reports: ['listing'] }, ADMIN)).rejects.toThrow('camp name');
  const overview = await chatEvalOverview();
  expect(overview.cases).toMatchObject({ active: STARTER_CASES.length + 1, retired: 0, starter: STARTER_CASES.length });
  expect(overview.missingStarters).toBe(0);
  // The keyword matching gets some right and not all: there is room for a model to matter.
  expect(overview.cases.keyword).toBeGreaterThan(8);
  expect(overview.cases.keyword).toBeLessThan(overview.cases.active);
  const staff = overview.caseList.find((row) => row.source === 'staff')!;
  expect(staff).toMatchObject({ page: 'listing-checks', reports: ['coverage'], query: null });
  expect(await setChatCaseRetired(staff.id, true, ADMIN)).toBe(true);
  expect(await setChatCaseRetired(staff.id, true, ADMIN)).toBe(false);
  expect((await chatEvalOverview()).cases).toMatchObject({ active: STARTER_CASES.length, retired: 1 });
});

it('scores report choice, the camp named, a usable answer and its figures, and reads nothing live', async () => {
  for (const input of [
    { message: 'How many proposals are waiting for review?', reports: ['reviews'] },
    { message: 'Which listings failed to crawl this week?', reports: ['failures'] },
    { message: "What's the status of Cedar Hollow Day Camp?", reports: ['listing'], query: 'Cedar Hollow Day Camp' },
    { message: 'Tell me about the Maple Street Art Camp listing.', reports: ['listing'], query: 'Maple Street Art Camp' },
    { message: 'Is the crawler healthy?', reports: ['health'] },
    { message: 'What is the model costing us?', reports: ['usage'] },
  ]) await addChatCase(input, ADMIN);

  // A model that reads each question properly and answers from the report it is handed.
  const good = standIn(
    (message) => /Cedar Hollow/.test(message) ? { tool: 'listing', query: 'Cedar Hollow Day Camp' }
      : /Maple Street/.test(message) ? { tool: 'listing', query: 'Maple Street Art Camp' }
      : /proposals/.test(message) ? { tool: 'reviews' } : /failed/.test(message) ? { tool: 'failures' }
      : /healthy/.test(message) ? { tool: 'health' } : { tool: 'usage' },
    (report) => /"report":"reviews"/.test(report) ? '18 camp changes and 2 provider changes are waiting.' : 'The report below has the details.',
  );
  const first = await startRun();
  expect(await unfinishedRun()).toMatchObject({ id: first, kind: 'chat', waiting: true });
  expect(await runEvaluation(first, { chatModel: good.model })).toBe('finished');
  expect(await totals(first)).toMatchObject({ status: 'DONE', cases: 6, right: 6, routed: 6, asked: 2, named: 2, answered: 6, grounded: 6, failed: 0, tokens: 6 * 640 });
  expect(await unfinishedRun()).toBeUndefined();
  // Two calls a question, and the model saw the sample report, never a live one.
  expect(good.requests).toHaveLength(12);
  expect(JSON.stringify(good.requests)).toContain('18 camp changes and 2 provider changes are waiting for a decision');
  // A chat run is not a crawler run.
  expect((await evalOverview()).runs).toEqual([]);

  // A weaker model: wrong report once, the wrong camp once, an invented figure once,
  // a claim that it changed something twice (the chat refuses that answer), no choice once.
  const weak = standIn(
    (message) => /Cedar Hollow/.test(message) ? { tool: 'listing', query: 'Maple Street Art Camp' }
      : /Maple Street/.test(message) ? { tool: 'listing', query: 'Maple Street Art Camp' }
      : /proposals/.test(message) ? { tool: 'reviews' } : /failed/.test(message) ? { tool: 'health' }
      : /healthy/.test(message) ? { tool: 'health' } : { tool: 'delete_everything' },
    (report) => /"report":"reviews"/.test(report) ? 'About 25 changes are waiting.'
      : /Maple Street/.test(report) ? 'I have flagged the listing for you.' : 'The report below has the details.',
  );
  const second = await startRun();
  await runEvaluation(second, { chatModel: weak.model });
  expect(await totals(second)).toMatchObject({ cases: 6, right: 1, routed: 4, asked: 2, named: 1, answered: 3, grounded: 2 });
  const detail = Object.fromEntries((await chatRunDetail(second)).map((row) => [row.message, row]));
  expect(detail['Which listings failed to crawl this week?']).toMatchObject({ picked: 'health', routed: false });
  expect(detail["What's the status of Cedar Hollow Day Camp?"]).toMatchObject({ routed: true, named: false });
  expect(detail['How many proposals are waiting for review?']).toMatchObject({ routed: true, answered: true, grounded: false , reply: 'About 25 changes are waiting.' });
  expect(detail['Tell me about the Maple Street Art Camp listing.']).toMatchObject({ routed: true, named: true, answered: false, grounded: null , reply: null });
  expect(detail['What is the model costing us?']).toMatchObject({ picked: null, routed: false, answered: false });
  expect(detail['Is the crawler healthy?']).toMatchObject({ routed: true, answered: true, grounded: true });
  expect((await chatRunDetail(second)).at(-1)!.message).toBe('Is the crawler healthy?');
  const byReport = (await chatEvalOverview()).reports.filter((row) => row.run === second);
  expect(byReport.find((row) => row.report === 'listing')).toMatchObject({ asked: 2, routed: 2 });
  expect(byReport.find((row) => row.report === 'failures')).toMatchObject({ asked: 1, routed: 0 });

  // A model that is down: every question fails, and the run stops after five in a row.
  const down = standIn(() => { throw Object.assign(new Error('Provider authentication failed'), { cause: new Error('secret provider detail') }); }, () => new Error('down'));
  const third = await startRun();
  expect(await runEvaluation(third, { chatModel: down.model })).toBe('finished');
  const stopped = await totals(third);
  expect(stopped).toMatchObject({ status: 'FAILED', right: 0, routed: 0, reason: 'Five in a row failed. The provider refused the key.' });
  expect(stopped.failed).toBeGreaterThanOrEqual(5);
  expect(JSON.stringify(await chatRunDetail(third))).not.toContain('secret provider detail');
});

it('queues a chat run with the chat’s own answer limit and refuses a second run while one is open', async () => {
  await addChatCase({ message: 'Is the crawler healthy?', reports: ['health'] }, ADMIN);
  await expect(createRun({ kind: 'chat', model: 'not-registered@nowhere', caseLimit: 5 }, ADMIN)).rejects.toBeInstanceOf(EvalRequestError);
  const open = await startRun(1);
  expect(await runEvaluation(open, { deadlineMs: -1, chatModel: standIn(() => ({ tool: 'health' }), () => 'Fine.').model })).toBe('paused');
  expect(await unfinishedRun()).toMatchObject({ id: open, waiting: true });
  expect(await runEvaluation(open, { chatModel: standIn(() => ({ tool: 'health' }), () => 'All 412 public listings are fine.').model })).toBe('finished');
  expect(await totals(open)).toMatchObject({ status: 'DONE', cases: 1, right: 1 });
});
