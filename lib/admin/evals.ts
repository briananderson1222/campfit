// Model evaluations: cases built from reviewed proposals, and runs that read
// those cases' stored pages with a chosen model. See migration 049 and
// eval-score.ts. A run never fetches a provider page and never writes a
// listing or a proposal.
import { gunzipSync, gzipSync } from 'node:zlib';
import type { PoolClient } from 'pg';
import { createInMemorySnapshotStore, parseSnapshotSourceRef, type Snapshot } from '@kontourai/traverse/fetch';
import { getPool } from '@/lib/db';
import { getReviewSnapshot } from '@/lib/ingestion/review-snapshot';
import { isSnapshotIntact } from '@/lib/ingestion/snapshot-integrity';
import { createCampfitSnapshotStore } from '@/lib/ingestion/traverse-snapshot-store';
import { extractionProviderFor } from '@/lib/ingestion/resolve-extraction-provider';
import { runTraverseRecrawlForCamp } from '@/lib/ingestion/traverse-recrawl-adapter';
import type { Camp } from '@/lib/types';
import { getAdminCampDetail } from './camp-repository';
import { ChatModelUnavailableError, listChatModels, resolveChatApiModel, type ChatModelRef } from './chat-models';
import { CHAT_LIMITS, resolveChatModel, type ChatModel } from './chat';
import { chatJob } from './chat-evals';
import { accuracy, EvalRequestError, providerFailure, scoreCase, type CaseScore, type Expected, type RunTotals } from './eval-score';

type Db = Pick<PoolClient, 'query'>;

/** The rule-based review pass of December 2026 opens every note this way. */
const RULE_REVIEW = /^Checked \S+ on [A-Z][a-z]{2} \d{1,2}, \d{4} against today's page\./;
export const ANSWER_LIMITS = [2048, 4096, 8192, 16384] as const;
export const MAX_CASES_PER_RUN = 200;
/** Pages read at once. Low, so a run does not trip a provider's rate limit. */
const READERS = 2;
const PAGE_LIMIT = 1048576;

/** The models a run may use: registered, credentialed and allowed, exactly as for admin chat. */
export const evalModels = listChatModels;

/** A stored page, gzipped. The page's original bytes, when kept, travel as base64. */
function packPage(snapshot: Snapshot) {
  const { bytes, ...rest } = snapshot;
  return gzipSync(Buffer.from(JSON.stringify(bytes ? { ...rest, bytesBase64: Buffer.from(bytes).toString('base64') } : rest), 'utf8'));
}

function unpackPage(page: Buffer): Snapshot {
  const { bytesBase64, ...rest } = JSON.parse(gunzipSync(page).toString('utf8')) as Snapshot & { bytesBase64?: string };
  return bytesBase64 === undefined ? rest : { ...rest, bytes: new Uint8Array(Buffer.from(bytesBase64, 'base64')) };
}

/** How the crawl first read a case's page: as a retry of a failed read, or for named facts only. */
type ReadMode = { focused?: boolean; facts?: string[] };

type ProposalRow = {
  id: string;
  campId: string;
  snapshotRef: string;
  snapshotBodyHash: string | null;
  sourceUrl: string;
  proposedChanges: Record<string, { old?: unknown; new?: unknown }>;
  appliedFields: string[];
  keptFields: string[];
  read: ReadMode | null;
  reviewerNotes: string | null;
  reviewedAt: Date;
  shared: boolean;
};

/**
 * Turn reviewed proposals into cases: newest first, one per proposal, only
 * where a reviewer applied at least one field, the read was complete, and
 * the page it was read from is still stored. Returns how many were added and
 * why the rest were passed over.
 */
