// Admin chat evaluations: staff questions asked of a chosen model through the
// chat's own turn (`answerChat`), against fixed sample reports. Nothing live is
// read and nothing is sent to a model but the question and a sample report.
// See chat-eval-cases.ts and migration 050.
import { randomUUID } from 'node:crypto';
import type { ModelRuntime } from '@kontourai/relay';
import type { PoolClient } from 'pg';
import { getPool } from '@/lib/db';
import type { AdminAccess } from './access';
import { allowedTools, answerChat, readSelection, routeMessage, type ChatModel } from './chat';
import { caseProblem, namesCamp, sampleReport, STARTER_CASES, unsupportedFigures, type ChatCaseInput } from './chat-eval-cases';
import { isChatPageKey } from './chat-page';
import { isToolName, type ChatHistoryEntry, type ToolName } from './chat-types';
import { EvalRequestError, providerFailure } from './eval-score';

type Db = Pick<PoolClient, 'query'>;
export type ChatCaseRow = { id: string; message: string; page: string | null; history: ChatHistoryEntry[]; reports: string[]; query: string | null };

/** A site admin with no communities of their own: every report is allowed, and none is read. */
const staff = (): AdminAccess => ({ userId: `evaluation:${randomUUID()}`, email: 'evaluation@campfit.invalid', isAdmin: true, isModerator: false, communities: [] });

/** Ask one case of `model` and score the turn. Never throws for a model's failure. */
export async function askCase(row: ChatCaseRow, model: ChatModel) {
  const started = Date.now();
  const access = staff();
  const tools = allowedTools(access);
  let picked: ToolName | null = null;
  let failed = false;
  let why = 'The model request failed or timed out.';
  let tokens = 0;
  const runtime: ModelRuntime = {
    id: model.runtime.id,
    capabilities: () => model.runtime.capabilities(),
    async invoke(request, options) {
      try {
        const result = await model.runtime.invoke(request, options);
        // Input served from a provider's cache is reported apart from the rest.
        const { inputTokens = 0, outputTokens = 0, cacheReadTokens = 0, cacheWriteTokens = 0 } = result.usage;
        tokens += inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens;
        if (request.metadata?.purpose === 'admin-chat-select') picked = readSelection(result, tools)?.tool ?? null;
        return result;
      } catch (error) {
        failed = true;
        why = providerFailure(error) ?? why;
        throw error;
      }
    },
  };
  let looked: { tool: ToolName; query?: string } | undefined;
  const page = isChatPageKey(row.page) ? row.page : undefined;
  const response = await answerChat(access, { message: row.message, history: row.history, ...(page ? { page } : {}) }, {
    resolveModel: async () => ({ ok: true, value: { runtime, model: model.model } }),
    runTool: async (_access, tool, query) => { looked = { tool, query }; return sampleReport(tool, query); },
  });
  const routed = picked !== null && row.reports.includes(picked);
  const named = row.query === null ? null : routed && looked?.tool === 'listing' && namesCamp(row.query, looked.query);
  const answered = response.mode === 'model';
  const said = [row.message, ...row.history.map((turn) => turn.content)].join(' ');
  const grounded = answered && looked
    ? unsupportedFigures(response.reply, looked.tool, sampleReport(looked.tool, looked.query), said).length === 0 : null;
  return {
    failed,
    values: {
      picked, routed, named, answered, grounded, tokens: tokens || null, ms: Date.now() - started,
      reason: failed ? why : null,
      // Written from a sample report, so there is nothing live in it.
      reply: answered ? response.reply.slice(0, 1500) : null,
    },
  };
}

/** The cases a chat run reads, and how to read one. */
export async function chatJob(run: { caseLimit: number }, runId: string, model: ChatModel, db: Db) {
  const { rows: picked } = await db.query<{ id: string; read: boolean }>(
    `SELECT c.id, EXISTS (SELECT FROM "ChatEvalResult" x WHERE x.run=$2 AND x."case"=c.id) AS read
     FROM "ChatEvalCase" c WHERE c.retired IS NULL ORDER BY c.created, c.id LIMIT $1`, [run.caseLimit, runId]);
  return {
    picked,
    table: 'ChatEvalResult' as const,
    read: async (id: string) => {
      const { rows } = await db.query<ChatCaseRow>(`SELECT id, message, page, history, reports, query FROM "ChatEvalCase" WHERE id=$1`, [id]);
      return rows[0] ? askCase(rows[0], model) : null;
    },
  };
}

async function insertCase(input: ChatCaseInput, source: 'starter' | 'staff', actor: string, db: Db) {
  const added = await db.query(
    `INSERT INTO "ChatEvalCase"(message, page, history, reports, query, source, "createdBy") VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (message) DO NOTHING`,
    [input.message.trim(), input.page ?? null, JSON.stringify(input.history ?? []), input.reports, input.query?.trim() || null, source, actor]);
  return (added.rowCount ?? 0) === 1;
}

/** Add the starter questions that are not there yet. */
export async function addStarterCases(actor: string, db: Db = getPool()) {
  let added = 0;
  for (const input of STARTER_CASES) if (await insertCase(input, 'starter', actor, db)) added++;
  return { added };
}

