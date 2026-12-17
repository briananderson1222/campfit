import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { getPool } from '@/lib/db';
import { ACTIVE_CAMP_SQL } from '@/lib/public-camp';
import { checkFinding, consistentFindings, normalizeSpace, registrationDatesInOrder } from '@/lib/ingestion/investigate-facts';
import type { AdminAccess } from './access';
import { parseChatAction } from './chat-action-tools';
import { isAvailableChatModel } from './chat-models';
import { lockCampClaims } from './unreviewed-change';
import type { FieldDiff, ProposedChanges } from './types';
import {
  FINDING_FIELDS,
  FINDING_QUOTE_MAX,
  FINDING_QUOTE_MIN,
  INVESTIGATE_CONTEXT_DETAIL_MAX,
  INVESTIGATE_CONTEXT_DETAILS,
  INVESTIGATE_CONTEXT_REPLY_MAX,
  INVESTIGATE_MESSAGE_MAX,
  INVESTIGATE_TEXT_MAX,
  isFindingField,
  isInvestigateAction,
  type Finding,
  type FindingField,
  type InvestigateAction,
  type InvestigateContext,
  type InvestigateModelChoice,
  type Investigation,
} from './investigate-types';

// The review side of the in-chat listing investigation.
//
// An investigation never writes camp data. When a site admin's investigation
// finds stageable facts, one REQUESTED AiActionLog row records only the
// actor, the listing, the optional proposal, version fingerprints and the
// facts themselves. Never the pasted text, the question, the reply, a URL or
// a page. That row's id is the opaque ticket. Staging consumes it exactly
// once and creates a separate PENDING proposal for the selected facts that
// are still empty. Existing proposals, their review journals and the camp
// itself are never touched here: the facts reach the camp only through the
// normal Survey review. Facts pass the same field rules
// (lib/ingestion/investigate-facts.ts) when read, when shown and when staged. Staged facts carry no snapshot and no content
// fingerprint, so approving one never counts as a citation-checked capture.

export const STAGE_ACTION = 'chat_investigate_stage';
export const TICKET_TTL_MINUTES = 30;
export const INVESTIGATE_LIMITS = {
  /** Raw request body, bytes. Room for `textChars` of multi-byte text and JSON escaping. */
  bodyBytes: 64_000,
  textChars: INVESTIGATE_TEXT_MAX,
  messageChars: INVESTIGATE_MESSAGE_MAX,
  idChars: 128,
  /** Model or network investigations per user per minute, and at once. */
  perMinute: 6,
  concurrent: 1,
  timeoutMs: 55_000,
  replyChars: 4_000,
  detailLines: 8,
  detailChars: 300,
  modelChars: 120,
  facts: FINDING_FIELDS.length,
  quoteMin: FINDING_QUOTE_MIN,
  quoteMax: FINDING_QUOTE_MAX,
} as const;

const DATE_FIELDS = new Set<string>(['registrationOpenDate', 'registrationCloseDate']);

const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/;
const TICKET = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// Control characters other than tab and newline, bidirectional overrides and zero-width marks.
const UNSAFE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/;
const UNSAFE_G = new RegExp(UNSAFE.source, 'g');

// ── request parsing ───────────────────────────────────────────────────────

export type InvestigateRequest = {
  kind: 'investigate';
  campId: string;
  proposalId?: string;
  action: InvestigateAction;
  text?: string;
  message?: string;
  context?: InvestigateContext;
  model?: InvestigateModelChoice;
};
export type StageRequest = {
  kind: 'stage';
  campId: string;
  proposalId?: string;
  ticket: string;
  fields: FindingField[];
};
export type ParsedRequest =
  | { ok: true; request: InvestigateRequest | StageRequest }
  | { ok: false; error: string; status: 400 | 413 };

const INVESTIGATE_KEYS = new Set(['action', 'campId', 'proposalId', 'text', 'message', 'context', 'model']);
const STAGE_KEYS = new Set(['action', 'campId', 'proposalId', 'ticket', 'fields', 'confirmed']);

const bad = (error: string): ParsedRequest => ({ ok: false, error, status: 400 });
const tooLarge = (error: string): ParsedRequest => ({ ok: false, error, status: 413 });