export async function addCasesFromReviews(actor: string, limit = 50, db: Db = getPool()) {
  // What a reviewer did with each field is in the review records (`field_approved`
  // and `field_rejected`, written by `recordReviewDecision`): a full approval
  // does not fill "appliedFields". A field applied in any round counts as applied.
  const { rows } = await db.query<ProposalRow>(
    `SELECT p.id, p."campId", p."snapshotRef", p."snapshotBodyHash", p."sourceUrl", p."proposedChanges",
       d.applied AS "appliedFields", d.kept AS "keptFields", p."reviewerNotes", p."reviewedAt",
       (SELECT jsonb_strip_nulls(jsonb_build_object(
            'focused', CASE WHEN entry->'budget'->>'focused' = 'true' THEN true END,
            'facts', CASE WHEN jsonb_typeof(entry->'facts') = 'array' THEN entry->'facts' END))
          FROM "CrawlRun" r, jsonb_array_elements(CASE WHEN jsonb_typeof(r."campLog") = 'array' THEN r."campLog" ELSE '[]'::jsonb END) entry
          WHERE r.id = p."crawlRunId" AND entry->>'campId' = p."campId" AND entry ? 'budget' LIMIT 1) AS read,
       EXISTS (SELECT 1 FROM "Camp" other WHERE other.id <> c.id AND other."archivedAt" IS NULL
         AND split_part(other."websiteUrl", '#', 1) = split_part(p."sourceUrl", '#', 1)) AS shared
     FROM "CampChangeProposal" p JOIN "Camp" c ON c.id = p."campId"
     CROSS JOIN LATERAL (
       SELECT COALESCE(array_agg(DISTINCT m.dimensions->>'field') FILTER (WHERE m."metricName" = 'field_approved'), '{}')
                || COALESCE(p."appliedFields", '{}') AS applied,
              COALESCE(array_agg(DISTINCT m.dimensions->>'field') FILTER (WHERE m."metricName" = 'field_rejected'), '{}') AS kept
       FROM "CrawlMetric" m
       WHERE m."crawlRunId" = p."crawlRunId" AND m."metricName" IN ('field_approved', 'field_rejected')
         AND m.dimensions->>'proposalId' = p.id) d
     WHERE p.status = 'APPROVED' AND p."reviewedAt" IS NOT NULL AND p."snapshotRef" IS NOT NULL
       AND cardinality(d.applied) > 0
       AND jsonb_typeof(p."rawExtraction"->'incomplete') IS DISTINCT FROM 'object'
       AND NOT EXISTS (SELECT FROM "EvalCase" e WHERE e.proposal = p.id)
     ORDER BY p."reviewedAt" DESC LIMIT $1`,
    [Math.min(Math.max(limit, 1), 200)],
  );
  const counts = { added: 0, pageMissing: 0, pageTooLarge: 0, notHtml: 0 };
  const store = createCampfitSnapshotStore();
  for (const proposal of rows) {
    const parsed = parseSnapshotSourceRef(proposal.snapshotRef);
    const snapshot = parsed ? await getReviewSnapshot(store, parsed).catch(() => undefined) : undefined;
    if (!parsed || !snapshot || snapshot.bodyHash !== parsed.bodyHash || !isSnapshotIntact(snapshot)) { counts.pageMissing++; continue; }
    if (snapshot.contentType !== 'html' || snapshot.bodyBytes) { counts.notHtml++; continue; }
    const page = packPage(snapshot);
    if (page.length > PAGE_LIMIT) { counts.pageTooLarge++; continue; }
    const camp = await getAdminCampDetail(proposal.campId, db);
    if (!camp) { counts.pageMissing++; continue; }
    const expected: Expected = {};
    // The listing as it was when the page was read: today's listing with each
    // suggested field put back to the value the proposal was compared with.
    const listing: Record<string, unknown> = { ...camp, websiteUrl: proposal.sourceUrl, sharedPage: proposal.shared };
    delete listing.fieldSources; delete listing.reviewKept; delete listing.provider;
    for (const [field, change] of Object.entries(proposal.proposedChanges ?? {})) {
      if (!change || typeof change !== 'object') continue;
      // A field with no recorded decision is not scored either way.
      const decision = proposal.appliedFields.includes(field) ? 'applied' : proposal.keptFields.includes(field) ? 'kept' : null;
      if (decision) expected[field] = { value: change.new ?? null, decision };
      listing[field] = change.old ?? (Array.isArray(change.new) ? [] : null);
    }
    const added = await db.query(
      `INSERT INTO "EvalCase"(proposal, camp, listing, expected, page, "pageHash", origin, reviewed, "createdBy", read)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (proposal) DO NOTHING`,
      [proposal.id, proposal.campId, JSON.stringify(listing), JSON.stringify(expected), page, snapshot.bodyHash,
        RULE_REVIEW.test(proposal.reviewerNotes ?? '') ? 'rule-review' : 'review', proposal.reviewedAt, actor, JSON.stringify(proposal.read ?? {})],
    );
    counts.added += added.rowCount ?? 0;
  }
  return { considered: rows.length, ...counts };
}