/** Add one question. Throws `EvalRequestError` when it cannot be a case. */
export async function addChatCase(body: Record<string, unknown>, actor: string, db: Db = getPool()) {
  const message = typeof body.message === 'string' ? body.message : '';
  const problem = caseProblem({ message, reports: body.reports, query: body.query, page: body.page });
  if (problem) throw new EvalRequestError(problem);
  const input: ChatCaseInput = {
    message, reports: (body.reports as string[]).filter(isToolName),
    ...(typeof body.query === 'string' && body.query.trim() ? { query: body.query } : {}),
    ...(isChatPageKey(body.page) ? { page: body.page } : {}),
  };
  if (!await insertCase(input, 'staff', actor, db)) throw new EvalRequestError('That question is already a case.');
}

export async function setChatCaseRetired(id: string, retired: boolean, actor: string, db: Db = getPool()) {
  const result = await db.query(
    `UPDATE "ChatEvalCase" SET retired = CASE WHEN $2 THEN now() END, "retiredBy" = CASE WHEN $2 THEN $3 END
     WHERE id = $1 AND (retired IS NULL) = $2`, [id, retired, actor]);
  return (result.rowCount ?? 0) === 1;
}

export type ChatRunSummary = {
  id: string; model: string; caseLimit: number; status: string; startedBy: string; created: string; finished: string | null; reason: string | null; waiting: boolean;
  cases: number; right: number; routed: number; asked: number; named: number; answered: number; grounded: number; failed: number; tokens: number; ms: number;
};

/** A turn is right when the report, the camp, and the answer all are. */
const RIGHT = `x.routed AND x.named IS NOT FALSE AND x.answered AND x.grounded`;

export async function chatEvalOverview(db: Db = getPool()) {
  const [cases, runs, reports] = await Promise.all([
    db.query<ChatCaseRow & { source: string; retired: boolean; created: string }>(
      `SELECT id, message, page, history, reports, query, source, retired IS NOT NULL AS retired, created::text
       FROM "ChatEvalCase" ORDER BY retired IS NOT NULL, created, id LIMIT 500`),
    db.query<ChatRunSummary>(
      `SELECT r.id, r.model, r."caseLimit", r.status, r."startedBy", r.created::text, r.finished::text, r.reason,
         (r.status='QUEUED' OR r.status='RUNNING' AND r.started < now() - interval '6 minutes') AS waiting,
         count(x."case")::int AS cases, count(*) FILTER (WHERE ${RIGHT})::int AS right,
         count(*) FILTER (WHERE x.routed)::int AS routed, count(*) FILTER (WHERE x.named IS NOT NULL)::int AS asked,
         count(*) FILTER (WHERE x.named)::int AS named, count(*) FILTER (WHERE x.answered)::int AS answered,
         count(*) FILTER (WHERE x.grounded)::int AS grounded, count(*) FILTER (WHERE x.reason IS NOT NULL)::int AS failed,
         COALESCE(sum(x.tokens),0)::int AS tokens, COALESCE(sum(x.ms),0)::int AS ms
       FROM "EvalRun" r LEFT JOIN "ChatEvalResult" x ON x.run = r.id WHERE r.kind='chat'
       GROUP BY r.id ORDER BY r.created DESC LIMIT 30`),
    // Per report a question was about, for each run: how often the model chose a right one.
    db.query<{ run: string; report: string; asked: number; routed: number }>(
      `SELECT x.run, c.reports[1] AS report, count(*)::int AS asked, count(*) FILTER (WHERE x.routed)::int AS routed
       FROM "ChatEvalResult" x JOIN "ChatEvalCase" c ON c.id = x."case" GROUP BY x.run, c.reports[1]`),
  ]);
  const active = cases.rows.filter((row) => !row.retired);
  // What the chat does with no model at all: the floor a model has to beat.
  const tools = allowedTools(staff());
  const keyword = active.filter((row) => {
    const route = routeMessage(row.message, tools, row.history, isChatPageKey(row.page) ? row.page : undefined);
    return row.reports.includes(route.tool) && (row.query === null || namesCamp(row.query, route.query));
  }).length;
  return {
    cases: { active: active.length, retired: cases.rows.length - active.length, starter: active.filter((row) => row.source === 'starter').length, keyword },
    missingStarters: STARTER_CASES.filter((input) => !cases.rows.some((row) => row.message === input.message)).length,
    runs: runs.rows,
    reports: reports.rows,
    caseList: cases.rows,
  };
}

export async function chatRunDetail(runId: string, db: Db = getPool()) {
  const { rows } = await db.query<{ case: string; message: string; reports: string[]; picked: string | null; routed: boolean; named: boolean | null; answered: boolean; grounded: boolean | null; tokens: number | null; ms: number | null; reason: string | null; reply: string | null }>(
    `SELECT x."case", c.message, c.reports, x.picked, x.routed, x.named, x.answered, x.grounded, x.tokens, x.ms, x.reason, x.reply
     FROM "ChatEvalResult" x JOIN "ChatEvalCase" c ON c.id = x."case" WHERE x.run = $1
     ORDER BY (${RIGHT}) IS TRUE, c.created, c.id`, [runId]);
  return rows;
}