function validId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= INVESTIGATE_LIMITS.idChars && ID.test(value);
}

export function parseInvestigateRequest(body: unknown): ParsedRequest {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return bad('Send a JSON object.');
  const input = body as Record<string, unknown>;
  const action = input.action;
  const stage = action === 'stage';
  if (!stage && !isInvestigateAction(action)) return bad('Unknown action.');
  const allowed = stage ? STAGE_KEYS : INVESTIGATE_KEYS;
  if (Object.keys(input).some((key) => !allowed.has(key))) return bad('Unexpected field in request.');
  if (!validId(input.campId)) return bad('Choose a listing.');
  if (input.proposalId !== undefined && input.proposalId !== null && !validId(input.proposalId)) return bad('Invalid review.');
  const proposalId = typeof input.proposalId === 'string' ? input.proposalId : undefined;

  if (stage) {
    if (input.confirmed !== true) return bad('Confirm the facts before staging them.');
    if (typeof input.ticket !== 'string' || !TICKET.test(input.ticket)) return bad('This investigation has expired. Run it again.');
    if (!Array.isArray(input.fields) || input.fields.length === 0) return bad('Choose at least one fact to stage.');
    if (input.fields.length > FINDING_FIELDS.length) return bad('Too many facts.');
    if (!input.fields.every(isFindingField)) return bad('That fact cannot be staged.');
    const fields = input.fields as FindingField[];
    if (new Set(fields).size !== fields.length) return bad('Choose each fact once.');
    return { ok: true, request: { kind: 'stage', campId: input.campId, ...(proposalId ? { proposalId } : {}), ticket: input.ticket, fields } };
  }

  const investigate = action as InvestigateAction;
  let text: string | undefined;
  if (input.text !== undefined) {
    if (investigate !== 'extract') return bad('Text is only read by extract.');
    if (typeof input.text !== 'string') return bad('Text must be a string.');
    if (input.text.length > INVESTIGATE_LIMITS.textChars) return tooLarge(`Keep the text under ${INVESTIGATE_LIMITS.textChars} characters.`);
    text = input.text.replace(/\r\n?/g, '\n').replace(UNSAFE_G, ' ').trim();
  }
  if (investigate === 'extract' && !text) return bad('Paste the screenshot or page text to read.');

  let message: string | undefined;
  if (input.message !== undefined) {
    if (typeof input.message !== 'string') return bad('Message must be a string.');
    if (input.message.length > INVESTIGATE_LIMITS.messageChars) {
      const what = investigate === 'extract' ? 'instruction' : 'question';
      return tooLarge(`Keep the ${what} under ${INVESTIGATE_LIMITS.messageChars} characters.`);
    }
    message = oneLine(input.message) || undefined;
  }
  if (investigate === 'ask' && !message) return bad('Ask a question about this listing.');

  let context: InvestigateContext | undefined;
  if (input.context !== undefined) {
    if (investigate !== 'ask') return bad('Context is only read by ask.');
    const parsed = parseContext(input.context);
    if (!parsed.ok) return parsed;
    context = parsed.context;
  }

  let model: InvestigateModelChoice | undefined;
  if (input.model !== undefined) {
    // A custom model must be in the current catalog: an unknown, stale or
    // ineligible id is refused, never swapped for another model.
    if (input.model !== 'standard' && input.model !== 'retry' && !isAvailableChatModel(input.model))
      return bad('That model is not available. Choose another.');
    model = input.model;
  }
  return {
    ok: true,
    request: {
      kind: 'investigate',
      campId: input.campId,
      action: investigate,
      ...(proposalId ? { proposalId } : {}),
      ...(text ? { text } : {}),
      ...(message ? { message } : {}),
      ...(context ? { context } : {}),
      ...(model ? { model } : {}),
    },
  };
}

const oneLine = (text: string) => text.replace(UNSAFE_G, ' ').replace(/\s+/g, ' ').trim();