export async function setCaseRetired(id: string, retired: boolean, actor: string, db: Db = getPool()) {
  const result = await db.query(
    `UPDATE "EvalCase" SET retired = CASE WHEN $2 THEN now() END, "retiredBy" = CASE WHEN $2 THEN $3 END
     WHERE id = $1 AND (retired IS NULL) = $2`,
    [id, retired, actor],
  );
  return (result.rowCount ?? 0) === 1;
}

export { EvalRequestError };

/** Queue a run. Throws `EvalRequestError` for a model, limit or size that is not allowed. */
export async function createRun(input: { kind?: unknown; model: unknown; answerLimit?: unknown; caseLimit: unknown; ruleReviews?: unknown }, actor: string, db: Db = getPool()) {
  const chat = input.kind === 'chat';
  const model = String(input.model ?? '');
  if (!evalModels().some((option) => option.id === model)) throw new EvalRequestError('Choose a model from the list.');
  // The chat's answer length is its own fixed limit.
  const answerLimit = chat ? CHAT_LIMITS.answerTokens : Number(input.answerLimit);
  if (!chat && !ANSWER_LIMITS.includes(answerLimit as (typeof ANSWER_LIMITS)[number])) throw new EvalRequestError('Choose an answer limit from the list.');
  const caseLimit = Number(input.caseLimit);
  if (!Number.isInteger(caseLimit) || caseLimit < 1 || caseLimit > MAX_CASES_PER_RUN) throw new EvalRequestError(`Choose between 1 and ${MAX_CASES_PER_RUN} cases.`);
  // A run nobody continued for half an hour is over: its tab was closed.
  await db.query(`UPDATE "EvalRun" SET status='DONE', finished=now(), reason='Stopped: it was not continued. The pages read so far are scored.'
    WHERE status IN ('QUEUED','RUNNING') AND COALESCE(started, created) < now() - interval '30 minutes'`);
  const busy = await db.query(`SELECT 1 FROM "EvalRun" WHERE status IN ('QUEUED','RUNNING')`);
  if (busy.rowCount) throw new EvalRequestError('Another evaluation is still running. Wait for it to finish, or stop it.');
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO "EvalRun"(kind, model, "answerLimit", "caseLimit", "ruleReviews", "startedBy") VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [chat ? 'chat' : 'crawler', model, answerLimit, caseLimit, !chat && input.ruleReviews === true, actor],
  );
  return rows[0]!.id;
}

/** The run of either kind that is not finished, and whether the open page should ask for its next step. */
export async function unfinishedRun(db: Db = getPool()) {
  const { rows } = await db.query<{ id: string; kind: string; waiting: boolean }>(
    `SELECT id, kind, (status='QUEUED' OR started < now() - interval '6 minutes') AS waiting
     FROM "EvalRun" WHERE status IN ('QUEUED','RUNNING') ORDER BY created DESC LIMIT 1`);
  return rows[0];
}

/** Stop a run that is waiting or reading. The pages it has read stay scored. */
export async function stopRun(id: string, db: Db = getPool()) {
  const result = await db.query(
    `UPDATE "EvalRun" SET status='DONE', finished=now(), reason='Stopped by an admin. The pages read so far are scored.'
     WHERE id=$1 AND status IN ('QUEUED','RUNNING')`, [id]);
  return (result.rowCount ?? 0) === 1;
}

