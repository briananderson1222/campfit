import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import { getPool } from '@/lib/db';
import { ACTIVE_CAMP_SQL } from '@/lib/public-camp';
import type { AdminAccess } from './access';
import { updateLockedCampFields } from './camp-repository';
import { lockCampForClaimWrites } from './unreviewed-change';
import {
  CHAT_EDIT_ACTION,
  CHAT_EDIT_LABELS,
  CHAT_EDIT_TICKET_MINUTES,
  chatEditText,
  isChatEditField,
  type ChatEditField,
  type ChatEditPreview,
  type ChatEditRequest,
} from './chat-edit';

// One confirmed field edit from the admin chat. No model is involved.
//
// Preview never touches the camp. It records one REQUESTED AiActionLog row
// (the opaque ticket) holding the actor, the listing, the field, the new
// value and fingerprints of what the preview showed, and retires the same
// person's earlier open preview for that listing. Commit consumes the ticket
// exactly once under the normal camp lock order, refuses it when the listing
// moved on since the preview, and writes through updateLockedCampFields, so
// the change log, the claim withdrawal and the verification cache refresh
// are the same as any hand edit. The new value is not reviewed: nothing here
// marks anything verified.

/** New previews per person per minute. */
export const CHAT_EDIT_PREVIEWS_PER_MINUTE = 20;

type Db = Pick<Pool, 'connect' | 'query'>;
type Access = Pick<AdminAccess, 'userId' | 'email' | 'isAdmin'>;

type CampVersion = { name: string; websiteUrl: string | null; providerId: string | null; updatedAt: string };
type TicketInput = {
  v: 1;
  userId: string;
  campId: string;
  field: ChatEditField;
  value: string;
  currentHash: string;
  camp: CampVersion;
};

type CampRow = CampVersion & { id: string; dataConfidence: string; value: string | null };

export type ChatEditPreviewResult =
  | { status: 'ready'; preview: ChatEditPreview }
  | { status: 'forbidden' }
  | { status: 'missing' }
  | { status: 'unchanged' }
  | { status: 'busy' };

export type ChatEditCommitResult =
  | { status: 'saved' }
  | { status: 'forbidden' }
  | { status: 'missing' }
  | { status: 'gone' }
  | { status: 'used' }
  | { status: 'expired' }
  | { status: 'stale' };

/** Fingerprint of one field's stored value. */
export function chatEditValueHash(field: ChatEditField, value: string | null): string {
  return createHash('sha256').update(JSON.stringify([field, value])).digest('hex');
}

async function loadCamp(
  db: Pick<Pool, 'query'>,
  campId: string,
  field: ChatEditField,
  lock: boolean,
): Promise<CampRow | null> {
  // The column name comes from the allowlist only.
  if (!isChatEditField(field)) throw new Error('Field not editable from chat');
  const { rows } = await db.query<CampRow>(
    `SELECT c.id, c.name, c."websiteUrl", c."providerId", c."updatedAt"::text AS "updatedAt",
            c."dataConfidence"::text AS "dataConfidence", c."${field}"::text AS value
       FROM "Camp" c
      WHERE c.id = $1 AND ${ACTIVE_CAMP_SQL}${lock ? ' FOR UPDATE OF c' : ''}`,
    [campId],
  );
  return rows[0] ?? null;
}

function versionOf(camp: CampRow): CampVersion {
  return { name: camp.name, websiteUrl: camp.websiteUrl ?? null, providerId: camp.providerId ?? null, updatedAt: camp.updatedAt };
}

function sameVersion(a: Partial<CampVersion> | undefined, b: CampVersion) {
  return !!a && a.name === b.name && (a.websiteUrl ?? null) === b.websiteUrl &&
    (a.providerId ?? null) === b.providerId && a.updatedAt === b.updatedAt;
}