/** The previous reply for `ask`: `{ reply, details? }` only, bounded. Never facts, pasted text or logs. */
function parseContext(value: unknown): { ok: true; context?: InvestigateContext } | Extract<ParsedRequest, { ok: false }> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, error: 'Context must be an object.', status: 400 };
  const { reply, details, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length) return { ok: false, error: 'Unexpected field in context.', status: 400 };
  if (typeof reply !== 'string') return { ok: false, error: 'Context reply must be a string.', status: 400 };
  if (details !== undefined && (!Array.isArray(details) || !details.every((line) => typeof line === 'string')))
    return { ok: false, error: 'Context details must be a list of strings.', status: 400 };
  const lines = (details ?? []) as string[];
  if (
    reply.length > INVESTIGATE_CONTEXT_REPLY_MAX ||
    lines.length > INVESTIGATE_CONTEXT_DETAILS ||
    lines.some((line) => line.length > INVESTIGATE_CONTEXT_DETAIL_MAX)
  )
    return { ok: false, error: 'The previous reply is too long to include.', status: 413 };
  const kept = lines.map(oneLine).filter(Boolean);
  const text = oneLine(reply);
  if (!text && !kept.length) return { ok: true };
  return { ok: true, context: { reply: text, ...(kept.length ? { details: kept } : {}) } };
}

/** Moderators may diagnose and ask in their communities. Reading pages, extracting and staging are for site admins. */
export function requiresSiteAdmin(action: InvestigateAction | 'stage') {
  return action === 'read' || action === 'extract' || action === 'stage';
}

// ── rate limit ────────────────────────────────────────────────────────────

const recent = new Map<string, number[]>();
const running = new Map<string, number>();

export type InvestigateSlot = { ok: true; release: () => void } | { ok: false; retryAfterSeconds: number };

/** One model or network investigation slot. Per server instance, like the chat limiter. */
export function takeInvestigateSlot(userId: string, now = Date.now()): InvestigateSlot {
  if ((running.get(userId) ?? 0) >= INVESTIGATE_LIMITS.concurrent) return { ok: false, retryAfterSeconds: 5 };
  const window = (recent.get(userId) ?? []).filter((at) => now - at < 60_000);
  if (window.length >= INVESTIGATE_LIMITS.perMinute) {
    recent.set(userId, window);
    return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((60_000 - (now - window[0]!)) / 1000)) };
  }
  window.push(now);
  recent.set(userId, window);
  running.set(userId, (running.get(userId) ?? 0) + 1);
  let released = false;
  return {
    ok: true,
    release: () => {
      if (released) return;
      released = true;
      const left = (running.get(userId) ?? 1) - 1;
      if (left > 0) running.set(userId, left);
      else running.delete(userId);
    },
  };
}

/** Test hook. */
export function resetInvestigateLimits() {
  recent.clear();
  running.clear();
}

// ── listing context ───────────────────────────────────────────────────────

type Db = Pick<Pool, 'query' | 'connect'>;
type Querier = Pick<PoolClient, 'query'>;

type CampRow = {
  id: string;
  name: string;
  communitySlug: string | null;
  websiteUrl: string | null;
  providerId: string | null;
} & Record<FindingField, string | null>;

type ProposalRow = {
  id: string;
  campId: string;
  status: string;
  proposedChanges: Record<string, unknown>;
  appliedFields: string[];
};

const CAMP_COLUMNS = `c.id, c.name, c."communitySlug", c."websiteUrl", c."providerId",
  c.description, c."organizationName", c.address, c.city, c.state, c.zip, c.neighborhood, c."interestingDetails",
  to_char(c."registrationOpenDate", 'YYYY-MM-DD') AS "registrationOpenDate",
  to_char(c."registrationCloseDate", 'YYYY-MM-DD') AS "registrationCloseDate"`;

async function loadCamp(db: Querier, campId: string, lock = false) {
  const { rows } = await db.query<CampRow>(
    `SELECT ${CAMP_COLUMNS} FROM "Camp" c WHERE c.id = $1 AND ${ACTIVE_CAMP_SQL}${lock ? ' FOR NO KEY UPDATE OF c' : ''}`,
    [campId],
  );
  return rows[0] ?? null;
}

async function loadProposal(db: Querier, proposalId: string, lock = false) {
  const { rows } = await db.query<ProposalRow>(
    `SELECT id, "campId", status, "proposedChanges", COALESCE("appliedFields", '{}') AS "appliedFields"
     FROM "CampChangeProposal" WHERE id = $1${lock ? ' FOR SHARE' : ''}`,
    [proposalId],
  );
  return rows[0] ?? null;
}