type CaseRow = { id: string; camp: string | null; listing: Record<string, unknown>; expected: Expected; page: Buffer; read?: ReadMode };
type Reader = typeof runTraverseRecrawlForCamp;

function outcomeOf(error: string): 'no-match' | 'cut-off' | 'error' {
  if (/length limit|cut short|truncated/i.test(error)) return 'cut-off';
  return /ambiguous-multi-item|no-items|program-mismatch/.test(error) ? 'no-match' : 'error';
}

/**
 * Why a read failed. For a page the reader could not match, its own sentence
 * (written by the reader about the listing, as on the listing checks page).
 * Never page text or a provider's response.
 */
function reasonOf(error: string) {
  const known = /^(?:traverse-recrawl:)?(ambiguous-multi-item|no-items|program-mismatch):?\s*([\s\S]*)$/.exec(error);
  if (known) return known[2] ? known[2].replace(/\s+/g, ' ').slice(0, 240) : known[1];
  const provider = providerFailure(error);
  if (provider) return provider;
  if (/timed? ?out|aborted/i.test(error)) return 'timed out';
  if (/length limit|cut short|truncated/i.test(error)) return 'answer cut off';
  if (/did not submit|could not be used|No usable answer/i.test(error)) return 'no usable answer';
  return 'read failed';
}

/** Read one case's stored page with `provider`, through the crawl's own reader, and score it. */
export async function readCase(row: CaseRow, provider: Parameters<Reader>[0]['provider'], reader: Reader = runTraverseRecrawlForCamp, context: { siteHints: string[]; neighborhoods: string[] } = { siteHints: [], neighborhoods: [] }) {
  const started = Date.now();
  const snapshot = unpackPage(row.page);
  const store = createInMemorySnapshotStore();
  // Replay serves the page stored under the listing's own key. No request leaves this process.
  const sourceId = String(row.listing.id ?? row.camp ?? row.id);
  await store.put({ ...snapshot, sourceId });
  const current = row.listing as unknown as Camp & { sharedPage?: boolean };
  // The reader refuses a scoped read on a retry or a listing with a saved heading; a crawl never asks for one there.
  const facts = row.read?.facts?.length && !row.read.focused && !String(current.programHeading ?? '').trim() ? row.read.facts : undefined;
  const result = await reader({
    campId: sourceId,
    websiteUrl: snapshot.url,
    campName: String(row.listing.name ?? ''),
    sharedPage: current.sharedPage === true,
    // A stored record of several pages is split the way the crawl split it.
    ...(Array.isArray(current.morePages) && current.morePages.length ? { morePages: current.morePages.map((url) => ({ url })) } : {}),
    current,
    fieldSources: {},
    reviewKept: {},
    ...context,
    provider,
    store,
    mode: 'replay',
    requiresRender: false,
    // Asked the way the crawl asked: a retry's smaller schema, or named facts only.
    catalog: row.read?.focused === true,
    ...(facts ? { facts } : { askAgain: true }),
    fetchOptions: { fetch: async () => { throw new Error('An evaluation never fetches a page.'); } } as never,
    log: () => {},
  });
  const usage = { tokens: result.tokensUsed ?? null, calls: result.providerCalls ?? null, cutoffs: result.coverage?.outputTruncated ?? 0, ms: Date.now() - started };
  if (!result.ok) {
    const error = result.error ?? '';
    // A case that could not be read scores every applied field as missed.
    return { outcome: outcomeOf(error), score: scoreCase(row.expected, {}), reason: reasonOf(error), ...usage };
  }
  const proposed = Object.fromEntries(Object.entries(result.proposedChanges).map(([field, diff]) => [field, diff.new]));
  return { outcome: 'read' as const, score: scoreCase(row.expected, proposed), reason: null, ...usage };
}