export async function previewChatEdit(
  access: Access,
  request: Extract<ChatEditRequest, { kind: 'preview' }>,
  db: Db = getPool(),
): Promise<ChatEditPreviewResult> {
  if (!access.isAdmin) return { status: 'forbidden' };
  const recent = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM "AiActionLog"
      WHERE action = $1 AND "requestedBy" = $2 AND "createdAt" >= now() - interval '1 minute'`,
    [CHAT_EDIT_ACTION, access.email],
  );
  if ((recent.rows[0]?.n ?? 0) >= CHAT_EDIT_PREVIEWS_PER_MINUTE) return { status: 'busy' };

  const camp = await loadCamp(db, request.campId, request.field, false);
  if (!camp) return { status: 'missing' };
  const current = chatEditText(camp.value);
  if (current === request.value) return { status: 'unchanged' };
  const currentHash = chatEditValueHash(request.field, current);

  const pending = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM "CampChangeProposal"
      WHERE "campId" = $1 AND status = 'PENDING' AND jsonb_typeof("proposedChanges") = 'object'
        AND "proposedChanges" ? $2`,
    [camp.id, request.field],
  );
  const input: TicketInput = {
    v: 1,
    userId: access.userId,
    campId: camp.id,
    field: request.field,
    value: request.value,
    currentHash,
    camp: versionOf(camp),
  };
  // One statement: retire this person's open preview for the listing, then record this one.
  const { rows } = await db.query<{ id: string }>(
    `WITH retired AS (
       UPDATE "AiActionLog" SET status = 'REJECTED', error = 'superseded', "completedAt" = now()
        WHERE action = $1 AND "entityType" = 'CAMP' AND "entityId" = $2 AND "requestedBy" = $3 AND status = 'REQUESTED'
     )
     INSERT INTO "AiActionLog" (capability, action, "entityType", "entityId", status, "requestedBy", "requiresConfirmation", input)
     VALUES ('WRITE', $1, 'CAMP', $2, 'REQUESTED', $3, true, $4) RETURNING id`,
    [CHAT_EDIT_ACTION, camp.id, access.email, JSON.stringify(input)],
  );
  return {
    status: 'ready',
    preview: {
      ticket: rows[0]!.id,
      campId: camp.id,
      campName: camp.name,
      field: request.field,
      label: CHAT_EDIT_LABELS[request.field],
      current,
      currentHash,
      proposed: request.value,
      pendingReviews: pending.rows[0]?.n ?? 0,
      listingVerified: camp.dataConfidence === 'VERIFIED',
      expiresInMinutes: CHAT_EDIT_TICKET_MINUTES,
    },
  };
}

type TicketRow = {
  id: string;
  status: string;
  requestedBy: string;
  entityId: string | null;
  input: Partial<TicketInput> | null;
  createdAt: Date;
  fresh: boolean;
};

class Abort {
  constructor(readonly result: ChatEditCommitResult) {}
}

export async function commitChatEdit(
  access: Access,
  request: Extract<ChatEditRequest, { kind: 'commit' }>,
  db: Db = getPool(),
): Promise<ChatEditCommitResult> {
  if (!access.isAdmin) return { status: 'forbidden' };
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    // Camp claims, then subject locks, then rows: the order every camp edit uses.
    // A second submit of the same ticket waits here and then finds it used.
    await lockCampForClaimWrites(client, request.campId);
    const ticket = (
      await client.query<TicketRow>(
        `SELECT id, status, "requestedBy", "entityId", input, "createdAt",
                "createdAt" >= now() - make_interval(mins => $3) AS fresh
           FROM "AiActionLog"
          WHERE id = $1 AND action = $2 AND "entityType" = 'CAMP' AND capability = 'WRITE' AND "requiresConfirmation" = true
          FOR UPDATE`,
        [request.ticket, CHAT_EDIT_ACTION, CHAT_EDIT_TICKET_MINUTES],
      )
    ).rows[0];
    const input = ticket?.input;
    // Another person's preview, or one for another listing, is indistinguishable from none.
    if (
      !ticket || !input || input.v !== 1 ||
      ticket.requestedBy !== access.email || input.userId !== access.userId ||
      ticket.entityId !== request.campId || input.campId !== request.campId
    )
      throw new Abort({ status: 'gone' });
    if (ticket.status !== 'REQUESTED') throw new Abort({ status: 'used' });
    if (!ticket.fresh) throw new Abort({ status: 'expired' });
    // The confirmation must be for exactly what the preview showed.
    if (input.field !== request.field || input.value !== request.value || input.currentHash !== request.currentHash)
      throw new Abort({ status: 'stale' });

    const camp = await loadCamp(client, request.campId, request.field, true);
    if (!camp) throw new Abort({ status: 'missing' });
    if (!sameVersion(input.camp, versionOf(camp))) throw new Abort({ status: 'stale' });
    const current = chatEditText(camp.value);
    if (chatEditValueHash(request.field, current) !== input.currentHash || current === request.value)
      throw new Abort({ status: 'stale' });
    const edited = await client.query(
      `SELECT 1 FROM "CampChangeLog" WHERE "campId" = $1 AND "changedAt" >= $2 LIMIT 1`,
      [camp.id, ticket.createdAt],
    );
    if (edited.rows.length) throw new Abort({ status: 'stale' });

    const result = await updateLockedCampFields(client, camp.id, [[request.field, request.value]], access.email);
    if (!result) throw new Abort({ status: 'missing' });
    await client.query(
      `UPDATE "AiActionLog"
          SET status = 'COMPLETED', "confirmedBy" = $2, "completedAt" = now(),
              output = $3::jsonb
        WHERE id = $1`,
      [ticket.id, access.email, JSON.stringify({ field: request.field })],
    );
    await client.query('COMMIT');
    return { status: 'saved' };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (error instanceof Abort) return error.result;
    throw error;
  } finally {
    client.release();
  }
}