function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

/** Where the listing is: filling one in later keeps a ticket, changing or clearing one does not. */
const PLACE = ['city', 'address'] as const;

/**
 * What a fact was read against: the listing's identity, place and source,
 * as a fingerprint, never the values themselves. `blank` treats those place
 * fields as still empty.
 */
function campVersion(camp: CampRow, blank: readonly (typeof PLACE)[number][] = []) {
  const place = PLACE.map((f) => (blank.includes(f) || absent(camp[f]) ? null : normalizeSpace(camp[f]!).toLowerCase()));
  return digest(['camp', camp.id, camp.communitySlug ?? null, camp.websiteUrl ?? '', camp.providerId ?? null, camp.name, ...place]);
}

/** The ticket was read against this same listing, allowing only a city or address that was filled in since. */
function sameCampVersion(version: unknown, camp: CampRow) {
  const filled = PLACE.filter((f) => !absent(camp[f]));
  const blanks = [[], ...filled.map((f) => [f]), ...(filled.length > 1 ? [filled] : [])];
  return blanks.some((blank) => version === campVersion(camp, blank));
}

/** True when nothing a ticket depends on changed between two loads of the same listing and review. */
export function sameCampContext(a: CampContext, b: CampContext) {
  return (
    campVersion(a.camp) === campVersion(b.camp) &&
    (a.proposal ? proposalVersion(a.proposal) : null) === (b.proposal ? proposalVersion(b.proposal) : null)
  );
}

/** Any applied field, decision or proposed value changing makes a ticket for this proposal stale. */
function proposalVersion(proposal: ProposalRow) {
  return digest(['proposal', proposal.id, proposal.status, proposal.proposedChanges, [...proposal.appliedFields].sort()]);
}

export type CampContext = { camp: CampRow; proposal: ProposalRow | null };
export type CampContextResult =
  | { status: 'ok'; context: CampContext }
  | { status: 'missing' }
  | { status: 'forbidden' }
  | { status: 'proposal'; error: string };

/** The listing, in the actor's scope, and the optional proposal, which must be its own and still pending. */
export async function loadCampContext(
  access: AdminAccess,
  campId: string,
  proposalId: string | undefined,
  db: Querier = getPool(),
): Promise<CampContextResult> {
  const camp = await loadCamp(db, campId);
  if (!camp) return { status: 'missing' };
  if (!inScope(access, camp)) return { status: 'forbidden' };
  if (!proposalId) return { status: 'ok', context: { camp, proposal: null } };
  const proposal = await loadProposal(db, proposalId);
  if (!proposal || proposal.campId !== camp.id) return { status: 'proposal', error: 'That review is not for this listing.' };
  if (proposal.status !== 'PENDING') return { status: 'proposal', error: 'That review is no longer pending.' };
  return { status: 'ok', context: { camp, proposal } };
}

function inScope(access: AdminAccess, camp: CampRow) {
  if (access.isAdmin) return true;
  return !!camp.communitySlug && access.communities.includes(camp.communitySlug);
}

function absent(value: string | null | undefined) {
  return value === null || value === undefined || value.trim() === '';
}

async function pendingFields(db: Querier, campId: string, fields: readonly string[]) {
  const { rows } = await db.query<{ field: string }>(
    `SELECT DISTINCT f.key AS field
     FROM "CampChangeProposal" p, jsonb_object_keys(p."proposedChanges") AS f(key)
     WHERE p."campId" = $1 AND p.status = 'PENDING'
       AND NOT f.key = ANY(COALESCE(p."appliedFields", '{}')) AND f.key = ANY($2::text[])`,
    [campId, fields],
  );
  return new Set(rows.map((r) => r.field));
}

// ── facts ─────────────────────────────────────────────────────────────────

/**
 * The facts staff may act on: they pass the shared field rules, are for a
 * field that is still empty and has no pending suggestion, and agree with
 * each other and with the listing's registration days. A screenshot or
 * pasted-text quote must be in the text the staff member supplied.
 */