/** What a crawl tells the model besides the page: staff hints for the site, and the community's neighborhoods. */
async function readerContext(row: CaseRow, db: Db) {
  const host = /^https?:\/\/(?:www\.)?([^/:?#]+)/i.exec(String(row.listing.websiteUrl ?? ''))?.[1]?.toLowerCase() ?? '';
  const [hints, places] = await Promise.all([
    db.query<{ hint: string }>(`SELECT hint FROM "CrawlSiteHint" WHERE domain = $1 AND active = true ORDER BY "createdAt"`, [host]),
    db.query<{ name: string }>(`SELECT name FROM "CommunityNeighborhood" WHERE "communitySlug" = $1 ORDER BY name`, [String(row.listing.communitySlug ?? 'denver')]),
  ]);
  return { siteHints: hints.rows.map((r) => r.hint), neighborhoods: places.rows.map((r) => r.name) };
}

type Options = { deadlineMs?: number; reader?: Reader; provider?: Parameters<Reader>[0]['provider']; chatModel?: ChatModel };
type Job = {
  picked: { id: string; read: boolean }[];
  table: 'EvalResult' | 'ChatEvalResult';
  /** One case's result as column values, or null when the case is gone. */
  read: (id: string) => Promise<{ failed: boolean; values: Record<string, unknown> } | null>;
};

/** The pages a crawler run reads, newest review first (a case ages with its season), or the reason it cannot start. */
async function crawlerJob(run: { model: string; answerLimit: number; caseLimit: number; ruleReviews: boolean }, runId: string, options: Options, db: Db): Promise<Job | string> {
  let provider = options.provider;
  try {
    provider ??= extractionProviderFor(resolveChatApiModel(run.model as ChatModelRef), run.answerLimit);
  } catch (error) {
    return error instanceof ChatModelUnavailableError ? 'That model is no longer available.' : 'The model’s key could not be read.';
  }
  const { rows: picked } = await db.query<{ id: string; read: boolean }>(
    `SELECT c.id, EXISTS (SELECT FROM "EvalResult" x WHERE x.run=$3 AND x."case"=c.id) AS read
     FROM "EvalCase" c WHERE c.retired IS NULL AND ($2 OR c.origin = 'review') ORDER BY c.reviewed DESC, c.id LIMIT $1`,
    [run.caseLimit, run.ruleReviews, runId],
  );
  return {
    picked,
    table: 'EvalResult',
    read: async (id) => {
      const { rows } = await db.query<CaseRow>(`SELECT id, camp, listing, expected, page, read FROM "EvalCase" WHERE id=$1`, [id]);
      const row = rows[0];
      if (!row) return null;
      let read: Awaited<ReturnType<typeof readCase>>;
      try {
        read = await readCase(row, provider, options.reader, await readerContext(row, db));
      } catch (error) {
        read = { outcome: 'error', score: scoreCase(row.expected, {}), reason: providerFailure(error) ?? 'read failed', tokens: null, calls: 0, cutoffs: 0, ms: 0 };
      }
      return {
        failed: read.outcome === 'error',
        values: { outcome: read.outcome, fields: JSON.stringify(read.score.fields), scored: read.score.scored, matched: read.score.matched,
          declined: read.score.declined, repeated: read.score.repeated, tokens: read.tokens, calls: read.calls, cutoffs: read.cutoffs, ms: read.ms, reason: read.reason },
      };
    },
  };
}

/**
 * Read a queued run's remaining cases, two at a time, in a fixed order so two
 * runs over the same cases are comparable. One call starts reads for a little
 * over two minutes: a read may take as long as a crawl allows (150 s) and a
 * server request lasts five minutes. If cases are left it puts the run back in
 * the queue and returns 'paused', and the next call carries on where it
 * stopped. A call that died is taken over after six minutes. Stops with a
 * reason after five failed reads in a row (a missing key, an outage). Returns
 * false when another call already has the run.
 */
export async function runEvaluation(runId: string, options: Options = {}, db: Db = getPool()): Promise<false | 'finished' | 'paused'> {
  const claimed = await db.query<{ kind: string; model: string; answerLimit: number; caseLimit: number; ruleReviews: boolean }>(
    `UPDATE "EvalRun" SET status='RUNNING', started=now()
     WHERE id=$1 AND (status='QUEUED' OR (status='RUNNING' AND started < now() - interval '6 minutes'))
     RETURNING kind, model, "answerLimit", "caseLimit", "ruleReviews"`, [runId]);
  const run = claimed.rows[0];
  if (!run) return false;
  // Only while this call still holds the run: an admin may have stopped it.
  const finish = (status: 'DONE' | 'FAILED' | 'QUEUED', reason?: string) =>
    db.query(`UPDATE "EvalRun" SET status=$2, finished=CASE WHEN $2='QUEUED' THEN NULL ELSE now() END, reason=$3 WHERE id=$1 AND status='RUNNING'`,
      [runId, status, reason?.slice(0, 300) ?? null]);
  let job: Job | string;
  if (run.kind === 'chat') {
    const model = options.chatModel ? { ok: true as const, value: options.chatModel } : await resolveChatModel(run.model as ChatModelRef);
    job = model.ok ? await chatJob(run, runId, model.value, db) : 'That model is not available. Check its key.';
  } else {
    job = await crawlerJob(run, runId, options, db);
  }
  if (typeof job === 'string') { await finish('FAILED', job); return 'finished'; }
  const { picked, table, read } = job;
  if (!picked.length) { await finish('FAILED', 'There are no cases to run.'); return 'finished'; }
  const waiting = picked.filter((row) => !row.read).map((row) => row.id);
  const deadline = Date.now() + (options.deadlineMs ?? 140_000);
  let failures = 0;
  let lastFailure = '';
  let held = true;
  const work = async () => {
    while (held && failures < 5 && waiting.length && Date.now() <= deadline) {
      const id = waiting.shift()!;
      const result = await read(id);
      if (!result) continue;
      failures = result.failed ? failures + 1 : 0;
      if (result.failed && typeof result.values.reason === 'string') lastFailure = result.values.reason;
      const columns = Object.keys(result.values);
      // Written only while the run is still this call's: nothing lands after a stop.
      const saved = await db.query(
        `INSERT INTO "${table}"(run, "case", ${columns.map((column) => `"${column}"`).join(', ')})
         SELECT $1, $2, ${columns.map((_, i) => `$${i + 3}`).join(', ')} WHERE EXISTS (SELECT FROM "EvalRun" WHERE id=$1 AND status='RUNNING')
         ON CONFLICT (run, "case") DO NOTHING`,
        [runId, id, ...Object.values(result.values)],
      );
      if (!saved.rowCount) held = false;
    }
  };
  await Promise.all(Array.from({ length: READERS }, work));
  if (failures >= 5) {
    const why = /^The provider/.test(lastFailure) ? lastFailure : 'Check the model’s key and the provider’s status.';
    await finish('FAILED', `Five in a row failed. ${why}`);
    return 'finished';
  }
  if (held && waiting.length) { await finish('QUEUED'); return 'paused'; }
  await finish('DONE');
  return 'finished';
}

export type EvalRunSummary = RunTotals & {
  id: string; model: string; answerLimit: number; caseLimit: number; ruleReviews: boolean; status: string;
  startedBy: string; created: string; finished: string | null; reason: string | null; accuracy: number | null;
  /** Applied values on the pages the model read. Every match is on one of them. */
  readScored: number;
  /** Unfinished with no request reading it: the open page asks for the next step. */
  waiting: boolean;
};

export async function evalOverview(db: Db = getPool()) {
  const [caseCounts, runs, fields, cases] = await Promise.all([
    db.query<{ active: number; retired: number; reviewed: number; rules: number; applied: number }>(
      `SELECT count(*) FILTER (WHERE retired IS NULL)::int AS active, count(*) FILTER (WHERE retired IS NOT NULL)::int AS retired,
         count(*) FILTER (WHERE retired IS NULL AND origin='review')::int AS reviewed,
         count(*) FILTER (WHERE retired IS NULL AND origin='rule-review')::int AS rules,
         COALESCE(sum((SELECT count(*) FROM jsonb_each(expected) f WHERE f.value->>'decision'='applied')) FILTER (WHERE retired IS NULL), 0)::int AS applied
       FROM "EvalCase"`),
    db.query<Omit<EvalRunSummary, 'accuracy'>>(
      `SELECT r.id, r.model, r."answerLimit", r."caseLimit", r."ruleReviews", r.status, r."startedBy", r.created::text, r.finished::text, r.reason,
         (r.status='QUEUED' OR r.status='RUNNING' AND r.started < now() - interval '6 minutes') AS waiting,
         count(x."case")::int AS cases, count(*) FILTER (WHERE x.outcome='read')::int AS read,
         count(*) FILTER (WHERE x.outcome='no-match')::int AS "noMatch", count(*) FILTER (WHERE x.outcome='cut-off')::int AS "cutOff",
         count(*) FILTER (WHERE x.outcome='error')::int AS errors,
         COALESCE(sum(x.scored),0)::int AS scored, COALESCE(sum(x.matched),0)::int AS matched,
         COALESCE(sum(x.scored) FILTER (WHERE x.outcome='read'),0)::int AS "readScored",
         COALESCE(sum(x.declined),0)::int AS declined, COALESCE(sum(x.repeated),0)::int AS repeated,
         COALESCE(sum(x.tokens),0)::int AS tokens, COALESCE(sum(x.calls),0)::int AS calls,
         COALESCE(sum(x.cutoffs),0)::int AS cutoffs, COALESCE(sum(x.ms),0)::int AS ms
       FROM "EvalRun" r LEFT JOIN "EvalResult" x ON x.run = r.id WHERE r.kind='crawler'
       GROUP BY r.id ORDER BY r.created DESC LIMIT 30`),
    // Per field, for each run: how many applied values were read correctly.
    db.query<{ run: string; field: string; scored: number; matched: number }>(
      `SELECT x.run, f.key AS field, count(*)::int AS scored,
         count(*) FILTER (WHERE f.value #>> '{}' IN ('match','present'))::int AS matched
       FROM "EvalResult" x JOIN "EvalCase" e ON e.id = x."case", jsonb_each(x.fields) f
       WHERE e.expected->f.key->>'decision' = 'applied'
         AND x.run IN (SELECT id FROM "EvalRun" ORDER BY created DESC LIMIT 30)
       GROUP BY x.run, f.key`),
    db.query<{ id: string; name: string; origin: string; reviewed: string; retired: boolean; applied: number; kept: number; site: string }>(
      `SELECT id, COALESCE(listing->>'name','') AS name, origin, reviewed::text, retired IS NOT NULL AS retired,
         (SELECT count(*) FROM jsonb_each(expected) f WHERE f.value->>'decision'='applied')::int AS applied,
         (SELECT count(*) FROM jsonb_each(expected) f WHERE f.value->>'decision'='kept')::int AS kept,
         COALESCE(substring(listing->>'websiteUrl' from '^https?://(?:www[.])?([^/]+)'), '') AS site
       FROM "EvalCase" ORDER BY retired IS NOT NULL, reviewed DESC LIMIT 300`),
  ]);
  return {
    cases: caseCounts.rows[0]!,
    runs: runs.rows.map((run) => ({ ...run, accuracy: accuracy(run) })) as EvalRunSummary[],
    fields: fields.rows,
    caseList: cases.rows,
  };
}

export async function evalRunDetail(runId: string, db: Db = getPool()) {
  const { rows } = await db.query<{ case: string; name: string; outcome: string; fields: CaseScore['fields']; scored: number; matched: number; repeated: number; tokens: number | null; ms: number | null; reason: string | null }>(
    `SELECT x."case", COALESCE(e.listing->>'name','') AS name, x.outcome, x.fields, x.scored, x.matched, x.repeated, x.tokens, x.ms, x.reason
     FROM "EvalResult" x JOIN "EvalCase" e ON e.id = x."case" WHERE x.run = $1 ORDER BY (x.scored - x.matched) DESC, name`,
    [runId],
  );
  return rows;
}