export async function actionableFacts(
  investigation: Pick<Investigation, 'facts' | 'source'>,
  context: CampContext,
  opts: { text?: string; now?: Date },
  db: Querier = getPool(),
): Promise<Finding[]> {
  const { camp } = context;
  const source = investigation.source === 'screenshot' ? normalizeSpace(opts.text ?? '') : undefined;
  if (source === '') return [];
  const year = (opts.now ?? new Date()).getUTCFullYear();
  const checked = (Array.isArray(investigation.facts) ? investigation.facts.slice(0, 50) : []).map((fact) => {
    const found = checkFinding(fact, { source, year });
    return found && absent(camp[found.field as FindingField]) ? found : null;
  });
  const candidates = consistentFindings(checked, camp).facts;
  if (!candidates.length) return [];
  const pending = await pendingFields(db, camp.id, candidates.map((f) => f.field));
  return candidates.filter((f) => !pending.has(f.field)).slice(0, INVESTIGATE_LIMITS.facts);
}

/**
 * Bounded, display-only copy of the investigation text. An action survives
 * only when it parses again for this person's role and this request's
 * review (`proposal`: the route checked a pending review of this listing).
 */
export function boundedInvestigation(
  investigation: Investigation,
  facts: Finding[],
  scope: { isAdmin: boolean; proposal: boolean } = { isAdmin: false, proposal: false },
): Investigation {
  const clip = (text: string, max: number) => (text.length > max ? text.slice(0, max - 1).trimEnd() + '…' : text);
  const details = Array.isArray(investigation.details)
    ? investigation.details
        .filter((line): line is string => typeof line === 'string' && line.trim().length > 0)
        .slice(0, INVESTIGATE_LIMITS.detailLines)
        .map((line) => clip(line.replace(UNSAFE_G, ' ').trim(), INVESTIGATE_LIMITS.detailChars))
    : undefined;
  const source = investigation.source === 'website' || investigation.source === 'screenshot' ? investigation.source : 'history';
  // The reply counted what the read found; say how many survived the listing's current state.
  const found = Array.isArray(investigation.facts) ? investigation.facts.length : 0;
  const removed = found - facts.length;
  const note = removed <= 0 ? '' : facts.length
    ? ` ${facts.length} of ${found} suggestions can be staged now; the others are already filled, already waiting in a review, or failed a check.`
    : ` None of ${found === 1 ? 'it' : `the ${found} suggestions`} can be staged now: already filled, already waiting in a review, or failed a check.`;
  const reply = String(investigation.reply ?? '').replace(UNSAFE_G, ' ').trim() + note;
  const offered = investigation.action;
  const action =
    offered && typeof offered === 'object'
      ? parseChatAction(
          offered.name,
          offered.command === undefined ? {} : { command: offered.command },
          scope.isAdmin === true,
          scope.proposal === true,
        )
      : null;
  return {
    reply: clip(reply, INVESTIGATE_LIMITS.replyChars),
    facts,
    source,
    ...(typeof investigation.model === 'string' && investigation.model
      ? { model: clip(investigation.model, INVESTIGATE_LIMITS.modelChars) }
      : {}),
    ...(details?.length ? { details } : {}),
    ...(action ? { action } : {}),
  };
}

// ── ticket ────────────────────────────────────────────────────────────────

type TicketInput = {
  v: 1;
  userId: string;
  campId: string;
  proposalId: string | null;
  campVersion: string;
  proposalVersion: string | null;
  source: Investigation['source'];
  model: string | null;
};

/**
 * Records a site admin's actionable preview. Only called with at least one
 * actionable fact; every other investigation leaves no row.
 */
export async function issueStageTicket(
  access: AdminAccess,
  context: CampContext,
  investigation: Pick<Investigation, 'source' | 'model'>,
  facts: Finding[],
  db: Querier = getPool(),
): Promise<string | undefined> {
  if (!access.isAdmin || facts.length === 0) return undefined;
  const input: TicketInput = {
    v: 1,
    userId: access.userId,
    campId: context.camp.id,
    proposalId: context.proposal?.id ?? null,
    campVersion: campVersion(context.camp),
    proposalVersion: context.proposal ? proposalVersion(context.proposal) : null,
    source: investigation.source,
    model: investigation.model ?? null,
  };
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO "AiActionLog" (capability, action, "entityType", "entityId", status, "requestedBy", "requiresConfirmation", input, output)
     VALUES ('PROPOSE', $1, 'CAMP', $2, 'REQUESTED', $3, true, $4, $5) RETURNING id`,
    [STAGE_ACTION, context.camp.id, access.email, JSON.stringify(input), JSON.stringify({ facts })],
  );
  return rows[0]!.id;
}

// ── stage ─────────────────────────────────────────────────────────────────

export type StageResult =
  | { status: 'staged'; proposalId: string }
  | { status: 'missing' }
  | { status: 'forbidden' }
  | { status: 'expired' }
  | { status: 'used' }
  | { status: 'stale'; error: string }
  | { status: 'conflict'; error: string; fields: string[] }
  | { status: 'invalid'; error: string };

type TicketRow = {
  id: string;
  status: string;
  requestedBy: string;
  entityId: string | null;
  input: Partial<TicketInput> | null;
  output: { facts?: Finding[] } | null;
  createdAt: Date;
  fresh: boolean;
};

class Abort {
  constructor(readonly result: StageResult) {}
}

const SOURCE_NOTE: Record<Investigation['source'], string> = {
  screenshot: 'Staff-supplied screenshot or pasted text, read in the admin chat. The quotes were not checked against a stored page.',
  website: 'Suggested from a staff re-read of the listing website in the admin chat. No page snapshot was kept; check each quote on the site.',
  history: 'Suggested from saved crawl history in the admin chat. Check each quote before approving.',
};

/**
 * Stage the selected facts of one ticket as a new PENDING proposal for the
 * normal Survey review. Consumes the ticket exactly once.
 */
export async function stageInvestigationFacts(
  access: AdminAccess,
  request: StageRequest,
  db: Db = getPool(),
): Promise<StageResult> {
  if (!access.isAdmin) return { status: 'forbidden' };
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    // The normal proposal lock order: camp claims, then the camp's proposal
    // writers, then rows. A concurrent stage, crawl or apply for this camp
    // waits here, so the checks below hold until COMMIT.
    await lockCampClaims(client, request.campId);
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`camp-proposal:${request.campId}`]);

    const ticket = (
      await client.query<TicketRow>(
        `SELECT id, status, "requestedBy", "entityId", input, output, "createdAt",
           "createdAt" >= now() - make_interval(mins => $3) AS fresh
         FROM "AiActionLog"
         WHERE id = $1 AND action = $2 AND "entityType" = 'CAMP' AND capability = 'PROPOSE' AND "requiresConfirmation" = true
         FOR UPDATE`,
        [request.ticket, STAGE_ACTION, TICKET_TTL_MINUTES],
      )
    ).rows[0];
    const input = ticket?.input;
    // Another person's ticket, or one for another listing, is indistinguishable from none.
    if (
      !ticket ||
      !input ||
      input.v !== 1 ||
      ticket.requestedBy !== access.email ||
      input.userId !== access.userId ||
      ticket.entityId !== request.campId ||
      input.campId !== request.campId
    )
      throw new Abort({ status: 'missing' });
    if (ticket.status !== 'REQUESTED') throw new Abort({ status: 'used' });
    if (!ticket.fresh) throw new Abort({ status: 'expired' });
    if ((input.proposalId ?? null) !== (request.proposalId ?? null))
      throw new Abort({ status: 'invalid', error: 'These facts were found for a different review.' });

    // The stored facts pass the same field rules again; a row that does not is not this ticket's.
    const year = new Date().getUTCFullYear();
    const stored = Array.isArray(ticket.output?.facts) ? ticket.output.facts : [];
    const facts = new Map(stored.filter((f) => isFindingField(f?.field)).map((f) => [f.field as FindingField, f]));
    const selected = request.fields.map((field) => facts.get(field) && checkFinding(facts.get(field), { year }));
    if (selected.some((f) => !f)) throw new Abort({ status: 'invalid', error: 'Choose facts from this investigation only.' });
    const chosen = selected as Finding[];

    const camp = await loadCamp(client, request.campId, true);
    if (!camp) throw new Abort({ status: 'missing' });
    if (!sameCampVersion(input.campVersion, camp))
      throw new Abort({ status: 'stale', error: 'The listing source changed. Run the investigation again.' });

    if (input.proposalId) {
      const proposal = await loadProposal(client, input.proposalId, true);
      if (!proposal || proposal.campId !== camp.id || proposal.status !== 'PENDING' || input.proposalVersion !== proposalVersion(proposal))
        throw new Abort({ status: 'stale', error: 'The review changed. Run the investigation again.' });
    }

    // Still empty, not edited since the investigation and not suggested by any pending review.
    const filled = chosen.filter((f) => !absent(camp[f.field as FindingField])).map((f) => f.field);
    const edited = (
      await client.query<{ fieldName: string }>(
        `SELECT DISTINCT "fieldName" FROM "CampChangeLog"
         WHERE "campId" = $1 AND "fieldName" = ANY($2::text[]) AND "changedAt" > $3`,
        [camp.id, request.fields, ticket.createdAt],
      )
    ).rows.map((r) => r.fieldName);
    const pending = await pendingFields(client, camp.id, request.fields);
    const blocked = [...new Set([...filled, ...edited, ...pending])].sort();
    if (blocked.length)
      throw new Abort({
        status: 'conflict',
        error: 'Some facts are no longer empty or are already waiting in a review. Stage the others.',
        fields: blocked,
      });
    // A staged day must agree with the listing's other registration day.
    const days = chosen.filter((f) => DATE_FIELDS.has(f.field));
    const day = (field: FindingField) => days.find((f) => f.field === field)?.value ?? camp[field];
    if (days.length && !registrationDatesInOrder(day('registrationOpenDate'), day('registrationCloseDate')))
      throw new Abort({
        status: 'conflict',
        error: 'Registration would close before it opens. Check the dates on the listing.',
        fields: days.map((f) => f.field).sort(),
      });

    const source = input.source === 'website' || input.source === 'screenshot' ? input.source : 'history';
    const website = source === 'website' && /^https?:\/\//i.test(camp.websiteUrl ?? '') ? camp.websiteUrl! : null;
    const sourceUrl = website ?? `staff-investigation:${source}`;
    const proposedChanges: ProposedChanges = {};
    for (const fact of chosen) {
      const field = fact.field as FindingField;
      const diff: FieldDiff = {
        old: camp[field] ?? null,
        new: fact.value,
        excerpt: fact.quote,
        sourceUrl,
        mode: 'populate',
      };
      proposedChanges[field] = diff;
    }
    const rawExtraction = {
      via: 'staff-investigation',
      source,
      unverified: true,
      stagedBy: access.email,
      ticket: ticket.id,
      ...(input.model ? { model: input.model } : {}),
      ...(input.proposalId ? { fromProposalId: input.proposalId } : {}),
    };
    // No crawl run, snapshot or content fingerprint: an approval of these
    // values is a staff decision about a suggestion, not a checked capture.
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO "CampChangeProposal"
         ("campId", "crawlRunId", "sourceUrl", "rawExtraction", "proposedChanges", "overallConfidence",
          "extractionModel", "reviewerNotes", "snapshotRef", "snapshotBodyHash", "createdAt")
       VALUES ($1, NULL, $2, $3, $4, 0, $5, $6, NULL, NULL, clock_timestamp()) RETURNING id`,
      [
        camp.id,
        sourceUrl,
        JSON.stringify(rawExtraction),
        JSON.stringify(proposedChanges),
        `staff-investigation:${source}`,
        SOURCE_NOTE[source],
      ],
    );
    const proposalId = inserted.rows[0]!.id;
    await client.query(
      `UPDATE "AiActionLog"
       SET status = 'COMPLETED', "confirmedBy" = $2, "completedAt" = now(),
           output = COALESCE(output, '{}'::jsonb) || $3::jsonb
       WHERE id = $1`,
      [ticket.id, access.email, JSON.stringify({ proposalId, staged: request.fields })],
    );
    await client.query('COMMIT');
    return { status: 'staged', proposalId };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (error instanceof Abort) return error.result;
    throw error;
  } finally {
    client.release();
  }
}
